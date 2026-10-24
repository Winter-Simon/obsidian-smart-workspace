import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildDailyGapSnapshot, dailyGapSnapshotEquivalent, finalizeDailyGapSnapshot } from "../src/data/daily-gap.ts";
import { historyAttention, pendingHistoricalGapCount, pendingHistoricalProjectCount } from "../src/render/status-rail-state.ts";
import type { TodayTodo } from "../src/data/todo-types.ts";
import type { TodayProjectAction } from "../src/data/project-review.ts";

function todo(id: string, important: boolean, completed: boolean): TodayTodo {
  return {
    stableId: id,
    text: id,
    important,
    completed,
    line: 0,
    file: { path: `日记/2026-10-07.md`, basename: "2026-10-07" }
  } as unknown as TodayTodo;
}

function action(id: string, projectId: string, status: "pending" | "completed", derived = false, kind: TodayProjectAction["kind"] = "ad-hoc"): TodayProjectAction {
  return { id, projectId, projectName: projectId, title: id, status, createdAt: "2026-10-07T08:00:00.000Z", derived, kind } as TodayProjectAction;
}

test("gap distinguishes no commitment from an unresolved commitment", () => {
  const empty = buildDailyGapSnapshot({ todos: [], projectActions: [], recordWritten: false, updatedAt: "2026-10-07T09:00:00.000Z" });
  assert.equal(empty.dayState, "no-commitment");
  assert.equal(empty.commitments.unresolved, 0);

  const unresolved = buildDailyGapSnapshot({ todos: [todo("T1", true, false)], projectActions: [], recordWritten: false });
  assert.equal(unresolved.dayState, "no-progress");
  assert.deepEqual(unresolved.commitments, { total: 1, completed: 0, deferred: 0, abandoned: 0, unresolved: 1 });
  assert.deepEqual(unresolved.commitmentItems, [{ id: "T1", title: "T1", state: "unresolved", source: "ordinary", filePath: "日记/2026-10-07.md" }]);
});

test("explicit defer and abandon remain resolved facts after the todo leaves today's queue", () => {
  const gap = buildDailyGapSnapshot({
    todos: [],
    projectActions: [],
    recordWritten: false,
    dispositions: [
      { todoId: "T1", title: "延期事项", important: true, kind: "deferred", decidedAt: "2026-10-07T10:00:00.000Z", targetDate: "2026-10-08" },
      { todoId: "T2", title: "不做事项", important: true, kind: "abandoned", decidedAt: "2026-10-07T10:05:00.000Z" }
    ]
  });
  assert.equal(gap.dayState, "resolved-no-progress");
  assert.deepEqual(gap.commitments, { total: 2, completed: 0, deferred: 1, abandoned: 1, unresolved: 0 });
});

test("project gap counts only explicit non-derived project expectations", () => {
  const gap = buildDailyGapSnapshot({
    todos: [todo("T1", true, true), todo("T2", false, false)],
    projectActions: [
      action("A1", "P1", "completed"),
      action("A2", "P2", "pending"),
      action("A3", "P3", "pending", true, "metric-record")
    ],
    recordWritten: false
  });
  assert.equal(gap.dayState, "progressed-no-record");
  assert.deepEqual(gap.projects, { expected: 2, advanced: 1, unadvanced: 1 });
  assert.deepEqual(gap.projectItems?.map((item) => [item.projectName, item.state]), [["P1", "advanced"], ["P2", "unadvanced"]]);
  assert.equal(gap.commitments.total, 1);
  assert.equal(gap.commitments.completed, 1);
});

test("gap snapshot can be frozen without changing its facts", () => {
  const live = buildDailyGapSnapshot({ todos: [todo("T1", true, false)], projectActions: [], recordWritten: true, updatedAt: "2026-10-07T20:00:00.000Z" });
  const frozen = finalizeDailyGapSnapshot(live, "2026-10-07T23:00:00.000Z");
  assert.equal(frozen.finalized, true);
  assert.equal(frozen.updatedAt, "2026-10-07T23:00:00.000Z");
  assert.equal(dailyGapSnapshotEquivalent(live, frozen), false);
  assert.equal(dailyGapSnapshotEquivalent(frozen, { ...frozen, updatedAt: "later" }), true);
});


test("历史项目确认只减少待处理计数，不改变当日未推进事实与评分语义", () => {
  const snapshot = buildDailyGapSnapshot({
    todos: [], projectActions: [action("A", "P", "pending")],
    recordWritten: true, updatedAt: "2026-10-07T23:00:00.000Z"
  });
  const facts = structuredClone({ projects: snapshot.projects, dayState: snapshot.dayState, commitments: snapshot.commitments });
  const entry = { date: "2026-10-07", snapshot, recordWrittenNow: true };
  assert.equal(pendingHistoricalProjectCount(snapshot), 1);
  assert.equal(pendingHistoricalGapCount(entry), 1);
  assert.equal(historyAttention([entry]).count, 1);
  snapshot.projectItems![0]!.response = { kind: "acknowledged", respondedAt: "2026-10-08T09:00:00.000Z", note: "下次调整目标" };
  assert.equal(pendingHistoricalProjectCount(snapshot), 0);
  assert.equal(pendingHistoricalGapCount(entry), 0);
  assert.equal(historyAttention([entry]).count, 0);
  assert.deepEqual({ projects: snapshot.projects, dayState: snapshot.dayState, commitments: snapshot.commitments }, facts);
  assert.equal(snapshot.projectItems![0]!.state, "unadvanced");
  assert.equal(snapshot.projectItems![0]!.response?.note, "下次调整目标");
  delete snapshot.projectItems![0]!.response;
  assert.equal(historyAttention([entry]).count, 1);
});

test("已确认项目与未回应待办共存时，只统计真正待处理项", () => {
  const snapshot = buildDailyGapSnapshot({
    todos: [todo("T", true, false)], projectActions: [action("A", "P", "pending")],
    recordWritten: true
  });
  snapshot.projectItems![0]!.response = { kind: "acknowledged", respondedAt: "2026-10-08T09:00:00.000Z" };
  const entry = { date: "2026-10-07", snapshot };
  assert.deepEqual(
    (({ count, commitments, unadvancedProjects }) => ({ count, commitments, unadvancedProjects }))(historyAttention([entry])),
    { count: 1, commitments: 1, unadvancedProjects: 0 }
  );
});

test("项目缺口可一键确认、补充说明和撤销，今日状态栏不渲染成就捷径", () => {
  const modal = readFileSync(new URL("../src/actions/daily-gap-history-modal.ts", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../src/render/workspace.ts", import.meta.url), "utf8");
  assert.match(modal, /"我知道了"[\s\S]*"acknowledge"/);
  assert.match(modal, /"补充说明"[\s\S]*showProjectNoteEditor/);
  assert.match(modal, /"撤销确认"[\s\S]*"undo"/);
  assert.match(modal, /"打开项目"[\s\S]*openProject/);
  assert.match(main, /respondHistoricalGapProject[\s\S]*updateDailySidecar[\s\S]*target\.response/);
  assert.doesNotMatch(workspace, /sws-feedback-journey-link/);
});
test("缺口记录使用纵向台账而不是整行胶囊按钮，并禁止横向滚动", () => {
  const modal = readFileSync(new URL("../src/actions/daily-gap-history-modal.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(modal, /createDiv\("sws-gap-history-day"\)/);
  assert.doesNotMatch(modal, /role: "button"/);
  assert.match(modal, /打开日记[\s\S]*未回应事项[\s\S]*回应[\s\S]*补做完成[\s\S]*延期到今天[\s\S]*延期到明天[\s\S]*延期到指定日期[\s\S]*明确不做/);
  assert.match(modal, /未推进项目[\s\S]*打开项目/);
  assert.match(modal, /打开项目[\s\S]*this\.navigate\(\(\) => this\.handlers\.openProject/);
  assert.match(modal, /打开日记[\s\S]*this\.navigate\(\(\) => this\.handlers\.openDate/);
  assert.match(modal, /navigateFromDailyGap\(\(\) => this\.close\(\), open\)/);
  assert.match(styles, /\.sws-gap-history-modal \.modal-content \{[^}]*overflow-x: hidden;[^}]*overflow-y: auto;/);
  assert.match(styles, /\.sws-gap-history-day \{[^}]*border-bottom:[^}]*border-radius: 0;/);
  assert.match(styles, /\.sws-gap-history-metrics \{[^}]*display: flex;[^}]*flex-wrap: wrap;/);
  assert.doesNotMatch(styles, /\.sws-gap-history-detail-label \{[^}]*grid-row:\s*1\s*\/\s*span\s*99/);
  assert.match(styles, /\.sws-gap-history-respond[^}]*color: var\(--interactive-accent\)/);
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /respondHistoricalGapCommitment[\s\S]*completeHistoricalCalendarTodo[\s\S]*deferHistoricalCalendarTodo[\s\S]*abandonHistoricalCalendarTodo[\s\S]*target\.response/);
});
