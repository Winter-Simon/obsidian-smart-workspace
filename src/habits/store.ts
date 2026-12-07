import { addDateOnlyDays } from '../utils/date';
import type { RecurrenceRule } from '../data/recurrence';
import { emptyHabitSnapshot, validateHabitSnapshot, requireHabitDate, habitName, habitIcon, normalizeHabitGoal, normalizeHabitRule, habitRevisionOn, habitRecordValue, projectHabitCell, canEditHabitCell,
  type HabitDefinition, type HabitGoal, type HabitLifecycle, type HabitSnapshot } from './model';

/** The host must atomically compare and persist the expected snapshot revision.
 * No legacy diary or Todo writer is permitted behind this port. */
export interface HabitPersistence {
  read(): Promise<unknown | null>;
  compareAndWrite(expectedRevision: number, next: HabitSnapshot): Promise<void>;
}
export interface HabitDraft {
  name: string; icon: string; start: string; goal: HabitGoal; rule: Partial<RecurrenceRule>;
}
export class HabitStore {
  private tail: Promise<unknown> = Promise.resolve();
  private sealed = false;
  constructor(private readonly persistence: HabitPersistence, private readonly today: () => string,
    private readonly newId: () => string = () => crypto.randomUUID(),
    private readonly allowBackfill: () => boolean = () => false) {}
  async read(): Promise<HabitSnapshot> {
    const raw = await this.persistence.read();
    return raw === null ? emptyHabitSnapshot() : validateHabitSnapshot(raw);
  }
  private transact<T>(edit: (snapshot: HabitSnapshot, today: string) => T): Promise<T> {
    if (this.sealed) return Promise.reject(new Error('习惯存储已关闭'));
    const operation = this.tail.then(async () => {
      const base = await this.read();
      const next = structuredClone(base);
      const result = edit(next, requireHabitDate(this.today()));
      next.revision++;
      const checked = validateHabitSnapshot(next);
      await this.persistence.compareAndWrite(base.revision, checked);
      return result;
    });
    this.tail = operation.catch(() => undefined);
    return operation;
  }
  create(draft: HabitDraft): Promise<string> {
    return this.transact((data, today) => {
      const start = requireHabitDate(draft.start);
      if (start < today) throw new Error('新习惯不能回溯生效');
      const habitId = this.newId();
      if (!habitId || data.definitions.some(h => h.habitId === habitId)) throw new Error('习惯身份冲突');
      data.definitions.push({ habitId, name: habitName(draft.name), icon: habitIcon(draft.icon),
        revisions: [{ from: start, goal: normalizeHabitGoal(draft.goal), rule: normalizeHabitRule(draft.rule, start), lifecycle: 'active' }] });
      return habitId;
    });
  }
  rename(id: string, name: string, icon: string): Promise<void> {
    return this.transact(data => { const habit = this.find(data, id); habit.name = habitName(name); habit.icon = habitIcon(icon); });
  }
  edit(id: string, draft: Omit<HabitDraft, 'start'>): Promise<void> {
    return this.transact((data, today) => {
      const habit = this.find(data, id);
      habit.name = habitName(draft.name); habit.icon = habitIcon(draft.icon);
      const from = this.nextRevisionDate(data, habit, today);
      const prior = habitRevisionOn(habit, from) ?? habit.revisions[0];
      const goal = normalizeHabitGoal(draft.goal), rule = normalizeHabitRule(draft.rule, from);
      if (JSON.stringify(goal) === JSON.stringify(prior.goal) && JSON.stringify(rule) === JSON.stringify(prior.rule)) return;
      this.replaceRevision(habit, { from, goal, rule, lifecycle: prior.lifecycle });
    });
  }
  sealAndDrain(): Promise<unknown> {
    this.sealed = true;
    return this.tail;
  }
  revise(id: string, goal: HabitGoal, rule: Partial<RecurrenceRule>): Promise<void> {
    return this.transact((data, today) => {
      const habit = this.find(data, id);
      const from = this.nextRevisionDate(data, habit, today);
      const prior = habitRevisionOn(habit, from) ?? habit.revisions[0];
      this.replaceRevision(habit, { from, goal: normalizeHabitGoal(goal), rule: normalizeHabitRule(rule, from), lifecycle: prior.lifecycle });
    });
  }
  setLifecycle(id: string, lifecycle: HabitLifecycle): Promise<void> {
    return this.transact((data, today) => {
      const habit = this.find(data, id);
      const from = this.nextRevisionDate(data, habit, today);
      const prior = habitRevisionOn(habit, from) ?? habit.revisions[0];
      this.replaceRevision(habit, { ...prior, from, lifecycle });
    });
  }
  setValue(id: string, date: string, value: number | null): Promise<void> {
    return this.transact((data, today) => {
      const habit = this.find(data, id);
      const cell = projectHabitCell(habit, date, today);
      const backfill = this.allowBackfill() === true;
      if (!cell.goal || !canEditHabitCell(habit,date,today,backfill)) throw new Error(date < today && !backfill ? '历史打卡已锁定，请在系统设置中开启自由打卡' : '该日不可打卡');
      const index = data.records.findIndex(r => r.habitId === id && r.date === date);
      if (value === null) { if (index >= 0) data.records.splice(index, 1); return; }
      const record = { habitId: id, date, value: habitRecordValue(cell.goal, value) };
      if (index < 0) data.records.push(record); else data.records[index] = record;
    });
  }
  private find(data: HabitSnapshot, id: string): HabitDefinition {
    const habit = data.definitions.find(h => h.habitId === id);
    if (!habit) throw new Error('习惯不存在');
    return habit;
  }
  private nextRevisionDate(data: HabitSnapshot, habit: HabitDefinition, today: string): string {
    // Never reinterpret an already recorded day. Explicit edits apply next day in that case.
    const from = data.records.some(r => r.habitId === habit.habitId && r.date === today)
      ? requireHabitDate(addDateOnlyDays(today, 1)) : today;
    return from < habit.revisions[0].from ? habit.revisions[0].from : from;
  }
  private replaceRevision(habit: HabitDefinition, revision: HabitDefinition['revisions'][number]): void {
    habit.revisions = [...habit.revisions.filter(r => r.from < revision.from), revision];
  }
}
