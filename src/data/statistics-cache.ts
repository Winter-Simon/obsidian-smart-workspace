import type { App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { loadDiaryOverviewWindow, type WeekDiaryDay } from "./diary";
import { buildHabitDashboard, loadHabitDefinitions, loadHabitExecutions, type HabitExecution } from "./habits";
import { addDays, formatDate } from "../utils/date";
import type { StatisticsData } from "../render/statistics";
import { loadWeeklyFocusStore } from "./weekly-focus";
import { FocusStore } from "../focus/store";
import type { FocusSession } from "../focus/types";
import { readDailySidecar } from "./daily-sidecar";

type SliceKey = "trend:30" | "trend:90" | `year:${number}` | "habits";

interface Slice<T> {
  value: T | null;
  dirty: boolean;
  promise: Promise<T> | null;
}

function slice<T>(): Slice<T> { return { value: null, dirty: true, promise: null }; }

/**
 * Statistics is a collection of independently useful slices, not one giant
 * page payload.  Keeping the cache here makes both route entry and internal
 * tab changes use the exact same in-flight dedupe and invalidation rules.
 */
export class StatisticsSliceCache {
  private readonly slices = new Map<SliceKey, Slice<unknown>>();
  private habitDefinitions: Awaited<ReturnType<typeof loadHabitDefinitions>> | null = null;
  private habitDefinitionsPromise: Promise<Awaited<ReturnType<typeof loadHabitDefinitions>>> | null = null;
  private weeklyPlans: NonNullable<StatisticsData["weeklyPlans"]> | null = null;
  private weeklyPlansPromise: Promise<NonNullable<StatisticsData["weeklyPlans"]>> | null = null;
  private revision = 0;
  private focusSessions: FocusSession[] | null = null;
  private focusSessionsPromise: Promise<FocusSession[]> | null = null;
  private focusMainline: StatisticsData["focusMainline"] = undefined;
  private focusMainlineDate = "";
  private focusMainlinePromise: Promise<StatisticsData["focusMainline"]> | null = null;

  snapshot(tab: "trend" | "focus" | "year" | "habits", range: "30" | "90" | "year", year: number): StatisticsData | null {
    if (tab === "focus") {
      const today = formatDate(new Date());
      return this.focusSessions && this.focusMainlineDate === today
        ? { focusSessions: this.focusSessions, focusMainline: this.focusMainline ?? null }
        : null;
    }
    const key = tab === "habits" ? "habits" : range === "year" || tab === "year" ? `year:${year}` as SliceKey : `trend:${range}` as SliceKey;
    const item = this.slices.get(key);
    if (!item?.value) return null;
    if (tab === "habits") {
      const value = item.value as { habits: StatisticsData["habits"]; habitExecutions: HabitExecution[] };
      return { habits: value.habits, habitExecutions: value.habitExecutions };
    }
    const days = item.value as WeekDiaryDay[];
    return tab === "year" || range === "year" ? { year: days, trend: days, weeklyPlans: this.weeklyPlans ?? undefined } : { trend: days, weeklyPlans: this.weeklyPlans ?? undefined };
  }

  status(tab: "trend" | "focus" | "year" | "habits", range: "30" | "90" | "year", year: number): "hit" | "stale" | "miss" {
    if (tab === "focus") return this.focusSessions && this.focusMainlineDate === formatDate(new Date()) ? "hit" : "miss";
    const key = tab === "habits" ? "habits" : range === "year" || tab === "year" ? `year:${year}` as SliceKey : `trend:${range}` as SliceKey;
    const item = this.slices.get(key);
    return !item?.value ? "miss" : item.dirty ? "stale" : "hit";
  }

  async ensure(app: App, settings: SmartHomepageSettings, tab: "trend" | "focus" | "year" | "habits", range: "30" | "90" | "year", year: number): Promise<StatisticsData> {
    if (tab === "focus") {
      const [focusSessions, focusMainline] = await Promise.all([this.ensureFocusSessions(app), this.ensureFocusMainline(app)]);
      return { focusSessions, focusMainline: focusMainline ?? null };
    }
    if (tab === "habits") {
      const value = await this.ensureSlice("habits", async () => {
        const [registry, executions] = await Promise.all([this.ensureHabitDefinitions(app, settings), loadHabitExecutions(app, settings)]);
        return { habits: buildHabitDashboard(registry.definitions, executions, new Date()), habitExecutions: executions };
      }) as { habits: StatisticsData["habits"]; habitExecutions: HabitExecution[] };
      return { habits: value.habits, habitExecutions: value.habitExecutions };
    }
    if (tab === "year" || range === "year") {
      const key = `year:${year}` as SliceKey;
      const days = await this.ensureSlice(key, async () => {
        const definitions = await this.ensureHabitDefinitions(app, settings);
        const end = new Date(year, 11, 31);
        const count = Math.floor((end.getTime() - new Date(year, 0, 1).getTime()) / 86400000) + 1;
        return loadDiaryOverviewWindow(app, settings, count, end, definitions.definitions);
      }) as WeekDiaryDay[];
      return { year: days, trend: days, weeklyPlans: await this.ensureWeeklyPlans(app) };
    }
    const key = `trend:${range}` as SliceKey;
    const days = await this.ensureSlice(key, async () => {
      const definitions = await this.ensureHabitDefinitions(app, settings);
      if (range === "90") {
        const warm30 = this.slices.get("trend:30") as Slice<WeekDiaryDay[]> | undefined;
        if (warm30?.promise) await warm30.promise;
        if (warm30?.value && !warm30.dirty) {
          // The warm 30-day slice deliberately carries 60 days so the
          // execution comparison has a real preceding window. Fill the
          // earlier 120 days here to keep the 90-day view's 180-day input.
          const older = await loadDiaryOverviewWindow(app, settings, 120, addDays(new Date(), -60), definitions.definitions);
          return [...older, ...warm30.value].sort((left, right) => left.date.localeCompare(right.date));
        }
      }
      return loadDiaryOverviewWindow(app, settings, range === "30" ? 60 : 180, new Date(), definitions.definitions);
    }) as WeekDiaryDay[];
    return { trend: days, weeklyPlans: await this.ensureWeeklyPlans(app) };
  }

  invalidate(domains: ReadonlySet<string>): void {
    if (!(domains.has("diary") || domains.has("habits") || domains.has("weekly-focus") || domains.has("focus") || domains.has("mainline"))) return;
    this.revision++;
    if (domains.has("diary") || domains.has("habits") || domains.has("weekly-focus")) this.slices.forEach((item) => { item.dirty = true; });
    if (domains.has("habits")) this.habitDefinitions = null;
    if (domains.has("weekly-focus")) this.weeklyPlans = null;
    if (domains.has("focus")) this.focusSessions = null;
    if (domains.has("diary") || domains.has("mainline")) {
      this.focusMainline = undefined;
      this.focusMainlineDate = "";
    }
  }

  private async ensureHabitDefinitions(app: App, settings: SmartHomepageSettings): Promise<Awaited<ReturnType<typeof loadHabitDefinitions>>> {
    if (this.habitDefinitions) return this.habitDefinitions;
    if (!this.habitDefinitionsPromise) {
      this.habitDefinitionsPromise = loadHabitDefinitions(app, settings).then((result) => {
        this.habitDefinitions = result;
        return result;
      }).finally(() => { this.habitDefinitionsPromise = null; });
    }
    return this.habitDefinitionsPromise;
  }

  private async ensureWeeklyPlans(app: App): Promise<NonNullable<StatisticsData["weeklyPlans"]>> {
    if (this.weeklyPlans) return this.weeklyPlans;
    if (!this.weeklyPlansPromise) {
      this.weeklyPlansPromise = loadWeeklyFocusStore(app).then((store) => {
        this.weeklyPlans = store.plans;
        return store.plans;
      }).finally(() => { this.weeklyPlansPromise = null; });
    }
    return this.weeklyPlansPromise;
  }

  private async ensureFocusMainline(app: App): Promise<StatisticsData["focusMainline"]> {
    const today = formatDate(new Date());
    if (this.focusMainlineDate === today) return this.focusMainline ?? null;
    if (!this.focusMainlinePromise) {
      this.focusMainlinePromise = readDailySidecar(app, today).then((sidecar) => {
        let identity: StatisticsData["focusMainline"] = null;
        const target = sidecar?.mainline;
        if (target?.kind === "todo") identity = { todoId: target.todoId };
        else if (target?.kind === "project-action") {
          const action = (sidecar?.projectActions ?? []).find((item) => item.id === target.actionId);
          if (action?.projectId) identity = { projectId: action.projectId };
        }
        this.focusMainline = identity;
        this.focusMainlineDate = today;
        return identity;
      }).finally(() => { this.focusMainlinePromise = null; });
    }
    return this.focusMainlinePromise;
  }

  private async ensureFocusSessions(app: App): Promise<FocusSession[]> {
    if (this.focusSessions) return this.focusSessions;
    if (!this.focusSessionsPromise) {
      const revision = this.revision;
      this.focusSessionsPromise = new FocusStore(app.vault.adapter).history().then((sessions) => {
        if (revision === this.revision) this.focusSessions = sessions;
        return sessions;
      }).finally(() => { this.focusSessionsPromise = null; });
    }
    return this.focusSessionsPromise;
  }

  private async ensureSlice<T>(key: SliceKey, loader: () => Promise<T>): Promise<T> {
    let item = this.slices.get(key) as Slice<T> | undefined;
    if (!item) {
      item = slice<T>();
      this.slices.set(key, item as Slice<unknown>);
    }
    if (item.value && !item.dirty) return item.value;
    if (!item.promise) {
      const revision = this.revision;
      item.promise = loader().then((value) => {
        // A Vault mutation during the read must not silently make the result
        // clean. Keep the last value as stale and let the next ensure refresh.
        if (revision === this.revision) {
          item!.value = value;
          item!.dirty = false;
        }
        return value;
      }).finally(() => { item!.promise = null; });
    }
    return item.promise;
  }
}
