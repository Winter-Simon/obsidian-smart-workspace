import { knownContextNote, contextHeader } from "./project-context-files";
import type { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { parseTodayTodosCore } from "./todo-parse";
import { normalizeProjectStatus } from "./status";
import { parseDateOnly } from "../utils/date";
import type { JourneyEvent } from "../feedback/types";
import { journeyEventSemanticKey } from "../feedback/journey-key";
import { readJourneyEvents } from "./journey-service";
import { JOURNEY_LEDGER_PATH } from "./journey-ledger";
import { parseAchievementImageOverrides, parseCustomAchievements, parseProjectAchievementDisplayOverrides } from "../feedback/achievements/markdown";
import { isAchievementImagePath } from "./achievement-image";
import { habitRegistryPath, parseHabitDefinitions } from "./habits";
import { normalizeProjectSourcePath, projectIdentityAuditMessages, resolveProjectSource } from "./project-identity";
import { parseDailyTemplateTasks } from "./daily-tasks";
import { parseProjectTasks } from "./project-tasks";
import { parseProjectOccurrences } from "./project-occurrences";
import { isProjectBodyPath } from "./project-path";
import { achievementMachineStoreAvailable, readAchievementMachineStore } from "./achievement-store-service";
import { ACHIEVEMENT_STORE_PATH } from "./achievement-store";

export type HealthSeverity = "正常" | "警告" | "错误";

export interface HealthFinding {
  severity: HealthSeverity;
  message: string;
  path?: string;
  code?: "duplicate-project-id" | "ambiguous-project-history" | "missing-daily-task-template" | "historical-project-completion" | "invalid-recurrence-metadata" | "invalid-occurrence-metadata";
  relatedPaths?: string[];
}

export interface HealthReport {
  findings: HealthFinding[];
}

export async function runWorkspaceHealthCheck(app: App, settings: SmartHomepageSettings): Promise<HealthReport> {
  const findings: HealthFinding[] = [];
  let journeyEvents: JourneyEvent[] = [];
  const candidates = app.vault.getMarkdownFiles().filter((file) => isProjectBodyPath(settings.projectFolder, file.path));
  const projectPathsById = new Map<string, string[]>();
  const projectByName = new Map<string, TFile[]>();
  const projectLinks = new Map<string, string[]>();
  const projectHealthData: Array<{ file: TFile; id: string; completed: boolean; nature: string; hasOwnMetrics: boolean }> = [];
  const projectFiles: TFile[] = [];
  for (const file of candidates) {
    if (await knownContextNote(app,file)) continue;
    const raw = await app.vault.cachedRead(file);
    if (contextHeader(raw)) continue;
    projectFiles.push(file);
    try {
      parseProjectTasks(raw);
    } catch (error) {
      findings.push({ severity: "错误", code: "invalid-recurrence-metadata", message: `项目周期元数据损坏：${error instanceof Error ? error.message : String(error)}`, path: file.path });
    }
    try {
      parseProjectOccurrences(raw);
    } catch (error) {
      findings.push({ severity: "错误", code: "invalid-occurrence-metadata", message: `项目周期执行记录损坏：${error instanceof Error ? error.message : String(error)}`, path: file.path });
    }
    const frontmatter = parseSimpleFrontmatter(raw);
    const status = String(frontmatter["状态"] ?? "").trim();
    if (normalizeProjectStatus(status, frontmatter["完成情况"]) === "未知") findings.push({ severity: "警告", message: `未知项目状态：${status || "空"}`, path: file.path });
    const id = String(frontmatter["项目ID"] ?? frontmatter["id"] ?? "").trim();
    if (id) projectPathsById.set(id, [...(projectPathsById.get(id) ?? []), file.path]);
    const milestones = frontmatter["里程碑"] ?? frontmatter.milestones;
    if (Array.isArray(milestones)) {
      const milestoneIds = new Set<string>();
      milestones.forEach((item: unknown) => {
        if (!item || typeof item !== "object") return;
        const record = item as Record<string, unknown>;
        const milestoneId = String(record.id ?? "").trim();
        if (milestoneId && milestoneIds.has(milestoneId)) findings.push({ severity: "错误", message: `重复项目里程碑 ID：${milestoneId}`, path: file.path });
        if (milestoneId) milestoneIds.add(milestoneId);
        const threshold = record.threshold ?? record["阈值"];
        if (threshold !== null && threshold !== undefined && threshold !== "" && (!Number.isFinite(Number(threshold)) || Number(threshold) < 0 || Number(threshold) > 100)) findings.push({ severity: "错误", message: `非法里程碑阈值：${threshold}`, path: file.path });
      });
    }
    projectByName.set(file.basename, [...(projectByName.get(file.basename) ?? []), file]);
    ["起始日期", "计划日期"].forEach((key) => {
      const value = String(frontmatter[key] ?? "").replace(/^['"]|['"]$/g, "");
      if (value && !parseDateOnly(value)) findings.push({ severity: "错误", message: `非法${key}：${value}`, path: file.path });
    });
    projectLinks.set(file.path, wikiTargets(String(frontmatter["项目联系"] ?? "")));
    projectHealthData.push({
      file,
      id,
      completed: normalizeProjectStatus(status, frontmatter["完成情况"]) === "已完成",
      nature: String(frontmatter["项目性质"] ?? ""),
      hasOwnMetrics: ["当前输入", "目标输入", "当前输出", "目标输出", "当前特征量", "目标特征量"]
        .some((key) => String(frontmatter[key] ?? "").trim() !== "")
    });
  }
  const dailyTemplate = typeof app.vault.getAbstractFileByPath === "function"
    ? app.vault.getAbstractFileByPath(settings.dailyTaskTemplatePath)
    : app.vault.getMarkdownFiles().find((file) => file.path === settings.dailyTaskTemplatePath);
  if (!dailyTemplate) findings.push({
    severity: "警告",
    code: "missing-daily-task-template",
    message: "每日任务模板不存在；对账将安全跳过，不会静默创建空文件。",
    path: settings.dailyTaskTemplatePath
  });
  else {
    try {
      parseDailyTemplateTasks(await app.vault.cachedRead(dailyTemplate as TFile));
    } catch (error) {
      findings.push({ severity: "错误", code: "invalid-recurrence-metadata", message: `每日任务周期元数据损坏：${error instanceof Error ? error.message : String(error)}`, path: settings.dailyTaskTemplatePath });
    }
  }
  projectPathsById.forEach((paths, id) => {
    if (paths.length <= 1) return;
    const sorted = [...paths].sort();
    findings.push({
      severity: "错误",
      code: "duplicate-project-id",
      message: `重复项目 stable ID：${id}（${sorted.length} 个项目）`,
      path: sorted[0],
      relatedPaths: sorted
    });
  });
  if (settings.guardRequireCoreHabit && settings.guardCoreHabitId) {
    const habitPath = `${settings.dailyTaskTemplatePath.split("/").slice(0, -1).join("/")}/习惯库.md`;
    const habitFile = app.vault.getMarkdownFiles().find((file) => file.path === habitPath);
    if (habitFile) {
      const content = await app.vault.cachedRead(habitFile);
      const ids = new Set(Array.from(content.matchAll(/任务ID：\s*(\S+)/g), (match) => match[1]));
      if (!ids.has(settings.guardCoreHabitId)) findings.push({ severity: "警告", message: `选定守成核心习惯不存在：${settings.guardCoreHabitId}`, path: habitFile.path });
    }
  }
  for (const [path, targets] of projectLinks) {
    for (const target of targets) {
      const basename = target.split("/").pop() ?? target;
      if (!target.includes("/") && (projectByName.get(basename)?.length ?? 0) > 1) findings.push({ severity: "错误", message: `项目引用有歧义：${target}`, path });
      if (!resolveUniquePath(target, projectFiles)) findings.push({ severity: "警告", message: `找不到项目引用：${target}`, path });
    }
  }
  findProjectCycles(projectLinks, projectFiles).forEach((path) => findings.push({ severity: "错误", message: "项目关系存在循环。", path }));

  const todoIds = new Set<string>();
  const diaryPrefix = `${settings.diaryFolder.replace(/\/$/, "")}/`;
  for (const file of app.vault.getMarkdownFiles().filter((item) => item.path.startsWith(diaryPrefix))) {
    const todos = parseTodayTodosCore(await app.vault.cachedRead(file), settings.todoHeading, file);
    todos.forEach((todo) => {
      if (todo.important && !todo.stableId) findings.push({ severity: "错误", message: "今日要事缺少稳定 Todo ID。", path: file.path });
      [todo, ...todo.children].forEach((item) => {
        if (!item.stableId) return;
        if (todoIds.has(item.stableId)) findings.push({ severity: "错误", message: `重复 Todo ID：${item.stableId}`, path: file.path });
        todoIds.add(item.stableId);
      });
      if (todo.reminderAt && !/^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}$/.test(todo.reminderAt)) findings.push({ severity: "警告", message: `无法解析提醒时间：${todo.reminderAt}`, path: file.path });
    });
  }
  try {
    const events = await readJourneyEvents(app, settings);
    journeyEvents = events;
    const ids = new Set<string>();
    const semanticKeys = new Set<string>();
    events.forEach((event) => {
      if (!event.id || ids.has(event.id)) findings.push({ severity: "错误", message: `机器事件 ID 重复或为空：${event.id || "空"}`, path: JOURNEY_LEDGER_PATH });
      ids.add(event.id);
      const semanticKey = journeyEventSemanticKey(event);
      if (semanticKeys.has(semanticKey)) findings.push({ severity: "错误", message: `机器事件语义重复：${semanticKey}`, path: JOURNEY_LEDGER_PATH });
      semanticKeys.add(semanticKey);
      if (event.sourcePath && typeof app.vault.getAbstractFileByPath === "function" && !app.vault.getAbstractFileByPath(event.sourcePath) && !app.vault.getAbstractFileByPath(`${event.sourcePath}.md`)) {
        const projectRefs = projectHealthData.map((project) => ({ id: project.id, path: project.file.path }));
        const recovered = event.type === "project" ? resolveProjectSource(projectRefs, event.sourceId, event.sourcePath) : null;
        if (!recovered) findings.push({ severity: "警告", message: `机器事件来源已不存在：${event.sourcePath}`, path: JOURNEY_LEDGER_PATH });
      }
    });
  } catch (error) {
    findings.push({ severity: "错误", message: `机器事件账本无法读取：${error instanceof Error ? error.message : String(error)}`, path: JOURNEY_LEDGER_PATH });
  }
  const completionEvents = journeyEvents.filter((event) => event.type === "project" && event.sourceType === "project" && event.id.endsWith(":completed"));
  const projectRefs = projectHealthData.map((project) => ({ id: project.id, path: project.file.path, project }));
  projectHealthData.forEach((project) => {
    if (project.completed) return;
    const currentPath = normalizeProjectSourcePath(project.file.path);
    const event = completionEvents.find((candidate) => {
      const resolved = resolveProjectSource(projectRefs, candidate.sourceId, candidate.sourcePath);
      return resolved ? normalizeProjectSourcePath(resolved.path) === currentPath : false;
    });
    if (event) findings.push({
      severity: "警告",
      code: "historical-project-completion",
      message: `存在 ${event.date} 的可靠历史结项事实，但项目 frontmatter 尚未同步。`,
      path: project.file.path
    });
  });
  let achievementDefinitions = [] as ReturnType<typeof parseCustomAchievements>;
  let achievementImageOverrides: Record<string, string> = {};
  let projectDisplayOverrides: ReturnType<typeof parseProjectAchievementDisplayOverrides> = {};
  let achievementAuditMessages: string[] = [];
  let achievementOwnerPath = settings.achievementDefinitionPath;
  let achievementRaw = "";
  if (achievementMachineStoreAvailable(app)) {
    try {
      const store = await readAchievementMachineStore(app, settings);
      achievementDefinitions = store.definitions;
      achievementImageOverrides = store.imageOverrides;
      projectDisplayOverrides = store.projectDisplayOverrides;
      achievementAuditMessages = store.auditMessages;
      achievementOwnerPath = ACHIEVEMENT_STORE_PATH;
    } catch (error) {
      findings.push({ severity: "错误", message: `成就机器存储无法读取：${error instanceof Error ? error.message : String(error)}`, path: ACHIEVEMENT_STORE_PATH });
    }
  } else {
    const achievementFile = typeof app.vault.getAbstractFileByPath === "function"
      ? app.vault.getAbstractFileByPath(settings.achievementDefinitionPath)
      : app.vault.getMarkdownFiles().find((file) => file.path === settings.achievementDefinitionPath);
    if (achievementFile && typeof achievementFile === "object" && "path" in achievementFile) {
      achievementRaw = await app.vault.cachedRead(achievementFile as TFile);
      achievementDefinitions = parseCustomAchievements(achievementRaw);
      achievementImageOverrides = parseAchievementImageOverrides(achievementRaw);
      projectDisplayOverrides = parseProjectAchievementDisplayOverrides(achievementRaw);
      achievementAuditMessages = projectIdentityAuditMessages(achievementRaw);
      achievementOwnerPath = achievementFile.path;
      const markerIds = Array.from(achievementRaw.matchAll(/<!--\s*sws:achievement:([^>]+)\s*-->/g), (match) => match[1].trim());
      new Set(markerIds.filter((id, index) => !id || markerIds.indexOf(id) !== index)).forEach((id) => findings.push({ severity: "错误", message: `重复 Achievement ID：${id || "空"}`, path: achievementOwnerPath }));
      if (achievementDefinitions.length !== markerIds.length) findings.push({ severity: "错误", message: "Custom Achievement 条件非法或定义不完整。", path: achievementOwnerPath });
    }
  }
  achievementAuditMessages.forEach((message) => findings.push({ severity: "警告", code: "ambiguous-project-history", message, path: achievementOwnerPath }));
  const imageEntries = [
    ...achievementDefinitions.map((definition) => [definition.title, definition.imagePath ?? ""] as const),
    ...Object.entries(achievementImageOverrides),
    ...Object.entries(projectDisplayOverrides).map(([id, value]) => [id, value.imagePath] as const)
  ];
  imageEntries.forEach(([label, path]) => {
    if (!path) return;
    const exists = isAchievementImagePath(path) && (typeof app.vault.getAbstractFileByPath !== "function" || app.vault.getAbstractFileByPath(path));
    if (!exists) findings.push({ severity: "警告", message: `成就图片不存在或格式不支持：${label}`, path });
  });
  const habitFile = typeof app.vault.getAbstractFileByPath === "function"
    ? app.vault.getAbstractFileByPath(habitRegistryPath(settings))
    : app.vault.getMarkdownFiles().find((file) => file.path === habitRegistryPath(settings));
  const habitIds = new Set(habitFile && typeof habitFile === "object" && "path" in habitFile ? parseHabitDefinitions(await app.vault.cachedRead(habitFile as TFile)).map((item) => item.taskId) : []);
  achievementDefinitions.forEach((definition) => {
    if (definition.kind === "honor" || !definition.condition) return;
    const condition = definition.condition;
    if (condition.type === "habit-streak" && !habitIds.has(condition.sourceId)) findings.push({ severity: "警告", message: `习惯成就引用失效：${definition.title}`, path: achievementOwnerPath });
    if (condition.type.startsWith("project-") && !projectFiles.some((file) => file.path === condition.sourcePath)) findings.push({ severity: "警告", message: `项目成就引用失效：${definition.title}`, path: achievementOwnerPath });
  });
  const achievementDefinitionIds = new Set(achievementDefinitions.map((definition) => definition.id));
  journeyEvents.filter((event) => event.sourceType === "achievement" && event.sourceId.startsWith("achievement-") && !achievementDefinitionIds.has(event.sourceId))
    .forEach((event) => findings.push({ severity: "警告", message: `JourneyEvent 引用不存在的 Achievement：${event.sourceId}`, path: JOURNEY_LEDGER_PATH }));
  const decisionPrefix = `${settings.decisionFolder.replace(/\/$/, "")}/`;
  const reviewPrefix = `${settings.reviewFolder.replace(/\/$/, "")}/`;
  const decisionFiles = app.vault.getMarkdownFiles().filter((item) => item.path.startsWith(decisionPrefix));
  const reviewFiles = app.vault.getMarkdownFiles().filter((item) => item.path.startsWith(reviewPrefix));
  const decisionDomainFiles = [...decisionFiles, ...reviewFiles.filter((review) => !decisionFiles.some((decision) => decision.path === review.path))];
  const formalDecisions = decisionFiles.filter((file) => String(app.metadataCache.getFileCache(file)?.frontmatter?.["类型"] ?? "") === "决议");
  const decisionByName = new Map<string, number>();
  formalDecisions.forEach((file) => decisionByName.set(file.basename, (decisionByName.get(file.basename) ?? 0) + 1));
  for (const file of decisionDomainFiles) {
    const frontmatter = parseSimpleFrontmatter(await app.vault.cachedRead(file));
    const type = String(frontmatter["类型"] ?? "").trim();
    if (type === "决议草案") continue;
    if (type && !["决议", "战略", "审议"].includes(type)) findings.push({ severity: "警告", message: `未知 frontmatter 类型：${type}`, path: file.path });
    if (type === "审议") {
      const target = wikiTargets(String(frontmatter["对应决议"] ?? ""))[0];
      if (!target || !resolveUniquePath(target, formalDecisions)) findings.push({ severity: "警告", message: "孤立审议记录：找不到来源决议。", path: file.path });
      else if (!target.includes("/") && (decisionByName.get(target) ?? 0) > 1) findings.push({ severity: "错误", message: `决议引用有歧义：${target}`, path: file.path });
    }
  }
  if (findings.length === 0) findings.push({ severity: "正常", message: "工作台健康检查通过。" });
  return { findings };
}

function wikiTargets(value: string): string[] {
  return Array.from(value.matchAll(/\[\[([^|\]]+)/g), (match) => match[1].replace(/\.md$/, "").trim()).filter(Boolean);
}

function resolveUniquePath(target: string, files: TFile[]): TFile | null {
  const normalized = target.replace(/\\/g, "/").replace(/\.md$/, "");
  const exact = files.find((file) => file.path.replace(/\.md$/, "") === normalized);
  if (exact) return exact;
  const basename = normalized.split("/").pop();
  const matches = files.filter((file) => file.basename === basename);
  return matches.length === 1 ? matches[0] : null;
}

function findProjectCycles(links: Map<string, string[]>, files: TFile[]): Set<string> {
  const graph = new Map<string, string[]>();
  for (const [path, targets] of links) graph.set(path, targets.map((target) => resolveUniquePath(target, files)?.path).filter((item): item is string => Boolean(item)));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const cycles = new Set<string>();
  const walk = (path: string) => {
    if (visiting.has(path)) { cycles.add(path); return; }
    if (visited.has(path)) return;
    visiting.add(path);
    (graph.get(path) ?? []).forEach(walk);
    visiting.delete(path);
    visited.add(path);
  };
  graph.forEach((_targets, path) => walk(path));
  return cycles;
}

function parseSimpleFrontmatter(content: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  const result: Record<string, string> = {};
  match?.[1].split(/\r?\n/).forEach((line) => {
    const field = /^([^:#][^:]*):\s*(.*)$/.exec(line);
    if (field) result[field[1].trim()] = field[2].trim();
  });
  return result;
}
