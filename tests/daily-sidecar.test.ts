import assert from "node:assert/strict";
import test from "node:test";
import { addMergeLedgerHashes, appendDailyCloseCorrection, createDailySidecar, dailySidecarBackupPath, dailySidecarPath, readDailySidecar, setDailyStreakCredit, upsertDailyTodoDisposition, writeDailySidecar } from "../src/data/daily-sidecar.ts";
import { cleanupLegacyDailyMachineState, migrateDailyFile } from "../src/data/daily-sidecar-migration.ts";

function mockApp() {
  const files = new Map<string, string>();
  const folders = new Set<string>();
  return {
    files,
    app: {
      vault: {
        adapter: {
          exists: async (path: string) => files.has(path) || folders.has(path),
          mkdir: async (path: string) => { folders.add(path); },
          write: async (path: string, value: string) => { files.set(path, value); },
          read: async (path: string) => {
            const value = files.get(path);
            if (value === undefined) throw new Error("missing");
            return value;
          }
        }
      }
    } as never
  };
}

test("daily sidecar schema round-trips and merge ledger is idempotent", async () => {
  const { app, files } = mockApp();
  const sidecar = createDailySidecar("2026-09-11", "日记/2026-09-11.md");
  addMergeLedgerHashes(sidecar, [
    { kind: "record", hash: "R1" }, { kind: "record", hash: "R1" }, { kind: "thought", hash: "T1" }
  ]);
  await writeDailySidecar(app, sidecar);
  const loaded = await readDailySidecar(app, "2026-09-11");
  assert.deepEqual(loaded?.mergeLedger, { recordHashes: ["R1"], thoughtHashes: ["T1"] });
  assert.equal(loaded?.projectActions.length, 0);
  assert.deepEqual(loaded?.todoDispositions, []);
  assert.ok(files.has(dailySidecarPath("2026-09-11")));
});

test("schema v1 sidecar upgrades in memory without losing its close state", async () => {
  const { app, files } = mockApp();
  const legacy = { ...createDailySidecar("2026-09-12", "日记/2026-09-12.md"), schemaVersion: 1 } as any;
  delete legacy.dailyTodos;
  delete legacy.todoProjectionLedger;
  delete legacy.projectTodoRefs;
  delete legacy.todoDispositions;
  files.set(dailySidecarPath("2026-09-12"), JSON.stringify(legacy));
  const upgraded = await readDailySidecar(app, "2026-09-12");
  assert.equal(upgraded?.schemaVersion, 2);
  assert.deepEqual(upgraded?.dailyTodos, []);
  assert.deepEqual(upgraded?.todoProjectionLedger, []);
  assert.deepEqual(upgraded?.projectTodoRefs, []);
  assert.deepEqual(upgraded?.todoDispositions, []);
});


test("daily todo dispositions upsert by todo id instead of duplicating decisions", async () => {
  const { app } = mockApp();
  const sidecar = createDailySidecar("2026-09-16", "日记/2026-09-16.md");
  upsertDailyTodoDisposition(sidecar, { todoId: "T1", title: "原事项", important: true, kind: "deferred", decidedAt: "2026-09-16T10:00:00.000Z", targetDate: "2026-09-17" });
  upsertDailyTodoDisposition(sidecar, { todoId: "T1", title: "原事项", important: true, kind: "abandoned", decidedAt: "2026-09-16T11:00:00.000Z" });
  await writeDailySidecar(app, sidecar);
  const loaded = await readDailySidecar(app, "2026-09-16");
  assert.equal(loaded?.todoDispositions.length, 1);
  assert.equal(loaded?.todoDispositions[0]?.kind, "abandoned");
});

test("daily close snapshot round-trips optional result, mainline and next-action history", async () => {
  const { app } = mockApp();
  const sidecar = createDailySidecar("2026-09-17", "日记/2026-09-17.md");
  sidecar.closeSnapshot = {
    closedAt: "2026-09-17T21:00:00.000Z",
    perfectClose: false,
    outcome: { date: "2026-09-17", state: "locked", grade: "A", label: "稳步推进", score: 82, dimensions: {} },
    todayProgress: { value: 82, weights: { keyTasks: 1, projectPlans: 1, normalTodos: 1, habits: 1 }, effectiveWeights: { keyTasks: 0.25, projectPlans: 0.25, normalTodos: 0.25, habits: 0.25 }, categories: {} as any, items: [], units: [] },
    statistics: { todoCompleted: 3, todoTotal: 4, importantCompleted: 1, importantTotal: 1, projectCompleted: 1, projectTotal: 2, habitCompleted: 1, habitTotal: 1 },
    guard: { confirmed: true, rule: { requireRecord: true, requireClose: true, requireCoreHabit: false, coreHabitId: "" } },
    resultNote: "传播子已经理顺。",
    mainline: { sourceKind: "project-action", title: "完成传播子基础", completed: true, projectId: "P-1", projectName: "高等量子力学" },
    nextAction: { projectId: "P-1", projectName: "高等量子力学", title: "resolvent 与 Green 函数的关系" }
  };
  await writeDailySidecar(app, sidecar);
  const loaded = await readDailySidecar(app, "2026-09-17");
  assert.equal(loaded?.closeSnapshot?.resultNote, "传播子已经理顺。");
  assert.equal(loaded?.closeSnapshot?.mainline?.projectName, "高等量子力学");
  assert.equal(loaded?.closeSnapshot?.nextAction?.title, "resolvent 与 Green 函数的关系");
});

test("grace correction preserves the prior close snapshot and freezes a separate Streak credit", async () => {
  const { app } = mockApp();
  const sidecar = createDailySidecar("2026-09-18", "日记/2026-09-18.md");
  const original = {
    closedAt: "2026-09-18T23:00:00.000Z",
    perfectClose: false,
    outcome: { date: "2026-09-18", state: "locked", grade: "C", label: "尚待推进", score: 56.86, progress: 56.86, dimensions: {} },
    todayProgress: { value: 56.86, weights: { keyTasks: 40, projectPlans: 25, normalTodos: 20, habits: 15 }, effectiveWeights: { keyTasks: 0.1, projectPlans: 0.6, normalTodos: 0.1, habits: 0.2 }, categories: {} as any, items: [], units: [] },
    statistics: { todoCompleted: 5, todoTotal: 14, importantCompleted: 1, importantTotal: 1, projectCompleted: 0, projectTotal: 0, habitCompleted: 2, habitTotal: 4 },
    guard: { confirmed: false, rule: { requireRecord: true, requireClose: true, requireCoreHabit: true, requireFinanceReconcile: false, coreHabitId: "H1" } }
  } as any;
  sidecar.closeSnapshot = original;
  appendDailyCloseCorrection(sidecar, "grace", original, "2026-09-19T08:30:00.000Z");
  sidecar.closeSnapshot = {
    ...original,
    closedAt: "2026-09-19T08:30:00.000Z",
    outcome: { ...original.outcome, grade: "B", score: 70.59, progress: 70.59, lockedAt: "2026-09-19T08:30:00.000Z" },
    todayProgress: { ...original.todayProgress, value: 70.59 },
    guard: { ...original.guard, confirmed: true }
  };
  setDailyStreakCredit(sidecar, 70.59, true, "2026-09-19T08:30:00.000Z", "grace-correction");
  await writeDailySidecar(app, sidecar);
  const loaded = await readDailySidecar(app, "2026-09-18");
  assert.equal(loaded?.closeSnapshot?.todayProgress.value, 70.59);
  assert.equal(loaded?.closeCorrections?.length, 1);
  assert.equal(loaded?.closeCorrections?.[0].previousSnapshot.todayProgress.value, 56.86);
  assert.equal(loaded?.closeCorrections?.[0].mode, "grace");
  assert.deepEqual(loaded?.streakCredit, {
    progress: 70.59,
    journalComplete: true,
    creditedAt: "2026-09-19T08:30:00.000Z",
    source: "grace-correction"
  });
});

test("migration cleanup removes only plugin machine state and preserves human frontmatter/prose", () => {
  const source = [
    "---", "日期: 2026-09-11", "心情: 平静", "日终收卷: true", "今日战果等级: A", "今日统计待办完成: 1", "圆满收卷: false", "---",
    "# 1 实录", "原文逐字保留。", "<!-- sws-temp-merge:record:R1 -->", "", "# 4 思论", "人的文字", ""
  ].join("\n");
  const cleaned = cleanupLegacyDailyMachineState(source, true);
  assert.match(cleaned, /心情: 平静/);
  assert.match(cleaned, /日终收卷: true/);
  assert.match(cleaned, /原文逐字保留。/);
  assert.match(cleaned, /人的文字/);
  assert.doesNotMatch(cleaned, /今日战果等级|今日统计待办完成|圆满收卷|sws-temp-merge/);
  assert.equal(cleanupLegacyDailyMachineState(cleaned, true), cleaned);
});

test("legacy daily sidecar path rejects invalid dates", () => {
  assert.throws(() => dailySidecarPath("2026-9-1"));
});

test("daily migration backs up, verifies, cleans once, and is idempotent", async () => {
  const path = "日记/2026-09-09.md";
  const file = { path, basename: "2026-09-09" } as any;
  const source = [
    "---", "日期: 2026-09-09", "心情: 安定", "日终收卷: true", "今日战果等级: A", "今日战果说明: 稳定推进", "今日战果分数: 80", "今日战果锁定时间: 2026-09-09T23:00:00.000Z",
    "今日总进度: 80", "今日统计待办完成: 2", "今日统计待办总数: 3", "今日统计要事完成: 1", "今日统计要事总数: 1", "今日统计项目完成: 1", "今日统计项目总数: 1", "今日统计习惯完成: 0", "今日统计习惯总数: 1",
    "守成达成: true", "守成要求实录: true", "守成要求收卷: true", "守成要求核心习惯: false", "圆满收卷: false", "---",
    "# 1 实录", "人的原文。", "<!-- sws-temp-merge:record:ABC -->", ""
  ].join("\n");
  const files = new Map<string, string>([[path, source]]);
  const folders = new Set<string>();
  const app = { vault: {
    read: async (target: any) => files.get(target.path) ?? "",
    modify: async (target: any, value: string) => { files.set(target.path, value); },
    adapter: {
      exists: async (target: string) => files.has(target) || folders.has(target),
      mkdir: async (target: string) => { folders.add(target); },
      write: async (target: string, value: string) => { files.set(target, value); },
      read: async (target: string) => files.get(target) ?? ""
    }
  } } as never;
  const first = await migrateDailyFile(app, file);
  assert.deepEqual(first, { migrated: true, cleaned: true, skippedIncomplete: false });
  assert.equal(files.get(dailySidecarBackupPath("2026-09-09")), source);
  assert.match(files.get(path) ?? "", /心情: 安定[\s\S]*人的原文。/);
  assert.doesNotMatch(files.get(path) ?? "", /今日战果|今日统计|守成达成|圆满收卷|sws-temp-merge/);
  assert.equal((await readDailySidecar(app, "2026-09-09"))?.closeSnapshot?.todayProgress.value, 80);
  const cleaned = files.get(path);
  const second = await migrateDailyFile(app, file);
  assert.deepEqual(second, { migrated: false, cleaned: false, skippedIncomplete: false });
  assert.equal(files.get(path), cleaned);
  assert.equal(files.get(dailySidecarBackupPath("2026-09-09")), source);
});

test("incomplete legacy close stays readable but migration does not rewrite every startup", async () => {
  const path = "日记/2026-09-07.md";
  const file = { path, basename: "2026-09-07" } as any;
  const source = "---\n日期: 2026-09-07\n日终收卷: true\n今日战果等级: B\n---\n\n# 1 实录\n保留旧快照回退。\n";
  const files = new Map<string, string>([[path, source]]);
  const folders = new Set<string>();
  let sidecarWrites = 0;
  const app = { vault: {
    read: async (target: any) => files.get(target.path) ?? "",
    modify: async (target: any, value: string) => { files.set(target.path, value); },
    adapter: {
      exists: async (target: string) => files.has(target) || folders.has(target),
      mkdir: async (target: string) => { folders.add(target); },
      write: async (target: string, value: string) => { if (target === dailySidecarPath("2026-09-07")) sidecarWrites++; files.set(target, value); },
      read: async (target: string) => files.get(target) ?? ""
    }
  } } as never;
  assert.deepEqual(await migrateDailyFile(app, file), { migrated: true, cleaned: false, skippedIncomplete: true });
  assert.match(files.get(path) ?? "", /今日战果等级: B/);
  const writesAfterFirst = sidecarWrites;
  assert.deepEqual(await migrateDailyFile(app, file), { migrated: false, cleaned: false, skippedIncomplete: true });
  assert.equal(sidecarWrites, writesAfterFirst);
});

test("verified complete sidecar retries diary cleanup after an interrupted migration", async () => {
  const path = "日记/2026-09-08.md";
  const file = { path, basename: "2026-09-08" } as any;
  const source = [
    "---", "日期: 2026-09-08", "日终收卷: true", "今日战果等级: A", "今日战果说明: 已锁定", "今日战果分数: 90", "今日战果锁定时间: 2026-09-08T23:00:00.000Z",
    "今日总进度: 90", "今日统计待办完成: 1", "今日统计待办总数: 1", "今日统计要事完成: 1", "今日统计要事总数: 1", "今日统计项目完成: 1", "今日统计项目总数: 1", "今日统计习惯完成: 1", "今日统计习惯总数: 1",
    "守成达成: true", "守成要求实录: true", "守成要求收卷: true", "守成要求核心习惯: false", "圆满收卷: true", "---",
    "# 1 实录", "cleanup 中断后仍保留的正文。", ""
  ].join("\n");
  const files = new Map<string, string>([[path, source]]);
  const folders = new Set<string>();
  let failCleanup = true;
  let sidecarWrites = 0;
  const app = { vault: {
    read: async (target: any) => files.get(target.path) ?? "",
    modify: async (target: any, value: string) => {
      if (failCleanup) { failCleanup = false; throw new Error("interrupted cleanup"); }
      files.set(target.path, value);
    },
    adapter: {
      exists: async (target: string) => files.has(target) || folders.has(target),
      mkdir: async (target: string) => { folders.add(target); },
      write: async (target: string, value: string) => { if (target === dailySidecarPath("2026-09-08")) sidecarWrites++; files.set(target, value); },
      read: async (target: string) => files.get(target) ?? ""
    }
  } } as never;

  await assert.rejects(migrateDailyFile(app, file), /interrupted cleanup/);
  const persisted = await readDailySidecar(app, "2026-09-08");
  assert.equal(persisted?.closeSnapshot?.todayProgress.value, 90);
  const writesAfterVerifiedSidecar = sidecarWrites;

  assert.deepEqual(await migrateDailyFile(app, file), { migrated: false, cleaned: true, skippedIncomplete: false });
  assert.equal(sidecarWrites, writesAfterVerifiedSidecar);
  assert.doesNotMatch(files.get(path) ?? "", /今日战果|今日统计|守成达成|圆满收卷/);
  assert.match(files.get(path) ?? "", /日终收卷: true[\s\S]*cleanup 中断后仍保留的正文。/);
  assert.deepEqual(await migrateDailyFile(app, file), { migrated: false, cleaned: false, skippedIncomplete: false });
});
