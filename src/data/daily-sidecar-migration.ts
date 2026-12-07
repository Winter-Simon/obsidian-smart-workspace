import { propertyText } from "../utils/property-text";
import { trackVaultOperation } from "./vault-write-lifecycle";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { replaceLegacyMigrationSource } from "./legacy-migration-source";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import type { TodayProgressCategory, TodayProgressResult, TodayProgressWeights } from "../feedback/today-progress";
import { parseLockedOutcome, parseLockedStatisticsSnapshot } from "./statistics-history";
import {
  addMergeLedgerHashes,
  dailySidecarBackupPath,
  ensureDailySidecarBackupFolder,
  readDailySidecar,
  updateDailySidecar
} from "./daily-sidecar";

const MERGE_MARKER = /^\s*<!--\s*sws-temp-merge:(record|thought):([^\s>]+)\s*-->\s*$/;
const MACHINE_KEYS = [
  /^今日战果(?:等级|说明|分数|锁定时间|(?:keyTasks|projects|todos|habits|discipline)(?:完成|总数))$/,
  /^今日总进度$/,
  /^今日进度(?:权重今日要事|权重项目计划|权重普通奏办|权重习惯|计分版本)$/,
  /^今日统计(?:待办|要事|项目|习惯)(?:完成|总数)$/,
  /^(?:圆满收卷|收卷印章|守成达成|守成要求实录|守成要求收卷|守成要求核心习惯|守成要求财政核对|守成核心习惯ID)$/
];

export interface DailySidecarMigrationResult { inspected: number; migrated: number; cleaned: number; skippedIncomplete: number; }

export const migrateLegacyDailyMachineState = trackVaultOperation('daily-sidecar-migration:migrateLegacyDailyMachineState', async function migrateLegacyDailyMachineState(app: App, settings: SmartHomepageSettings): Promise<DailySidecarMigrationResult> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return { inspected: 0, migrated: 0, cleaned: 0, skippedIncomplete: 0 };
  const prefix = `${normalizePath(settings.diaryFolder).replace(/\/$/, "")}/`;
  const files = app.vault.getMarkdownFiles().filter((file) => file.path.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}$/.test(file.basename));
  const result: DailySidecarMigrationResult = { inspected: 0, migrated: 0, cleaned: 0, skippedIncomplete: 0 };
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    result.inspected++;
    const state = await migrateDailyFile(app, file);
    if (state.migrated) result.migrated++;
    if (state.cleaned) result.cleaned++;
    if (state.skippedIncomplete) result.skippedIncomplete++;
    if (index > 0 && index % 10 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  }
  return result;
});

export const migrateDailyFile = trackVaultOperation('daily-sidecar-migration:migrateDailyFile', async function migrateDailyFile(app: App, file: TFile): Promise<{ migrated: boolean; cleaned: boolean; skippedIncomplete: boolean }> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return { migrated: false, cleaned: false, skippedIncomplete: false };
  const date = file.basename;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { migrated: false, cleaned: false, skippedIncomplete: false };
  const source = await app.vault.read(file);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return { migrated: false, cleaned: false, skippedIncomplete: false };
  const markers = readMergeMarkers(source);
  const frontmatter = parseFrontmatter(source);
  const hasMachineFields = Object.keys(frontmatter).some(isMachineKey);
  if (!markers.length && !hasMachineFields) return { migrated: false, cleaned: false, skippedIncomplete: false };
  const existingSidecar = await readDailySidecar(app, date);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return { migrated: false, cleaned: false, skippedIncomplete: false };
  // An incomplete legacy close snapshot must remain in frontmatter for the
  // compatibility reader. Mark it once, then avoid rewriting the sidecar on
  // every startup merely because those intentionally retained fields remain.
  if (!markers.length && existingSidecar?.migration?.version === "0.14.0") {
    if (hasMachineFields && !existingSidecar.closeSnapshot) {
      return { migrated: false, cleaned: false, skippedIncomplete: true };
    }
    // If the verified sidecar survived but the following diary cleanup was
    // interrupted, retry only that cleanup. Do not rewrite migration metadata.
    if (hasMachineFields && existingSidecar.closeSnapshot) {
      const cleaned = cleanupLegacyDailyMachineState(source, true);
      if (cleaned !== source) {
        await replaceLegacyMigrationSource(app, file, source, cleaned);
      }
      return { migrated: false, cleaned: cleaned !== source, skippedIncomplete: false };
    }
  }

  const legacyOutcome = parseLockedOutcome(frontmatter, date);
  const legacyStatistics = parseLockedStatisticsSnapshot(frontmatter);
  const canMoveClose = Boolean(legacyOutcome && legacyStatistics && truth(frontmatter["日终收卷"]));
  const backupPath = dailySidecarBackupPath(date);
  await ensureDailySidecarBackupFolder(app);
  if (!await app.vault.adapter.exists(backupPath)) {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    await app.vault.adapter.write(backupPath, source);
  }

  const written = await updateDailySidecar(app, date, file.path, (sidecar) => {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    addMergeLedgerHashes(sidecar, markers.map((marker) => ({ kind: marker.kind, hash: marker.hash })));
    if (!sidecar.closeSnapshot && canMoveClose && legacyOutcome && legacyStatistics) {
      const progress = legacyOutcome.progress ?? legacyOutcome.score;
      const weights = legacyOutcome.weights ?? { keyTasks: 40, projectPlans: 25, normalTodos: 20, habits: 15 };
      sidecar.closeSnapshot = {
        closedAt: legacyOutcome.lockedAt || new Date().toISOString(),
        perfectClose: truth(frontmatter["圆满收卷"] ?? frontmatter["收卷印章"]),
        outcome: legacyOutcome,
        todayProgress: migratedTodayProgress(progress, weights),
        statistics: legacyStatistics,
        guard: {
          confirmed: truth(frontmatter["守成达成"]),
          rule: {
            requireRecord: truth(frontmatter["守成要求实录"]),
            requireClose: truth(frontmatter["守成要求收卷"]),
            requireCoreHabit: truth(frontmatter["守成要求核心习惯"]),
            requireFinanceReconcile: false,
            coreHabitId: propertyText(frontmatter["守成核心习惯ID"] ?? "")
          }
        }
      };
    }
    sidecar.migration = { version: "0.14.0", migratedAt: new Date().toISOString(), backupPath };
  });
  const verified = await readDailySidecar(app, date);
  if (!verified || verified.migration?.version !== "0.14.0") throw new Error(`Daily migration sidecar verification failed: ${date}`);

  const cleaned = cleanupLegacyDailyMachineState(source, Boolean(written.closeSnapshot));
  if (cleaned !== source) {
    await replaceLegacyMigrationSource(app, file, source, cleaned);
  }
  return { migrated: true, cleaned: cleaned !== source, skippedIncomplete: hasMachineFields && !written.closeSnapshot };
});

export function cleanupLegacyDailyMachineState(source: string, removeCloseMachineFields: boolean): string {
  const lines = source.split(/(?<=\n)/);
  let inFrontmatter = false;
  let frontmatterClosed = false;
  return lines.filter((line, index) => {
    const raw = line.replace(/\r?\n$/, "");
    if (index === 0 && raw === "---") { inFrontmatter = true; return true; }
    if (inFrontmatter && raw === "---") { inFrontmatter = false; frontmatterClosed = true; return true; }
    if (MERGE_MARKER.test(raw)) return false;
    if (removeCloseMachineFields && inFrontmatter && !frontmatterClosed) {
      const key = /^([^:#][^:]*):/.exec(raw)?.[1]?.trim();
      if (key && isMachineKey(key)) return false;
    }
    return true;
  }).join("");
}

function readMergeMarkers(source: string): Array<{ kind: "record" | "thought"; hash: string }> {
  return source.split(/\r?\n/).flatMap((line) => {
    const match = MERGE_MARKER.exec(line);
    return match ? [{ kind: match[1] as "record" | "thought", hash: match[2] }] : [];
  });
}

function parseFrontmatter(source: string): Record<string, unknown> {
  const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1];
  try { return raw ? (parseYaml(raw) as Record<string, unknown>) ?? {} : {}; } catch { return {}; }
}

function migratedTodayProgress(value: number, weights: TodayProgressWeights): TodayProgressResult {
  const categories = Object.fromEntries((["keyTasks", "projectPlans", "normalTodos", "habits"] as TodayProgressCategory[])
    .map((key) => [key, { progress: 0, workUnitCount: 0, available: false }])) as TodayProgressResult["categories"];
  return { value, weights, effectiveWeights: weights, categories, items: [], units: [] };
}

function isMachineKey(value: string): boolean { return MACHINE_KEYS.some((pattern) => pattern.test(value)); }
function truth(value: unknown): boolean { return value === true || propertyText(value ?? "").trim().toLocaleLowerCase() === "true"; }
