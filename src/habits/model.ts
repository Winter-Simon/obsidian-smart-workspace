import { isRecurrenceDueOn, normalizeRecurrenceDraft, type RecurrenceRule } from '../data/recurrence';
import { addDateOnlyDays, parseDateOnly } from '../utils/date';

export type HabitGoal = { kind: 'boolean' } | { kind: 'quantity'; target: number; unit: string };
export type HabitLifecycle = 'active' | 'paused' | 'archived';
export interface HabitRevision {
  from: string;
  rule: RecurrenceRule;
  goal: HabitGoal;
  lifecycle: HabitLifecycle;
}
export interface HabitDefinition {
  habitId: string;
  name: string;
  icon: string;
  revisions: HabitRevision[];
  /** Retained for reading earlier previews only; never grants edit permission. */
  allowBackfill?: boolean;
}
export interface HabitRecord { habitId: string; date: string; value: number; }
export interface HabitSnapshot {
  schemaVersion: 1;
  revision: number;
  definitions: HabitDefinition[];
  records: HabitRecord[];
}
export type HabitCellStatus = 'inactive' | 'not-due' | 'future' | 'pending' | 'missed' | 'partial' | 'completed';
export interface HabitCell { date: string; status: HabitCellStatus; value: number | null; goal: HabitGoal | null; }
export const emptyHabitSnapshot = (): HabitSnapshot => ({ schemaVersion: 1, revision: 0, definitions: [], records: [] });

export function requireHabitDate(value: unknown): string {
  if (typeof value !== 'string' || value !== value.trim() || !parseDateOnly(value)) throw new Error('无效习惯日期');
  return value;
}
function requireText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\r\n]/.test(value)) throw new Error('无效习惯文本');
  return value.trim();
}
export function habitName(value: unknown): string { return requireText(value, 160); }
export function habitIcon(value: unknown): string {
  const icon = requireText(value, 80);
  if (!/^[a-z0-9-]+$/.test(icon)) throw new Error('无效习惯图标');
  return icon;
}
export function normalizeHabitGoal(goal: HabitGoal): HabitGoal {
  if (goal?.kind === 'boolean') return { kind: 'boolean' };
  if (goal?.kind !== 'quantity' || !Number.isFinite(goal.target) || goal.target <= 0) throw new Error('数量目标须为正数');
  return { kind: 'quantity', target: goal.target, unit: requireText(goal.unit, 24) };
}
export function normalizeHabitRule(rule: Partial<RecurrenceRule>, from: string): RecurrenceRule {
  if (!rule || typeof rule !== 'object') throw new Error('缺少习惯周期');
  return { ...normalizeRecurrenceDraft(rule, requireHabitDate(from)), carryover: false };
}
export function habitRevisionOn(habit: HabitDefinition, date: string): HabitRevision | undefined {
  return habit.revisions.filter(item => item.from <= date).at(-1);
}
export function habitRecordValue(goal: HabitGoal, value: number): number {
  if (!Number.isFinite(value) || value < 0 || (goal.kind === 'boolean' && value !== 0 && value !== 1)) throw new Error('无效打卡值');
  return value;
}
export function isHabitComplete(goal: HabitGoal, value: number | null): boolean {
  return value !== null && value >= (goal.kind === 'boolean' ? 1 : goal.target);
}
export function projectHabitCell(habit: HabitDefinition, date: string, today: string, record?: HabitRecord): HabitCell {
  requireHabitDate(date); requireHabitDate(today);
  const revision = habitRevisionOn(habit, date);
  const goal = revision?.goal ?? null;
  const value = record?.value ?? null;
  const cell = (status: HabitCellStatus): HabitCell => ({ date, status, value, goal });
  if (!revision || revision.lifecycle !== 'active') return cell('inactive');
  if (!isRecurrenceDueOn(revision.rule, date)) return cell('not-due');
  if (date > today) return cell('future');
  if (isHabitComplete(revision.goal, value)) return cell('completed');
  if (value !== null && value > 0) return cell('partial');
  return cell(date === today ? 'pending' : 'missed');
}
export function canEditHabitCell(habit: HabitDefinition, date: string, today: string, allowBackfill = false): boolean {
  const cell = projectHabitCell(habit, date, today);
  return !!cell.goal && !["inactive","not-due","future"].includes(cell.status) && (date === today || (date < today && allowBackfill === true));
}
export function validateHabitSnapshot(input: unknown): HabitSnapshot {
  const snapshot = input as HabitSnapshot;
  if (!snapshot || snapshot.schemaVersion !== 1 || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
    !Array.isArray(snapshot.definitions) || !Array.isArray(snapshot.records)) throw new Error('习惯档案格式无效');
  const ids = new Map<string, HabitDefinition>();
  for (const h of snapshot.definitions) {
    if (!h || typeof h.habitId !== 'string' || !h.habitId.trim() || ids.has(h.habitId) || !Array.isArray(h.revisions) || !h.revisions.length) throw new Error('习惯身份或版本无效');
    habitName(h.name); habitIcon(h.icon);
    if (h.allowBackfill !== undefined && typeof h.allowBackfill !== "boolean") throw new Error("习惯补卡设置无效");
    let previous = '';
    for (const rev of h.revisions) {
      const from = requireHabitDate(rev.from);
      if (from <= previous || !['active','paused','archived'].includes(rev.lifecycle)) throw new Error('习惯版本顺序或状态无效');
      const normalized = normalizeHabitRule(rev.rule, from);
      if (rev.rule.carryover !== false || rev.rule.kind !== normalized.kind || rev.rule.interval !== normalized.interval || rev.rule.anchorDate !== normalized.anchorDate ||
        !Array.isArray(rev.rule.weekdays) || JSON.stringify(rev.rule.weekdays) !== JSON.stringify(normalized.weekdays)) throw new Error('习惯周期档案无效');
      normalizeHabitGoal(rev.goal); previous = from;
    }
    ids.set(h.habitId, h);
  }
  const seen = new Set<string>();
  for (const rec of snapshot.records) {
    if (!rec) throw new Error('打卡记录无效');
    const date = requireHabitDate(rec.date), habit = ids.get(rec.habitId), key = JSON.stringify([rec.habitId, date]);
    if (!habit || seen.has(key)) throw new Error('打卡身份缺失或重复');
    const rev = habitRevisionOn(habit, date);
    if (!rev || rev.lifecycle !== 'active' || !isRecurrenceDueOn(rev.rule, date)) throw new Error('打卡不在有效计划日');
    habitRecordValue(rev.goal, rec.value); seen.add(key);
  }
  return structuredClone(snapshot);
}

export function habitStatistics(habit: HabitDefinition, records: readonly HabitRecord[], from: string, today: string) {
  requireHabitDate(from); requireHabitDate(today);
  const values = new Map(records.filter(r => r.habitId === habit.habitId).map(r => [r.date, r]));
  let due = 0, completed = 0, current = 0, best = 0;
  const start = [from, habit.revisions[0].from].sort().at(-1)!;
  for (let day = start; day <= today;) {
    const cell = projectHabitCell(habit, day, today, values.get(day));
    if (cell.status === 'inactive') current = 0;
    else if (cell.status !== 'not-due' && cell.status !== 'future') {
      // An unfinished current day is not yet a missed obligation.
      if (day !== today || cell.status === 'completed') {
        due++;
        if (cell.status === 'completed') { completed++; current++; best = Math.max(best, current); }
        else current = 0;
      }
    }
    if (day === today) break;
    const next = addDateOnlyDays(day, 1);
    if (!next || !parseDateOnly(next) || next <= day) break;
    day = next;
  }
  return { due, completed, current, best, rate: due ? completed / due : null };
}
