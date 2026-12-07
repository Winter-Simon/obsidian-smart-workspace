import { headingSubjectEquals, parseSemanticHeading } from "../utils/markdown";

export type WorkspacePressureStatus = "迟滞" | "稍慢" | "正常" | "稍快" | "超前" | "数据不足";
export type ExecutionStatus = "未开始" | "部分完成" | "完成" | "超额完成";

export interface ExecutionMetricValue {
  current: number;
  total: number;
}

export interface ExecutionSummary {
  status: ExecutionStatus;
  percent: number;
}

export function executionDelta(previousActual: number, nextActual: number): number {
  return nextActual - previousActual;
}

export function deriveExecutionSummary(metrics: ExecutionMetricValue[]): ExecutionSummary {
  const valid = metrics.filter((metric) => Number.isFinite(metric.current) && Number.isFinite(metric.total) && metric.total > 0);
  if (valid.length === 0) return { status: "未开始", percent: 0 };
  const percent = valid.reduce((sum, metric) => sum + Math.min(100, Math.max(0, metric.current / metric.total * 100)), 0) / valid.length;
  const anyStarted = valid.some((metric) => metric.current > 0);
  const allComplete = valid.every((metric) => metric.current >= metric.total);
  const anyExceeded = valid.some((metric) => metric.current > metric.total);
  return {
    status: allComplete ? (anyExceeded ? "超额完成" : "完成") : anyStarted ? "部分完成" : "未开始",
    percent
  };
}

export function calculateDailySuggestion(current: number, target: number, remainingDays: number, integerMetric: boolean): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(target) || remainingDays <= 0 || target <= current) return null;
  const raw = (target - current) / remainingDays;
  const value = integerMetric ? Math.ceil(raw) : Math.max(0.1, Math.round(raw * 10) / 10);
  return value > 0 ? value : null;
}

export function classifyPressure(delta: number | null): WorkspacePressureStatus {
  if (delta === null || !Number.isFinite(delta)) return "数据不足";
  if (delta >= 15) return "超前";
  if (delta >= 5) return "稍快";
  if (delta > -5) return "正常";
  if (delta > -15) return "稍慢";
  return "迟滞";
}

export function upsertProjectLogBlock(content: string, date: string, label: "启" | "末" | "逾期审议" | "重新提请" | "执行", values: string[]): string {
  const lines = content.split(/\r?\n/);
  let logStart = -1;
  for (let index = 0; index < lines.length; index++) {
    if (headingSubjectEquals(lines[index], "项目日志", 1)) { logStart = index; break; }
  }
  if (logStart < 0) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push("", "# 项目日志", "");
    logStart = lines.length - 2;
  }
  let logEnd = lines.length;
  for (let index = logStart + 1; index < lines.length; index++) {
    if (/^#\s+/.test(lines[index])) { logEnd = index; break; }
  }
  let dayStart = -1;
  for (let index = logStart + 1; index < logEnd; index++) {
    if (headingSubjectEquals(lines[index], date, 2)) { dayStart = index; break; }
  }
  if (dayStart < 0) {
    lines.splice(logEnd, 0, `## ${date}`, "");
    dayStart = logEnd;
  }
  let dayEnd = lines.length;
  for (let index = dayStart + 1; index < lines.length; index++) {
    if (/^#{1,2}\s+/.test(lines[index])) { dayEnd = index; break; }
  }
  const marker = new RegExp(`^-\\s+${label}[：:]\\s*$`);
  let blockStart = -1;
  for (let index = dayStart + 1; index < dayEnd; index++) {
    if (marker.test(lines[index].trim())) { blockStart = index; break; }
  }
  const replacement = [`- ${label}：`, ...values.map((value) => `  - ${value}`), ""];
  if (blockStart < 0) {
    lines.splice(dayEnd, 0, ...replacement);
  } else {
    let blockEnd = dayEnd;
    for (let index = blockStart + 1; index < dayEnd; index++) {
      if (/^-\s+[^\s]/.test(lines[index])) { blockEnd = index; break; }
    }
    lines.splice(blockStart, blockEnd - blockStart, ...replacement);
  }
  return lines.join("\n").replace(/\n{4,}/g, "\n\n\n");
}
