import { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { diaryDateFromPath, summarizeCalendarDay, type CalendarDaySummary } from "./calendar";
import { diaryIndexFor } from "./diary-index";
import { listDailySidecarDates, readDailySidecar } from "./daily-sidecar";
import { readDailyTodoInstances } from "./daily-todo-store";
import { legacyTodoRetiredForActiveView } from "./daily-todo-fence";

const indexes = new WeakMap<object, CalendarIndex>();

export class CalendarIndex {
  private summaries = new Map<string, CalendarDaySummary>();
  private ready = false;
  private dirtyDates = new Set<string>();

  private readonly app: App;
  constructor(app: App) { this.app = app; }

  invalidate(path: string, settings: Pick<SmartHomepageSettings, "diaryFolder">): void {
    const date = diaryDateFromPath(path, settings.diaryFolder);
    if (date) this.dirtyDates.add(date);
  }

  rename(oldPath: string, newPath: string, settings: Pick<SmartHomepageSettings, "diaryFolder">): void {
    this.invalidate(oldPath, settings);
    this.invalidate(newPath, settings);
  }

  async snapshot(settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading">): Promise<ReadonlyMap<string, CalendarDaySummary>> {
    if (!this.ready) await this.rebuild(settings);
    else if (this.dirtyDates.size) await this.refreshDirty(settings);
    // Never publish cached legacy task counts to an active fresh candidate.
    if (!legacyTodoRetiredForActiveView(this.app.vault.adapter)) return new Map(this.summaries);
    return new Map([...this.summaries].map(([date, item]): [string, CalendarDaySummary] => [date, {
      ...item, openTodoCount: 0, importantOpenTodoCount: 0, completedTodoCount: 0, topOpenTodos: []
    }]));
  }

  private async rebuild(settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading">): Promise<void> {
    this.summaries.clear();
    const entries = await diaryIndexFor(this.app).entries(settings);
    const dates = new Set(await listDailySidecarDates(this.app));
    entries.forEach(({ file }) => {
      const date = diaryDateFromPath(file.path, settings.diaryFolder);
      if (date) dates.add(date);
    });
    const entriesByDate = new Map(entries.flatMap((entry) => {
      const date = diaryDateFromPath(entry.file.path, settings.diaryFolder);
      return date ? [[date, entry] as const] : [];
    }));
    await Promise.all([...dates].map(async (date) => this.refreshDate(date, settings, entriesByDate.get(date))));
    this.ready = true;
    this.dirtyDates.clear();
  }

  private async refreshDirty(settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading">): Promise<void> {
    const dirty = new Set(this.dirtyDates);
    this.dirtyDates.clear();
    const entries = await diaryIndexFor(this.app).entries(settings);
    const byDate = new Map(entries.flatMap((entry) => {
      const date = diaryDateFromPath(entry.file.path, settings.diaryFolder);
      return date ? [[date, entry] as const] : [];
    }));
    for (const date of dirty) {
      await this.refreshDate(date, settings, byDate.get(date));
    }
  }

  private async refreshDate(
    date: string, settings: Pick<SmartHomepageSettings, "diaryFolder">,
    entry?: { todos: import("./todo-types").TodayTodo[]; content: string }
  ): Promise<void> {
    const sidecar = await readDailySidecar(this.app, date);
    const daily = await readDailyTodoInstances(this.app, settings, date);
    if (!entry && !sidecar) { this.summaries.delete(date); return; }
    const owned = new Set(daily.map((todo) => todo.stableId));
    const todos = [...daily, ...(entry?.todos ?? []).filter((todo) => todo.source === "project" || !owned.has(todo.stableId))];
    this.summaries.set(date, {
      ...summarizeCalendarDay(date, todos, entry?.content ?? ""),
      hasDiary: Boolean(entry),
      hasLockedOutcome: Boolean(sidecar?.closeSnapshot) || Boolean(entry?.content && summarizeCalendarDay(date, todos, entry.content).hasLockedOutcome)
    });
  }
}

export function calendarIndexFor(app: App): CalendarIndex {
  let index = indexes.get(app as object);
  if (!index) {
    index = new CalendarIndex(app);
    indexes.set(app as object, index);
  }
  return index;
}
