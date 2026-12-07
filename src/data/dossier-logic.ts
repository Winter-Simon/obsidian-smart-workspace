import { headingSubjectEquals, parseSemanticHeading } from "../utils/markdown";

export interface ProjectLogEntry {
  date: string;
  raw: string;
  decision: string;
  suggested: string;
  scheduled: string;
  actual: string;
  rate: string;
  status: string;
}

export interface ProjectTimelineEvent {
  date: string;
  title: string;
  summary: string;
  raw: string;
  kind: "progress" | "review" | "reschedule" | "completion" | "record";
}

/** 将结构化及 legacy 项目日志投影为“发生了什么”的时间线。 */
export function projectLogTimeline(logs: ProjectLogEntry[]): ProjectTimelineEvent[] {
  return logs.map((log) => {
    const raw = log.raw.trim();
    const decision = log.decision || "";
    const text = `${decision} ${raw}`;
    let kind: ProjectTimelineEvent["kind"] = "record";
    let title = "项目记录";
    let summary = raw.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || "原始项目记录";
    if (/今日不推进/.test(text)) { kind = "review"; title = "今日不推进"; summary = decision || "今日不推进"; }
    else if (/重新提请/.test(text)) { kind = "review"; title = "重新提请"; summary = decision || "重新提请今日推进"; }
    else if (/逾期审议|延后截止|新计划日期/.test(text)) { kind = "reschedule"; title = "调整计划"; summary = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 2).join(" · "); }
    else if (/结项|已完成/.test(text)) { kind = "completion"; title = "确认结项"; summary = decision || "项目已结项"; }
    else if (/完成今日审议|编入|建议/.test(text)) { kind = "review"; title = "完成今日推进"; summary = [log.suggested && `建议 ${log.suggested}`, log.scheduled && `编入 ${log.scheduled}`, log.actual && `完成 ${log.actual}`].filter(Boolean).join(" → ") || decision || summary; }
    else if (/执行/.test(text)) { kind = "progress"; title = "执行记录"; summary = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 2).join(" · ") || "记录了一次项目执行"; }
    return { date: log.date, title, summary, raw: log.raw, kind };
  });
}

export function parseProjectLogs(content: string): ProjectLogEntry[] {
  const lines = content.split(/\r?\n/);
  let sectionStart = -1;
  for (let index = 0; index < lines.length; index++) {
    if (headingSubjectEquals(lines[index], "项目日志", 1)) { sectionStart = index; break; }
  }
  if (sectionStart < 0) return [];
  let sectionEnd = lines.length;
  for (let index = sectionStart + 1; index < lines.length; index++) {
    const heading = parseSemanticHeading(lines[index]);
    if (heading && heading.level <= 1) { sectionEnd = index; break; }
  }
  const sectionLines = lines.slice(sectionStart + 1, sectionEnd);
  const headers: Array<{ index: number; date: string }> = [];
  for (let index = 0; index < sectionLines.length; index++) {
    const heading = parseSemanticHeading(sectionLines[index]);
    if (heading && heading.level === 2 && /^\d{4}-\d{2}-\d{2}$/.test(heading.subject)) {
      headers.push({ index, date: heading.subject });
    }
  }
  return headers.map((header, index) => {
    const start = header.index + 1;
    let end = headers[index + 1]?.index ?? sectionLines.length;
    for (let cursor = start; cursor < end; cursor++) {
      const heading = parseSemanticHeading(sectionLines[cursor]);
      if (heading && heading.level <= 2) { end = cursor; break; }
    }
    const raw = sectionLines.slice(start, end).join("\n").trim();
    const value = (label: string) => new RegExp(`(?:^|\\n)\\s*-\\s*${label}[：:]\\s*(.+)$`, "m").exec(raw)?.[1].trim() ?? "";
    const collect = (pattern: RegExp) => Array.from(raw.matchAll(pattern), (item) => item[1].trim()).join(" / ");
    return {
      date: header.date,
      raw,
      decision: value("决策"),
      suggested: collect(/-\s*(?:输入|输出)建议[：:]\s*(.+)$/gm),
      scheduled: collect(/-\s*(?:输入|输出)(?:编入|调整后)[：:]\s*(.+)$/gm),
      actual: collect(/-\s*(?:输入|输出)实际完成[：:]\s*(.+)$/gm),
      rate: collect(/-\s*(?:输入|输出)计划完成率[：:]\s*(.+)$/gm),
      status: value("状态")
    };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

export interface ProjectRecentActivity {
  execution: { date: string; time: string; delta: string } | null;
  log: { date: string; label: string } | null;
}

/**
 * 解析项目最近动态：
 * - execution：同日覆盖的最新「执行」块（时间 / 变化量）
 * - log：最近的「启 / 末 / 逾期审议 / 重新提请」记录（排除「执行」）
 */
export function parseProjectRecentActivity(content: string, now = new Date()): ProjectRecentActivity {
  const lines = content.split(/\r?\n/);
  let sectionStart = -1;
  for (let index = 0; index < lines.length; index++) {
    if (headingSubjectEquals(lines[index], "项目日志", 1)) { sectionStart = index; break; }
  }
  if (sectionStart < 0) return { execution: null, log: null };
  let sectionEnd = lines.length;
  for (let index = sectionStart + 1; index < lines.length; index++) {
    const heading = parseSemanticHeading(lines[index]);
    if (heading && heading.level <= 1) { sectionEnd = index; break; }
  }

  let execution: ProjectRecentActivity["execution"] = null;
  let log: ProjectRecentActivity["log"] = null;
  let currentDate = "";

  for (let index = sectionStart + 1; index < sectionEnd; index++) {
    const heading = parseSemanticHeading(lines[index]);
    if (heading && heading.level === 2 && /^\d{4}-\d{2}-\d{2}$/.test(heading.subject)) {
      currentDate = heading.subject;
      continue;
    }
    if (heading && heading.level <= 2) { currentDate = ""; continue; }
    const trimmed = lines[index].trim();
    const execMatch = /^-\s*执行[：:]\s*$/.exec(trimmed);
    if (execMatch && currentDate) {
      let time = "";
      let metric = "";
      let delta = "";
      for (let cursor = index + 1; cursor < sectionEnd; cursor++) {
        const rawInner = lines[cursor];
        const trimmedInner = rawInner.trim();
        // 子行必须有缩进（执行块的 时间/指标/变化 带两个空格前缀）
        if (/^\s*$/.test(rawInner)) continue;
        if (!/^\s/.test(rawInner)) break; // 无缩进的下一顶层块
        if (/^\s+-\s+(启|末|执行|逾期审议|重新提请)[：:]/.test(trimmedInner)) break; // 下一个顶层块（带缩进的任务式块）
        const inner = trimmedInner.replace(/^-\s+/, "");
        const timeMatch = /^时间[：:]\s*(.+)$/.exec(inner);
        const metricMatch = /^指标[：:]\s*(.+)$/.exec(inner);
        const deltaMatch = /^变化[：:]\s*(.+)$/.exec(inner);
        if (timeMatch) time = timeMatch[1].trim();
        if (metricMatch) metric = metricMatch[1].trim();
        if (deltaMatch) delta = deltaMatch[1].trim();
        if (time && metric && delta) break;
      }
      // 同日覆盖最新执行块：只取最后一个「执行」块
      execution = { date: currentDate, time, delta: `${metric ? metric + " " : ""}${delta}`.trim() };
    }
    const logMatch = /^-\s*(启|末|逾期审议|重新提请)[：:]\s*$/.exec(trimmed);
    if (logMatch && currentDate) {
      // 取最近一条日志（后写覆盖先写，倒序时最后赋值即最晚日期）
      log = { date: currentDate, label: logMatch[1] };
    }
  }

  void now;
  return { execution, log };
}
