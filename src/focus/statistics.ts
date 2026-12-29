import { focusTimeSegments } from "./history-time";
import type { FocusSession } from "./types";
import { addDateOnlyDays, formatDate, startOfDateOnlyWeek } from "../utils/date";

export interface FocusPeriodSummary {
  effectiveSeconds: number;
  pomodoroRounds: number;
  sessionCount: number;
  longestContinuousSeconds: number;
}

export interface FocusDaySummary {
  date: string;
  effectiveSeconds: number;
}

export interface FocusSourceSummary {
  key: string;
  label: string;
  kind: "project" | "todo" | "weekly-focus" | "free";
  effectiveSeconds: number;
}

export type FocusSourceIdentity = Omit<FocusSourceSummary, "effectiveSeconds">;

export interface FocusMainlineIdentity {
  projectId?: string;
  todoId?: string;
}

export interface FocusDeepWorkSummary {
  deep60Count: number;
  deep90Count: number;
  mainlineEffectiveSeconds: number;
  mainlineShare: number | null;
  themeSwitchCount: number;
  longestSameThemeSeconds: number;
  longestSameThemeLabel: string | null;
}

export interface FocusStatisticsSummary {
  today: FocusPeriodSummary;
  week: FocusPeriodSummary;
  deepWork: FocusDeepWorkSummary;
  last7Days: FocusDaySummary[];
  weekSources: FocusSourceSummary[];
}

interface FocusPiece {
  session: FocusSession;
  date: string;
  start: number;
  end: number;
  seconds: number;
}

export function buildFocusStatisticsSummary(
  sessions: readonly FocusSession[],
  today = formatDate(new Date()),
  mainline: FocusMainlineIdentity | null = null
): FocusStatisticsSummary {
  const seen = new Set<string>();
  const completed = sessions.filter((session) => session.status === "completed" && !seen.has(session.id) && Boolean(seen.add(session.id)));
  const pieces = completed.flatMap(focusPieces);
  const weekStart = startOfDateOnlyWeek(today) ?? today;
  const last7Dates = Array.from({ length: 7 }, (_, index) => addDateOnlyDays(today, index - 6) ?? today);
  return {
    today: summarizePeriod(completed, pieces, today, today),
    week: summarizePeriod(completed, pieces, weekStart, today),
    deepWork: summarizeDeepWork(completed, today, mainline),
    last7Days: last7Dates.map((date) => ({
      date,
      effectiveSeconds: pieces.filter((piece) => piece.date === date).reduce((sum, piece) => sum + piece.seconds, 0)
    })),
    weekSources: summarizeSources(pieces.filter((piece) => piece.date >= weekStart && piece.date <= today))
  };
}

export function focusEffectiveSecondsForDate(session: FocusSession, date: string): number {
  if (session.status !== "completed") return 0;
  return focusPieces(session)
    .filter((piece) => piece.date === date)
    .reduce((sum, piece) => sum + piece.seconds, 0);
}

export interface FocusRangeRecord {
  session: FocusSession;
  sourceKey: string;
  seconds: number;
  secondsByDate: ReadonlyMap<string, number>;
}

/** Same local-midnight/pause segmentation used by the native Focus summary. */
export function buildFocusRangeSummary(sessions: readonly FocusSession[], start: string, end: string, includeRecords = false) {
  const { confirmed, pieces, days, records } = collectFocusDays(sessions, start, end, includeRecords);
  return { ...summarizePeriod(confirmed, pieces, start, end), sources: summarizeSources(pieces), days, records };
}

export function buildFocusDailySummary(sessions: readonly FocusSession[], start: string, end: string) {
  const { days, records } = collectFocusDays(sessions, start, end, true);
  return { days, records };
}

function collectFocusDays(sessions: readonly FocusSession[], start: string, end: string, includeRecords: boolean) {
  const seen = new Set<string>();
  const confirmed = sessions.filter(session => session.status === 'completed' && !seen.has(session.id) && Boolean(seen.add(session.id)));
  const pieces = confirmed.flatMap(focusPieces).filter(piece => piece.date >= start && piece.date <= end);
  const days = new Map<string, number>();
  const records = new Map<string, FocusRangeRecord & { secondsByDate: Map<string, number> }>();
  for (const { session, date, seconds } of pieces) {
    days.set(date, (days.get(date) ?? 0) + seconds);
    if (!includeRecords) continue;
    let record = records.get(session.id);
    if (!record) {
      record = { session, sourceKey: focusSourceIdentity(session).key, seconds: 0, secondsByDate: new Map() };
      records.set(session.id, record);
    }
    record.seconds += seconds;
    record.secondsByDate.set(date, (record.secondsByDate.get(date) ?? 0) + seconds);
  }
  const ordered: FocusRangeRecord[] = [...records.values()].sort((a, b) => b.session.startedAt - a.session.startedAt || a.session.id.localeCompare(b.session.id));
  return { confirmed, pieces, days, records: ordered };
}

function summarizeDeepWork(
  sessions: readonly FocusSession[],
  date: string,
  mainline: FocusMainlineIdentity | null
): FocusDeepWorkSummary {
  const todaySessions = sessions
    .map((session) => ({ session, seconds: focusEffectiveSecondsForDate(session, date), theme: focusThemeIdentity(session) }))
    .filter((item) => item.seconds > 0)
    .sort((left, right) => left.session.startedAt - right.session.startedAt || left.session.id.localeCompare(right.session.id));
  const totalSeconds = todaySessions.reduce((sum, item) => sum + item.seconds, 0);
  const mainlineEffectiveSeconds = mainline
    ? todaySessions.filter((item) => focusMatchesMainline(item.session, mainline)).reduce((sum, item) => sum + item.seconds, 0)
    : 0;
  let themeSwitchCount = 0;
  let longestSameThemeSeconds = 0;
  let longestSameThemeLabel: string | null = null;
  let currentKey = "";
  let currentLabel = "";
  let currentSeconds = 0;
  todaySessions.forEach((item, index) => {
    if (index > 0 && item.theme.key !== todaySessions[index - 1].theme.key) themeSwitchCount += 1;
    if (item.theme.key === currentKey) currentSeconds += item.seconds;
    else {
      currentKey = item.theme.key;
      currentLabel = item.theme.label;
      currentSeconds = item.seconds;
    }
    if (currentSeconds > longestSameThemeSeconds) {
      longestSameThemeSeconds = currentSeconds;
      longestSameThemeLabel = currentLabel;
    }
  });
  return {
    deep60Count: todaySessions.filter((item) => item.seconds >= 60 * 60).length,
    deep90Count: todaySessions.filter((item) => item.seconds >= 90 * 60).length,
    mainlineEffectiveSeconds,
    mainlineShare: mainline && totalSeconds > 0 ? mainlineEffectiveSeconds / totalSeconds : null,
    themeSwitchCount,
    longestSameThemeSeconds,
    longestSameThemeLabel
  };
}

function focusMatchesMainline(session: FocusSession, mainline: FocusMainlineIdentity): boolean {
  if (mainline.projectId && session.source.projectId === mainline.projectId) return true;
  return Boolean(mainline.todoId && session.source.todoId === mainline.todoId);
}

function focusThemeIdentity(session: FocusSession): { key: string; label: string } {
  const source = focusSourceIdentity(session);
  if (source.kind !== "free") return { key: source.key, label: source.label };
  const subject = session.subject.trim() || "自由专注";
  return { key: `free:${subject.toLocaleLowerCase()}`, label: subject };
}

function summarizePeriod(
  sessions: readonly FocusSession[],
  pieces: readonly FocusPiece[],
  startDate: string,
  endDate: string
): FocusPeriodSummary {
  const selectedPieces = pieces.filter((piece) => piece.date >= startDate && piece.date <= endDate);
  const sessionIds = new Set(selectedPieces.map((piece) => piece.session.id));
  const pomodoroRounds = sessions.reduce((sum, session) => {
    if (session.plan?.mode !== "pomodoro") return sum;
    return sum + session.segments.filter((segment) =>
      segment.kind === "focus"
      && formatDate(new Date(segment.endedAt)) >= startDate
      && formatDate(new Date(segment.endedAt)) <= endDate
    ).length;
  }, 0);
  return {
    effectiveSeconds: selectedPieces.reduce((sum, piece) => sum + piece.seconds, 0),
    pomodoroRounds,
    sessionCount: sessionIds.size,
    longestContinuousSeconds: selectedPieces.reduce((max, piece) => Math.max(max, piece.seconds), 0)
  };
}

function focusPieces(session: FocusSession): FocusPiece[] {
  const pieces: FocusPiece[] = [];
  focusTimeSegments(session).filter((segment) => segment.kind === "focus").forEach((segment) => {
    let cursor = segment.startedAt;
    const pauses = [...segment.pauses].sort((left, right) => left.start - right.start);
    const intervals: Array<[number, number]> = [];
    pauses.forEach((pause) => {
      const pauseStart = Math.max(segment.startedAt, Math.min(segment.endedAt, pause.start));
      const pauseEnd = Math.max(pauseStart, Math.min(segment.endedAt, pause.end));
      if (pauseStart > cursor) intervals.push([cursor, pauseStart]);
      cursor = Math.max(cursor, pauseEnd);
    });
    if (cursor < segment.endedAt) intervals.push([cursor, segment.endedAt]);
    intervals.forEach(([start, end]) => splitByLocalMidnight(start, end).forEach((piece) => pieces.push({ session, ...piece })));
  });
  return pieces;
}

function splitByLocalMidnight(start: number, end: number): Array<Omit<FocusPiece, "session">> {
  const result: Array<Omit<FocusPiece, "session">> = [];
  let cursor = start;
  while (cursor < end) {
    const current = new Date(cursor);
    const nextMidnight = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1).getTime();
    const limit = Math.min(end, nextMidnight);
    result.push({
      date: formatDate(current),
      start: cursor,
      end: limit,
      seconds: Math.max(0, (limit - cursor) / 1000)
    });
    cursor = limit;
  }
  return result;
}

function summarizeSources(pieces: readonly FocusPiece[]): FocusSourceSummary[] {
  const map = new Map<string, FocusSourceSummary>();
  pieces.forEach((piece) => {
    const source = focusSourceIdentity(piece.session);
    const current = map.get(source.key) ?? { ...source, effectiveSeconds: 0 };
    current.effectiveSeconds += piece.seconds;
    map.set(source.key, current);
  });
  return [...map.values()].sort((left, right) => right.effectiveSeconds - left.effectiveSeconds || left.label.localeCompare(right.label));
}

export function focusSourceIdentity(session: FocusSession): FocusSourceIdentity {
  const source = session.source;
  if (source.projectId) {
    return {
      key: `project:${source.projectId}`,
      label: source.projectNameSnapshot?.trim() || session.subject,
      kind: "project"
    };
  }
  if (source.kind === "todo") {
    const label = source.todoTitleSnapshot?.trim() || session.subject;
    return { key: `todo:${source.todoId || source.todoPath || label}`, label, kind: "todo" };
  }
  if (source.kind === "weekly-focus") {
    const label = source.projectNameSnapshot?.trim() || session.subject || "本周承诺";
    return { key: `weekly:${source.weekStart || ""}:${label}`, label, kind: "weekly-focus" };
  }
  if (source.kind === "project") {
    const label = source.projectNameSnapshot?.trim() || session.subject;
    return { key: `project-label:${label}`, label, kind: "project" };
  }
  return { key: "free", label: "自由专注", kind: "free" };
}
