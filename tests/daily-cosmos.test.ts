import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyCosmosHasComet, dailyCosmosPlanetCounts, streakCosmosProgress } from "../src/render/daily-cosmos-model.ts";
import { calculateTodayProgress, updateTodayScoreItemLeaf } from "../src/feedback/today-progress.ts";
import { gradeForScore } from "../src/feedback/daily-outcome.ts";
import { readFile } from "node:fs/promises";

test("daily cosmos: deterministic non-decreasing 0–9 planets and three occupied rings", () => {
  let last = 0;
  for (let progress = 0; progress <= 100; progress++) {
    const counts = dailyCosmosPlanetCounts(progress);
    const total = counts.reduce((sum, count) => sum + count, 0);
    assert.ok(total >= last && total <= 9);
    assert.ok(counts.every((count) => count >= 0 && count <= 3));
    assert.ok(!counts[1] || counts[0] === 3);
    assert.ok(!counts[2] || counts[1] === 3);
    last = total;
  }
  assert.deepEqual(dailyCosmosPlanetCounts(0), [0, 0, 0]);
  assert.deepEqual(dailyCosmosPlanetCounts(10), [1, 0, 0]);
  assert.deepEqual(dailyCosmosPlanetCounts(30), [3, 0, 0]);
  assert.deepEqual(dailyCosmosPlanetCounts(60), [3, 3, 0]);
  assert.deepEqual(dailyCosmosPlanetCounts(90), [3, 3, 3]);
});

test("daily cosmos: comet is a strict 100% reward; bad progress fails closed", () => {
  for (const progress of [0, 10, 90, 99, 99.99]) assert.equal(dailyCosmosHasComet(progress), false);
  assert.equal(dailyCosmosHasComet(100), true);
  for (const input of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(dailyCosmosPlanetCounts(input), [0, 0, 0]);
    assert.equal(dailyCosmosHasComet(input), false);
  }
});

test("streak first phase: one planet per day 1–9 and the original comet on day 10", () => {
  for (let day = 0; day <= 12; day++) {
    const projected = streakCosmosProgress(day);
    assert.equal(projected, Math.min(day, 10) * 10);
    assert.equal(dailyCosmosPlanetCounts(projected).reduce((sum, count) => sum + count, 0), Math.min(day, 9));
    assert.equal(dailyCosmosHasComet(projected), day >= 10);
  }
  for (const value of [NaN, Infinity, -Infinity, -1]) assert.equal(streakCosmosProgress(value), 0);
  assert.equal(streakCosmosProgress(1.9), 10);
  assert.equal(streakCosmosProgress(999), 100);
});

test("grade thresholds match the canonical daily scoring for live and final states", () => {
  const sample = [0, 39.9, 40, 50, 60, 65, 70, 75, 80, 85, 90, 95, 100];
  assert.deepEqual(sample.map(gradeForScore), ["D", "D", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+", "S", "S"]);
});

test("optimistic score projection follows canonical weighted scoring for rapid toggles", () => {
  const weights = { keyTasks: 40, projectPlans: 25, normalTodos: 0, habits: 15 };
  const items = ["first", "second"].map(id => ({
    id, name: id, category: "keyTasks" as const, sourceType: "todo" as const,
    sourceId: id, progress: 0, weight: 40,
    childLeafIds: [id], units: [{ id, category: "keyTasks" as const, progress: 0 }]
  }));
  const first = updateTodayScoreItemLeaf(items, "first", 1);
  assert.equal(calculateTodayProgress(first, weights).value, 50);
  const both = updateTodayScoreItemLeaf(first, "second", 1);
  assert.equal(calculateTodayProgress(both, weights).value, 100);
  assert.equal(calculateTodayProgress(updateTodayScoreItemLeaf(both, "first", 0), weights).value, 50);
  assert.equal(calculateTodayProgress(items, weights).value, 0);
});

test("checkbox preview, relocated cosmos layout and stable star transitions", async () => {
  const [todoSource, mainSource, railSource, cosmosSource, css] = await Promise.all([
    readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/workspace.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/daily-cosmos.ts", import.meta.url), "utf8"),
    readFile(new URL("../styles.css", import.meta.url), "utf8")
  ]);
  const change = todoSource.slice(todoSource.indexOf('checkbox.addEventListener("change", async'), todoSource.indexOf("const children = todo.children", todoSource.indexOf('checkbox.addEventListener("change", async')));
  assert.ok(change.indexOf("previewTodayTodoCompletion(todo, requested)") < change.indexOf("await plugin.completeTodo"));
  assert.match(change, /previewTodayTodoCompletion\(todo, null\)/);
  assert.match(mainSource, /calculateTodayProgress\(items, report\.todayProgress\.weights\)/);
  assert.match(railSource, /export function patchDailyCosmosProgress/);
  assert.match(railSource, /sws-daily-outcome sws-today-grade-indicator/);
  assert.match(railSource, /setTodayGradeIndicator\(grade, gradeForScore\(value\), false\)/);
  assert.match(railSource, /outcomeVisibleKey\(report\.outcome\)/);
  assert.doesNotMatch(railSource.slice(railSource.indexOf("function renderTodayProgress(")), /cls: "sws-today-progress-value"/);
  assert.match(css, /\.sws-today-grade-indicator \.sws-feedback-grade \{/);
  assert.doesNotMatch(css, /\.sws-today-grade-indicator \.sws-feedback-grade::before/);
  assert.match(railSource, /rail\.createDiv\("sws-mainline-cosmos"\)/);
  assert.match(railSource, /renderMainlineRail\(plugin, staging, data, oldCosmos\)/);
  assert.match(railSource, /cosmosArea\.appendChild\(reuseCosmos\)/);
  assert.match(railSource, /streakCosmosProgress\(data\.report\.streak\.current\)/);
  assert.match(railSource, /streakCosmosProgress\(report\.streak\.current\)/);
  const preview = railSource.slice(railSource.indexOf("export function patchDailyCosmosProgress"), railSource.indexOf("function setTodayGradeIndicator"));
  assert.doesNotMatch(preview, /patchDailyCosmos\(/);
  assert.doesNotMatch(preview, /sws-mainline-cosmos-percent/);
  assert.match(railSource, /连续坚持 · 点击查看/);
  assert.match(cosmosSource, /Streak · 连续坚持/);
  assert.doesNotMatch(railSource.slice(railSource.indexOf("function renderTodayProgress(")), /renderDailyCosmos\(cosmosButton/);
  assert.doesNotMatch(railSource, /renderStreakFlame|sws-streak-flame/);
  assert.match(cosmosSource, /r: 7\.8 - index \* \.65/);
  assert.match(cosmosSource, /classList\.toggle\("is-visible", slot < counts\[index\]\)/);
  assert.match(cosmosSource, /pathLength: 100/);
  assert.doesNotMatch(cosmosSource, /replaceChildren\(\)/);
  assert.match(css, /\.sws-mainline-rail \.sws-daily-cosmos-button\s*\{[\s\S]*?width: 112px;\s*height: 112px;/);
  assert.match(css, /\.sws-daily-cosmos-svg\.is-animated \.sws-cosmos-orbit/);
  assert.match(css, /\.sws-daily-cosmos-svg\.is-animated \.sws-cosmos-planet/);
  assert.match(css, /\.smart-homepage-root \.sws-today-status-rail\s*\{[\s\S]*?min-height: 46px;/);
});
