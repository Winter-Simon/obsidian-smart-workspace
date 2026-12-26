import { stringifyYaml } from 'obsidian';
import type { ProjectCover } from './project-storage';

export interface ProjectCreateDraft {
  name: string;
  folder: string;
  type: string;
  nature: string;
  parent?: string;
  startDate: string;
  dueDate: string;
  description: string;
  coverChosen?: boolean;
  coverKind: "preset" | "image";
  coverIcon: string;
  coverTone?: ProjectCover["tone"];
  coverPath: string;
}

// A missing tone follows the current workspace accent. Never store the theme's
// resolved color in a project note or replace an explicitly chosen neutral gray.
export function projectIconCover(icon?: string, tone?: ProjectCover['tone']): ProjectCover {
  return { kind: 'preset', icon: icon || 'folder-kanban', ...(tone ? { tone } : {}) };
}

export function validateProjectDateRange(startDate: string, dueDate: string): string | null {
  if (!startDate || !dueDate) return null;
  if (dueDate < startDate) return "计划日期不得早于起始日期。";
  return null;
}

export function projectEditInitialDates(startDate: string | null, dueDate: string | null, today: string): Pick<ProjectCreateDraft, "startDate" | "dueDate"> {
  return {
    startDate: startDate || today,
    dueDate: dueDate || ""
  };
}

export function buildProjectCreateFrontmatter(value: ProjectCreateDraft): Record<string, unknown> {
  const frontmatter: Record<string, unknown> = {
    "项目类型": value.type.trim() || "未分类",
    "状态": "进行中",
  };
  if (value.nature && value.nature !== '普通项目') frontmatter["项目性质"] = value.nature;
  if (value.startDate) frontmatter["起始日期"] = value.startDate;
  if (value.dueDate) frontmatter["计划日期"] = value.dueDate;
  if (value.parent) frontmatter["项目联系"] = `[[${value.parent}]]`;
  return frontmatter;
}

/** The identity and user content are published in a single Markdown write.
 * The historic body heading lets older readers extract an entered description. */
export function projectCreateMarkdown(value: ProjectCreateDraft, id: string): string {
  const metadata: Record<string, unknown> = { 项目ID:id, ...buildProjectCreateFrontmatter(value) };
  if (value.coverKind === 'image' && value.coverPath) {
    metadata['项目封面'] = { kind:'image', path:value.coverPath };
  } else if (value.coverKind === 'preset' && (value.coverChosen ||
    (value.coverIcon && value.coverIcon !== 'folder-kanban') || (value.coverTone && value.coverTone !== 'slate'))) {
    metadata['项目封面'] = projectIconCover(value.coverIcon, value.coverTone);
  }
  const description = value.description?.trim();
  const body = description ? '\n# 项目正文\n\n' + description + '\n' : '';
  return `---\n${stringifyYaml(metadata).trimEnd()}\n---\n${body}`;
}

export function buildProjectUpdateFrontmatter(value: ProjectCreateDraft): Record<string, unknown> {
  return {
    "项目类型": value.type || "未分类",
    "项目性质": value.nature || "未定",
    "起始日期": value.startDate,
    "计划日期": value.dueDate,
    "项目联系": value.parent ? `[[${value.parent}]]` : undefined
  };
}
