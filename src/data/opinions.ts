import { assertFrontmatter } from "../utils/frontmatter";
import { propertyText } from "../utils/property-text";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { addDateOnlyDays, todayDateOnly } from "../utils/date";
import { createDecisionStableId } from "./decision-identity";

export type OpinionStatus = "审议中" | "已转决议" | "已归档";

export interface OpinionItem {
  file: TFile;
  stableId: string;
  title: string;
  status: OpinionStatus;
  createdDate: string;
  cycleDays: number;
  lastReviewDate: string;
  nextReviewDate: string;
  due: boolean;
  correspondingDecision: string;
  body: string;
}

export interface OpinionCreateValue {
  title: string;
  body: string;
  cycleDays: number;
}

function text(value: unknown): string { return propertyText(value ?? "").trim(); }

function cycle(value: unknown): number {
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) ? Math.min(365, Math.max(1, parsed)) : 7;
}

function dateOnly(value: unknown): string {
  const raw = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

export function parseOpinionFrontmatter(frontmatter: Record<string, unknown>, file: TFile, body = "", today = todayDateOnly()): OpinionItem | null {
  if (text(frontmatter["类型"]) !== "意见") return null;
  const status = text(frontmatter["状态"]) as OpinionStatus;
  if (!(["审议中", "已转决议", "已归档"] as string[]).includes(status)) return null;
  const stableId = text(frontmatter["意见ID"]) || `opinion-path:${file.path}`;
  const createdDate = dateOnly(frontmatter["提出日期"]) || dateOnly(file.basename) || today;
  const lastReviewDate = dateOnly(frontmatter["上次审议"]);
  const nextReviewDate = dateOnly(frontmatter["下次审议"]);
  return {
    file,
    stableId,
    title: text(frontmatter["标题"]) || file.basename,
    status,
    createdDate,
    cycleDays: cycle(frontmatter["审议周期"]),
    lastReviewDate,
    nextReviewDate,
    due: status === "审议中" && (!nextReviewDate || nextReviewDate <= today),
    correspondingDecision: text(frontmatter["对应决议"]),
    body
  };
}

export async function loadOpinions(app: App, settings: Pick<SmartHomepageSettings, "opinionFolder">, today = todayDateOnly()): Promise<OpinionItem[]> {
  const prefix = `${settings.opinionFolder.replace(/[\\/]+$/, "")}/`;
  const files = app.vault.getMarkdownFiles().filter((file) => file.path.startsWith(prefix));
  const result: OpinionItem[] = [];
  for (const file of files) {
    const content = await app.vault.cachedRead(file);
    const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
    if (!raw) continue;
    let frontmatter: Record<string, unknown>;
    try { frontmatter = (parseYaml(raw) as Record<string, unknown>) ?? {}; } catch { continue; }
    const item = parseOpinionFrontmatter(frontmatter, file, content.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, ""), today);
    if (item) result.push(item);
  }
  return result.sort((a, b) => Number(b.due) - Number(a.due) || (a.nextReviewDate || "9999").localeCompare(b.nextReviewDate || "9999") || a.title.localeCompare(b.title, "zh-Hans-CN"));
}

export function opinionNextReviewDate(from: string, cycleDays: number): string {
  return addDateOnlyDays(from, cycle(cycleDays)) ?? from;
}

export function buildOpinionMarkdown(value: OpinionCreateValue, date = todayDateOnly(), id = "opinion-pending"): string {
  const next = opinionNextReviewDate(date, value.cycleDays);
  return [
    "---",
    "类型: 意见",
    `意见ID: ${id}`,
    "状态: 审议中",
    `标题: ${yamlScalar(value.title)}`,
    `提出日期: ${date}`,
    `审议周期: ${cycle(value.cycleDays)}`,
    "上次审议:",
    `下次审议: ${next}`,
    "---",
    "",
    value.body.trim(),
    "",
    "## 审议记录",
    ""
  ].join("\n");
}

export async function createOpinionFile(
  app: App,
  settings: Pick<SmartHomepageSettings, "opinionFolder">,
  value: OpinionCreateValue,
  idFactory: () => string = () => `opinion-${createDecisionStableId().replace(/^decision-/, "")}`,
  beforeCreate?: (path: string) => void
): Promise<TFile> {
  const folder = normalizePath(settings.opinionFolder.replace(/[\\/]+$/, ""));
  await app.vault.adapter.mkdir(folder);
  const safe = value.title.trim().replace(/[\\/:*?"<>|]/g, "-") || "未命名意见";
  let path = normalizePath(`${folder}/${safe}.md`);
  let index = 1;
  while (app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}/${safe}-${++index}.md`);
  beforeCreate?.(path);
  const file = await app.vault.create(path, buildOpinionMarkdown(value, todayDateOnly(), idFactory()));
  return file;
}

export async function updateOpinionReview(app: App, opinion: OpinionItem, date = todayDateOnly(), note = ""): Promise<void> {
  const next = opinionNextReviewDate(date, opinion.cycleDays);
  const content = await app.vault.read(opinion.file);
  const trace = `- ${date} · ${note.trim() || "完成审议"}`;
  const updated = content.includes("## 审议记录") ? `${content.trimEnd()}\n${trace}\n` : `${content.trimEnd()}\n\n## 审议记录\n${trace}\n`;
  await app.vault.modify(opinion.file, updated);
  await app.fileManager.processFrontMatter(opinion.file, (frontmatter: unknown) => {
    assertFrontmatter(frontmatter);
    frontmatter["上次审议"] = date;
    frontmatter["下次审议"] = next;
  });
}

export async function setOpinionStatus(app: App, opinion: OpinionItem, status: OpinionStatus, decisionPath = ""): Promise<void> {
  await app.fileManager.processFrontMatter(opinion.file, (frontmatter: unknown) => {
    assertFrontmatter(frontmatter);
    frontmatter["状态"] = status;
    if (decisionPath) frontmatter["对应决议"] = `[[${decisionPath.replace(/\.md$/, "")}]]`;
  });
}

export async function convertOpinionToDecision(
  app: App,
  settings: Pick<SmartHomepageSettings, "decisionFolder">,
  opinion: OpinionItem,
  title = opinion.title,
  beforeCreate?: (path: string) => void
): Promise<TFile> {
  const folder = normalizePath(settings.decisionFolder.replace(/[\\/]+$/, ""));
  await app.vault.adapter.mkdir(folder);
  const safe = title.trim().replace(/[\\/:*?"<>|]/g, "-") || "未命名决议";
  let path = normalizePath(`${folder}/${safe}.md`);
  let index = 1;
  while (app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}/${safe}-${++index}.md`);
  const id = createDecisionStableId();
  const content = [
    "---",
    "类型: 决议",
    `决议ID: ${id}`,
    "状态: 生效",
    "性质: 意见转决议",
    `决议日期: ${todayDateOnly()}`,
    "监督: 每周",
    `来源意见: [[${opinion.file.path.replace(/\.md$/, "")}]]`,
    "---",
    "",
    `# ${title.trim()}`,
    "",
    opinion.body.trim(),
    ""
  ].join("\n");
  beforeCreate?.(path);
  const file = await app.vault.create(path, content);
  await setOpinionStatus(app, opinion, "已转决议", file.path);
  return file;
}

function yamlScalar(value: string): string {
  return JSON.stringify(value.trim());
}
