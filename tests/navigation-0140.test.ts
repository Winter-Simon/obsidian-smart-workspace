import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { routeLoaderPlan } from "../src/data/route-loader-plan.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Today and Review are separate primary surfaces and the old order switch is gone", () => {
  const header = source("../src/render/header.ts");
  const workspace = source("../src/render/workspace.ts");
  const review = source("../src/render/review.ts");
  const main = source("../src/main.ts");
  const settings = source("../src/settings/model.ts");
  const styles = source("../styles.css");

  assert.match(header, /id: "dispatch", label: "今日"[\s\S]*id: "review", label: "审议"/);
  assert.match(header, /id: "dispatch", label: "今日"[\s\S]*id: "calendar", label: "日历"[\s\S]*id: "week", label: "本周"[\s\S]*id: "projects", label: "项目"[\s\S]*id: "review", label: "审议"/);
  assert.match(header, /function pageHeaderLabel\([^)]*\): string \{[\s\S]*return "";[\s\S]*\}/);
  assert.doesNotMatch(workspace, /renderDecisionRows|toggleDispatchPrimaryOrder|sws-dispatch-order-switch|arrow-up-down/);
  assert.match(review, /待审/);
  assert.match(review, /素材/);
  assert.match(review, /议案/);
  assert.match(review, /决议/);
  assert.match(review, /历史意见/);
  assert.match(review, /renderDecisionRows/);
  assert.doesNotMatch(main, /toggleDispatchPrimaryOrder|settings\.dispatchPrimaryOrder/);
  assert.doesNotMatch(settings, /dispatchPrimaryOrder\??:|SmartDispatchPrimaryOrder|dispatchPrimaryOrder:\s*"/);
  assert.doesNotMatch(styles, /sws-dispatch-order-switch/);
});

test("navigation paints selection before heavy refresh and ignores stale module work", () => {
  const header = source("../src/render/header.ts");
  const main = source("../src/main.ts");
  const route = main.slice(main.indexOf("async setWorkspaceLevel"), main.indexOf("statisticsDataSnapshot"));
  const refresh = main.slice(main.indexOf("async refreshHomepage("), main.indexOf("async refreshHeaderBranding"));
  assert.match(header, /dataset\.smartWorkspaceNav = item\.id/);
  assert.match(header, /export function patchWorkspaceNavLevel/);
  assert.match(route, /this\.pendingModuleRefresh\.clear\(\)/);
  assert.doesNotMatch(route, /requestAnimationFrame/);
  assert.match(route, /refreshHomepage\(\{ skipModuleRefreshWait: true, supersedeActive: true \}\)/);
  assert.match(refresh, /if \(!options\.skipModuleRefreshWait && this\.moduleRefreshPromise\) await this\.moduleRefreshPromise/);
  assert.match(refresh, /if \(options\.supersedeActive\)[\s\S]*await this\.performHomepageRefresh\(\);[\s\S]*return;/);
  const homepage = source("../src/render/homepage.ts");
  assert.match(homepage, /if \(!content\.dataset\.smartWorkspaceLevel\) content\.dataset\.smartWorkspaceLevel = level/);
  assert.match(main, /async flushProjectBodyEditor\(\): Promise<void> \{[\s\S]*?const flush = this\.projectBodyEditorFlush;[\s\S]*?this\.projectBodyEditorFlush = null;[\s\S]*?if \(flush\) await flush\(\);[\s\S]*?\}/);
  assert.match(main, /registerDomEvent\(ownerDocument, "keydown", \(event: KeyboardEvent\) => this\.handlePrimaryTabShortcut\(event\), true\)/);
  assert.match(main, /handlePrimaryTabShortcut[\s\S]*event\.key !== "Tab"[\s\S]*activeLeaf\?\.view instanceof SmartHomepageView[\s\S]*PRIMARY_NAV_ITEMS[\s\S]*event\.shiftKey \? -1 : 1[\s\S]*setWorkspaceLevel\(next\)/);
  assert.match(main, /patchWorkspaceNavigationPending[\s\S]*primaryRibbonNavigation[\s\S]*is-pending/);
  assert.match(main, /registerPrimaryRibbonNavigation\(\)[\s\S]*PRIMARY_NAV_ITEMS\.forEach[\s\S]*addRibbonIcon\("circle", `Smart WorkSpace · \$\{item\.label\}`/);
  assert.match(main, /renderPrimaryNavIcon\(icon, item\)/);
  assert.match(main, /navigateFromPrimaryRibbon[\s\S]*openSmartHomepage\(this\.settings\.manualOpenMode\)[\s\S]*setWorkspaceLevel\(level\)/);
  assert.match(main, /syncPrimaryRibbonNavigationState[\s\S]*primaryRibbonNavigation[\s\S]*aria-current/);
  assert.doesNotMatch(main, /SMART_WORKSPACE_NAV_VIEW|SmartWorkspaceNavigationView|ensureSideLeaf\(/);
  assert.match(main, /LEGACY_EXPERIMENTAL_NAV_VIEW = "smart-workspace-navigation-view"[\s\S]*removeLegacyExperimentalNavigationPane[\s\S]*\.detach\(\)/);
  const rootKeyHandler = main.slice(main.indexOf("private handleRootNavigationKey"), main.indexOf("private captureNavigation"));
  assert.doesNotMatch(rootKeyHandler, /event\.key === "Tab"/);
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item,[\s\S]*\.sws-workspace-rail \.sws-primary-nav-icon \{[\s\S]*transition:\s*none/);
  assert.match(styles, /\.sws-workspace-rail \.sws-primary-nav-item:focus-visible \{\s*outline:\s*none/);
  assert.doesNotMatch(styles, /\.smart-homepage-root:has\(\.smart-workspace-content\[data-smart-workspace-level="calendar"\]\) \.sws-workspace-(?:body|main)/);
  assert.match(header, /event\.detail > 0[\s\S]*\.blur\(\)/);
});

test("Today compact mainline menu allows choosing remembered Focus modes", () => {
  const workspace = source("../src/render/workspace.ts");
  const main = source("../src/main.ts");
  assert.match(workspace, /function openMainlineActionsMenu/);
  assert.match(workspace, /mode\.value === plugin\.focusPreset\.mode/);
  assert.match(workspace, /plugin\.setFocusPresetMode\(mode\.value\)/);
  assert.match(workspace, /结束本次专注/);
  assert.match(main, /async setFocusPresetMode[\s\S]*rememberPlan[\s\S]*patchTodayFocus\(this, root\)/);
});

test("route loaders parallelize independent navigation reads", () => {
  const homepage = source("../src/render/homepage.ts");
  const routeLoads = homepage.slice(homepage.indexOf("const dispatchLoad"), homepage.indexOf("if (plan.dossier && plugin.dossierTarget)"));
  assert.match(routeLoads, /const dispatchLoad:[\s\S]*const projectLoad:[\s\S]*const decisionsLoad:[\s\S]*const opinionsLoad:[\s\S]*const reviewsLoad:/);
  assert.match(routeLoads, /await Promise\.all\(\[/);
  assert.doesNotMatch(routeLoads, /projectWorkspace = await loadProjectWorkspaceData/);
  assert.doesNotMatch(routeLoads, /allDecisions = await loadDecisions/);
});

test("Today and Week are the first background-prefetch targets", () => {
  const main = source("../src/main.ts");
  const prefetch = main.slice(main.indexOf("async prefetchWorkspaceLevel"), main.indexOf("statisticsDataSnapshot"));
  assert.match(prefetch, /level === "dispatch"[\s\S]*ensureJourneyDispatch/);
  assert.match(prefetch, /level === "week"[\s\S]*prefetchWeekWorkspaceData/);
  assert.match(prefetch, /const routes: SmartWorkspaceLevel\[\] = \["dispatch", "week", "calendar", "projects", "review", "statistics", "journey"\]/);
  assert.match(prefetch, /const hotRoutes: SmartWorkspaceLevel\[\] = this\.workspaceLevel === "dispatch"[\s\S]*\["week"\][\s\S]*this\.workspaceLevel === "week"[\s\S]*\["dispatch"\][\s\S]*\["dispatch", "week"\]/);
});

test("all primary routes keep one live shell until the staged target commits atomically", () => {
  const homepage = source("../src/render/homepage.ts");
  assert.doesNotMatch(homepage, /mountPrimaryRouteShell|const primaryRoute =/);
  assert.match(homepage, /if \(liveContent\) \{[\s\S]*liveContent\.setAttr\("aria-busy", "true"\)[\s\S]*\.inert = true/);
  const beforeCommit = homepage.slice(homepage.indexOf("const liveContent"), homepage.indexOf("shell.replaceChildren"));
  assert.doesNotMatch(beforeCommit, /patchWorkspaceNavLevel\(el, level\)/);
  assert.match(homepage, /shell\.replaceChildren\([\s\S]*shell\.dataset\.smartWorkspaceLevel = level;[\s\S]*patchWorkspaceNavLevel\(el, level\)/);
  assert.match(homepage, /const staging = document\.createElement\("div"\)[\s\S]*shell\.replaceChildren\(\.\.\.Array\.from\(content\.childNodes\)\)/);
  assert.match(homepage, /const dispatchNeedsLoad = plan\.dispatch && !plugin\.lastDispatchData/);
  assert.match(homepage, /dispatchNeedsLoad[\s\S]*?loadProjectDispatchData\(plugin\.app, plugin\.settings\)[\s\S]*?Promise\.resolve\(plugin\.lastDispatchData\)/);
  assert.match(homepage, /primaryCacheStatus[\s\S]*plugin\.dispatchCacheStatus\(\)[\s\S]*weekWorkspaceCacheStatus\(plugin\)/);
  assert.match(homepage, /primaryCacheStatus === "stale"[\s\S]*ensureJourneyDispatch\(\)[\s\S]*patchDispatchWorkspaceProjection/);
  assert.match(homepage, /level === "week" && primaryCacheStatus === "stale"[\s\S]*prefetchWeekWorkspaceData\(plugin\)[\s\S]*refreshTacticalWeekWorkspace/);
});

test("adaptive workspace rail keeps one primary-nav model with a very-narrow fallback", () => {
  const header = source("../src/render/header.ts");
  const homepage = source("../src/render/homepage.ts");
  const settings = source("../src/settings/model.ts");
  const styles = source("../styles.css");

  assert.match(header, /export const PRIMARY_NAV_ITEMS/);
  assert.match(header, /\{ id: "dispatch", label: "今日", icon: "home" \}/);
  assert.match(header, /\{ id: "journey", label: "成就", icon: "award" \}/);
  assert.doesNotMatch(header, /collectionGate|id: "collection"/);
  assert.doesNotMatch(header, /label:\s*"待办"/);
  assert.match(header, /projection === "rail" \? "sws-workspace-rail" : "smart-workspace-nav"/);
  assert.match(header, /dataset\.smartWorkspaceNav = item\.id/);
  assert.match(header, /createButton\(navigation,[\s\S]*label: item\.label/);
  assert.match(header, /const NAV_SVG_NS = "http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(header, /function navSvg\(parent:[\s\S]*classList\.add\("sws-nav-glyph"\)/);
  assert.match(header, /function renderMaterialNavGlyph\(parent:[\s\S]*sws-nav-cutout/);
  assert.match(header, /id === "review"[\s\S]*M12\.6 4\.2H6\.7[\s\S]*M12\.6 4\.2l4\.3 4\.3v2\.85[\s\S]*cx: "15\.45"[\s\S]*cy: "15\.25"[\s\S]*r: "4\.25"/);
  assert.match(header, /M4\.75 5\.75A1\.85[\s\S]*sws-nav-agenda-active-paper[\s\S]*cx: "15\.95"[\s\S]*cy: "15\.7"[\s\S]*r: "4\.18"[\s\S]*M12\.65 18\.45A4\.58 4\.58/);
  assert.match(styles, /sws-nav-agenda-inactive-clock[^}]*fill: var\(--sws-canvas\)/);
  assert.match(styles, /sws-nav-agenda-inactive-paper,[\s\S]*sws-nav-agenda-inactive-clock[\s\S]*stroke-width: 1\.4/);
  assert.match(header, /polyline\", \{ points: \"12\.6,4\.2 12\.6,8\.5 16\.9,8\.5\" \}, \"sws-nav-agenda-inactive-paper\"/);
  assert.match(header, /sws-nav-agenda-active-clock[\s\S]*sws-nav-agenda-active-separator[\s\S]*sws-nav-agenda-active-hand/);
  assert.match(styles, /sws-nav-agenda-inactive-detail,[\s\S]*sws-nav-agenda-inactive-hand[\s\S]*stroke-width: 1\.25/);
  assert.match(styles, /data-smart-workspace-nav="review"[^}]*\.sws-nav-glyph,[\s\S]*data-smart-workspace-nav="review"[^}]*\.sws-nav-glyph[^}]*transform: scale\(1\.12\)[^}]*transform-origin: 50% 50%/s);
  assert.match(styles, /sws-nav-agenda-active-paper,[\s\S]*sws-nav-agenda-active-clock[^}]*fill: var\(--sws-rail-fill/s);
  assert.match(header, /12\.65,3\.9 12\.65,8\.35 17\.1,8\.35\" \}, \"sws-nav-agenda-active-fold\"/);
  assert.match(styles, /sws-nav-agenda-active-detail,[\s\S]*sws-nav-agenda-active-fold,[\s\S]*sws-nav-agenda-active-hand,[\s\S]*sws-nav-agenda-active-separator[^}]*stroke: white/s);
  assert.match(styles, /sws-nav-agenda-active-detail,[\s\S]*sws-nav-agenda-active-hand[^}]*stroke-width: 1\.05/);
  assert.match(styles, /sws-nav-agenda-active-fold[^}]*stroke-width: \.72/);
  assert.match(styles, /sws-nav-agenda-active-separator[^}]*stroke-width: \.78/);
  assert.match(styles, /\.workspace-ribbon \.sws-ribbon-nav\.is-active[\s\S]*sws-nav-agenda-active-paper,[\s\S]*sws-nav-agenda-active-clock[^}]*fill: var\(--sws-rail-fill/s);
  assert.match(header, /function renderPrimaryNavIcon\(parent:[\s\S]*renderMaterialNavGlyph\(parent, item\.id\)[\s\S]*setIcon\(parent, item\.icon\)/);
  assert.doesNotMatch(header, /sws-primary-nav-icon-outline|sws-primary-nav-icon-active|clonePrimaryNavSvg|cloneNode\(true\)/);
  assert.match(header, /renderPrimaryNavIcon\(icon, item\)/);
  assert.match(header, /sws-rail-navigation/);
  assert.match(header, /sws-header-actions/);
  assert.match(header, /openGenericFocusLauncher/);
  assert.doesNotMatch(header, /openFlashnoteModal/);
  assert.match(header, /openThoughtTitleModal/);
  assert.match(header, /openProjectCreateModal/);
  const actions = header.slice(header.indexOf("function renderHeaderActions"), header.indexOf("export function renderPrimaryNavigation"));
  assert.doesNotMatch(actions, /aria-current/);
  assert.doesNotMatch(actions, /openRecordTempDraft/);
  assert.doesNotMatch(header, /sws-rail-actions|sws-rail-maintenance/);

  assert.match(homepage, /sws-workspace-body/);
  assert.match(homepage, /renderPrimaryNavigation\(plugin, nextBody, "rail"\)/);
  assert.match(homepage, /sws-workspace-main/);
  assert.match(homepage, /renderPrimaryNavigation\(plugin, main, "fallback"\)/);
  assert.doesNotMatch(homepage, /collectionEnabled|renderCollectionWorkspace/);

  assert.match(styles, /\.sws-workspace-body\s*\{[^}]*grid-template-columns:\s*56px minmax\(0, 1fr\)/);
  assert.match(styles, /\.sws-workspace-main\s*\{[^}]*border-radius: 14px;[^}]*background: var\(--sws-canvas\);[^}]*box-shadow: none;[^}]*overflow: clip/);
  assert.match(styles, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item \{[^}]*border: 0;[^}]*background: transparent;[^}]*box-shadow: none;[^}]*filter: none;/s);
  assert.match(styles, /\.sws-workspace-rail\s*\{[^}]*border: 0;[^}]*border-radius: 0;[^}]*background:\s*transparent/);
  assert.match(styles, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \{[^}]*background: var\(--sws-nav-selected-surface\);[^}]*box-shadow: none;[^}]*color: var\(--text-normal\)/);
  assert.match(styles, /\.sws-primary-nav-icon \.sws-nav-glyph \{[^}]*width: 24px;[^}]*height: 24px/);
  assert.match(styles, /\.sws-nav-glyph \.sws-nav-shape,[\s\S]*fill: none;[\s\S]*stroke: currentColor/);
  assert.doesNotMatch(styles, /Active Rail icons keep exactly the same glyph geometry/);
  assert.match(styles, /button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-nav-glyph \.sws-nav-shape \{[^}]*fill: var\(--sws-rail-fill[^}]*stroke: var\(--sws-rail-fill/s);
  assert.match(styles, /button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-nav-glyph \.sws-nav-cutout \{[^}]*fill: white;[^}]*stroke: none/s);
  assert.match(styles, /button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-primary-nav-icon \{[^}]*opacity: 1/s);
  assert.match(styles, /workspace-leaf-content\[data-type="smart-workspace-view"\] \.view-content,[\s\S]*scrollbar-gutter: stable;[\s\S]*padding: 0/);
  assert.doesNotMatch(styles, /workspace-leaf-content\[data-type="smart-workspace-view"\] \.view-content,[^}]*overflow-y: auto/s);
  assert.doesNotMatch(styles, /view-content:has\(\.smart-workspace-content\[data-smart-workspace-level="calendar"\]\)[\s\S]*overflow: hidden/);
  assert.match(styles, /smart-homepage-root:has\(\.smart-workspace-content\[data-smart-workspace-level="calendar"\]\) > \.sws-workspace-body \{[^}]*flex: 1 1 0;[^}]*min-height: 0;/s);
  assert.doesNotMatch(styles, /smart-homepage-root:not\(:has\(\.smart-workspace-content\[data-smart-workspace-level="calendar"\]\)\) \.sws-workspace-main \{\s*overflow: visible/);
  assert.match(styles, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:hover:not\(\.is-active\):not\(\[aria-current="page"\]\),[\s\S]*?\.is-pending[^}]*background: color-mix[^}]*box-shadow:/s);
  assert.match(settings, /railFillColor: string/);
  assert.match(settings, /hideMainWorkspaceRail: boolean/);
  assert.match(homepage, /dataset\.mainRailHidden = mainRailHidden/);
  assert.match(styles, /\.sws-workspace-body\[data-main-rail-hidden="true"\][\s\S]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(styles, /\.workspace-ribbon \.sws-ribbon-nav[\s\S]*--sws-nav-selected-surface/);
  assert.match(styles, /\.workspace-ribbon \.sws-ribbon-nav\.is-active \.sws-nav-shape[\s\S]*fill: var\(--sws-rail-fill/);
  assert.match(styles, /\.workspace-ribbon \.sws-ribbon-nav\.is-active \.sws-nav-bar \{\s*fill: white;/);
  assert.doesNotMatch(styles, /smart-workspace-navigation-view|sws-sidebar-nav-view/);
  assert.match(homepage, /--sws-rail-fill/);
  assert.doesNotMatch(styles, /sws-primary-nav-icon-outline|sws-primary-nav-icon-active|sws-primary-nav-solid-glyph/);
  assert.doesNotMatch(styles, /\.sws-primary-nav-item:hover \.sws-primary-nav-icon \{[^}]*(?:scale|translate)\(/s);
  assert.doesNotMatch(styles, /grid-template-columns:\s*(?:208px|164px) minmax\(0, 1fr\)/);
  assert.match(styles, /@container smart-homepage-page \(max-width:\s*679px\)[\s\S]*\.sws-workspace-rail\s*\{\s*display:\s*none;[\s\S]*\.smart-workspace-nav\s*\{[\s\S]*display:\s*flex/);
  assert.match(styles, /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*\.smart-homepage-root button\.sws-primary-nav-item,[\s\S]*?\.sws-primary-nav-icon\s*\{\s*transition:\s*none/);
});

test("Today mainline mutations patch the cached projection without blanking the page", () => {
  const main = source("../src/main.ts");
  const workspace = source("../src/render/workspace.ts");
  const homepage = source("../src/render/homepage.ts");
  const mutations = main.slice(main.indexOf("async setTodayMainlineTodo"), main.indexOf("openFocusForMainline"));
  assert.equal((mutations.match(/this\.lastDispatchData = null;/g) ?? []).length, 0);
  assert.match(mutations, /updateDailySidecar[\s\S]*this\.lastDispatchData = \{ \.\.\.dispatch, mainline: projection \}[\s\S]*patchTodayMainlineProjection/);
  assert.match(mutations, /loadProjectDispatchData\(this\.app, this\.settings\)[\s\S]*cacheDispatchData\(fresh\)/);
  assert.match(workspace, /export function patchTodayMainlineProjection[\s\S]*current\.replaceWith\(fresh\)[\s\S]*patchTodayFocus/);
  assert.match(homepage, /const dispatchNeedsLoad = plan\.dispatch && !plugin\.lastDispatchData/);
});

test("header context owns Today, Week and Calendar state without a second toolbar", () => {
  const header = source("../src/render/header.ts");
  const homepage = source("../src/render/homepage.ts");
  const calendar = source("../src/render/calendar.ts");
  const styles = source("../styles.css");
  assert.match(header, /const context = header\.createDiv\("sws-page-context"\)/);
  assert.match(styles, /\.smart-homepage-header \{ grid-template-columns: auto minmax\(0, 1fr\) auto/);
  assert.match(calendar, /export function patchCalendarHeaderContext/);
  assert.match(calendar, /sws-header-calendar-period/);
  assert.match(calendar, /\["natural", "本月"\], \["outlook", "展望"\], \["review", "回顾"\]/);
  assert.match(homepage, /if \(level === "calendar"\)[\s\S]*patchCalendarHeaderContext/);
  assert.match(styles, /\.sws-calendar-toolbar \{\s*display: none;/);
});

test("route-first homepage does not preload Decisions or synchronize Achievements for every tab", () => {
  const homepage = source("../src/render/homepage.ts");
  const firstLoader = homepage.indexOf("loadProjectDispatchData(plugin.app, plugin.settings)");
  const routeGuard = homepage.indexOf("const plan = routeLoaderPlan");
  assert.ok(routeGuard >= 0 && routeGuard < firstLoader);
  assert.match(homepage, /if \(plan\.decisions\)[\s\S]*decision-load[\s\S]*loadDecisions/);
  assert.doesNotMatch(homepage.slice(0, homepage.indexOf("export async function refreshCalendarWorkspace")), /syncAchievementUnlocks/);
  assert.match(homepage, /if \(level === "calendar"\)[\s\S]*calendar-load[\s\S]*renderCalendarWorkspace/);
  assert.match(homepage, /if \(level === "week"\)[\s\S]*week-load[\s\S]*renderTacticalWeekWorkspace/);
  assert.match(homepage, /if \(!isCurrentRequest\(\)\) return/);
  assert.match(homepage, /homepageRequestSequence/);
});

test("route loader matrix isolates unrelated domains", () => {
  assert.deepEqual(routeLoaderPlan("calendar"), {
    dispatch: false, projects: false, decisions: false, dossier: false,
    statistics: false, achievement: false, calendar: true
  });
  assert.deepEqual(routeLoaderPlan("week"), {
    dispatch: false, projects: false, decisions: false, dossier: false,
    statistics: false, achievement: false, calendar: true
  });
  assert.deepEqual(routeLoaderPlan("projects"), {
    dispatch: false, projects: true, decisions: false, dossier: false,
    statistics: false, achievement: false, calendar: false
  });
  assert.deepEqual(routeLoaderPlan("review"), {
    dispatch: false, projects: true, decisions: true, dossier: false,
    statistics: false, achievement: false, calendar: false
  });
  const statistics = routeLoaderPlan("statistics");
  assert.equal(statistics.dispatch, false);
  assert.equal(statistics.decisions, false);
  assert.equal(statistics.achievement, false);
  assert.equal(statistics.dossier, false);
  const collection = routeLoaderPlan("collection");
  assert.equal(collection.dispatch || collection.projects || collection.decisions || collection.dossier || collection.statistics || collection.achievement || collection.calendar, false);
  const projectDossier = routeLoaderPlan("dossiers", "项目");
  assert.equal(projectDossier.dispatch, false);
  assert.equal(projectDossier.projects, true);
  assert.equal(projectDossier.decisions, false);
  const diaryDossier = routeLoaderPlan("dossiers", "日记");
  assert.equal(diaryDossier.dispatch || diaryDossier.projects || diaryDossier.decisions, false);
});

test("pure Journey filters patch cached view state without a full homepage load", () => {
  const main = source("../src/main.ts");
  for (const name of ["setJourneyTab", "setJourneyAchievementStatusFilter", "setJourneyAchievementCategoryFilter", "setJourneyTimelineFilter"]) {
    const start = main.indexOf(`async ${name}`);
    const end = ["\n  async ", "\n  private ", "\n  confirm"]
      .map((marker) => main.indexOf(marker, start + 8)).filter((index) => index > start).sort((left, right) => left - right)[0] ?? -1;
    const method = main.slice(start, end < 0 ? start + 700 : end);
    assert.match(method, /patchJourneyViewState\(\)/);
    assert.doesNotMatch(method, /refreshHomepage\(\)/);
  }
});

test("removed Collection view no longer refreshes or rerenders a hidden page", () => {
  const main = source("../src/main.ts");
  const homepage = source("../src/render/homepage.ts");
  assert.doesNotMatch(main, /async setCollectionTab|patchCollectionViewState|async purchaseCollectionBox/);
  assert.doesNotMatch(homepage, /renderCollectionWorkspace|dataset\.collectionEnabled/);
});

test("Today project dispatch stays on Today while Review keeps an isolated refresh surface", () => {
  const main = source("../src/main.ts");
  const dispatch = main.slice(main.indexOf("openTodayProjectDispatch(project"), main.indexOf("openProjectReview(project"));
  assert.match(dispatch, /commitTodayProjectDispatch[\s\S]*refreshHomepageModules\(\["today-todos"\]/);
  assert.doesNotMatch(dispatch, /refreshReviewView\(\)/);
  assert.match(main, /workspaceLevel === "review"[\s\S]*refreshReviewView\(\)/);
  const renderer = source("../src/render/homepage.ts");
  assert.match(renderer, /export async function refreshReviewWorkspace/);
});
