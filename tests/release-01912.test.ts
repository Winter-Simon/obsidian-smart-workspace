import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { executionComparison } from "../src/data/statistics.ts";
import ts from "typescript";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("0.19.12 actual detail route and selection methods preserve intent without rebuilding on date clicks", async () => {
  const source = read("src/main.ts");
  const parsed = ts.createSourceFile("main.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.filter(ts.isClassDeclaration).find(node => node.members.some(member => member.name?.getText(parsed) === "openCalendarMonthDetail"))!;
  const names = ["openCalendarMonthDetail", "selectCalendarDate", "setCalendarView"];
  const methods = declaration.members.filter(member => member.name && names.includes(member.name.getText(parsed))).map(member => member.getText(parsed)).join("\n");
  let patches = 0;
  const factory = ts.transpileModule(`return class { ${methods} }`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const Controller = new Function("refreshCalendarSelection", factory)(async () => { patches++; });
  const controller = new Controller();
  Object.assign(controller, { workspaceLevel: "calendar", calendarView: "week", calendarSelectionSequence: 0, calendarSelectedDate: "2026-09-14", calendarDayInspectorOpen: false,
    connectedRoots: () => [{}], isRootActive: () => true, pushNavigationSnapshot: () => {}, refreshes: 0,
    async refreshCalendarView() { this.refreshes++; }, async setWorkspaceLevel(level: string) { this.workspaceLevel = level; this.refreshes++; }
  });
  await controller.openCalendarMonthDetail("2026-09-15");
  assert.equal(controller.calendarView,"month");
  assert.equal(controller.calendarMonthPresentation,"overview");
  assert.equal(controller.calendarDayInspectorOpen,true);
  const renders = controller.refreshes;
  await controller.selectCalendarDate("2026-09-16");
  assert.equal(controller.refreshes,renders);
  assert.equal(patches,1);
  controller.calendarDayInspectorOpen=false;
  await controller.selectCalendarDate("2026-09-16");
  assert.equal(controller.calendarDayInspectorOpen,true);
  assert.equal(patches,2);
  await controller.setCalendarView("list");
  assert.equal(controller.calendarDayInspectorOpen,false);
  controller.workspaceLevel="projects";
  await controller.openCalendarMonthDetail("2026-09-20");
  assert.equal(controller.workspaceLevel,"calendar");
  assert.equal(controller.calendarSelectedDate,"2026-09-20");
  assert.equal(controller.calendarDayInspectorOpen,true);
});

test("0.19.12 has one Month canvas and one Inspector for both layouts", () => {
  const source = read("src/render/calendar.ts");
  assert.doesNotMatch(source, /sws-calendar-agenda-surface|function renderMonth\(|data-calendar-month-presentation/);
  assert.match(source, /role: "complementary"/);
  assert.match(source, /is-inspector-pinned/);
  const selection = source.slice(source.indexOf("export async function patchCalendarSelection"), source.indexOf("export async function refreshCalendarDayData"));
  assert.doesNotMatch(selection, /renderCalendarWorkspace|renderCalendarStage|renderOverview/);
  assert.match(selection, /patchDayInspector/);
  assert.match(source, /plugin\.calendarSelectionSequence !== sequence/);
  assert.match(source, /inspector\.dataset\.contentKey !== key/);
});

test("Calendar navigation snapshots preserve pinned Inspector state and deep links still open Inspector", () => {
  const main = read("src/main.ts");
  assert.match(main, /this\.calendarMonthPresentation = "overview";\s*this\.calendarDayInspectorOpen = snapshot\.calendarDayInspectorOpen;\s*this\.calendarDayInspectorPinned = snapshot\.calendarDayInspectorPinned;\s*this\.calendarDayInspectorSection = snapshot\.calendarDayInspectorSection/);
  assert.match(main, /calendarSelectedDate: this\.calendarSelectedDate/);
  assert.match(main, /this\.calendarSelectedDate = snapshot\.calendarSelectedDate/);
  const detail = main.slice(main.indexOf("async openCalendarMonthDetail"), main.indexOf("async openCalendarMonthOverview"));
  assert.match(detail, /calendarDayInspectorOpen = true/);
  assert.match(detail, /setWorkspaceLevel\("calendar"\)/);
  assert.doesNotMatch(detail, /setCalendarMonthPresentation\("agenda"\)/);
});

test("0.19.12 rate delta math remains percentage-point difference with percent display", () => {
  const day = (count: number) => ({ importantCompletedCount: count, importantTotalCount: 100 });
  assert.equal(executionComparison([day(69)] as never, [day(63)] as never)[0].delta, 6);
  assert.ok(Math.abs(executionComparison([day(58)] as never, [day(100)] as never)[0].delta! + 42) < 1e-10);
  assert.equal(executionComparison([],[day(63)] as never)[0].delta, null);
  const render = read("src/render/statistics.ts");
  assert.doesNotMatch(render, /\}pp|\dpp/);
  assert.match(render, /Math\.round\(item\.delta\)\}%/);
});
