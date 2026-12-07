import { propertyText } from "../utils/property-text";
import { appendUnderHeading, findHeadingSection, normalizeHeadingSubject } from "../utils/markdown";

export const DIARY_CORE_PROPERTY_KEYS = ["关键词", "人物", "睡觉时间", "起床时间", "复盘"];
export const DIARY_RELAY_PROPERTY_KEYS = ["睡觉时间", "起床时间", "关键词", "人物"] as const;
export const DIARY_HANDLED_PROPERTY_KEY = "smart-diary-handled";
export type DiaryRelayPropertyKey = typeof DIARY_RELAY_PROPERTY_KEYS[number];
export type DiaryPropertyType = "text" | "list" | "boolean" | "number" | "date" | "time";
const DIARY_LIST_PROPERTY_KEYS = new Set(["关键词", "人物"]);
const DIARY_BOOLEAN_PROPERTY_KEYS = new Set(["复盘"]);
const DIARY_TIME_PROPERTY_KEYS = new Set(["睡觉时间", "起床时间"]);
const DIARY_TECHNICAL_PROPERTY_KEYS = new Set(["position", "cssclasses", "aliases", "tags"]);
const DIARY_RETIRED_PROPERTY_KEYS = new Set(["开销"]);

export async function ensureExistingOrCreate<T>(existing: T | null, create: () => Promise<T>): Promise<T> {
  return existing ?? await create();
}

export function normalizeDiaryTime(value: string): string {
  const raw = value.trim().replace(/：/g, ":").replace(/^(\d{1,2})(\d{2})$/, "$1:$2");
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(raw);
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "";
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function extractFrontmatterFields(content: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return {};
  const fields: Record<string, string> = {};
  match[1].split(/\r?\n/).forEach((line) => {
    const field = /^([^:#][^:]*):\s*(.*)$/.exec(line);
    if (field) fields[field[1].trim()] = field[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  });
  return fields;
}

/** 读取日记 frontmatter 的基础 YAML 类型，供编辑器判断控件类型。 */
export function extractFrontmatterValues(content: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return {};
  const lines = match[1].split(/\r?\n/);
  const values: Record<string, unknown> = {};
  for (let index = 0; index < lines.length; index++) {
    const field = /^([^:#][^:]*):\s*(.*)$/.exec(lines[index]);
    if (!field) continue;
    const key = field[1].trim();
    const inline = field[2].trim();
    if (!inline) {
      const list: string[] = [];
      let cursor = index + 1;
      while (cursor < lines.length) {
        const item = /^\s+-\s+(.*)$/.exec(lines[cursor]);
        if (!item) break;
        list.push(unquote(item[1].trim()));
        cursor++;
      }
      values[key] = list.length ? list : "";
      index = cursor - 1;
      continue;
    }
    if (inline.startsWith("[") && inline.endsWith("]")) {
      values[key] = inline.slice(1, -1).split(",").map((item) => unquote(item.trim())).filter(Boolean);
    } else {
      values[key] = scalarValue(inline);
    }
  }
  return values;
}

export function orderDiaryPropertyKeys(...sources: Record<string, unknown>[]): string[] {
  const keys = new Set<string>();
  sources.forEach((source) => Object.keys(source).forEach((key) => {
    if (key && !isDiaryTechnicalProperty(key) && !isDiaryRetiredProperty(key)) keys.add(key);
  }));
  DIARY_CORE_PROPERTY_KEYS.forEach((key) => keys.add(key));
  return [
    ...DIARY_CORE_PROPERTY_KEYS.filter((key) => keys.has(key)),
    ...Array.from(keys).filter((key) => !DIARY_CORE_PROPERTY_KEYS.includes(key))
  ];
}

export function isDiaryTechnicalProperty(key: string): boolean {
  return DIARY_TECHNICAL_PROPERTY_KEYS.has(key.toLowerCase()) || key.startsWith("smart-");
}

export function isDiaryRetiredProperty(key: string): boolean {
  return DIARY_RETIRED_PROPERTY_KEYS.has(key);
}

export function inferDiaryPropertyType(key: string, value: unknown, fallback?: unknown): DiaryPropertyType {
  const candidate = value === undefined || value === null || value === "" ? fallback : value;
  if (DIARY_TIME_PROPERTY_KEYS.has(key)) return "time";
  if (DIARY_LIST_PROPERTY_KEYS.has(key) || Array.isArray(candidate)) return "list";
  if (DIARY_BOOLEAN_PROPERTY_KEYS.has(key) || typeof candidate === "boolean") return "boolean";
  if (typeof candidate === "number") return "number";
  if (/(?:日期|date)$/i.test(key) && (candidate === "" || candidate === undefined || (typeof candidate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(candidate)))) return "date";
  return "text";
}

export function stringifyDiaryProperty(value: unknown): string {
  if (Array.isArray(value)) return value.map(propertyText).join("、");
  if (value === null || value === undefined) return "";
  return propertyText(value);
}

export function diaryPropertyValue(raw: unknown, original: unknown, type?: DiaryPropertyType): unknown {
  if (type === "list") return Array.isArray(raw) ? raw.map((item) => propertyText(item).trim()).filter(Boolean) : [];
  if (type === "boolean") return Boolean(raw);
  if (type === "number") {
    const number = Number(raw);
    return raw === "" || !Number.isFinite(number) ? null : number;
  }
  if (type === "time") return normalizeDiaryTime(propertyText(raw ?? ""));
  if (type === "date") return normalizeDiaryDate(propertyText(raw ?? ""));
  const value = propertyText(raw ?? "").trim();
  if (typeof original === "boolean") {
    if (value.toLowerCase() === "true" || value === "是") return true;
    if (value.toLowerCase() === "false" || value === "否") return false;
  }
  if (typeof original === "number" && value !== "") {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return raw;
}

export function applyDiaryPropertyPatch(
  frontmatter: Record<string, unknown>,
  values: Record<string, unknown>,
  types: Record<string, DiaryPropertyType>,
  changedKeys: Iterable<string>
): void {
  for (const key of changedKeys) {
    frontmatter[key] = diaryPropertyValue(values[key] ?? "", frontmatter[key], types[key]);
  }
}

export interface DiaryRelayItemStatus {
  key: DiaryRelayPropertyKey;
  complete: boolean;
}

export interface DiaryRelayStatus {
  items: DiaryRelayItemStatus[];
  completed: number;
  total: number;
  nextKey: DiaryRelayPropertyKey | null;
}

export function normalizeDiaryHandled(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(propertyText).filter((item) => item.length > 0);
  const raw = propertyText(value ?? "").trim();
  return raw ? raw.split(/[、,，\s]+/).map((item) => item.trim()).filter(Boolean) : [];
}

export function diaryRelayStatus(frontmatter: Record<string, unknown>): DiaryRelayStatus {
  const handled = new Set(normalizeDiaryHandled(frontmatter[DIARY_HANDLED_PROPERTY_KEY]));
  const items = DIARY_RELAY_PROPERTY_KEYS.map((key) => ({ key, complete: diaryRelayItemComplete(key, frontmatter[key], handled) }));
  return {
    items,
    completed: items.filter((item) => item.complete).length,
    total: items.length,
    nextKey: items.find((item) => !item.complete)?.key ?? null
  };
}

export function diaryRelayItemComplete(key: DiaryRelayPropertyKey, value: unknown, handled: ReadonlySet<string>): boolean {
  if (key === "睡觉时间" || key === "起床时间") return Boolean(normalizeDiaryTime(propertyText(value ?? "")));
  if (Array.isArray(value) && value.map(propertyText).some((item) => item.trim())) return true;
  if (typeof value === "string" && value.trim()) return true;
  return handled.has(key);
}

export function tokenizeDiaryListInput(value: string): string[] {
  return uniqueDiaryListItems(value.split(/\s+/));
}

export function uniqueDiaryListItems(values: Iterable<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    const value = item.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

export function missingRequiredDiaryProperties(_frontmatter: Record<string, unknown>): Array<"睡觉时间" | "起床时间"> {
  // Sleep/wake times remain readable legacy/optional diary metadata, but they are
  // no longer required for closeout, Today diagnostics, or journal completion.
  return [];
}

export interface DiaryPropertyPatchValue {
  sleepTime: string;
  wakeTime: string;
  keywords: string;
  people: string;
}

export function diaryPropertyCommitPatch(frontmatter: Record<string, unknown>, value: DiaryPropertyPatchValue): string | null {
  const sleepRaw = value.sleepTime.trim();
  const wakeRaw = value.wakeTime.trim();
  const sleep = sleepRaw ? normalizeDiaryTime(sleepRaw) : "";
  const wake = wakeRaw ? normalizeDiaryTime(wakeRaw) : "";
  if (sleepRaw && !sleep) return "请输入合法睡觉时间，例如 02:30。";
  if (wakeRaw && !wake) return "请输入合法起床时间，例如 08:30。";
  frontmatter["睡觉时间"] = sleep;
  frontmatter["起床时间"] = wake;
  frontmatter["关键词"] = tokenizeDiaryListInput(value.keywords);
  frontmatter["人物"] = tokenizeDiaryListInput(value.people);
  return null;
}

export function diaryRelayCommitPatch(
  frontmatter: Record<string, unknown>,
  key: DiaryRelayPropertyKey,
  rawValue: string,
  existingList: string[] = []
): string | null {
  if (key === "睡觉时间" || key === "起床时间") {
    const normalized = normalizeDiaryTime(rawValue);
    if (!normalized) return "请输入合法时间，例如 08:30。";
    frontmatter[key] = normalized;
    return null;
  }
  const values = Array.from(new Set([...existingList, ...tokenizeDiaryListInput(rawValue)]));
  frontmatter[key] = values;
  const handled = new Set(normalizeDiaryHandled(frontmatter[DIARY_HANDLED_PROPERTY_KEY]));
  if (values.length === 0) handled.add(key);
  else handled.delete(key);
  frontmatter[DIARY_HANDLED_PROPERTY_KEY] = Array.from(handled);
  return null;
}

export function shiftDiaryTimeByMinutes(value: string, minutes: number): string {
  const normalized = normalizeDiaryTime(value);
  if (!normalized) return "";
  const [hour, minute] = normalized.split(":").map(Number);
  const total = ((hour * 60 + minute + minutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function normalizeDiaryDate(value: string): string {
  const raw = value.trim().replace(/^([0-9]{4})\/?([0-9]{1,2})\/?([0-9]{1,2})$/, "$1-$2-$3");
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return "";
  return `${match[1]}-${String(Number(match[2])).padStart(2, "0")}-${String(Number(match[3])).padStart(2, "0")}`;
}

function scalarValue(value: string): unknown {
  const unquoted = unquote(value);
  if (unquoted.toLowerCase() === "true") return true;
  if (unquoted.toLowerCase() === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(unquoted)) return Number(unquoted);
  return unquoted;
}

function unquote(value: string): string {
  return value.replace(/^(['"])(.*)\1$/, "$2");
}

export function extractDiaryRecord(content: string, headings: string[]): string {
  for (const heading of headings) {
    const section = findHeadingSection(content, normalizeHeadingSubject(heading.replace(/^#{1,6}\s*/, "").trim()));
    if (!section) continue;
    return content.split(/\r?\n/).slice(section.startLine + 1, section.endLine).join("\n").replace(/^\n/, "").replace(/\n$/, "");
  }
  return "";
}

export function replaceDiaryRecord(content: string, headings: string[], fallbackHeading: string, value: string): string {
  for (const heading of headings) {
    const section = findHeadingSection(content, normalizeHeadingSubject(heading.replace(/^#{1,6}\s*/, "").trim()));
    if (!section) continue;
    const lines = content.split(/\r?\n/);
    const replacement = value.length > 0 ? value.split(/\r?\n/) : [""];
    lines.splice(section.startLine + 1, section.endLine - section.startLine - 1, ...replacement);
    return lines.join("\n");
  }
  return appendUnderHeading(content, fallbackHeading, value);
}
