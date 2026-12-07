import { propertyText } from "../utils/property-text";
import { App, normalizePath } from "obsidian";
import type { DailyOutcome, GuardRuleSnapshot } from "../feedback/types";
import type { TodayProgressResult } from "../feedback/today-progress";
import type { LockedStatisticsSnapshot } from "./statistics-history";
import type { FinanceTodoMetadata, TodoQuantity } from "./todo-types";
import type { CompletionUndoSnapshot } from "./todo-completion";
import { DailySyncConflictError, mergeDailyValue } from "./daily-sidecar-merge";
import { appendDailyJournal, listJournalDates, readDailyJournal } from "./daily-sidecar-journal";
import { assertLegacyDailyTodoUnchanged, enableLegacyDailyTodoFence, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { serializeOwnerWrite } from "../utils/serialized-write";
import { drainTrackedWrites, type WriteOutcome } from "../utils/write-lifecycle";

export const DAILY_SIDECAR_SCHEMA_VERSION = 2;
export const DAILY_SIDECAR_FOLDER = ".smart-workspace/daily";
export const DAILY_SIDECAR_MIGRATION_BACKUP_FOLDER = ".smart-workspace/backups/daily-sidecar-0140";
export const DIARY_V2_BACKUP_FOLDER = ".smart-workspace/backups/diary-v2";
/** Sync-safe per-day journal is only activated by an explicit plugin runtime.
 * Legacy data remains readable for compatibility; no existing daily JSON is rewritten. */
const dailyJournalApps = new WeakMap<App, (error: DailySyncConflictError) => void>();
export function enableDailySidecarJournal(app: App, report: (error: DailySyncConflictError) => void): () => void {
  const lease = (error: DailySyncConflictError) => report(error);
  dailyJournalApps.set(app, lease);
  return () => { if (dailyJournalApps.get(app) === lease) disableDailySidecarJournal(app); };
}
export function disableDailySidecarJournal(app: App): void {
  dailyJournalApps.delete(app);
}
/** Explicitly armed by a cutover harness only; no runtime activation yet.
 * Monotonic for this adapter lifetime. Disabling Journal must never restore old writes. */
export function enableDailySidecarTodoFence(app: App): void {
  if (!dailyJournalApps.has(app)) throw new Error('Daily Todo fence requires Journal');
  enableLegacyDailyTodoFence(app.vault.adapter);
}

/** Candidate boundary for explicitly tracked adapter writers only. No runtime
 * activation here. Callers must account for rejected outcomes; this is not a
 * declaration that all Vault events/migrations have been stopped. */
export function fenceAndDrainLegacyTodoWrites(app: App): Promise<WriteOutcome[]> {
  enableDailySidecarTodoFence(app);
  return drainTrackedWrites(app.vault.adapter);
}

const dailyOrigins = new WeakMap<DailySidecar, { base: DailySidecar; parents: string[] }>();
const cloneDaily = (value: DailySidecar): DailySidecar => JSON.parse(JSON.stringify(value)) as DailySidecar;
function notifyDailyConflict(app: App, error: unknown): void {
  if (error instanceof DailySyncConflictError) dailyJournalApps.get(app)?.(error);
}


export interface DailyTodoChild {
  id: string;
  /** R1 task-level contribution within its parent; absent is weight 1. */
  weight?: number;
  title: string;
  completed: boolean;
  completedAt?: string;
  quantity: TodoQuantity | null;
  depth: number;
}

/** Canonical state for one dated, non-Project Todo instance. */
export interface DailyTodo {
  id: string;
  /** R1 task-level contribution within its day; absent is weight 1. */
  weight?: number;
  title: string;
  completed: boolean;
  completedAt?: string;
  important: boolean;
  description: string;
  reminderAt: string;
  quantity: TodoQuantity | null;
  children: DailyTodoChild[];
  /** Previous child facts for reversible whole-group completion; no separate parent score. */
  bulkCompletionUndo?: CompletionUndoSnapshot;
  dailyTaskId: string;
  linkedProjectId: string;
  estimatedMinutes: number | null;
  finance: FinanceTodoMetadata | null;
  source: "ordinary" | "daily-template";
  /** Original task block retained for lossless legacy recovery, never rendered as Diary content. */
  legacyMarkdown?: string;
}

/** References only: the Project Markdown remains the owner of these actions. */
export interface DailyProjectTodoRef {
  projectPath: string;
  scheduleDate: string;
  stableId: string;
}

export interface DailyTodoDisposition {
  todoId: string;
  title: string;
  important: boolean;
  kind: "deferred" | "abandoned";
  decidedAt: string;
  targetDate?: string;
}

export interface DailyGapSnapshot {
  commitmentItems?: Array<{
    id: string;
    title: string;
    state: "completed" | "unresolved" | "deferred" | "abandoned";
    source?: "ordinary" | "daily-template";
    storage?: "markdown" | "daily-sidecar";
    filePath?: string;
    response?: { kind: "completed-late" | "deferred" | "abandoned"; respondedAt: string; targetDate?: string };
  }>;
  projectItems?: Array<{ projectId: string; projectName: string; state: "advanced" | "unadvanced"; actions: string[];
    /** The historical failure stays unchanged; this only records later acknowledgment. */
    response?: { kind: "acknowledged"; respondedAt: string; note?: string };
  }>;
  version: 1;
  updatedAt: string;
  finalized: boolean;
  dayState: "no-commitment" | "progressed" | "progressed-no-record" | "resolved-no-progress" | "no-progress";
  commitments: { total: number; completed: number; deferred: number; abandoned: number; unresolved: number };
  projects: { expected: number; advanced: number; unadvanced: number };
  records: { count: number };
}

export interface DailyProjectAction {
  id: string;
  projectId: string;
  kind: "checklist" | "ad-hoc" | "metric-quota";
  title: string;
  status: "pending" | "completed";
  createdAt: string;
  completedAt?: string;
  checklistSource?: { taskPath: string; textSnapshot: string; parentTrail?: string[]; fingerprint: string; lineHint?: number };
  metricId?: string;
  quota?: number;
  unit?: string;
}

/** A daily execution pointer only. The referenced Todo/action remains the fact owner. */
export type DailyMainlineTarget =
  | { kind: "todo"; todoId: string; filePath: string; selectedAt: string }
  | { kind: "project-action"; actionId: string; selectedAt: string };

export interface DailyCloseMainlineSnapshot {
  sourceKind: DailyMainlineTarget["kind"];
  title: string;
  completed: boolean;
  projectId?: string;
  projectName?: string;
  weeklyOutcome?: string;
}

export interface DailyCloseNextActionSnapshot {
  projectId: string;
  projectName: string;
  title: string;
}

export interface DailyCloseSnapshot {
  closedAt: string;
  perfectClose: boolean;
  outcome: DailyOutcome;
  todayProgress: TodayProgressResult;
  statistics: LockedStatisticsSnapshot;
  guard: { confirmed: boolean; rule: GuardRuleSnapshot };
  /** Frozen expectation-versus-actual summary at close time. */
  gap?: DailyGapSnapshot;
  /** Optional human interpretation captured once at close; not a live task field. */
  resultNote?: string;
  /** Historical projection of the mainline at close time; the live pointer remains the owner during the day. */
  mainline?: DailyCloseMainlineSnapshot;
  /** Historical next-action snapshot derived from canonical Project Todo Markdown at close time. */
  nextAction?: DailyCloseNextActionSnapshot;
}

export interface DailyCloseCorrection {
  correctedAt: string;
  mode: "grace" | "historical";
  previousSnapshot: DailyCloseSnapshot;
}

export interface DailyStreakCredit {
  progress: number;
  journalComplete: boolean;
  creditedAt: string;
  source: "close" | "grace-correction";
}

export interface DailySidecar {
  schemaVersion: 2;
  date: string;
  diaryPath: string;
  dailyTodos: DailyTodo[];
  todoProjectionLedger: string[];
  projectTodoRefs: DailyProjectTodoRef[];
  todoDispositions: DailyTodoDisposition[];
  mergeLedger: { recordHashes: string[]; thoughtHashes: string[] };
  closeSnapshot?: DailyCloseSnapshot;
  gapSnapshot?: DailyGapSnapshot;
  closeCorrections?: DailyCloseCorrection[];
  streakCredit?: DailyStreakCredit;
  projectActions: DailyProjectAction[];
  /** Running projects explicitly considered for today's dispatch, including deliberate no-action decisions. */
  projectDispatchHandledIds: string[];
  mainline?: DailyMainlineTarget;
  migration?: { version: "0.14.0"; migratedAt: string; backupPath: string };
  diaryV2Migration?: { migratedAt: string; backupPath: string; sourceHash: string };
}

export function dailySidecarPath(date: string): string {
  assertDate(date);
  return normalizePath(`${DAILY_SIDECAR_FOLDER}/${date}.json`);
}

export async function listDailySidecarDates(app: App): Promise<string[]> {
  if (typeof app.vault.adapter.list !== "function") return [];
  const list = await app.vault.adapter.list(DAILY_SIDECAR_FOLDER).catch(() => ({ files: [] as string[], folders: [] as string[] }));
  const legacy = list.files.map((path) => /^\d{4}-\d{2}-\d{2}$/.exec(path.split("/").at(-1)?.replace(/\.json$/, "") ?? "")?.[0])
    .filter((date): date is string => Boolean(date));
  if (!dailyJournalApps.has(app)) return legacy.sort();
  return [...new Set([...legacy, ...await listJournalDates(app.vault.adapter)])].sort();
}

export function dailySidecarBackupPath(date: string): string {
  assertDate(date);
  return normalizePath(`${DAILY_SIDECAR_MIGRATION_BACKUP_FOLDER}/${date}.md`);
}

export function createDailySidecar(date: string, diaryPath: string): DailySidecar {
  assertDate(date);
  return {
    schemaVersion: DAILY_SIDECAR_SCHEMA_VERSION,
    date,
    diaryPath: normalizePath(diaryPath),
    dailyTodos: [],
    todoProjectionLedger: [],
    projectTodoRefs: [],
    todoDispositions: [],
    mergeLedger: { recordHashes: [], thoughtHashes: [] },
    projectActions: [],
    projectDispatchHandledIds: []
  };
}

export async function readDailySidecar(app: App, date: string): Promise<DailySidecar | null> {
  const path = dailySidecarPath(date);
  let legacy: DailySidecar | null = null;
  if (await app.vault.adapter.exists(path)) {
    try {
      const parsed = JSON.parse(await app.vault.adapter.read(path)) as Record<string, unknown>;
      if ((parsed.schemaVersion === 1 || parsed.schemaVersion === DAILY_SIDECAR_SCHEMA_VERSION) && parsed.date === date)
        legacy = normalizeDailySidecar(parsed as unknown as DailySidecar);
      else if (dailyJournalApps.has(app)) throw new DailySyncConflictError(date, "旧版每日数据版本或日期异常");
    } catch (error) {
      if (!dailyJournalApps.has(app)) return null;
      const conflict = error instanceof DailySyncConflictError ? error
        : new DailySyncConflictError(date, "旧版每日数据损坏，请保留原文件");
      notifyDailyConflict(app, conflict);
      throw conflict;
    }
  }
  if (!dailyJournalApps.has(app)) return legacy;
  try {
    const journal = await readDailyJournal(app.vault.adapter, date, legacy);
    if (!journal) return null;
    const result = normalizeDailySidecar(journal.state);
    dailyOrigins.set(result, { base: cloneDaily(result), parents: journal.heads });
    return result;
  } catch (error) {
    notifyDailyConflict(app, error);
    throw error;
  }
}

async function writeDailySidecarUnlocked(app: App, sidecar: DailySidecar): Promise<DailySidecar> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter) && !dailyJournalApps.has(app))
    throw new Error('Daily Todo fence requires Journal; legacy JSON cannot be rewritten');
  const normalized = normalizeDailySidecar(sidecar);
  if (dailyJournalApps.has(app)) {
    try {
      const source = dailyOrigins.get(sidecar);
      const current = await readDailySidecar(app, normalized.date);
      if (!source && current && stableJson(current) !== stableJson(normalized))
        throw new DailySyncConflictError(normalized.date, "数据未携带所读取版本，禁止覆盖设备间已有状态");
      const before = source?.base ?? current ?? createDailySidecar(normalized.date, normalized.diaryPath);
      // Check original caller intent as well as normalized publication; normalization
      // must not conceal a forbidden edit before the Journal sees it.
      assertLegacyDailyTodoUnchanged(app.vault.adapter, before, sidecar);
      const parents = source?.parents ?? (current ? dailyOrigins.get(current)?.parents ?? [] : []);
      if (stableJson(before) === stableJson(normalized)) return current ?? normalized;
      mergeDailyValue(before, current ?? before, normalized, normalized.date); // Fail closed before append
      await appendDailyJournal(app.vault.adapter, before, normalized, parents);
      const verified = await readDailySidecar(app, normalized.date);
      if (!verified) throw new DailySyncConflictError(normalized.date, "变更已写入但未能读回");
      return verified;
    } catch (error) {
      notifyDailyConflict(app, error);
      throw error;
    }
  }
  await ensureAdapterFolder(app, DAILY_SIDECAR_FOLDER);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter))
    throw new Error('Daily Todo fence requires Journal; in-flight legacy JSON write blocked');
  const path = dailySidecarPath(normalized.date);
  await app.vault.adapter.write(path, stableJson(normalized));
  const verified = await readDailySidecar(app, normalized.date);
  if (!verified || stableJson(verified) !== stableJson(normalized)) throw new Error(`Daily sidecar verification failed: ${normalized.date}`);
  return verified;
}

export async function writeDailySidecar(app: App, sidecar: DailySidecar): Promise<DailySidecar> {
  return serializeOwnerWrite(app.vault.adapter, dailySidecarPath(sidecar.date), () => writeDailySidecarUnlocked(app, sidecar));
}

export async function updateDailySidecar(
  app: App,
  date: string,
  diaryPath: string,
  mutate: (sidecar: DailySidecar) => void
): Promise<DailySidecar> {
  return serializeOwnerWrite(app.vault.adapter, dailySidecarPath(date), async () => {
    const sidecar = await readDailySidecar(app, date) ?? createDailySidecar(date, diaryPath);
    sidecar.diaryPath = normalizePath(diaryPath);
    mutate(sidecar);
    return writeDailySidecarUnlocked(app, sidecar);
  });
}

export function appendDailyCloseCorrection(
  sidecar: DailySidecar,
  mode: DailyCloseCorrection["mode"],
  previousSnapshot: DailyCloseSnapshot,
  correctedAt: string
): void {
  sidecar.closeCorrections = [...(sidecar.closeCorrections ?? []), { correctedAt, mode, previousSnapshot }];
}

export function setDailyStreakCredit(
  sidecar: DailySidecar,
  progress: number,
  journalComplete: boolean,
  creditedAt: string,
  source: DailyStreakCredit["source"]
): void {
  sidecar.streakCredit = { progress, journalComplete, creditedAt, source };
}

export function ledgerContains(sidecar: DailySidecar, kind: "record" | "thought", hash: string): boolean {
  return (kind === "record" ? sidecar.mergeLedger.recordHashes : sidecar.mergeLedger.thoughtHashes).includes(hash);
}

export function addMergeLedgerHashes(sidecar: DailySidecar, drafts: Array<{ kind: "record" | "thought"; hash: string }>): void {
  for (const draft of drafts) {
    const target = draft.kind === "record" ? sidecar.mergeLedger.recordHashes : sidecar.mergeLedger.thoughtHashes;
    if (!target.includes(draft.hash)) target.push(draft.hash);
  }
  sidecar.mergeLedger.recordHashes.sort();
  sidecar.mergeLedger.thoughtHashes.sort();
}

export function upsertDailyTodoDisposition(sidecar: DailySidecar, disposition: DailyTodoDisposition): void {
  const retained = sidecar.todoDispositions.filter((item) => item.todoId !== disposition.todoId);
  sidecar.todoDispositions = [...retained, { ...disposition }].sort((left, right) => left.todoId.localeCompare(right.todoId));
}

export async function ensureDailySidecarBackupFolder(app: App): Promise<void> {
  await ensureAdapterFolder(app, DAILY_SIDECAR_MIGRATION_BACKUP_FOLDER);
}

export function normalizeDailySidecar(source: DailySidecar): DailySidecar {
  const mainline = normalizeDailyMainlineTarget(source.mainline);
  return {
    ...source,
    schemaVersion: DAILY_SIDECAR_SCHEMA_VERSION,
    date: String(source.date),
    diaryPath: normalizePath(String(source.diaryPath ?? "")),
    dailyTodos: Array.isArray(source.dailyTodos) ? source.dailyTodos : [],
    todoProjectionLedger: uniqueStrings(source.todoProjectionLedger),
    projectTodoRefs: Array.isArray(source.projectTodoRefs) ? source.projectTodoRefs : [],
    todoDispositions: Array.isArray(source.todoDispositions) ? source.todoDispositions : [],
    mergeLedger: {
      recordHashes: uniqueStrings(source.mergeLedger?.recordHashes),
      thoughtHashes: uniqueStrings(source.mergeLedger?.thoughtHashes)
    },
    projectActions: Array.isArray(source.projectActions) ? source.projectActions : [],
    projectDispatchHandledIds: uniqueStrings(source.projectDispatchHandledIds),
    ...(mainline ? { mainline } : { mainline: undefined })
  };
}

export function normalizeDailyMainlineTarget(value: unknown): DailyMainlineTarget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const source = value as { kind?: unknown; todoId?: unknown; filePath?: unknown; actionId?: unknown; selectedAt?: unknown };
  const selectedAt = typeof source.selectedAt === "string" && /^\d{4}-\d{2}-\d{2}T/.test(source.selectedAt) ? source.selectedAt : "";
  if (!selectedAt) return undefined;
  if (source.kind === "todo") {
    const todoId = propertyText(source.todoId ?? "").trim();
    const filePath = normalizePath(propertyText(source.filePath ?? "").trim());
    return todoId && filePath ? { kind: "todo", todoId, filePath, selectedAt } : undefined;
  }
  if (source.kind === "project-action") {
    const actionId = propertyText(source.actionId ?? "").trim();
    return actionId ? { kind: "project-action", actionId, selectedAt } : undefined;
  }
  return undefined;
}

function uniqueStrings(values: unknown): string[] {
  return [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))].sort();
}

async function ensureAdapterFolder(app: App, path: string): Promise<void> {
  const parts = normalizePath(path).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!await app.vault.adapter.exists(current)) await app.vault.adapter.mkdir(current);
  }
}

function stableJson(value: unknown): string { return `${JSON.stringify(value, null, 2)}\n`; }
function assertDate(value: string): void { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`Invalid daily sidecar date: ${value}`); }
