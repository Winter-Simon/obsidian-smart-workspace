import test from "node:test";
import assert from "node:assert/strict";
import { getWorkspaceDisplayName } from "../src/utils/display.ts";
import { buildNaturalWeekAxis } from "../src/data/natural-week.ts";
import { navigateHistoryBack, navigateHistoryForward, navigateTo, type NavigationHistory } from "../src/data/navigation.ts";
import { deviationText } from "../src/data/display-format.ts";
import { reviewSectionTitleClasses, reviewStructureClasses } from "../src/data/review-style.ts";

test("工作区显示名称仅移除受支持的日期前缀", () => {
  assert.equal(getWorkspaceDisplayName("2026-08-21-关于ABC的决议.md"), "关于ABC的决议");
  assert.equal(getWorkspaceDisplayName("2026-08-21_项目.md"), "项目");
  assert.equal(getWorkspaceDisplayName("2026.08.21-项目.md"), "项目");
  assert.equal(getWorkspaceDisplayName("20260821-项目.md"), "项目");
  assert.equal(getWorkspaceDisplayName("2026年规划.md"), "2026年规划");
});

test("自然周始终为周一至周日并正确标记今日", () => {
  for (const value of ["2026-08-17", "2026-08-21", "2026-08-23", "2026-12-31", "2027-01-01"]) {
    const axis = buildNaturalWeekAxis(new Date(`${value}T12:00:00`));
    assert.deepEqual(axis.map((day) => day.weekday), ["一", "二", "三", "四", "五", "六", "日"]);
    assert.equal(axis.filter((day) => day.today).length, 1);
    assert.equal(axis.find((day) => day.today)?.date, value);
  }
  assert.deepEqual(buildNaturalWeekAxis(new Date("2026-08-31T12:00:00")).map((day) => day.date), [
    "2026-08-31", "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"
  ]);
  assert.deepEqual(buildNaturalWeekAxis(new Date("2026-12-31T12:00:00")).map((day) => day.date), [
    "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"
  ]);
});

test("内部导航支持后退、前进、去重和新分支", () => {
  let history: NavigationHistory<{ key: string }> = { current: { key: "A" }, back: [], forward: [] };
  history = navigateTo(history, { key: "B" });
  history = navigateTo(history, { key: "C" });
  history = navigateHistoryBack(history);
  assert.equal(history.current.key, "B");
  history = navigateHistoryBack(history);
  assert.equal(history.current.key, "A");
  history = navigateHistoryForward(history);
  assert.equal(history.current.key, "B");
  history = navigateTo(history, { key: "B" });
  assert.equal(history.back.length, 1);
  history = navigateTo(history, { key: "D" });
  assert.equal(history.forward.length, 0);
});

test("项目偏差统一为百分比文案", () => {
  assert.equal(deviationText(0.10), "领先10%");
  assert.equal(deviationText(0.025), "领先2.5%");
  assert.equal(deviationText(-0.07), "落后7%");
});

test("正式决议与项目审议复用同一套审议基础结构", () => {
  const formal = reviewStructureClasses();
  const project = reviewStructureClasses({ list: "smart-project-review-list", row: "smart-project-row" });
  assert.ok(project.list.split(" ").includes(formal.list));
  assert.ok(project.row.split(" ").includes(formal.row));
  assert.equal(project.main, formal.main);
});

test("决议审议和项目审议使用统一标题基础 class，仅 modifier 区分颜色", () => {
  const decision = reviewSectionTitleClasses("decision");
  const project = reviewSectionTitleClasses("project");
  assert.ok(decision.split(" ").includes("smart-review-section-title"));
  assert.ok(project.split(" ").includes("smart-review-section-title"));
  assert.notEqual(decision, project);
});
