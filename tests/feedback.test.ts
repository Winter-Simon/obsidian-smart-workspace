import test from "node:test";
import assert from "node:assert/strict";
import { calculateDailyOutcome, gradeForScore, labelForGrade } from "../src/feedback/daily-outcome.ts";
import { calculateGuardStatus, guardDayCompletion } from "../src/feedback/guard.ts";
import { appendJourneyEvent, automaticJourneyEventId, filterJourneyEvents, parseJourneyEvents } from "../src/feedback/journey.ts";
import { compareWeeklyMomentum } from "../src/feedback/momentum.ts";
import type { GuardDayFact, JourneyEvent } from "../src/feedback/types.ts";
import { gradeClass, momentumPresentation, momentumVisibleKey, outcomeVisibleKey, visibleStateChanged } from "../src/feedback/presentation.ts";
import { evaluateClose } from "../src/feedback/close.ts";
import { calculateStreakStatus, isJournalComplete, isStreakQualified } from "../src/feedback/streak.ts";

test("今日战果按有效维度重新归一化且实时状态不计制度", () => {
  const live = calculateDailyOutcome({
    date: "2026-08-23",
    keyTasks: { completed: 2, total: 2 },
    projects: { completed: 0, total: 0 },
    todos: { completed: 1, total: 2 },
    habits: { completed: 1, total: 1 },
    discipline: { completed: 0, total: 1 }
  });
  assert.equal(live.state, "live");
  assert.equal(live.dimensions.projects, undefined);
  assert.equal(live.dimensions.discipline, undefined);
  assert.equal(live.score, 87.5);
  const locked = calculateDailyOutcome({ date: "2026-08-23", keyTasks: { completed: 1, total: 1 }, discipline: { completed: 0, total: 1 } }, true, "2026-08-23T22:00:00");
  assert.equal(locked.state, "locked");
  assert.equal(locked.score, 77.8);
  assert.equal(locked.lockedAt, "2026-08-23T22:00:00");
});

test("今日战果等级边界稳定", () => {
  const cases: Array<[number, string]> = [[100, "S"], [95, "S"], [94, "A+"], [90, "A+"], [89, "A"], [85, "A"], [84, "A-"], [80, "A-"], [79, "B+"], [75, "B+"], [74, "B"], [70, "B"], [69, "B-"], [65, "B-"], [64.999, "C+"], [60, "C+"], [59, "C"], [50, "C"], [49, "C-"], [40, "C-"], [39.999, "D"], [0, "D"]];
  cases.forEach(([score, grade]) => assert.equal(gradeForScore(score), grade, `${score} -> ${grade}`));
  assert.equal(labelForGrade("D"), "尚未起势");
});

test("五级战果和四种势能都有稳定视觉映射", () => {
  assert.deepEqual(["S", "A", "B", "C", "D"].map((grade) => gradeClass(grade as any)), [
    "sws-feedback-grade--s", "sws-feedback-grade--a", "sws-feedback-grade--b", "sws-feedback-grade--c", "sws-feedback-grade--d"
  ]);
  assert.deepEqual(["up", "flat", "down", "insufficient"].map((state) => momentumPresentation(state as any)), [
    { className: "sws-momentum--up", emoji: "🙂" },
    { className: "sws-momentum--flat", emoji: "😐" },
    { className: "sws-momentum--down", emoji: "🙁" },
    { className: "sws-momentum--insufficient", emoji: "" }
  ]);
});

test("等级和势能可见状态未变时不触发 patch", () => {
  const outcome = calculateDailyOutcome({ date: "2026-08-23", todos: { completed: 1, total: 2 } });
  const outcomeKey = outcomeVisibleKey(outcome);
  assert.equal(visibleStateChanged(outcomeKey, outcomeVisibleKey({ ...outcome, score: outcome.score + 1 })), false);
  const momentum = compareWeeklyMomentum([{ key: "projects", label: "项目", current: 40, previous: 60 }]);
  const momentumKey = momentumVisibleKey(momentum);
  assert.equal(visibleStateChanged(momentumKey, momentumVisibleKey({ ...momentum, reasons: ["说明变化"] })), false);
});

const rule = { requireRecord: true, requireClose: true, requireCoreHabit: true, coreHabitId: "H-1" };
const guard = (date: string, complete = true): GuardDayFact => ({ date, recordComplete: complete, closed: complete, coreHabitComplete: complete, rule });

test("守成缺一项不成立，只有待补实录时显示待确认", () => {
  assert.deepEqual(guardDayCompletion({ ...guard("2026-08-23"), coreHabitComplete: false }), { completed: 2, required: 3, confirmed: false, pending: false });
  assert.equal(guardDayCompletion({ ...guard("2026-08-23"), recordComplete: false }).pending, true);
});

test("财政核对默认不影响总守成，打开后才计入", () => {
  assert.deepEqual(guardDayCompletion({ ...guard("2026-08-23"), financeReconciled: false }), { completed: 3, required: 3, confirmed: true, pending: false });
  const withFinance = { ...rule, requireFinanceReconcile: true };
  assert.deepEqual(guardDayCompletion({ ...guard("2026-08-23"), financeReconciled: false, rule: withFinance }), { completed: 3, required: 4, confirmed: false, pending: false });
  assert.deepEqual(guardDayCompletion({ ...guard("2026-08-23"), financeReconciled: true, rule: withFinance }), { completed: 4, required: 4, confirmed: true, pending: false });
});

test("守成计算当前、最佳、累计并支持次日补写回填", () => {
  const facts = [guard("2026-08-18"), guard("2026-08-19"), guard("2026-08-20", false), guard("2026-08-21"), guard("2026-08-22"), guard("2026-08-23")];
  let status = calculateGuardStatus(facts, "2026-08-23");
  assert.deepEqual([status.currentStreak, status.bestStreak, status.totalDays], [3, 3, 5]);
  facts[2] = guard("2026-08-20");
  status = calculateGuardStatus(facts, "2026-08-23");
  assert.deepEqual([status.currentStreak, status.bestStreak, status.totalDays], [6, 6, 6]);
});

test("本周势能有死区、方向、解释与数据不足状态", () => {
  assert.equal(compareWeeklyMomentum([]).state, "insufficient");
  assert.equal(compareWeeklyMomentum([{ key: "keyTasks", label: "今日要事完成率", current: 74, previous: 70 }]).state, "flat");
  const up = compareWeeklyMomentum([
    { key: "keyTasks", label: "今日要事完成率", current: 82, previous: 70 },
    { key: "habits", label: "习惯完成率", current: 90, previous: 80 }
  ]);
  assert.equal(up.state, "up");
  assert.ok(up.reasons.some((reason) => reason.includes("改善")));
  assert.equal(compareWeeklyMomentum([
    { key: "projects", label: "项目计划达成", current: 50, previous: 70 },
    { key: "guard", label: "守成率", current: 40, previous: 60 }
  ]).state, "down");
});

function event(overrides: Partial<JourneyEvent> = {}): JourneyEvent {
  return { id: automaticJourneyEventId("project", "P-1", "completed"), date: "2026-08-23", type: "project", importance: "landmark", title: "项目结项", description: "项目生命周期完成", sourceType: "project", sourceId: "P-1", sourcePath: "项目/甲.md", autoGenerated: true, ...overrides };
}

test("历程按年月写入、自动 ID 幂等并保留用户备注", () => {
  const first = appendJourneyEvent("# 历程\n\n用户总注记\n", event());
  const withNote = first.replace("  <!-- sws:journey", "  - 用户补充：保留此句\n  <!-- sws:journey");
  const second = appendJourneyEvent(withNote, event());
  assert.equal(second, withNote);
  assert.match(second, /## 2026\n\n### 2026-08/);
  assert.match(second, /用户补充：保留此句/);
  const parsed = parseJourneyEvents(second);
  assert.equal(parsed.length, 1);
  assert.equal(filterJourneyEvents(parsed, "project").length, 1);
  assert.equal(filterJourneyEvents(parsed, "life").length, 0);
});

test("旧生平事件使用自定分类并可筛选", () => {
  const content = appendJourneyEvent("", event({ id: automaticJourneyEventId("life", "2026-08-23", "首场模考"), type: "life", title: "首场模考", sourcePath: "", sourceId: "", autoGenerated: false }));
  assert.match(content, /｜自定｜首场模考/);
  assert.equal(filterJourneyEvents(parseJourneyEvents(content), "life").length, 1);
});

test("反馈 UI 与减少动态效果的结构契约存在", async () => {
  const { readFile } = await import("node:fs/promises");
  const workspace = await readFile(new URL("../src/render/workspace.ts", import.meta.url), "utf8");
  const dossier = await readFile(new URL("../src/render/dossier.ts", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(workspace, /sws-feedback-strip/);
  assert.match(workspace, /sws-feedback-close/);
  assert.match(workspace, /sws-today-progress/);
  assert.ok(workspace.indexOf('renderTodayProgress(strip, report.outcome.score)') < workspace.indexOf('className: "sws-feedback-close"'));
  assert.doesNotMatch(workspace, /本周势能/);
  assert.match(dossier, /sws-project-history-structural/);
  assert.doesNotMatch(dossier, /sws-project-v4-event-row/);
  assert.doesNotMatch(workspace, /打开历程/);
  assert.match(styles, /prefers-reduced-motion:\s*reduce/);
  assert.match(styles, /sws-feedback-motion-off/);
  assert.match(styles, /sws-feedback-strip/);
  assert.match(styles, /grid-template-columns:\s*repeat\(4/);
  assert.match(styles, /white-space:\s*nowrap/);
  assert.doesNotMatch(styles, /sws-feedback-motion-(?:subtle|moderate)[^{]*\.sws-(?:feedback-strip|daily-outcome|milestone|journey-event)/s);
});

test("收卷行与习惯行共享首列和七日状态列", async () => {
  const { readFile } = await import("node:fs/promises");
  const [workspace, styles] = await Promise.all([
    readFile(new URL("../src/render/workspace.ts", import.meta.url), "utf8"),
    readFile(new URL("../styles.css", import.meta.url), "utf8")
  ]);
  assert.match(workspace, /roll\.createSpan\(\{ text: "收卷", cls: "smart-natural-week-name" \}\)/);
  assert.match(workspace, /createDiv\("smart-habit-week"\)/);
  assert.match(workspace, /row\.createSpan\("smart-natural-week-name smart-habit-week-name"\)/);
  assert.match(styles, /\.smart-natural-week-header,\s*\.smart-natural-week-row\s*\{[\s\S]*grid-template-columns:\s*minmax\(7rem, 1fr\) repeat\(7, minmax\(1\.8rem, 2\.5rem\)\);[\s\S]*gap:\s*0\.2rem;/);
  assert.match(styles, /\.smart-natural-week-name\s*\{[^}]*display:\s*flex[^}]*justify-content:\s*flex-start[^}]*width:\s*100%[^}]*text-align:\s*left/s);
  assert.doesNotMatch(styles, /\.smart-habit-week-row\s*\{[^}]*grid-template-columns/s);
  assert.doesNotMatch(styles, /\.smart-habit-week-row\s*\{[^}]*gap:\s*0\.3rem/s);
});

test("用户可见一级导航使用今日与审议", async () => {
  const { readFile } = await import("node:fs/promises");
  const header = await readFile(new URL("../src/render/header.ts", import.meta.url), "utf8");
  assert.match(header, /id: "dispatch", label: "今日"/);
  assert.match(header, /id: "review", label: "审议"/);
  assert.doesNotMatch(header, /调度台/);
});

test("收卷先写入关闭事实，再按进度和守成判定圆满且不可重复升级", () => {
  assert.deepEqual(evaluateClose({ wasClosed: false, progress: 100, guardConfirmed: true, previouslyPerfect: false }), { shouldLockOutcome: true, perfectClose: true });
  assert.deepEqual(evaluateClose({ wasClosed: false, progress: 63, guardConfirmed: true, previouslyPerfect: false }), { shouldLockOutcome: true, perfectClose: false });
  assert.deepEqual(evaluateClose({ wasClosed: true, progress: 100, guardConfirmed: true, previouslyPerfect: false }), { shouldLockOutcome: false, perfectClose: false });
  assert.deepEqual(evaluateClose({ wasClosed: true, progress: 100, guardConfirmed: true, previouslyPerfect: true }), { shouldLockOutcome: false, perfectClose: true });
});

test("Streak 只由日记完整与 65% 基线共同决定", () => {
  assert.equal(isStreakQualified(65, true), true);
  assert.equal(isStreakQualified(64.999, true), false);
  assert.equal(isStreakQualified(95, false), false);
  assert.equal(isStreakQualified(100, true), true);
  assert.equal(isJournalComplete({ missingRequiredProperties: [], recordComplete: true, closed: false }), true, "close is not implicitly required");
  assert.equal(isJournalComplete({ missingRequiredProperties: ["睡觉时间"], recordComplete: true }), false);
  assert.equal(isJournalComplete({ missingRequiredProperties: [], recordComplete: true, closed: false, requireClose: true }), false);
  assert.equal(isJournalComplete({ missingRequiredProperties: [], recordComplete: false, requireRecord: false }), true);
  const facts = [
    { date: "2026-09-08", progress: 68, journalComplete: true },
    { date: "2026-09-09", progress: 64, journalComplete: true },
    { date: "2026-09-10", progress: 95, journalComplete: false },
    { date: "2026-09-11", progress: 77, journalComplete: true },
    { date: "2026-09-12", progress: 65, journalComplete: true }
  ];
  const status = calculateStreakStatus(facts, "2026-09-12");
  assert.equal(status.current, 2);
  assert.equal(status.best, 2);
  assert.equal(status.total, 3);
  assert.equal(status.todayQualified, true);
});
