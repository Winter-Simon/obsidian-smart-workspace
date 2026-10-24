import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { App } from "obsidian";
import { loadRecentDailyGapHistory, buildDailyGapSnapshot } from "../src/data/daily-gap.ts";
import { historyAttention } from "../src/render/status-rail-state.ts";

const yesterday = "2026-10-08";
const diary = "自定义日记/2026-10-08.md";
const sidecarPath = ".smart-workspace/daily/2026-10-08.json";
const blankDiary = "# 1 实录\n\n# 2 浮记\n今天写了别的内容\n";
const filledDiary = "# 1 实录\n今天记录了实际发生的学习和工作。\n# 2 浮记\n";
function fixture(diaries: Record<string, string>, gap?: ReturnType<typeof buildDailyGapSnapshot>, sidecarExists = true) {
  const writes: string[] = [];
  const sidecar = {
    schemaVersion: 2, date: yesterday, diaryPath: diary,
    dailyTodos: [], todoProjectionLedger: [], projectTodoRefs: [],
    todoDispositions: [], mergeLedger: { recordHashes: [], thoughtHashes: [] },
    projectActions: [], projectDispatchHandledIds: [],
    ...(gap ? { gapSnapshot: gap } : {})
  };
  const app = { vault: { adapter: {
    list: async (folder: string) => {
      assert.equal(folder, ".smart-workspace/daily");
      return { files: sidecarExists ? [sidecarPath] : [], folders: [] };
    },
    exists: async (path: string) => sidecarExists && path === sidecarPath,
    read: async (path: string) => {
      if (sidecarExists && path === sidecarPath) return JSON.stringify(sidecar);
      if (Object.prototype.hasOwnProperty.call(diaries, path)) return diaries[path]!;
      throw new Error("not found");
    },
    write: async (path: string) => { writes.push(path); throw new Error("read-only"); }
  } } } as unknown as App;
  return { app, writes };
}

test("Oct 8 empty record is pending when the date changes to Oct 9", async () => {
  const gap = buildDailyGapSnapshot({ todos: [], projectActions: [], recordWritten: false });
  const f = fixture({ [diary]: blankDiary, "自定义日记/2026-10-07.md": filledDiary }, gap);
  const oldHistory = await loadRecentDailyGapHistory(f.app, yesterday, 14, ["# 1 实录"], "自定义日记");
  const newHistory = await loadRecentDailyGapHistory(f.app, "2026-10-09", 14, ["# 1 实录"], "自定义日记");
  assert.ok(oldHistory.every(x => x.date !== yesterday), "current day must not count as history");
  assert.equal(historyAttention(oldHistory).count, 0);
  assert.deepEqual(newHistory.map(x => x.date), [yesterday]);
  assert.equal(historyAttention(newHistory).count, 1);
  assert.equal(historyAttention(newHistory).missingRecords, 1);
  assert.deepEqual(f.writes, []);
});

test("yesterday is checked even if its Sidecar was never created", async () => {
  const f = fixture({}, undefined, false);
  const history = await loadRecentDailyGapHistory(f.app, "2026-10-09", 14, ["# 1 实录"], "自定义日记");
  assert.deepEqual(history.map(x => x.date), [yesterday]);
  assert.equal(historyAttention(history).count, 1);
  assert.equal(history[0]!.snapshot.records.count, 0);
  assert.deepEqual(f.writes, []);
});

test("an existing Sidecar without a gap snapshot still checks the diary", async () => {
  const f = fixture({ [diary]: filledDiary }, undefined);
  const history = await loadRecentDailyGapHistory(f.app, "2026-10-09", 14, ["# 1 实录"], "自定义日记");
  assert.equal(history[0]!.recordWrittenNow, true);
  assert.equal(historyAttention(history).count, 0);
  assert.deepEqual(f.writes, []);
});

test("late record content resolves the reminder without changing the frozen snapshot", async () => {
  const gap = buildDailyGapSnapshot({ todos: [], projectActions: [], recordWritten: false, finalized: true });
  const f = fixture({ [diary]: filledDiary }, gap);
  const history = await loadRecentDailyGapHistory(f.app, "2026-10-09", 14, ["# 1 实录"], "自定义日记");
  assert.equal(history[0]!.snapshot.records.count, 0);
  assert.equal(historyAttention(history).count, 0);
  assert.deepEqual(f.writes, []);
});

test("midnight and window focus invalidate date scoped dispatch cache and refresh Today", () => {
  const source = readFileSync("src/main.ts", "utf8");
  assert.match(source, /this\.registerInterval\(window\.setInterval\(\(\) => void this\.refreshLocalDayBoundary\(\), 30_000\)\)/);
  assert.match(source, /this\.registerDomEvent\(window, "focus", \(\) => void this\.refreshLocalDayBoundary\(\)\)/);
  assert.match(source, /if \(currentDay === this\.observedLocalDate\) return/);
  assert.match(source, /this\.markWorkspaceCachesDirty\(new Set\(\["diary", "calendar", "focus"\]\)\)/);
  assert.match(source, /this\.dispatchCacheDate !== todayDateOnly\(\)/);
  assert.match(source, /await this\.refreshHomepage\(\)/);
});
