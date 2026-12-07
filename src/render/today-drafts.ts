import type SmartHomepagePlugin from "../main";
import type { TodayTodo } from "../data/todo-types";

export type TodayDraftField = "title" | "description";
type Entry = { todo: TodayTodo; field: TodayDraftField; value: string; base: string; revision: number; error: boolean };
export type DraftSnapshot = { value: string; error: boolean };

/** UI-only, per-plugin drafts. V1 DailySidecar remains the sole task fact owner. */
export class TodayDraftCoordinator {
  private readonly drafts = new Map<string, Map<TodayDraftField, Entry>>();
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly composing = new Set<string>();
  private readonly ownerQueue = new Map<string, Promise<void>>();
  private readonly writer: (todo: TodayTodo, field: TodayDraftField, value: string) => Promise<void>;
  constructor(writer: (todo: TodayTodo, field: TodayDraftField, value: string) => Promise<void>) {
    this.writer = writer;
  }

  key(todo: TodayTodo): string {
    return todo.stableId ? `${todo.file.path}|${todo.stableId}` : "";
  }
  snapshot(todo: TodayTodo, field: TodayDraftField, baseline: string): DraftSnapshot {
    const key = this.key(todo);
    const found = this.drafts.get(key)?.get(field);
    if (found && found.value === baseline && !this.inFlight.has(`${key}|${field}`)) {
      this.drop(key, field);
      return { value: baseline, error: false };
    }
    return found ? { value: found.value, error: found.error } : { value: baseline, error: false };
  }
  stage(todo: TodayTodo, field: TodayDraftField, value: string, baseline: string): void {
    const key = this.key(todo);
    if (!key) return;
    let fields = this.drafts.get(key);
    if (!fields) { fields = new Map(); this.drafts.set(key, fields); }
    const previous = fields.get(field);
    if (!previous && value === baseline) return;
    if (previous?.value === value) return;
    fields.set(field, {
      todo, field, value, base: previous?.base ?? baseline, revision: (previous?.revision ?? 0) + 1, error: false
    });
  }
  setComposing(todo: TodayTodo, field: TodayDraftField, active: boolean): void {
    const key = `${this.key(todo)}|${field}`;
    if (active) this.composing.add(key); else this.composing.delete(key);
  }
  private drop(key: string, field: TodayDraftField): void {
    const fields = this.drafts.get(key);
    fields?.delete(field);
    if (!fields?.size) this.drafts.delete(key);
  }
  save(todo: TodayTodo, field: TodayDraftField): Promise<void> {
    return this.saveKey(this.key(todo), field);
  }
  private saveKey(key: string, field: TodayDraftField): Promise<void> {
    const name = `${key}|${field}`;
    const existing = this.inFlight.get(name);
    if (existing) return existing;
    if (this.composing.has(name) || !this.drafts.get(key)?.has(field)) return Promise.resolve();
    const previous = this.ownerQueue.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(async () => {
      while (true) {
        const entry = this.drafts.get(key)?.get(field);
        if (!entry) return;
        if (entry.value === entry.base) { this.drop(key, field); return; }
        const revision = entry.revision;
        const value = entry.value;
        try {
          await this.writer(entry.todo, field, value);
        } catch (error) {
          if (this.drafts.get(key)?.get(field) === entry) entry.error = true;
          throw error;
        }
        if (this.drafts.get(key)?.get(field) !== entry) continue;
        entry.base = value;
        entry.error = false;
        if (entry.revision === revision) { this.drop(key, field); return; }
      }
    });
    this.inFlight.set(name, run);
    this.ownerQueue.set(key, run);
    void run.finally(() => {
      if (this.inFlight.get(name) === run) this.inFlight.delete(name);
      if (this.ownerQueue.get(key) === run) this.ownerQueue.delete(key);
    }).catch(() => undefined);
    return run;
  }
  /** Call synchronously before detaching Inspector nodes; saving remains async. */
  flushKey(key: string): Promise<void> {
    const fields = this.drafts.get(key);
    if (!fields) return Promise.resolve();
    return Promise.all([...fields.keys()].filter(field => !fields.get(field)?.error && !this.composing.has(`${key}|${field}`)).map(field => this.saveKey(key, field))).then(() => undefined);
  }
  discard(todo: TodayTodo, field: TodayDraftField): void {
    const key = this.key(todo);
    // Don't erase an in-flight entry; completion must still reconcile its revision.
    if (!this.inFlight.has(`${key}|${field}`)) this.drop(key, field);
    else {
      const entry = this.drafts.get(key)?.get(field);
      if (entry) { entry.value = entry.base; entry.revision++; entry.error = false; }
    }
  }
}

const coordinators = new WeakMap<SmartHomepagePlugin, TodayDraftCoordinator>();
export function todayDraftsFor(plugin: SmartHomepagePlugin): TodayDraftCoordinator {
  let coordinator = coordinators.get(plugin);
  if (!coordinator) {
    coordinator = new TodayDraftCoordinator(async (todo, field, value) => {
      await plugin.updateTodayTaskFields(todo, { [field]: value }, { skipTodaySurfaceRefresh: true });
      // Update the same in-memory projection after verified owner commit, no full rerender.
      if (field === "title") todo.text = value.trim();
      else todo.description = value.trim();
      const view = plugin.app.workspace.getLeavesOfType("smart-workspace-view")[0]?.view;
      const currentRow = view?.containerEl.querySelector<HTMLElement>(
        `.sws-r1-today-card[data-task-id="${todo.stableId}"]`);
      if (field === "title" && currentRow) {
        currentRow.querySelector<HTMLElement>(".sws-r1-card-title")?.setText(todo.text);
        const body = currentRow.querySelector<HTMLButtonElement>(".sws-r1-task-select");
        if (body) { body.title = todo.text; body.setAttr("aria-label", `查看任务：${todo.text}`); }
      }
    });
    coordinators.set(plugin, coordinator);
  }
  return coordinator;
}
