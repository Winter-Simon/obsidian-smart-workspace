import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buildOpinionMarkdown, opinionNextReviewDate, parseOpinionFrontmatter } from "../src/data/opinions.ts";
import { normalizeProjectDeadlineSelection, projectDeadlineCandidates, selectedProjectDeadlines } from "../src/data/calendar-project-deadlines.ts";
import { cloneDefaultSettings } from "../src/settings/model.ts";
import { clampSplitRatio, splitBounds } from "../src/render/split.ts";
import { quickCaptureBundledIdentityPath } from "../src/actions/focused-flashnote-capture.ts";

const root = new URL("../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), "utf8");

test("0.19.0 Help is sourced from the maintainable Markdown manual", () => {
  assert.equal(existsSync(new URL("../docs/USER_GUIDE.md", import.meta.url)), true);
  const manual = read("docs/USER_GUIDE.md");
  const generated = read("src/generated/user-guide.ts");
  assert.match(manual, /整体关系/);
  assert.match(manual, /周承诺/);
  assert.match(manual, /项目截止/);
  assert.match(generated, /Generated from docs\/USER_GUIDE\.md/);
  assert.match(read("src/settings/tab.ts"), /USER_GUIDE_MARKDOWN/);
});

test("0.19.0 Opinion Markdown has due dates, review trace, and the default folder", () => {
  const settings = cloneDefaultSettings();
  assert.equal(settings.opinionFolder, "个人工作区/发展与改革委员会/档案馆");
  assert.equal(opinionNextReviewDate("2026-09-13", 7), "2026-09-20");
  const markdown = buildOpinionMarkdown({ title: "测试意见", body: "依据", cycleDays: 14 }, "2026-09-13", "opinion-test");
  assert.match(markdown, /类型: 意见/);
  assert.match(markdown, /意见ID: opinion-test/);
  assert.match(markdown, /下次审议: 2026-09-27/);
  const item = parseOpinionFrontmatter({ 类型: "意见", 意见ID: "opinion-test", 状态: "审议中", 标题: "测试意见", 提出日期: "2026-09-13", 审议周期: 14, 下次审议: "2026-09-27" }, { path: "个人工作区/发展与改革委员会/档案馆/测试意见.md", basename: "测试意见" } as any, "依据", "2026-09-20");
  assert.equal(item?.due, false);
  assert.equal(item?.cycleDays, 14);
});

test("0.19.0 project deadline projection uses running project stable IDs and cleans stale selections", () => {
  const file = (path: string) => ({ path, basename: path.split("/").pop()?.replace(/\.md$/, "") ?? path });
  const projects = [
    { stableId: "P1", name: "项目一", dueDate: new Date("2026-09-20T12:00:00"), lifecycleState: "running", abolished: false, file: file("项目/一.md") },
    { stableId: "P2", name: "项目二", dueDate: new Date("2026-09-21T12:00:00"), lifecycleState: "completed", abolished: false, file: file("项目/二.md") }
  ] as any;
  const candidates = projectDeadlineCandidates(projects);
  assert.deepEqual(candidates.map((item) => [item.projectId, item.date]), [["P1", "2026-09-20"]]);
  assert.deepEqual(normalizeProjectDeadlineSelection(["P1", "P2", "P1", "stale"], candidates), ["P1"]);
  assert.equal(selectedProjectDeadlines(candidates, ["P1"], true).length, 1);
  assert.equal(selectedProjectDeadlines(candidates, ["P1"], false).length, 0);
});

test("0.19.2 Month presentation uses a persistent Stage with instant surface visibility", () => {
  const calendar = read("src/render/calendar.ts");
  const homepage = read("src/render/homepage.ts");
  const opinions = read("src/data/opinions.ts");
  assert.match(calendar, /CalendarShellState/);
  assert.match(calendar, /CalendarMonthModel/);
  assert.match(calendar, /patchDayInspector/);
  assert.match(calendar, /calendarDayInspectorOpen/);
  assert.doesNotMatch(calendar, /markCalendarPresentationMotionStart/);
  assert.match(homepage, /refreshCalendarStage/);
  assert.match(opinions, /来源意见/);
  assert.match(opinions, /setOpinionStatus\(app, opinion, "已转决议"/);
  assert.match(opinions, /await app\.vault\.create\(path, content\)/);
});

test("0.19.0 Today split clamps to practical left and right minimums and stacks narrowly", () => {
  const wide = splitBounds(1100, { minRatio: 0.32, maxRatio: 0.68, minLeftPx: 300, minRightPx: 420, dividerPx: 9 });
  assert.equal(wide.stacked, false);
  assert.equal(clampSplitRatio(0, 1100, { minRatio: 0.32, maxRatio: 0.68, minLeftPx: 300, minRightPx: 420, dividerPx: 9 }), 0.32);
  assert.equal(clampSplitRatio(1, 1100, { minRatio: 0.32, maxRatio: 0.68, minLeftPx: 300, minRightPx: 420, dividerPx: 9 }), 0.61);
  assert.equal(splitBounds(700, { minRatio: 0.32, maxRatio: 0.68, minLeftPx: 300, minRightPx: 420, dividerPx: 9 }).stacked, true);
});

test("0.19.1 Quick Capture defaults to the bundled PNG identity", () => {
  assert.equal(quickCaptureBundledIdentityPath("smart-workspace", "C:\\Vault"), "C:\\Vault\\smart-workspace\\assets\\obsidian.png");
  assert.match(read("src/settings/tab.ts"), /showOpenDialog/);
  assert.match(read("src/settings/tab.ts"), /copyNativeImageIntoVault/);
  assert.match(read("src/actions/focused-flashnote-capture.ts"), /Geometry\]\:\:Parse/);
});

test("0.19.0 Trend keeps raw observations discrete and the moving average primary", () => {
  const source = read("src/render/statistics.ts");
  const styles = read("styles.css");
  assert.match(source, /sws-statistics-trend-raw-stem/);
  assert.match(source, /buildRollingAverage\(points, 7\)/);
  assert.doesNotMatch(source, /sws-statistics-trend-raw-line/);
  assert.doesNotMatch(styles, /\.sws-statistics-trend-raw-line\s*\{/);
  assert.match(styles, /aspect-ratio:\s*2\.7\s*\/\s*1/);
});
