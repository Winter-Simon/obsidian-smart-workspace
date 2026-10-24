import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDailyClosePreview, buildDailyCloseSnapshotContext, shouldOfferPreviousClose, shouldOfferPreviousGraceCorrection } from "../src/data/close-day.ts";

const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const todos = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("今日收卷保持一次性锁定，昨日已收卷时只通过显式宽限期重算进入同一 pipeline", () => {
  assert.match(main, /async closeToday[\s\S]*?openCloseoutForDate[\s\S]*?new DailyCloseModal[\s\S]*?this\.closeDay\(date, null, input, correctionMode/);
  const closeToday = main.slice(main.indexOf("async closeToday()"), main.indexOf("async closeYesterday"));
  assert.doesNotMatch(closeToday, /missingRequiredDiaryProperties|今日缺少.*无法收卷/);
  assert.match(main, /async closeYesterday[\s\S]*?this\.openHistoricalCloseout\(yesterday\)/);
  assert.match(main, /请勿把后来完成的事项记作当日事实/);
  assert.match(main, /async finishCalendarStreakGrace[\s\S]*?this\.closeDay\(date, null, null, "grace"\)/);
  const pipeline = main.slice(main.indexOf("private async closeDay("), main.indexOf("private async mergeTemporaryDraftsForDate("));
  assert.doesNotMatch(pipeline, /missingRequiredDiaryProperties|缺少.*无法收卷/);
  for (const required of [
    "ensureDiaryForDate(this.app, this.settings, date)",
    "mergeTemporaryDraftsForDate(date, closeInput ? \"keep-official\" : recordConflictChoice)",
    "loadProjectDispatchData(",
    "new Date(`${date}T12:00:00`)",
    "recordCloseFeedbackEvents(postCloseDispatch, date)",
    "updateDailySidecar(this.app, date, diary.path",
    "recomputeClosedDate: date",
    "appendDailyCloseCorrection(sidecar, \"grace\"",
    "setDailyStreakCredit("
  ]) assert.ok(pipeline.includes(required), `closeDay 缺少同日期步骤：${required}`);
  assert.match(pipeline, /this\.closeDay\(date, choice, closeInput, correctionMode, onConflictResolved\)/);
  assert.ok(pipeline.indexOf("saveCloseoutDiary(") < pipeline.indexOf("processFrontMatter(diary"));
  assert.match(pipeline, /correctionMode === "grace" && isValidHistoricalCloseoutDate\(date, todayDateOnly\(\)\) && Boolean\(existingSidecar\?\.closeSnapshot\)/);
  assert.doesNotMatch(pipeline, /frontmatter\["今日战果等级"\]|frontmatter\["今日总进度"\]|frontmatter\["圆满收卷"\]\s*=(?!=)/);
});


test("收卷快照冻结主线和 canonical Project Todo 派生的当时下一步", () => {
  const data = {
    mainline: {
      ref: { kind: "project-action", actionId: "A-1", selectedAt: "2026-09-17T10:00:00.000Z" },
      title: "完成传播子基础",
      completed: true,
      projectId: "P-1",
      projectName: "高等量子力学",
      weeklyOutcome: "完成 Green 函数基础"
    },
    projects: [{
      stableId: "P-1", name: "高等量子力学", lifecycleState: "running",
      projectTodos: [
        { line: 0, indent: 0, text: "传播子", completed: true, children: [] },
        { line: 1, indent: 0, text: "Green 函数", completed: false, children: [
          { line: 2, indent: 2, text: "resolvent 与 Green 函数的关系", completed: false, children: [] }
        ] }
      ]
    }],
    projectActions: [
      { id: "A-1", status: "completed" },
      { id: "A-2", status: "pending" }
    ],
    gap: {
      version: 1, updatedAt: "2026-09-17T20:00:00.000Z", finalized: false, dayState: "progressed-no-record",
      commitments: { total: 2, completed: 1, deferred: 0, abandoned: 0, unresolved: 1 },
      projects: { expected: 1, advanced: 1, unadvanced: 0 }, records: { count: 0 }
    },
    report: { todayProgress: { value: 82, items: [
      { category: "keyTasks", progress: 1 }, { category: "keyTasks", progress: 0.5 },
      { category: "normalTodos", progress: 1 }, { category: "normalTodos", progress: 0 }
    ] }, outcome: { grade: "A" }, todoCompleted: 3, todoTotal: 4 }
  } as any;
  assert.deepEqual(buildDailyCloseSnapshotContext(data), {
    mainline: {
      sourceKind: "project-action",
      title: "完成传播子基础",
      completed: true,
      projectId: "P-1",
      projectName: "高等量子力学",
      weeklyOutcome: "完成 Green 函数基础"
    },
    nextAction: { projectId: "P-1", projectName: "高等量子力学", title: "resolvent 与 Green 函数的关系" }
  });
  assert.deepEqual(buildDailyClosePreview(data), {
    ...buildDailyCloseSnapshotContext(data),
    progress: 82,
    grade: "A",
    todoCompleted: 3,
    todoTotal: 4,
    commitmentCompleted: 1,
    commitmentTotal: 2,
    inventoryCompleted: 1,
    inventoryTotal: 2,
    projectActionCompleted: 1,
    projectActionTotal: 2
    ,gap: data.gap
  });
});

test("未关联项目的主线只冻结自身，不猜测下一步", () => {
  const context = buildDailyCloseSnapshotContext({
    mainline: { ref: { kind: "todo", todoId: "T-1", filePath: "日记/2026-09-17.md", selectedAt: "2026-09-17T10:00:00.000Z" }, title: "整理笔记", completed: false },
    projects: []
  } as any);
  assert.deepEqual(context, { mainline: { sourceKind: "todo", title: "整理笔记", completed: false } });
});

test("今日收卷结果与下一步写进 sidecar，临时稿冲突重入时保留输入", () => {
  const pipeline = main.slice(main.indexOf("private async closeDay("), main.indexOf("private async mergeTemporaryDraftsForDate("));
  assert.match(pipeline, /this\.closeDay\(date, choice, closeInput, correctionMode, onConflictResolved\)/);
  assert.match(pipeline, /const closeContext = isToday[\s\S]*?buildDailyCloseSnapshotContext\(refreshed\)[\s\S]*?previousSnapshot\.mainline[\s\S]*?previousSnapshot\.nextAction/);
  assert.match(pipeline, /\.\.\.\(resultNote \? \{ resultNote \} : \{\}\),[\s\S]*\.\.\.closeContext/);
});

test("顶部状态条区分昨日待收与昨日宽限期补录重算", () => {
  assert.equal(shouldOfferPreviousClose(true, 0, false), true);
  assert.equal(shouldOfferPreviousClose(false, 1, false), true);
  assert.equal(shouldOfferPreviousClose(true, 2, true), false);
  assert.equal(shouldOfferPreviousClose(false, 0, false), false);
  assert.equal(shouldOfferPreviousGraceCorrection(true, true, true), true);
  assert.equal(shouldOfferPreviousGraceCorrection(true, true, false), false);
  assert.equal(shouldOfferPreviousGraceCorrection(true, false, true), false);
  assert.match(todos, /previousNeedsClose \|\| diaryStatus\?\.previousGraceCorrectionAvailable/);
  assert.match(todos, /text: graceCorrection \? "补录重算" : "补收昨日"/);
  assert.match(todos, /plugin\.closeYesterday\(\)/);
  assert.match(calendar, /昨日补录中：只修正昨天真实完成的状态与数量/);
  assert.match(calendar, /完成补录并重算/);
  assert.match(calendar, /sourceLocked && !streakGrace/);
  assert.match(main, /isCalendarStreakGraceActive\(todo\.file\.basename\)[\s\S]*?isTodoLocked\(todo\)/);
  assert.match(main, /isCalendarStreakGraceActive\(owner\.file\.basename\)[\s\S]*?isTodoLocked\(owner\)/);
  assert.match(main, /isCalendarStreakGraceActive\(file\.basename\)[\s\S]*?isPathClosed\(file\.path\)/);
  const statusRule = /\.smart-record-supervisions\s*\{([^}]*)\}/.exec(styles)?.[1] ?? "";
  assert.match(statusRule, /display:\s*flex/);
  assert.match(statusRule, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(statusRule, /position:\s*sticky/);
});
