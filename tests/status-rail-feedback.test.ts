import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flameStage, historyAttention, pendingHistoricalResponseCount } from "../src/render/status-rail-state.ts";
import type { DailyGapHistoryEntry } from "../src/data/daily-gap.ts";

function gap(date: string, ids: string[], responded: string[] = [], state: "no-commitment" | "no-progress" = "no-progress"): DailyGapHistoryEntry {
  return { date, snapshot: {
    version: 1, updatedAt: date, finalized: true, dayState: state,
    commitmentItems: ids.map((id) => ({
      id, title: id, state: "unresolved" as const,
      ...(responded.includes(id) ? { response: { kind: "abandoned" as const, respondedAt: date } } : {})
    })),
    commitments: { total: ids.length, completed: 0, deferred: 0, abandoned: 0, unresolved: ids.length },
    projects: { expected: 0, advanced: 0, unadvanced: 0 },
    records: { count: 1 }
  } };
}

test("flame stages follow consecutive days without altering the number", () => {
  assert.deepEqual([-2, 0, 1, 2, 3, 6, 7, 13, 14, 40, Number.NaN].map(flameStage),
    ["out", "out", "spark", "spark", "steady", "steady", "bright", "bright", "full", "full", "out"]);
});

test("historical reminder counts only actionable unanswered commitments", () => {
  const entries = [
    gap("2026-10-07", ["a", "b"], ["a"]),
    gap("2026-10-06", [], [], "no-commitment"),
    gap("2026-10-05", ["c", "d"], ["d"])
  ];
  const summary = historyAttention(entries);
  assert.equal(summary.count, 2);
  assert.equal(summary.affectedDays, 2);
  assert.equal(summary.signature, "2026-10-05:c|2026-10-07:b");
  assert.equal(pendingHistoricalResponseCount(entries[0]!.snapshot), 1);
  assert.equal(historyAttention([...entries].reverse()).signature, summary.signature);
  assert.equal(historyAttention(entries.map((e) => gap(e.date, [], [], "no-commitment"))).count, 0);
});

test("replying to old commitments reduces the count and changes the attention signature", () => {
  const before = historyAttention([gap("2026-10-07", ["a", "b"])]);
  const after = historyAttention([gap("2026-10-07", ["a", "b"], ["a"])]);
  assert.equal(before.count, 2);
  assert.equal(after.count, 1);
  assert.notEqual(after.signature, before.signature);
  assert.equal(historyAttention([gap("2026-10-07", ["a", "b"], ["a", "b"])]).count, 0);
});

test("legacy snapshots retain their existing unresolved-count fallback", () => {
  const entry = gap("2026-10-04", []);
  delete entry.snapshot.commitmentItems;
  entry.snapshot.commitments.unresolved = 3;
  assert.equal(historyAttention([entry]).count, 3);
});

test("no record alone counts as outstanding, even without any commitments", () => {
  const entry = gap("2026-10-06", [], [], "no-commitment");
  entry.snapshot.records.count = 0;
  const result = historyAttention([entry]);
  assert.deepEqual({count: result.count, commitments: result.commitments, unadvancedProjects: result.unadvancedProjects, missingRecords: result.missingRecords, affectedDays: result.affectedDays},
    {count: 1, commitments: 0, unadvancedProjects: 0, missingRecords: 1, affectedDays: 1});
  assert.equal(result.signature, "2026-10-06:record");
  entry.snapshot.records.count = 1;
  assert.equal(historyAttention([entry]).count, 0);
});

test("unadvanced projects and missing records are included alongside unresponded tasks", () => {
  const entry = gap("2026-10-07", ["todo-1", "todo-2"], ["todo-2"]);
  entry.snapshot.projectItems = [{ projectId: "project-1", projectName: "项目", state: "unadvanced", actions: ["行动"] }];
  entry.snapshot.projects = { expected: 1, advanced: 0, unadvanced: 1 };
  entry.snapshot.records.count = 0;
  const result = historyAttention([entry]);
  assert.equal(result.count, 3);
  assert.equal(result.commitments, 1);
  assert.equal(result.unadvancedProjects, 1);
  assert.equal(result.missingRecords, 1);
  assert.ok(result.signature.includes(":project:project-1"));
  entry.snapshot.projectItems[0]!.state = "advanced";
  entry.snapshot.records.count = 1;
  assert.equal(historyAttention([entry]).count, 1);
});

test("five flame stages have visibly different source silhouettes", () => {
  const shapes = readFileSync("src/render/streak-flame.ts", "utf8");
  const groups = [...shapes.matchAll(/stage: "(out|spark|steady|bright|full)", paths: \[([\s\S]*?)\]\s*\}/g)];
  assert.equal(groups.length, 5);
  const contours = groups.map(([, , body]) => /cls: "contour(?: filled)?", d: "([^"]+)"/.exec(body!)?.[1]);
  assert.ok(contours.every(Boolean));
  assert.equal(new Set(contours).size, 5, "each stage has its own contour, not just different fill opacity");
  assert.doesNotMatch(groups[0]![2]!, /cls: "slash"/, "zero Streak must show an unlit flame, not a crossed-out warning");
  assert.match(groups[4]![2]!, /cls: "sparkle"/);
});

test("status rail leaves Streak flame out and reuses project dispatch motion until gaps resolve", () => {
  const source = readFileSync("src/render/workspace.ts", "utf8");
  const css = readFileSync("styles.css", "utf8");
  assert.doesNotMatch(source, /renderStreakFlame\(flame\)/);
  assert.doesNotMatch(source, /guard\.dataset\.flameStage = flameStage/);
  assert.match(source, /renderTodayProgress\(plugin, strip, report\)/);
  assert.match(source, /renderHistoryAttention\(plugin, strip, gapHistory\)/);
  assert.match(source, /plugin\.openDailyGapHistory\(\)/);
  assert.match(source, /action\.toggleClass\("has-pending", pending\)/);
  assert.match(source, /action\.toggleClass\("is-clear", !pending\)/);
  assert.match(css, /button\.sws-history-attention\.has-pending\s*\{[^}]*animation: sws-project-dispatch-float 3\.15s/);
  assert.match(css, /button\.sws-history-attention\.has-pending svg\s*\{[^}]*animation: sws-project-dispatch-glyph 3\.15s/);
  assert.match(css, /button\.sws-history-attention\.has-pending::before\s*\{[^}]*animation: sws-project-dispatch-ripple 3\.15s/);
  assert.match(css, /button\.sws-today-project-dispatch-trigger\.is-pending\s*\{[^}]*animation: sws-project-dispatch-float 3\.15s/);
  assert.doesNotMatch(css, /sws-history-nudge 7\.2s/, "old hardly visible jump must not remain");
  assert.match(css, /prefers-reduced-motion:[\s\S]*button\.sws-history-attention\.has-pending::before \{ animation: none;/);
  assert.match(css, /sws-streak-ignite 430ms/);
  assert.match(css, /\.sws-today-status-rail \.sws-today-progress-value \{[\s\S]*?min-width: 0;[\s\S]*?text-align: left;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("今日收卷使用轻量盖章图标，已收卷仍显示完成态，不改变操作", () => {
  const source = readFileSync("src/render/workspace.ts", "utf8");
  const css = readFileSync("styles.css", "utf8");
  assert.match(source, /setIcon\(button, closed \? "check-check" : "stamp"\)/);
  assert.match(source, /disabled: report\.closed, onClick: \(\) => plugin\.closeToday\(\)/);
  assert.match(css, /\.sws-feedback-close svg \{ width: 18px; height: 18px; stroke-width: 1\.6; \}/);
  assert.match(css, /button\.sws-feedback-close[\s\S]*?box-shadow: none;/);
});
