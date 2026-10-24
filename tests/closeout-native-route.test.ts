import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const home = readFileSync(new URL("../src/render/homepage.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../src/data/route-loader-plan.ts", import.meta.url), "utf8");
const editor = readFileSync(new URL("../src/actions/daily-close-modal.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("closeout is a real workspace route, not a floating Modal", () => {
  assert.match(main, /SmartWorkspaceLevel = [^\n]*"closeout"/);
  assert.match(route, /WorkspaceRoute = [^\n]*"closeout"/);
  assert.match(main, /this\.workspaceLevel = "closeout";\s*this\.patchWorkspaceNavigationPending\("closeout"\);\s*const showing = this\.openSmartHomepage\("keep"\)/);
  const start = main.indexOf("async closeToday(): Promise<void>");
  const body = main.slice(start, main.indexOf("/** An embedded closeout editor", start));
  assert.ok(body.indexOf('const showing = this.openSmartHomepage("keep")') < body.indexOf("const existingDiary"));
  assert.match(body, /Promise\.all\(\[[\s\S]*readDailySidecar[\s\S]*loadTemporaryDrafts[\s\S]*loadProjectDispatchData[\s\S]*loadDiaryOverviewDate/);
  assert.match(body, /loadThoughtLibrarySnapshots\(this\.app, date\)/);
  assert.match(body, /appendCloseoutThoughtSnapshots\(materials, content, \[\.\.\.drafts, \.\.\.thoughtSnapshots\]\)/);
  assert.match(main, /token !== this\.dailyCloseLoadToken/);
  assert.match(main, /editor\.setLoading\(true\)/);
  assert.match(main, /editor\.hydrate\(/);
  assert.match(home, /level === "closeout"[\s\S]*?sws-closeout-page-host/);
  assert.match(home, /shell\.replaceChildren[\s\S]*?plugin\.mountCloseoutPage\(host\)/);
  assert.match(editor, /mountPage\(host: HTMLElement, onExit: \(\) => void\)/);
  assert.match(editor, /host\.appendChild\(this\.contentEl\)/);
  assert.doesNotMatch(main, /const modal = new DailyCloseModal[\s\S]{0,350}modal\.open\(\)/);
});

test("closeout preserves original commit callback and navigation safety", () => {
  assert.match(main, /this\.closeDay\(date, null, input, correctionMode/);
  assert.match(main, /this\.dailyCloseEditor = null/);
  assert.match(main, /await this\.navigateBack\(\)/);
  assert.match(main, /snapshot\.workspaceLevel === "closeout" && !this\.dailyCloseEditor/);
  assert.match(editor, /this\.onConfirm\(\{/);
  assert.match(editor, /if \(this\.demoActive\)[\s\S]*?this\.exitEditor\(\);/);
  assert.match(editor, /if \(saved\) this\.exitEditor\(\)/);
});

test("right writing tools use built-in font tokens and inline category labels, not native selector", () => {
  assert.match(editor, /sws-closeout-page-filter/);
  assert.match(editor, /const toolbar = toolsTop\.createDiv/);
  assert.match(editor, /this\.sourceFilters = toolsTop\.createDiv/);
  assert.match(editor, /this\.sourceFilters\.hidden = details !== this\.sourceDetails/);
  assert.match(home, /pageContextLabel = "实录"/);
  assert.match(home, /pageContextText = plugin\.getCloseoutDate\(\)\.replace/);
  assert.doesNotMatch(editor, /host\.createDiv\("sws-closeout-page-nav"\)/);
  assert.match(main, /event\.key === "Escape" && !event\.defaultPrevented && !event\.isComposing/);
  assert.doesNotMatch(editor, /\.createEl\("select"/);
  assert.match(css, /sws-closeout-page-host/);
  assert.match(css, /sws-closeout-page-filter/);
  assert.match(css, /var\(--sws-font-body/);
  assert.match(css, /var\(--sws-font-display/);
  assert.match(css, /grid-template-columns: minmax\(292px, \.8fr\) minmax\(0, 1\.65fr\)/);
  assert.match(css, /\.sws-closeout-v12-material-scroll[\s\S]*?overflow-y: auto/);
  assert.match(css, /smart-workspace-content\[data-smart-workspace-level="closeout"\][\s\S]*?overflow: hidden !important/);
});
