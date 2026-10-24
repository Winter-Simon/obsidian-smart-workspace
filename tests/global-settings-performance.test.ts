import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { visibleWorkspaceLevel } from "../src/data/navigation.ts";
import { SETTINGS_CATEGORIES, SETTING_PLACEMENTS } from "../src/settings/presentation.ts";

const read = (path: string): string => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("retired Collection has no route, no setting toggle and no runtime reward writes", () => {
  const header = read("src/render/header.ts");
  const main = read("src/main.ts");
  const homepage = read("src/render/homepage.ts");
  const settings = read("src/settings/tab.ts");
  assert.equal(existsSync(new URL("../src/render/collection.ts", import.meta.url)), false);
  assert.doesNotMatch(header, /id: "collection"|collectionGate/);
  assert.doesNotMatch(homepage, /renderCollectionWorkspace|dataset\.collectionEnabled/);
  assert.doesNotMatch(settings, /物理馆藏奖励（实验）/);
  assert.match(main, /focusRewardsEnabled: \(\) => false/);
  assert.equal(SETTING_PLACEMENTS.focusCollectionRewardsEnabled.exposure, "legacy");
  for (const wasEnabled of [true, false, undefined]) assert.equal(visibleWorkspaceLevel("collection", wasEnabled), "dispatch");
  assert.match(read("src/focus/collection-economy.ts"), /COLLECTION_ECONOMY_PATH/);
  assert.match(read("src/settings/model.ts"), /focusCollectionRewardsEnabled: boolean/);
});

test("appearance and shortcuts are top-level discoverable without adding settings", () => {
  const tab = read("src/settings/tab.ts");
  assert.deepEqual(SETTINGS_CATEGORIES.slice(0, 2).map((item) => item.id), ["common", "appearance"]);
  assert.match(tab, /jumpTo\("外观", "appearance", "interface"\)/);
  assert.match(tab, /jumpTo\("全局快捷键", "common", "shortcuts"\)/);
  assert.match(tab, /help\.addEventListener\("click", \(\) => new UserGuideModal/);
  assert.match(tab, /private activeCategory: SettingsCategoryId = "appearance"/);
  assert.match(tab, /private appendSearchResult\(entry: SettingsSearchEntry\)/);
  assert.match(tab, /matches\.slice\(0, displayLimit\)/);
  assert.match(tab, /matches\.slice\(displayLimit\)/);
});

test("settings search no longer forces repeated layout or creates the whole result list on every keypress", () => {
  const tab = read("src/settings/tab.ts");
  const searchIndex = tab.slice(tab.indexOf("private buildSearchIndex"), tab.indexOf("private locateSearchEntry"));
  assert.doesNotMatch(searchIndex, /\.innerText/);
  assert.match(searchIndex, /\.textContent\?\.trim\(\)/);
  assert.match(searchIndex, /const displayLimit = 24/);
  assert.match(searchIndex, /显示其余 /);
});

test("settings have no redundant one-off navigation rows and subpages scan sections once", () => {
  const tab = read("src/settings/tab.ts");
  assert.doesNotMatch(tab, /this\.section\(parent, "shortcuts", "快捷入口"/);
  assert.doesNotMatch(tab, /this\.section\(parent, "help-rules", "帮助与规则"/);
  const selector = tab.slice(tab.indexOf("private selectSettingsSubpage("), tab.indexOf("private selectCategory("));
  assert.match(selector, /const sections = pane\.querySelectorAll/);
  assert.match(selector, /const present = new Set/);
  assert.doesNotMatch(selector, /SETTINGS_SUBPAGES\[category\]\.filter[\s\S]*?Array\.from\(pane\.querySelectorAll/);
});

test("removed Collection has no orphan styles that slow all-route CSS parsing", () => {
  const css = read("styles.css");
  assert.doesNotMatch(css, /\.sws-collection-workspace\s*\{|@container sws-collection/);
  assert.match(css, /\.sws-focus-week-trend\s*\{/);
});

test("vault path suggestions preserve fresh file order, filter before allocating and stop at the original 50 cap", () => {
  const tab = read("src/settings/tab.ts");
  const body = tab.slice(tab.indexOf("getSuggestions(query: string): string[]"), tab.indexOf("renderSuggestion(value: string"));
  assert.match(body, /for \(const file of files\)/);
  assert.match(body, /if \(matches\.length === 50\) break/);
  assert.doesNotMatch(body, /\.map\(|\.filter\(/);
  assert.match(body, /this\.app\.vault\.getAllLoadedFiles\(\)/);
  assert.match(body, /this\.app\.vault\.getFiles\(\)/);
});

test("image suggestions stop at the original 100 matches without allocating whole-vault filtered arrays", () => {
  const tab = read("src/settings/tab.ts");
  const start = tab.indexOf("class VaultImageSuggestModal");
  const body = tab.slice(start, tab.indexOf("renderSuggestion(file: TFile", start));
  assert.match(body, /for \(const file of this\.app\.vault\.getFiles\(\)\)/);
  assert.match(body, /if \(matches\.length === 100\) break/);
  assert.doesNotMatch(body, /\.filter\(/);
});

test("idle Focus ticks skip rebuilding identical static DOM but retain active timer updates", () => {
  const workspace = read("src/render/workspace.ts");
  const body = workspace.slice(workspace.indexOf("export function patchTodayFocus("), workspace.indexOf("export function refreshTodayFocusHistory("));
  assert.match(body, /if \(!executing && target\.childElementCount === 1/);
  assert.match(body, /target\.firstElementChild\.textContent === totalText\) return;/);
  assert.doesNotMatch(body, /preset\.setText/);
  assert.match(body, /if \(mainline && button && button\.textContent !== label\) button\.setText/);
  assert.match(body, /if \(executing && active\)/);
});

test("rare tuning options stay searchable and writable inside collapsed advanced groups", () => {
  const tab = read("src/settings/tab.ts");
  assert.match(tab, /settingsAdvancedGroup\(section, "环形细节"/);
  assert.match(tab, /settingsAdvancedGroup\(section, "图表精细调节"/);
  for (const key of ["projectChartPointSize", "projectChartPrimaryLineWidth", "progressRingStroke", "progressRingFontFamily"]) {
    assert.equal(SETTING_PLACEMENTS[key as keyof typeof SETTING_PLACEMENTS].exposure, "setting-tab");
    assert.ok(tab.includes('"' + key + '"'));
  }
});
