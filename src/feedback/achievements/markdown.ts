import type { AchievementConditionType, AchievementDefinition } from "./types";
import { isDateOnly, isHonorAchievement } from "./honor";

const START = /^<!--\s*sws:achievement:([^>]+)\s*-->$/;
const END = "<!-- /sws:achievement -->";
const IMAGE_START = /^<!--\s*sws:achievement-image:(.+?)\s*-->$/;
const IMAGE_END = "<!-- /sws:achievement-image -->";
const PROJECT_DISPLAY_START = /^<!--\s*sws:project-achievement-display:(.+?)\s*-->$/;
const PROJECT_DISPLAY_END = "<!-- /sws:project-achievement-display -->";
const VALID_CONDITIONS = new Set<AchievementConditionType>(["guard-days", "habit-streak", "project-progress", "project-complete", "record-count", "closure-count", "finance-reconcile-streak", "finance-positive-months", "finance-emergency-fund", "focus-session-count", "focus-session-minutes", "focus-streak-days", "focus-week-minutes", "focus-total-minutes"]);

export interface ProjectAchievementDisplayOverride {
  title: string;
  description: string;
  imagePath: string;
}

export function parseCustomAchievements(content: string): AchievementDefinition[] {
  const lines = content.split(/\r?\n/);
  const result: AchievementDefinition[] = [];
  for (let index = 0; index < lines.length; index++) {
    const start = START.exec(lines[index].trim());
    if (!start) continue;
    const end = lines.indexOf(END, index + 1);
    if (end < 0) break;
    const block = lines.slice(index + 1, end);
    const field = (name: string) => block.find((line) => line.startsWith(`- ${name}：`))?.slice(name.length + 3).trim() ?? "";
    const kind = field("类型") === "honor" ? "honor" : "tracked";
    const type = field("条件") as AchievementConditionType;
    const target = Number(field("目标"));
    if (kind === "honor" && isDateOnly(field("达成日期"))) result.push({
      id: start[1].trim(), title: field("名称") || "未命名荣誉", description: field("说明"), category: "custom",
      importance: field("级别") === "landmark" || field("级别") === "major" ? field("级别") as "landmark" | "major" : "minor",
      kind: "honor", achievedAt: field("达成日期"), sourcePath: field("来源路径"), builtIn: false,
      imagePath: field("图片"), archived: parseTruthy(field("归档"))
    });
    else if (kind === "tracked" && VALID_CONDITIONS.has(type) && Number.isFinite(target) && target >= 0) result.push({
      id: start[1].trim(), title: field("名称") || "未命名成就", description: field("说明"), category: "custom",
      importance: field("级别") === "landmark" || field("级别") === "major" ? field("级别") as "landmark" | "major" : "minor",
      kind: "tracked", condition: { type, target, sourceId: field("来源ID"), sourcePath: field("来源路径") }, builtIn: false,
      imagePath: field("图片"),
      archived: parseTruthy(field("归档"))
    });
    index = end;
  }
  return result;
}

export function upsertCustomAchievement(content: string, definition: AchievementDefinition): string {
  const rendered = serializeCustomAchievement(definition);
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => START.exec(line.trim())?.[1].trim() === definition.id);
  if (start >= 0) {
    const end = lines.indexOf(END, start + 1);
    if (end >= 0) { lines.splice(start, end - start + 1, ...rendered.split("\n")); return `${lines.join("\n").trimEnd()}\n`; }
  }
  const base = content.trim() ? content.trimEnd() : "# 成就";
  return `${base}\n\n${rendered}\n`;
}

export function deleteCustomAchievement(content: string, id: string): string {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => START.exec(line.trim())?.[1].trim() === id);
  if (start < 0) return content;
  const end = lines.indexOf(END, start + 1);
  if (end < 0) return content;
  lines.splice(start, end - start + 1);
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

export function archiveCustomAchievement(content: string, id: string): string {
  const existing = parseCustomAchievements(content).find((item) => item.id === id);
  return existing ? upsertCustomAchievement(content, { ...existing, archived: true }) : content;
}

export function serializeCustomAchievement(value: AchievementDefinition): string {
  const semanticFields = isHonorAchievement(value)
    ? [`- 类型：honor`, `- 达成日期：${singleLine(value.achievedAt ?? "")}`, `- 来源路径：${singleLine(value.sourcePath ?? "")}`]
    : [`- 类型：tracked`, `- 条件：${value.condition?.type ?? ""}`, `- 目标：${value.condition?.target ?? 0}`,
      `- 来源ID：${singleLine(value.condition?.sourceId ?? "")}`, `- 来源路径：${singleLine(value.condition?.sourcePath ?? "")}`];
  return [
    `<!-- sws:achievement:${value.id} -->`, `## ${singleLine(value.title)}`,
    `- 名称：${singleLine(value.title)}`, `- 说明：${singleLine(value.description)}`,
    ...semanticFields,
    `- 级别：${value.importance}`, `- 图片：${singleLine(value.imagePath ?? "")}`,
    `- 归档：${value.archived ? "是" : "否"}`, END
  ].join("\n");
}

export function createAchievementId(now = Date.now(), random = Math.random()): string {
  return `achievement-${now.toString(36)}-${random.toString(36).slice(2, 9)}`;
}

function singleLine(value: string): string { return value.replace(/\r?\n/g, " ").trim(); }
function parseTruthy(value: string): boolean { return ["是", "true", "yes", "1", "已归档"].includes(value.trim().toLocaleLowerCase()); }

export function parseAchievementImageOverrides(content: string): Record<string, string> {
  const lines = content.split(/\r?\n/);
  const result: Record<string, string> = {};
  for (let index = 0; index < lines.length; index++) {
    const start = IMAGE_START.exec(lines[index].trim());
    if (!start) continue;
    const end = lines.indexOf(IMAGE_END, index + 1);
    if (end < 0) break;
    const image = lines.slice(index + 1, end).find((line) => line.startsWith("- 图片："))?.slice(5).trim() ?? "";
    if (image) result[start[1].trim()] = image;
    index = end;
  }
  return result;
}

export function upsertAchievementImageOverride(content: string, id: string, imagePath: string): string {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => IMAGE_START.exec(line.trim())?.[1].trim() === id);
  if (start >= 0) {
    const end = lines.indexOf(IMAGE_END, start + 1);
    if (end >= 0) lines.splice(start, end - start + 1);
  }
  if (!imagePath.trim()) return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
  const block = [`<!-- sws:achievement-image:${singleLine(id)} -->`, `- 图片：${singleLine(imagePath)}`, IMAGE_END].join("\n");
  return `${lines.join("\n").trimEnd()}\n\n${block}\n`;
}

export function parseProjectAchievementDisplayOverrides(content: string): Record<string, ProjectAchievementDisplayOverride> {
  const lines = content.split(/\r?\n/);
  const result: Record<string, ProjectAchievementDisplayOverride> = {};
  for (let index = 0; index < lines.length; index++) {
    const start = PROJECT_DISPLAY_START.exec(lines[index].trim());
    if (!start) continue;
    const end = lines.indexOf(PROJECT_DISPLAY_END, index + 1);
    if (end < 0) break;
    const block = lines.slice(index + 1, end);
    const field = (name: string) => block.find((line) => line.startsWith(`- ${name}：`))?.slice(name.length + 3).trim() ?? "";
    result[start[1].trim()] = { title: field("展示名称"), description: field("说明"), imagePath: field("图片") };
    index = end;
  }
  return result;
}

export function upsertProjectAchievementDisplayOverride(
  content: string,
  id: string,
  value: ProjectAchievementDisplayOverride
): string {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => PROJECT_DISPLAY_START.exec(line.trim())?.[1].trim() === id);
  if (start >= 0) {
    const end = lines.indexOf(PROJECT_DISPLAY_END, start + 1);
    if (end >= 0) lines.splice(start, end - start + 1);
  }
  const normalized = { title: singleLine(value.title), description: singleLine(value.description), imagePath: singleLine(value.imagePath) };
  if (!normalized.title && !normalized.description && !normalized.imagePath) {
    return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
  }
  const block = [
    `<!-- sws:project-achievement-display:${singleLine(id)} -->`,
    `- 展示名称：${normalized.title}`,
    `- 说明：${normalized.description}`,
    `- 图片：${normalized.imagePath}`,
    PROJECT_DISPLAY_END
  ].join("\n");
  return `${lines.join("\n").trimEnd()}\n\n${block}\n`;
}
