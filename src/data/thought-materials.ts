import { App, TFile, normalizePath } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { parseThoughtSections } from "./diary";
import { readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "./machine-sync-store";

export const THOUGHT_MATERIAL_STORE_PATH = ".smart-workspace/review/thought-materials.json";

export const THOUGHT_MATERIAL_SCHEMA_VERSION = 1;

export type ThoughtMaterialStatus = "待甄别" | "留存" | "已立案" | "舍弃";
export type ThoughtMaterialCategory = "情绪" | "观察" | "语录" | "灵感" | "方法" | "其他";

export const THOUGHT_MATERIAL_CATEGORIES: readonly ThoughtMaterialCategory[] = ["情绪", "观察", "语录", "灵感", "方法", "其他"];

type LegacyThoughtMaterialStatus = "酝酿中" | "暂缓" | "不立案";

export interface ThoughtMaterialRecord {
  sourceKey: string;
  status: ThoughtMaterialStatus;
  updatedAt: string;
  proposalPath?: string;
  category?: ThoughtMaterialCategory;
}

export interface ThoughtMaterialStore {
  schemaVersion: 1;
  records: Record<string, ThoughtMaterialRecord>;
}

export interface ThoughtMaterialItem {
  id: string;
  sourceKey: string;
  date: string;
  file: TFile;
  title: string;
  preview: string[];
  body: string;
  sourceHeading: string;
  sourceLink: string;
  status: ThoughtMaterialStatus;
  proposalPath: string;
  category: ThoughtMaterialCategory | "";
  updatedAt: string;
}

const MATERIAL_STATUSES = new Set<ThoughtMaterialStatus>(["待甄别", "留存", "已立案", "舍弃"]);
const LEGACY_MATERIAL_STATUSES = new Set<LegacyThoughtMaterialStatus>(["酝酿中", "暂缓", "不立案"]);
const MATERIAL_CATEGORIES = new Set<ThoughtMaterialCategory>(THOUGHT_MATERIAL_CATEGORIES);

export async function loadThoughtMaterials(
  app: App,
  settings: Pick<SmartHomepageSettings, "diaryFolder" | "thoughtHeadings">
): Promise<ThoughtMaterialItem[]> {
  const store = await loadThoughtMaterialStore(app);
  const prefix = `${normalizePath(settings.diaryFolder).replace(/\/$/, "")}/`;
  const files = app.vault.getMarkdownFiles()
    .filter((file) => file.path.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}$/.test(file.basename))
    .sort((a, b) => b.basename.localeCompare(a.basename));
  const result: ThoughtMaterialItem[] = [];

  for (const file of files) {
    const content = await app.vault.cachedRead(file);
    const thoughts = parseThoughtSections(content, settings.thoughtHeadings);
    thoughts.forEach((thought, index) => {
      const sourceHeading = thought.sourceHeading || thought.title || "思论";
      const occurrence = thoughts.slice(0, index + 1).filter((item) => (item.sourceHeading || item.title || "思论") === sourceHeading).length;
      const sourceKey = thoughtMaterialSourceKey(file.path, sourceHeading, occurrence);
      const record = store.records[sourceKey];
      result.push({
        id: sourceKey,
        sourceKey,
        date: file.basename,
        file,
        title: reviewThoughtTitle(thought.title),
        preview: thought.preview.slice(0, 2),
        body: thoughtBody(thought.content),
        sourceHeading,
        sourceLink: thoughtMaterialSourceLink(file.path, sourceHeading),
        status: record?.status ?? "待甄别",
        proposalPath: record?.proposalPath ?? "",
        category: record?.category ?? "",
        updatedAt: record?.updatedAt ?? ""
      });
    });
  }

  return result.sort((a, b) => statusRank(a.status) - statusRank(b.status) || b.date.localeCompare(a.date) || a.title.localeCompare(b.title, "zh-Hans-CN"));
}

export async function loadThoughtMaterialStore(app: App): Promise<ThoughtMaterialStore> {
  return readSyncedMachineStore(app.vault.adapter, THOUGHT_MATERIAL_STORE_PATH, await readLegacyThoughtMaterials(app));
}
async function readLegacyThoughtMaterials(app: App): Promise<ThoughtMaterialStore> {
  try {
    if (!await app.vault.adapter.exists(THOUGHT_MATERIAL_STORE_PATH)) return emptyStore();
    const raw = JSON.parse(await app.vault.adapter.read(THOUGHT_MATERIAL_STORE_PATH)) as Partial<ThoughtMaterialStore>;
    const records: Record<string, ThoughtMaterialRecord> = {};
    for (const [key, value] of Object.entries(raw.records ?? {})) {
      const candidate = value as Partial<ThoughtMaterialRecord> & { status?: ThoughtMaterialStatus | LegacyThoughtMaterialStatus };
      const status = normalizeMaterialStatus(candidate.status);
      const category = MATERIAL_CATEGORIES.has(candidate.category as ThoughtMaterialCategory) ? candidate.category as ThoughtMaterialCategory : undefined;
      records[key] = {
        sourceKey: key,
        status,
        updatedAt: String(candidate.updatedAt ?? ""),
        ...(candidate.proposalPath ? { proposalPath: String(candidate.proposalPath) } : {}),
        ...(category ? { category } : {})
      };
    }
    return { schemaVersion: THOUGHT_MATERIAL_SCHEMA_VERSION, records };
  } catch {
    return emptyStore();
  }
}

export async function setThoughtMaterialStatus(
  app: App,
  sourceKey: string,
  status: ThoughtMaterialStatus,
  proposalPath = "",
  now = new Date().toISOString()
): Promise<void> {
  const store = await loadThoughtMaterialStore(app);
  const existing = store.records[sourceKey];
  const existingProposalPath = existing?.proposalPath ?? "";
  const resolvedProposalPath = proposalPath ? normalizePath(proposalPath) : existingProposalPath;
  store.records[sourceKey] = {
    sourceKey,
    status,
    updatedAt: now,
    ...(resolvedProposalPath ? { proposalPath: resolvedProposalPath } : {}),
    ...(existing?.category ? { category: existing.category } : {})
  };
  await writeThoughtMaterialStore(app, store);
}

export async function setThoughtMaterialCategory(
  app: App,
  sourceKey: string,
  category: ThoughtMaterialCategory | "",
  now = new Date().toISOString()
): Promise<void> {
  const store = await loadThoughtMaterialStore(app);
  const existing = store.records[sourceKey];
  store.records[sourceKey] = {
    sourceKey,
    status: existing?.status ?? "留存",
    updatedAt: now,
    ...(existing?.proposalPath ? { proposalPath: existing.proposalPath } : {}),
    ...(category ? { category } : {})
  };
  await writeThoughtMaterialStore(app, store);
}

export function thoughtMaterialSourceKey(filePath: string, heading: string, occurrence = 1): string {
  return `${normalizePath(filePath)}#${heading.trim() || "思论"}@${Math.max(1, occurrence)}`;
}

export function thoughtMaterialSourceLink(filePath: string, heading: string): string {
  return `[[${normalizePath(filePath).replace(/\.md$/i, "")}#${heading.trim() || "思论"}]]`;
}

function thoughtBody(lines: readonly string[]): string {
  return lines.filter((line) => !/^#{2,6}\s+/.test(line.trim())).join("\n").trim();
}

function statusRank(status: ThoughtMaterialStatus): number {
  return { "待甄别": 0, "留存": 1, "已立案": 2, "舍弃": 3 }[status];
}

function normalizeMaterialStatus(value: unknown): ThoughtMaterialStatus {
  if (MATERIAL_STATUSES.has(value as ThoughtMaterialStatus)) return value as ThoughtMaterialStatus;
  if (LEGACY_MATERIAL_STATUSES.has(value as LegacyThoughtMaterialStatus)) {
    return value === "不立案" ? "舍弃" : "留存";
  }
  return "待甄别";
}

function reviewThoughtTitle(value: string): string {
  const title = value.trim().replace(/^\s*(?:(?:第\s*)?(?:\d+(?:\.\d+)*|[一二三四五六七八九十百]+)(?:\s*[.．、:：)）-]\s*|\s+))+/, "").trim();
  return title || "未命名思论";
}

function emptyStore(): ThoughtMaterialStore {
  return { schemaVersion: THOUGHT_MATERIAL_SCHEMA_VERSION, records: {} };
}

async function writeThoughtMaterialStore(app: App, store: ThoughtMaterialStore): Promise<void> {
  const folder = THOUGHT_MATERIAL_STORE_PATH.slice(0, THOUGHT_MATERIAL_STORE_PATH.lastIndexOf("/"));
  if (!await app.vault.adapter.exists(folder)) await app.vault.adapter.mkdir(folder);
  if (sharedMachineJournalEnabled(app.vault.adapter)) {
    await writeSyncedMachineStore(app.vault.adapter, THOUGHT_MATERIAL_STORE_PATH, store, () => readLegacyThoughtMaterials(app));
    return;
  }
  const content = JSON.stringify({ schemaVersion: THOUGHT_MATERIAL_SCHEMA_VERSION, records: store.records }, null, 2) + "\n";
  const temp = normalizePath(`${THOUGHT_MATERIAL_STORE_PATH}.tmp`);
  await app.vault.adapter.write(temp, content);
  const adapter = app.vault.adapter as typeof app.vault.adapter & { rename?: (from: string, to: string) => Promise<void> };
  if (adapter.rename) {
    try { await adapter.rename(temp, THOUGHT_MATERIAL_STORE_PATH); return; } catch { /* fall through */ }
  }
  await app.vault.adapter.write(THOUGHT_MATERIAL_STORE_PATH, content);
  await app.vault.adapter.remove(temp);
}
