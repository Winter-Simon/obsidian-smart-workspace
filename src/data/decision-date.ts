import { propertyText } from "../utils/property-text";
export function deriveDecisionDate(frontmatter: Record<string, unknown> | undefined, filename: string, modelDate = ""): string {
  for (const key of ["决议日期", "日期", "形成日期", "发布日期"]) {
    const date = normalizeDecisionDate(frontmatter?.[key]);
    if (date) return date;
  }
  const fromModel = normalizeDecisionDate(modelDate);
  if (fromModel) return fromModel;
  return /^(\d{4}-\d{2}-\d{2})(?:\D|$)/.exec(filename)?.[1] ?? "";
}

function normalizeDecisionDate(value: unknown): string {
  const raw = value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
    : propertyText(value ?? "").trim().replace(/^['"]|['"]$/g, "").slice(0, 10).replace(/\//g, "-");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "";
  const [year, month, day] = raw.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day ? raw : "";
}
