export type ProjectStatus = "未开始" | "进行中" | "已完成" | "暂停" | "废止" | "未知";

export function normalizeProjectStatus(status: string, completed: unknown): ProjectStatus {
  if (completed === true || String(completed).toLowerCase() === "true") return "已完成";
  const value = status.trim();
  // Older project notes can retain this value in frontmatter.
  if (value === "立项中" || value === "进行中") return "进行中";
  if (value === "" || value === "未开始") return "未开始";
  if (value === "完成" || value === "已完成") return "已完成";
  if (value === "暂停") return "暂停";
  if (value === "废止") return "废止";
  return "未知";
}

export function exactStatusMatch(value: string, expected: ReadonlySet<string>): boolean {
  return expected.has(value.trim());
}
