import { trackVaultOperation, processLegacyTodoFile, replaceLegacyTodoFile } from "./vault-write-lifecycle";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled, legacyTodoRetiredForActiveView } from "./daily-todo-fence";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { appendUnderHeading } from "../utils/markdown";
import { todayDateOnly } from "../utils/date";
import { calendarMovePolicy, copyTodoSubtree, extractTodoSubtree, retargetTodoReminderDate } from "./calendar";
import { loadTodosForDate, parseTodayTodos, setTodayTodoCompleted } from "./diary";
import { addDailyTodoInstance, dailyTodoFromDetails, readDailyTodoInstances, removeDailyTodoInstance } from "./daily-todo-store";
import { readDailySidecar, type DailyTodo } from "./daily-sidecar";
import { dailyTodoFromParsed } from "./diary-v2-migration";
import { addTodoStableMarker, deleteTodoBlock } from "./todo-edit";
import { ensureTodayTodoStableIds, locateTodoTask, parseTodayTodosCore } from "./todo-parse";
import type { FinanceTodoMetadata, TodayTodo } from "./todo-types";
import { setTaskCompletion } from "../utils/markdown";
import { parseTodoLine, serializeTodoLine } from "./todo-line";
import { insertUserCreatedTopLevelTodo } from "./todo-reorder";

export type CalendarDestination = { kind: "date"; date: string } | { kind: "inbox" };
export interface CalendarTransferOptions {
  /** Dedicated recovery path for an unfinished Todo on an already-closed date. */
  allowLockedMove?: boolean;
}

export function createCalendarTodoId(): string {
  return `todo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function diaryPathForDate(settings: Pick<SmartHomepageSettings, "diaryFolder">, date: string): string {
  return normalizePath(`${settings.diaryFolder.replace(/\/$/, "")}/${date}.md`);
}

export const ensureInboxFile = trackVaultOperation('calendar-mutation:ensureInboxFile', async function ensureInboxFile(app: App, settings: Pick<SmartHomepageSettings, "calendarInboxPath">): Promise<TFile> {
  const path = normalizePath(settings.calendarInboxPath || "Smart WorkSpace/待办箱.md");
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const parent = path.split("/").slice(0, -1).join("/");
  if (parent && !app.vault.getAbstractFileByPath(parent)) await app.vault.createFolder(parent);
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  return app.vault.create(path, "# 待办箱\n");
});

export const loadInboxTodos = trackVaultOperation('calendar-mutation:loadInboxTodos', async function loadInboxTodos(app: App, settings: Pick<SmartHomepageSettings, "calendarInboxPath">): Promise<TodayTodo[]> {
  if (legacyTodoRetiredForActiveView(app.vault.adapter)) return [];
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const path = normalizePath(settings.calendarInboxPath || "Smart WorkSpace/待办箱.md");
    const existing = app.vault.getAbstractFileByPath(path);
    return existing instanceof TFile ? parseTodayTodosCore(await app.vault.read(existing), "# 待办箱", existing) : [];
  }
  const file = await ensureInboxFile(app, settings);
  let content = await app.vault.read(file);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return parseTodayTodosCore(content, "# 待办箱", file);
  const normalized = ensureTodayTodoStableIds(content, "# 待办箱", file);
  if (normalized.changed) {
    await processLegacyTodoFile(app, file, current => {
      content = ensureTodayTodoStableIds(current, "# 待办箱", file).content;
      return content;
    });
  }
  return parseTodayTodosCore(content, "# 待办箱", file);
});

export const appendCalendarTodo = trackVaultOperation('calendar-mutation:appendCalendarTodo', async function appendCalendarTodo(
  app: App,
  settings: SmartHomepageSettings,
  destination: CalendarDestination,
  title: string,
  details?: { description?: string; subtasks?: string[]; important?: boolean; quantity?: { current: number; total: number; unit: string } | null; reminderAt?: string; finance?: FinanceTodoMetadata | null }
): Promise<TodayTodo | null> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const stableId = createCalendarTodoId();
  if (destination.kind === "date") {
    const item = dailyTodoFromDetails(stableId, {
      title, description: details?.description ?? "", quantity: details?.quantity ?? null,
      reminderAt: details?.reminderAt ?? "", important: Boolean(details?.important),
      children: (details?.subtasks ?? []).map((text) => ({ title: text, quantity: null, completed: false, depth: 1 }))
    });
    item.finance = details?.finance ?? null;
    // updateDailySidecar already verified the committed snapshot; do not read it a second time.
    return await addDailyTodoInstance(app, settings, destination.date, item);
  }
  const file = await ensureInboxFile(app, settings);
  const heading = "# 待办箱";
  const mainLine = serializeTodoLine({
    indent: "",
    completed: false,
    text: title.trim(),
    quantity: details?.quantity ? { ...details.quantity } : null,
    stableId,
    dailyTaskId: "",
    linkedProjectId: "",
    estimatedMinutes: null,
    important: Boolean(details?.important),
    finance: details?.finance ?? null,
    userComments: [],
    otherSwsMetadata: [],
    financeMetadata: []
  });
  const lines = [mainLine];
  if (details?.description?.trim()) lines.push(`    <small>任务描述：${escapeHtml(details.description.trim().replace(/\r?\n/g, " "))}</small>`);
  (details?.subtasks ?? []).map((item) => item.trim()).filter(Boolean)
    .forEach((item) => lines.push(`    - [ ] ${item} <!-- sws-todo:${createCalendarTodoId()} -->`));
  if (details?.reminderAt) lines.push(`    - 提醒时间：${details.reminderAt}`);
  await processLegacyTodoFile(app,file, (content) => insertUserCreatedTopLevelTodo(content, heading, lines.join("\n"), Boolean(details?.important)));
  const todos = await loadInboxTodos(app, settings);
  return todos.find((todo) => todo.stableId === stableId) ?? null;
});

export const transferCalendarTodo = trackVaultOperation('calendar-mutation:transferCalendarTodo', async function transferCalendarTodo(
  app: App,
  settings: SmartHomepageSettings,
  todo: TodayTodo,
  destination: CalendarDestination,
  mode: "move" | "copy",
  options: CalendarTransferOptions = {}
): Promise<TodayTodo> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar" || destination.kind === "date") {
    return transferWithDailySidecar(app, settings, todo, destination, mode, options);
  }
  const sourceContent = await app.vault.read(todo.file);
  const sourceHeading = todo.file.path === normalizePath(settings.calendarInboxPath) ? "# 待办箱" : settings.todoHeading;
  const normalized = ensureTodayTodoStableIds(sourceContent, sourceHeading, todo.file);
  if (normalized.changed) await replaceLegacyTodoFile(app, todo.file, sourceContent, normalized.content);
  const currentContent = normalized.content;
  const currentTodos = parseTodayTodos(currentContent, sourceHeading, todo.file);
  const current = locateTodoTask(currentTodos, { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
  if (!current || !("endLine" in current)) throw new Error("未能按 stable ID 唯一定位待办，操作已取消。");
  const locked = sourceHeading !== "# 待办箱" && diaryIsLocked(currentContent);
  const policy = calendarMovePolicy(current.source, options.allowLockedMove ? false : locked);
  if ((mode === "move" && !policy.movable) || (mode === "copy" && !policy.copyable)) throw new Error(policy.reason);

  const targetFile = await ensureInboxFile(app, settings);
  if (mode === "move" && targetFile.path === todo.file.path) return current;
  const targetHeading = "# 待办箱";
  const rawBlock = extractTodoSubtree(currentContent, current);
  if (current.reminderAt) throw new Error("无日期待办不能保留提醒，请先清除提醒或直接安排到日期。");
  const block = mode === "copy" ? copyTodoSubtree(rawBlock, createCalendarTodoId) : rawBlock;
  const insertedId = /^.*?<!--\s*sws-todo:([A-Za-z0-9-]+)/m.exec(block)?.[1];
  if (!insertedId) throw new Error("待办缺少 stable ID，操作已取消。");

  await processLegacyTodoFile(app,targetFile, (content) => {
    const existing = parseTodayTodos(content, targetHeading, targetFile);
    const existingIds = new Set(existing.flatMap((item) => [item.stableId, ...item.children.map((child) => child.stableId)]).filter(Boolean));
    const insertedIds = block.split(/\r?\n/).map(parseTodoLine).filter((item) => Boolean(item?.stableId)).map((item) => item!.stableId);
    if (insertedIds.some((id) => existingIds.has(id))) throw new Error("目标日期已存在相同 stable ID。");
    return appendUnderHeading(content, targetHeading, block);
  });

  if (mode === "move") {
    try {
      await processLegacyTodoFile(app,todo.file, (content) => {
        const candidates = parseTodayTodos(content, sourceHeading, todo.file);
        const found = locateTodoTask(candidates, { id: current.stableId, filePath: todo.file.path, taskText: current.text, depth: 0, lineHint: current.line });
        if (!found || !("endLine" in found)) throw new Error("目标写入后来源待办已变化，已回滚目标写入。");
        return deleteTodoBlock(content, found.line, found.endLine);
      });
    } catch (error) {
      // After target publication a Todo fence forbids compensating writes.
      // Preserve both copies and the original failure for explicit recovery.
      if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
        throw new AggregateError([error], "Calendar 移动半提交：目标已写入，旧 Todo fence 禁止补偿；保留两端待复核。");
      }
      try {
        await processLegacyTodoFile(app,targetFile, (content) => {
          const candidates = parseTodayTodos(content, targetHeading, targetFile);
          const found = locateTodoTask(candidates, { id: insertedId, filePath: targetFile.path, taskText: current.text, depth: 0 });
          return found && "endLine" in found ? deleteTodoBlock(content, found.line, found.endLine) : content;
        });
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "Calendar 移动半提交：来源删除和目标补偿均失败，保留两端待复核。");
      }
      throw error;
    }
  }

  const result = parseTodayTodos(await app.vault.read(targetFile), targetHeading, targetFile).find((item) => item.stableId === insertedId);
  if (!result) throw new Error("写入后未能重新读取待办。");
  return result;
});

async function transferWithDailySidecar(
  app: App, settings: SmartHomepageSettings, todo: TodayTodo,
  destination: CalendarDestination, mode: "move" | "copy", options: CalendarTransferOptions
): Promise<TodayTodo> {
  const sidecarSource = todo.storage === "daily-sidecar";
  let sourceContent = "";
  let current: TodayTodo = todo;
  let raw: DailyTodo;
  if (sidecarSource) {
    const sidecar = await readDailySidecar(app, todo.file.basename);
    const found = sidecar?.dailyTodos.find((item) => item.id === todo.stableId);
    if (!found) throw new Error("来源待办已不存在。");
    raw = structuredClone(found);
  } else {
    sourceContent = await app.vault.read(todo.file);
    const sourceHeading = todo.file.path === normalizePath(settings.calendarInboxPath) ? "# 待办箱" : settings.todoHeading;
    const normalized = ensureTodayTodoStableIds(sourceContent, sourceHeading, todo.file);
    if (normalized.changed) await replaceLegacyTodoFile(app, todo.file, sourceContent, normalized.content);
    sourceContent = normalized.content;
    const sourceTodos = parseTodayTodos(sourceContent, sourceHeading, todo.file);
    const found = locateTodoTask(sourceTodos, { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!found || !("endLine" in found)) throw new Error("未能按 stable ID 唯一定位待办。");
    current = found;
    raw = dailyTodoFromParsed(found, sourceContent.split(/\r?\n/));
  }
  const sourceLocked = sidecarSource
    ? Boolean((await readDailySidecar(app, todo.file.basename))?.closeSnapshot)
    : todo.file.path !== normalizePath(settings.calendarInboxPath) && diaryIsLocked(sourceContent);
  const policy = calendarMovePolicy(current.source, options.allowLockedMove ? false : sourceLocked);
  if ((mode === "move" && !policy.movable) || (mode === "copy" && !policy.copyable)) throw new Error(policy.reason);
  if (destination.kind === "date" && mode === "move" && sidecarSource && destination.date === todo.file.basename) return todo;
  if (destination.kind === "inbox" && raw.reminderAt) throw new Error("无日期待办不能保留提醒，请先清除提醒或直接安排到日期。");

  const inserted = mode === "copy" ? copyDailyTodo(raw) : raw;
  if (destination.kind === "date" && inserted.reminderAt) {
    inserted.reminderAt = inserted.reminderAt.replace(/^\d{4}-\d{2}-\d{2}/, destination.date);
  }
  let targetFile: TFile | null = null;
  if (destination.kind === "date") await addDailyTodoInstance(app, settings, destination.date, inserted);
  else {
    targetFile = await ensureInboxFile(app, settings);
    const block = serializeDailyTodoBlock(inserted);
    await processLegacyTodoFile(app,targetFile, (content) => insertUserCreatedTopLevelTodo(content, "# 待办箱", block, inserted.important));
  }
  try {
    if (mode === "move") {
      if (sidecarSource) await removeDailyTodoInstance(app, settings, todo.file.basename, current.stableId!);
      else await processLegacyTodoFile(app,todo.file, (content) => {
        const heading = todo.file.path === normalizePath(settings.calendarInboxPath) ? "# 待办箱" : settings.todoHeading;
        const candidates = parseTodayTodos(content, heading, todo.file);
        const found = locateTodoTask(candidates, { id: current.stableId, filePath: todo.file.path, taskText: current.text, depth: 0 });
        if (!found || !("endLine" in found)) throw new Error("目标写入后来源待办已变化。");
        return deleteTodoBlock(content, found.line, found.endLine);
      });
    }
  } catch (error) {
    // Do not attempt forbidden compensation after the target commit.
    if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
      throw new AggregateError([error], "Calendar 移动半提交：目标已写入，旧 Todo fence 禁止补偿；保留两端待复核。");
    }
    try {
      if (destination.kind === "date") await removeDailyTodoInstance(app, settings, destination.date, inserted.id);
      else if (targetFile) await processLegacyTodoFile(app,targetFile, (content) => {
        const found = parseTodayTodos(content, "# 待办箱", targetFile!).find((item) => item.stableId === inserted.id);
        return found ? deleteTodoBlock(content, found.line, found.endLine) : content;
      });
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], "Calendar 移动半提交：来源删除和目标补偿均失败，保留两端待复核。");
    }
    throw error;
  }
  const result = destination.kind === "date"
    ? (await readDailyTodoInstances(app, settings, destination.date)).find((item) => item.stableId === inserted.id)
    : (await loadInboxTodos(app, settings)).find((item) => item.stableId === inserted.id);
  if (!result) throw new Error("写入后未能重新读取待办。");
  return result;
}

function copyDailyTodo(todo: DailyTodo): DailyTodo {
  const copy = structuredClone(todo);
  copy.id = createCalendarTodoId();
  copy.completed = false;
  copy.completedAt = undefined;
  copy.quantity = copy.quantity ? { ...copy.quantity, current: 0 } : null;
  copy.finance = copy.finance ? { ...copy.finance, postedTransactionId: "" } : null;
  copy.children = copy.children.map((child) => ({ ...child, id: createCalendarTodoId(), completed: false, completedAt: undefined, quantity: child.quantity ? { ...child.quantity, current: 0 } : null }));
  copy.legacyMarkdown = undefined;
  return copy;
}

function serializeDailyTodoBlock(todo: DailyTodo): string {
  const lines = [serializeTodoLine({
    indent: "", completed: todo.completed, text: todo.title, quantity: todo.quantity,
    stableId: todo.id, dailyTaskId: todo.dailyTaskId, linkedProjectId: todo.linkedProjectId,
    estimatedMinutes: todo.estimatedMinutes, important: todo.important, finance: todo.finance,
    userComments: [], otherSwsMetadata: [], financeMetadata: []
  })];
  if (todo.description) lines.push(`    <small>任务描述：${escapeHtml(todo.description)}</small>`);
  todo.children.forEach((child) => lines.push(serializeTodoLine({
    indent: "    ".repeat(Math.max(1, child.depth)), completed: child.completed, text: child.title,
    quantity: child.quantity, stableId: child.id, dailyTaskId: "", linkedProjectId: "",
    estimatedMinutes: null, important: false, finance: null,
    userComments: [], otherSwsMetadata: [], financeMetadata: []
  })));
  if (todo.reminderAt) lines.push(`    - 提醒时间：${todo.reminderAt}`);
  return lines.join("\n");
}

export const deleteCalendarTodoFromSource = trackVaultOperation('calendar-mutation:deleteCalendarTodoFromSource', async function deleteCalendarTodoFromSource(app: App, settings: SmartHomepageSettings, todo: TodayTodo): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") return removeDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!);
  const heading = todo.file.path === normalizePath(settings.calendarInboxPath) ? "# 待办箱" : settings.todoHeading;
  await processLegacyTodoFile(app,todo.file, (content) => {
    const candidates = parseTodayTodos(content, heading, todo.file);
    const found = locateTodoTask(candidates, { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!found || !("endLine" in found)) throw new Error("未能按 stable ID 唯一定位待办。");
    return deleteTodoBlock(content, found.line, found.endLine);
  });
});

export const setCalendarTodoCompletion = trackVaultOperation('calendar-mutation:setCalendarTodoCompletion', async function setCalendarTodoCompletion(app: App, settings: SmartHomepageSettings, todo: TodayTodo, completed: boolean): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") return setTodayTodoCompleted(app, settings, todo, completed);
  const heading = todo.file.path === normalizePath(settings.calendarInboxPath) ? "# 待办箱" : settings.todoHeading;
  await processLegacyTodoFile(app,todo.file, (content) => {
    const candidates = parseTodayTodos(content, heading, todo.file);
    const found = locateTodoTask(candidates, { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!found || !("endLine" in found)) throw new Error("未能按 stable ID 唯一定位待办。");
    const lines = setTaskCompletion(content, found.line, completed).split(/\r?\n/);
    lines[found.line] = addTodoStableMarker(lines[found.line], found.stableId || createCalendarTodoId());
    return lines.join("\n");
  });
});

function diaryIsLocked(content: string): boolean {
  const yaml = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  if (!yaml) return false;
  try {
    const frontmatter = parseYaml(yaml) as Record<string, unknown> | null;
    return frontmatter?.["日终收卷"] === true || String(frontmatter?.["日终收卷"] ?? "") === "true" || Boolean(frontmatter?.["今日战果锁定时间"]);
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character));
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}
