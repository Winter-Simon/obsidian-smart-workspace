import { propertyText } from "../utils/property-text";
import type { App } from "obsidian";
import { normalizePath } from "obsidian";
import { addDateOnlyDays } from "../utils/date";
import { readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "./machine-sync-store";

export const WEEKLY_FOCUS_PATH = ".smart-workspace/weekly-focus.json";
export const WEEKLY_FOCUS_SCHEMA_VERSION = 3;
export const WEEKLY_NOTE_MAX_LENGTH = 140;
export type WeeklyFocusState = "active" | "done" | "dropped" | "carried";

export interface WeeklyFocusEntry {
  projectId: string;
  outcome: string;
  state: WeeklyFocusState;
  createdAt: string;
  updatedAt: string;
  settledAt?: string;
  carriedFromWeek?: string;
  carriedToWeek?: string;
}

export interface WeeklyPlan {
  weekStart: string;
  entries: WeeklyFocusEntry[];
  note?: string;
  noteUpdatedAt?: string;
}
export interface WeeklyFocusStore { schemaVersion: number; plans: WeeklyPlan[]; }

export async function loadWeeklyFocusStore(app: App): Promise<WeeklyFocusStore> { return readStore(app); }

export async function loadWeeklyPlan(app: App, weekStart: string): Promise<WeeklyPlan> {
  const store = await readStore(app);
  const plan = store.plans.find((item) => item.weekStart === weekStart);
  return plan ? clonePlan(plan) : { weekStart, entries: [] };
}

export async function saveWeeklyPlan(app: App, plan: WeeklyPlan): Promise<void> {
  const store = await readStore(app);
  savePlanIntoStore(store, plan);
  await writeStore(app, store);
}

export function normalizeWeeklyNote(value: unknown): string {
  return propertyText(value ?? "").replace(/\s+/g, " ").trim().slice(0, WEEKLY_NOTE_MAX_LENGTH);
}

export async function saveWeeklyNote(app: App, weekStart: string, value: string, now = new Date().toISOString()): Promise<WeeklyPlan> {
  const store = await readStore(app);
  const plan = ensurePlan(store, weekStart);
  const note = normalizeWeeklyNote(value);
  if (note === (plan.note ?? "")) return clonePlan(plan);
  if (note) {
    plan.note = note;
    plan.noteUpdatedAt = now;
  } else {
    delete plan.note;
    delete plan.noteUpdatedAt;
  }
  await writeStore(app, store);
  return clonePlan(plan);
}

/** Add is intentionally the same operation for the Week console and Project cards. */
export async function addWeeklyFocus(app: App, weekStart: string, projectId: string, outcome: string, now = new Date().toISOString()): Promise<WeeklyPlan> {
  const store = await readStore(app);
  const plan = ensurePlan(store, weekStart);
  if (plan.entries.some((entry) => entry.projectId === projectId)) throw new Error("该项目已在本周推进中");
  const cleanOutcome = outcome.trim();
  if (!cleanOutcome) throw new Error("请填写本周成果");
  plan.entries.push({ projectId, outcome: cleanOutcome, state: "active", createdAt: now, updatedAt: now });
  await writeStore(app, store);
  return clonePlan(plan);
}

export async function editWeeklyFocusOutcome(app: App, weekStart: string, projectId: string, outcome: string, now = new Date().toISOString()): Promise<WeeklyPlan> {
  const store = await readStore(app);
  const plan = ensurePlan(store, weekStart);
  const entry = plan.entries.find((item) => item.projectId === projectId);
  const cleanOutcome = outcome.trim();
  if (!entry) throw new Error("未找到本周承诺");
  if (!cleanOutcome) throw new Error("请填写本周成果");
  entry.outcome = cleanOutcome;
  entry.updatedAt = now;
  await writeStore(app, store);
  return clonePlan(plan);
}

export async function settleWeeklyFocus(app: App, weekStart: string, projectId: string, state: Extract<WeeklyFocusState, "done" | "dropped">, now = new Date().toISOString()): Promise<WeeklyPlan> {
  const store = await readStore(app);
  const plan = ensurePlan(store, weekStart);
  const entry = plan.entries.find((item) => item.projectId === projectId);
  if (!entry) throw new Error("未找到本周承诺");
  entry.state = state;
  entry.settledAt = now;
  entry.updatedAt = now;
  await writeStore(app, store);
  return clonePlan(plan);
}

export async function reactivateWeeklyFocus(app: App, weekStart: string, projectId: string, now = new Date().toISOString()): Promise<WeeklyPlan> {
  const store = await readStore(app);
  const plan = ensurePlan(store, weekStart);
  const entry = plan.entries.find((item) => item.projectId === projectId);
  if (!entry) throw new Error("未找到本周承诺");
  entry.state = "active";
  delete entry.settledAt;
  entry.updatedAt = now;
  await writeStore(app, store);
  return clonePlan(plan);
}

/** A carry settles its source and creates a distinct live commitment in the target week. */
export async function carryWeeklyFocus(app: App, priorWeek: string, currentWeek: string, projectId: string, outcome: string, now = new Date().toISOString()): Promise<{ prior: WeeklyPlan; current: WeeklyPlan }> {
  const store = await readStore(app);
  const prior = ensurePlan(store, priorWeek);
  const current = ensurePlan(store, currentWeek);
  const source = prior.entries.find((entry) => entry.projectId === projectId);
  const cleanOutcome = outcome.trim();
  if (!source) throw new Error("未找到待结转的上周承诺");
  if (source.state !== "active") throw new Error("只有进行中的承诺可以延续到本周");
  if (current.entries.some((entry) => entry.projectId === projectId)) throw new Error("该项目已在本周推进中");
  if (!cleanOutcome) throw new Error("请填写本周成果");
  source.state = "carried";
  source.settledAt = now;
  source.carriedToWeek = currentWeek;
  source.updatedAt = now;
  current.entries.push({ projectId, outcome: cleanOutcome, state: "active", createdAt: now, updatedAt: now, carriedFromWeek: priorWeek });
  await writeStore(app, store);
  return { prior: clonePlan(prior), current: clonePlan(current) };
}

export function normalizePlan(value: Partial<WeeklyPlan>, weekStart: string): WeeklyPlan {
  const source = Array.isArray(value.entries) ? value.entries : [];
  const seen = new Set<string>();
  const entries = source.map((raw) => {
    const entry = raw && typeof raw === "object" ? raw as Partial<WeeklyFocusEntry> : {};
    const state = ["active", "done", "dropped", "carried"].includes(String(entry.state)) ? entry.state as WeeklyFocusState : "active";
    return {
      projectId: String(entry.projectId ?? "").trim(), outcome: String(entry.outcome ?? "").trim(), state,
      createdAt: String(entry.createdAt ?? ""), updatedAt: String(entry.updatedAt ?? ""),
      ...(validTimestamp(entry.settledAt) ? { settledAt: entry.settledAt } : {}),
      ...(validDateOnly(entry.carriedFromWeek) ? { carriedFromWeek: entry.carriedFromWeek } : {}),
      ...(validDateOnly(entry.carriedToWeek) ? { carriedToWeek: entry.carriedToWeek } : {})
    };
  }).filter((entry) => entry.projectId && entry.outcome && !seen.has(entry.projectId) && Boolean(seen.add(entry.projectId)));
  const note = normalizeWeeklyNote(value.note);
  return {
    weekStart,
    entries,
    ...(note ? { note } : {}),
    ...(note && validTimestamp(value.noteUpdatedAt) ? { noteUpdatedAt: value.noteUpdatedAt } : {})
  };
}

function validDateOnly(value: unknown): value is string { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value); }
function validTimestamp(value: unknown): value is string { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value); }

async function readStore(app: App): Promise<WeeklyFocusStore> {
  return readSyncedMachineStore(app.vault.adapter, WEEKLY_FOCUS_PATH, await readLegacyStore(app));
}

async function readLegacyStore(app: App): Promise<WeeklyFocusStore> {
  if (!await app.vault.adapter.exists(WEEKLY_FOCUS_PATH)) return { schemaVersion: WEEKLY_FOCUS_SCHEMA_VERSION, plans: [] };
  try {
    const raw = JSON.parse(await app.vault.adapter.read(WEEKLY_FOCUS_PATH)) as Partial<WeeklyFocusStore>;
    const store: WeeklyFocusStore = {
      schemaVersion: Number(raw.schemaVersion) || 1,
      plans: Array.isArray(raw.plans)
        ? raw.plans.map((plan) => normalizePlan(plan && typeof plan === "object" ? plan as Partial<WeeklyPlan> : {}, String((plan as Partial<WeeklyPlan>)?.weekStart ?? ""))).filter((plan) => validDateOnly(plan.weekStart))
        : []
    };
    migrateV1CarryPairs(store);
    store.schemaVersion = WEEKLY_FOCUS_SCHEMA_VERSION;
    store.plans.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    return store;
  } catch { return { schemaVersion: WEEKLY_FOCUS_SCHEMA_VERSION, plans: [] }; }
}

/** Conservative v1 migration: only repair an unambiguous adjacent carried pair. */
export function migrateV1CarryPairs(store: WeeklyFocusStore): void {
  if (store.schemaVersion >= 2) return;
  const plans = [...store.plans].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  const byWeek = new Map(plans.map((plan) => [plan.weekStart, plan]));
  plans.forEach((current) => {
    const priorWeek = addDateOnlyDays(current.weekStart, -7);
    const prior = priorWeek ? byWeek.get(priorWeek) : undefined;
    if (!prior) return;
    current.entries.forEach((entry) => {
      if (entry.state !== "carried") return;
      const source = prior.entries.find((candidate) => candidate.projectId === entry.projectId && (candidate.state === "active" || candidate.state === "carried"));
      if (!source || source.carriedToWeek || entry.carriedFromWeek) return;
      const stamp = source.updatedAt || entry.createdAt || entry.updatedAt;
      source.state = "carried";
      source.settledAt ??= stamp;
      source.carriedToWeek = current.weekStart;
      source.updatedAt = stamp;
      entry.state = "active";
      entry.carriedFromWeek = prior.weekStart;
      delete entry.carriedToWeek;
    });
  });
}

function ensurePlan(store: WeeklyFocusStore, weekStart: string): WeeklyPlan {
  let plan = store.plans.find((item) => item.weekStart === weekStart);
  if (!plan) { plan = { weekStart, entries: [] }; store.plans.push(plan); }
  return plan;
}

function savePlanIntoStore(store: WeeklyFocusStore, plan: WeeklyPlan): void {
  const next = normalizePlan(plan, plan.weekStart);
  const index = store.plans.findIndex((item) => item.weekStart === next.weekStart);
  if (index >= 0) store.plans[index] = next;
  else store.plans.push(next);
}

function clonePlan(plan: WeeklyPlan): WeeklyPlan {
  return {
    weekStart: plan.weekStart,
    entries: plan.entries.map((entry) => ({ ...entry })),
    ...(plan.note ? { note: plan.note } : {}),
    ...(plan.noteUpdatedAt ? { noteUpdatedAt: plan.noteUpdatedAt } : {})
  };
}

async function writeStore(app: App, store: WeeklyFocusStore): Promise<void> {
  store.schemaVersion = WEEKLY_FOCUS_SCHEMA_VERSION;
  store.plans.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  if (sharedMachineJournalEnabled(app.vault.adapter)) {
    await writeSyncedMachineStore(app.vault.adapter, WEEKLY_FOCUS_PATH, store, () => readLegacyStore(app));
    return;
  }
  await atomicWrite(app, JSON.stringify(store, null, 2) + "\n");
}

async function atomicWrite(app: App, content: string): Promise<void> {
  const folder = WEEKLY_FOCUS_PATH.slice(0, WEEKLY_FOCUS_PATH.lastIndexOf("/"));
  if (!await app.vault.adapter.exists(folder)) await app.vault.adapter.mkdir(folder);
  const temp = normalizePath(`${WEEKLY_FOCUS_PATH}.tmp`);
  await app.vault.adapter.write(temp, content);
  const adapter = app.vault.adapter as typeof app.vault.adapter & { rename?: (from: string, to: string) => Promise<void> };
  if (adapter.rename) {
    try { await adapter.rename(temp, WEEKLY_FOCUS_PATH); return; } catch { /* adapter fallback below */ }
  }
  await app.vault.adapter.write(WEEKLY_FOCUS_PATH, content);
  await app.vault.adapter.remove(temp);
}
