import { validDate, validId } from './model';

export interface TimeBlock {
  todoId: string;
  /** Local wall-clock minute within the Todo scheduledDate, 0..1439. */
  startMinute: number;
  /** Exclusive local wall-clock end, startMinute < endMinute <= 1440. */
  endMinute: number;
  /** IANA zone captured when the block is created; never inferred again on read. */
  timeZone: string;
  updatedAt: string;
}
export interface TimeBlockInterval {
  startAt: number;
  endAt: number;
  durationMinutes: number;
  startOffsetMinutes: number;
  endOffsetMinutes: number;
}
export interface TimeBlockPlacement { date: string; block: TimeBlock; }
export interface TimeBlockConflict {
  todoIds: [string, string];
  dates: [string, string];
  overlapStartAt: number;
  overlapEndAt: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatterCache.get(timeZone);
  if (!value) {
    try {
      value = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    } catch { throw new Error('Invalid IANA time zone'); }
    formatterCache.set(timeZone, value);
    if (formatterCache.size > 64) formatterCache.delete(formatterCache.keys().next().value!);
  }
  return value;
}
function localParts(at: number, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = formatter(timeZone).formatToParts(new Date(at));
  const get = (type: string): number => {
    const value = parts.find(part => part.type === type)?.value;
    if (!value || !/^\d+$/.test(value)) throw new Error('Unable to resolve local time zone parts');
    return Number(value);
  };
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}
function nextDate(date: string): string {
  const next = new Date(Date.parse(date + 'T00:00:00.000Z') + 86_400_000);
  return next.toISOString().slice(0, 10);
}
function resolveLocalMinute(date: string, minute: number, timeZone: string): { at: number; offsetMinutes: number } {
  validDate(date);
  if (!Number.isInteger(minute) || minute < 0 || minute > 1440) throw new Error('Invalid TimeBlock minute');
  formatter(timeZone); // Validate the IANA identifier before doing any arithmetic.
  const targetDate = minute === 1440 ? nextDate(date) : date;
  const wallMinute = minute === 1440 ? 0 : minute;
  const [year, month, day] = targetDate.split('-').map(Number);
  const hour = Math.floor(wallMinute / 60), localMinute = wallMinute % 60;
  const naive = Date.UTC(year, month - 1, day, hour, localMinute);
  const offsets = new Set<number>();
  // Sample both sides of nearby transitions; this finds both offsets in a fold.
  for (const hours of [-36, -24, -12, -6, -3, -1, 0, 1, 3, 6, 12, 24, 36]) {
    const sample = naive + hours * 3_600_000;
    const parts = localParts(sample, timeZone);
    const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    offsets.add(Math.round((localAsUtc - sample) / 60_000));
  }
  const candidates = [...offsets].map(offsetMinutes => ({
    at: naive - offsetMinutes * 60_000,
    offsetMinutes
  })).filter(candidate => {
    const parts = localParts(candidate.at, timeZone);
    return parts.year === year && parts.month === month && parts.day === day &&
      parts.hour === hour && parts.minute === localMinute;
  }).sort((a, b) => a.at - b.at);
  if (!candidates.length) throw new Error('TimeBlock local time does not exist because of a DST gap');
  // A repeated wall time deterministically selects the earlier instant/offset.
  return candidates[0];
}

export function validateTimeBlock(block: TimeBlock): void {
  if (!block || typeof block !== 'object') throw new Error('Invalid TimeBlock');
  validId(block.todoId);
  if (!Number.isInteger(block.startMinute) || block.startMinute < 0 || block.startMinute > 1439 ||
      !Number.isInteger(block.endMinute) || block.endMinute <= block.startMinute || block.endMinute > 1440)
    throw new Error('Invalid TimeBlock minute range');
  formatter(block.timeZone);
  if (typeof block.updatedAt !== 'string' || !Number.isFinite(Date.parse(block.updatedAt)) ||
      new Date(block.updatedAt).toISOString() !== block.updatedAt) throw new Error('Invalid TimeBlock updatedAt');
}
export function resolveTimeBlockInterval(date: string, block: TimeBlock): TimeBlockInterval {
  validateTimeBlock(block);
  validDate(date);
  const start = resolveLocalMinute(date, block.startMinute, block.timeZone);
  const end = resolveLocalMinute(date, block.endMinute, block.timeZone);
  if (end.at <= start.at) throw new Error('TimeBlock end must follow its start in the selected time zone');
  return {
    startAt: start.at, endAt: end.at,
    durationMinutes: (end.at - start.at) / 60_000,
    startOffsetMinutes: start.offsetMinutes, endOffsetMinutes: end.offsetMinutes
  };
}
export function findTimeBlockConflicts(placements: readonly TimeBlockPlacement[]): TimeBlockConflict[] {
  const intervals = placements.map(({ date, block }) => ({
    date, todoId: block.todoId, ...resolveTimeBlockInterval(date, block)
  })).sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt || a.todoId.localeCompare(b.todoId));
  const conflicts: TimeBlockConflict[] = [];
  for (let i = 0; i < intervals.length; i++) {
    const left = intervals[i];
    for (let j = i + 1; j < intervals.length && intervals[j].startAt < left.endAt; j++) {
      const right = intervals[j];
      if (left.todoId === right.todoId || right.endAt <= left.startAt) continue;
      conflicts.push({
        todoIds: [left.todoId, right.todoId],
        dates: [left.date, right.date],
        overlapStartAt: Math.max(left.startAt, right.startAt),
        overlapEndAt: Math.min(left.endAt, right.endAt)
      });
    }
  }
  return conflicts;
}
