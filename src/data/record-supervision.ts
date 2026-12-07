import { type App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { addDays, daysBetween, formatDate } from "../utils/date";
import { extractSectionLines } from "../utils/markdown";

export interface RecordSupervisionItem {
  diaryDate: string;
  missingDays: number;
  charCount: number;
  file: TFile | null;
  source: "record-supervision";
}

export function recordSupervisionDates(today = new Date(), count = 7): string[] {
  return Array.from({ length: count }, (_, index) => formatDate(addDays(today, -(index + 1))));
}

export function recordCharacterCount(content: string, headings: string[]): number {
  const plain = extractSectionLines(content, headings)
    .join("\n")
    .replace(/^```.*$/gm, "")
    .replace(/!\[[^\]]*]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
    .replace(/\[\[([^|\]]+)\|?([^\]]*)]]/g, (_match: string, target: string, alias: string) => alias || target)
    .replace(/<!--.*?-->/gs, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[`*_~#>|-]/g, "")
    .replace(/\s/g, "");
  return Array.from(plain).length;
}

export function buildRecordSupervisionItems(
  sources: Array<{ date: string; content: string | null }>,
  headings: string[],
  today = new Date(),
  minimum = 20
): Array<Omit<RecordSupervisionItem, "file">> {
  return sources.flatMap((source) => {
    const count = source.content === null ? 0 : recordCharacterCount(source.content, headings);
    if (count >= minimum) return [];
    const date = new Date(`${source.date}T00:00:00`);
    return [{ diaryDate: source.date, missingDays: daysBetween(date, today), charCount: count, source: "record-supervision" as const }];
  }).sort((a, b) => b.missingDays - a.missingDays);
}

export async function loadRecordSupervisions(app: App, settings: SmartHomepageSettings, today = new Date()): Promise<RecordSupervisionItem[]> {
  const sources: Array<{ date: string; content: string | null; file: TFile | null }> = [];
  for (const date of recordSupervisionDates(today)) {
    const path = `${settings.diaryFolder.replace(/\/$/, "")}/${date}.md`;
    const candidate = app.vault.getAbstractFileByPath(path);
    const file = candidate instanceof TFile ? candidate : null;
    sources.push({ date, file, content: file ? await app.vault.cachedRead(file) : null });
  }
  const missing = buildRecordSupervisionItems(sources, settings.recordHeadings, today);
  return missing.map((item) => ({ ...item, file: sources.find((source) => source.date === item.diaryDate)?.file ?? null }));
}
