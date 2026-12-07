export type ProjectStatus = "立项中" | "未开始" | "进行中" | "已完成" | "暂停" | "废止" | "未知";

export function normalizeProjectStatus(status: string, completed: unknown): ProjectStatus {
  if (completed === true || String(completed).toLowerCase() === "true") return "已完成";
  const value = status.trim();
  if (value === "立项中") return "立项中";
  if (value === "" || value === "未开始") return "未开始";
  if (value === "进行中") return "进行中";
  if (value === "完成" || value === "已完成") return "已完成";
  if (value === "暂停") return "暂停";
  if (value === "废止") return "废止";
  return "未知";
}

export function exactStatusMatch(value: string, expected: ReadonlySet<string>): boolean {
  return expected.has(value.trim());
}
