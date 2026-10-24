export interface ProjectCreateDraft {
  name: string;
  folder: string;
  type: string;
  nature: string;
  parent?: string;
  startDate: string;
  dueDate: string;
  description: string;
  coverKind: "preset" | "image";
  coverIcon: string;
  coverTone: "slate" | "violet" | "indigo" | "blue" | "sky" | "cyan" | "green" | "mint" | "yellow" | "amber" | "orange" | "red" | "rose" | "pink" | "brown";
  coverPath: string;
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
    "项目类型": value.type || "未分类",
    "项目性质": value.nature || "普通项目",
    "起始日期": value.startDate,
    "计划日期": value.dueDate,
    "完成情况": false,
    "状态": "立项中"
  };

  if (value.parent) frontmatter["项目联系"] = `[[${value.parent}]]`;

  return frontmatter;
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
