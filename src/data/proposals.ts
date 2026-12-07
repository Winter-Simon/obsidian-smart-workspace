import { propertyText } from "../utils/property-text";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { createDecisionStableId } from "./decision-identity";
import { todayDateOnly } from "../utils/date";
import type { ThoughtMaterialItem } from "./thought-materials";

export type ProposalStatus = "待议" | "修订中" | "搁置" | "已通过" | "不通过";

export interface ProposalItem {
  file: TFile;
  stableId: string;
  title: string;
  status: ProposalStatus;
  createdDate: string;
  sourceMaterials: string[];
  body: string;
}

const PROPOSAL_STATUSES = new Set<ProposalStatus>(["待议", "修订中", "搁置", "已通过", "不通过"]);

export async function loadProposals(
  app: App,
  settings: Pick<SmartHomepageSettings, "opinionFolder">
): Promise<ProposalItem[]> {
  const prefix = `${normalizePath(settings.opinionFolder).replace(/\/$/, "")}/`;
  const files = app.vault.getMarkdownFiles().filter((file) => file.path.startsWith(prefix));
  const result: ProposalItem[] = [];
  for (const file of files) {
    const content = await app.vault.cachedRead(file);
    const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
    if (!raw) continue;
    let frontmatter: Record<string, unknown>;
    try { frontmatter = (parseYaml(raw) as Record<string, unknown>) ?? {}; } catch { continue; }
    const item = parseProposalFrontmatter(frontmatter, file, content.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, ""));
    if (item) result.push(item);
  }
  return result.sort((a, b) => statusRank(a.status) - statusRank(b.status) || b.createdDate.localeCompare(a.createdDate) || a.title.localeCompare(b.title, "zh-Hans-CN"));
}

export function parseProposalFrontmatter(frontmatter: Record<string, unknown>, file: TFile, body = ""): ProposalItem | null {
  if (text(frontmatter["类型"]) !== "议案") return null;
  const statusRaw = text(frontmatter["状态"]) as ProposalStatus;
  const status = PROPOSAL_STATUSES.has(statusRaw) ? statusRaw : "待议";
  const sourceMaterials = list(frontmatter["来源素材"]);
  return {
    file,
    stableId: text(frontmatter["议案ID"]) || `proposal-path:${file.path}`,
    title: text(frontmatter["标题"]) || file.basename,
    status,
    createdDate: dateOnly(frontmatter["提出日期"]) || todayDateOnly(),
    sourceMaterials,
    body
  };
}

export function buildProposalMarkdown(
  material: Pick<ThoughtMaterialItem, "title" | "body" | "sourceLink">,
  date = todayDateOnly(),
  id = createProposalStableId()
): string {
  const source = material.sourceLink;
  return [
    "---",
    "类型: 议案",
    `议案ID: ${id}`,
    "状态: 待议",
    `标题: ${yamlScalar(material.title)}`,
    `提出日期: ${date}`,
    "来源素材:",
    `  - ${yamlScalar(source)}`,
    "---",
    "",
    "# 主张",
    "",
    material.body.trim() || material.title.trim(),
    "",
    "## 来源素材",
    "",
    `- ${source}`,
    "",
    "### 来源摘录",
    "",
    material.body.trim() || "（暂无正文）",
    ""
  ].join("\n");
}

export async function createProposalFromMaterial(
  app: App,
  settings: Pick<SmartHomepageSettings, "opinionFolder">,
  material: ThoughtMaterialItem,
  beforeCreate?: (path: string) => void,
  idFactory: () => string = createProposalStableId
): Promise<TFile> {
  const folder = normalizePath(settings.opinionFolder.replace(/[\\/]+$/, ""));
  if (!await app.vault.adapter.exists(folder)) await app.vault.adapter.mkdir(folder);
  const safe = material.title.trim().replace(/[\\/:*?"<>|]/g, "-") || "未命名议案";
  let path = normalizePath(`${folder}/${safe}.md`);
  let index = 1;
  while (app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}/${safe}-${++index}.md`);
  beforeCreate?.(path);
  return app.vault.create(path, buildProposalMarkdown(material, todayDateOnly(), idFactory()));
}

export function createProposalStableId(): string {
  return `proposal-${createDecisionStableId().replace(/^decision-/, "")}`;
}

function text(value: unknown): string { return propertyText(value ?? "").trim(); }

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  const single = text(value);
  return single ? [single] : [];
}

function dateOnly(value: unknown): string {
  const raw = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function yamlScalar(value: string): string {
  return JSON.stringify(value.trim());
}

function statusRank(status: ProposalStatus): number {
  return { "待议": 0, "修订中": 1, "搁置": 2, "已通过": 3, "不通过": 4 }[status];
}
