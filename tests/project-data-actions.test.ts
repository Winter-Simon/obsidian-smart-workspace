import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { Element, elements, find, obsidian } from "./modal-runtime.mjs";
import { calculateProjectOverallProgress, parseProjectTodoMarkdown, projectTodoProgress } from "../src/data/project-progress.ts";
import { appendFocusNextAction, parseProjectTasks } from "../src/data/project-tasks.ts";
import { defaultProjectMetricChartStyle } from "../src/data/project-metric-chart.ts";

const compiled = await build({
  entryPoints: [fileURLToPath(new URL("../src/render/dossier.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["obsidian"],
  logLevel: "silent"
});
const library = { exports: {} as any };
(obsidian as any).setIcon = () => {};
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  (name: string) => { if (name === "obsidian") return obsidian; if (name.startsWith("node:")) return createRequire(import.meta.url)(name); throw new Error(name); },
  library,
  library.exports
);
const { renderProjectData, renderProjectOverviewV2, renderProjectThoughts, projectMetricPlotSeries } = library.exports;

test("project metric chart defaults to stems for at most five records and point-line above five", () => {
  assert.equal(defaultProjectMetricChartStyle(1), "dot-bar");
  assert.equal(defaultProjectMetricChartStyle(5), "dot-bar");
  assert.equal(defaultProjectMetricChartStyle(6), "dot-line");
  assert.equal(defaultProjectMetricChartStyle(30), "dot-line");
});

test("V6 chart aggregates multiple records on one day and separates daily from cumulative units", () => {
  const samples = [
    { date: "2026-10-14", value: 1.2 },
    { date: "2026-10-14", value: 0.44 },
    { date: "2026-10-15", value: 2.64 },
    { date: "2026-10-16", value: 1.16 }
  ];
  const source = {
    raw: samples,
    judged: [
      { date: "2026-10-14", value: 5.0 },
      { date: "2026-10-14", value: 5.44 },
      { date: "2026-10-15", value: 8.08 },
      { date: "2026-10-16", value: 9.24 }
    ],
    judgedEqualsRaw: false,
    target: { kind: "line", value: 10 }, sampleCount: 4
  };
  const daily = projectMetricPlotSeries(source, "sum", "daily");
  assert.deepEqual(daily.raw.map((p: any) => [p.date, Math.round(p.value * 100)]),
    [["2026-10-14", 164], ["2026-10-15", 264], ["2026-10-16", 116]]);
  assert.equal(daily.raw.length, 3, "one plotted point per day");
  assert.deepEqual(daily.target, { kind: "none" }, "cumulative target must not appear over daily contributions");
  const cumulative = projectMetricPlotSeries(source, "sum", "trend");
  assert.deepEqual(cumulative.raw.map((p: any) => [p.date, Math.round(p.value * 100)]),
    [["2026-10-14", 544], ["2026-10-15", 808], ["2026-10-16", 924]]);
  assert.deepEqual(cumulative.target, source.target);
  assert.deepEqual(source.raw, samples, "chart projections never mutate original records");
});

test("Project Data groups same-day raw records into one date card with expandable sources", () => {
  const root = new Element();
  const metric = {
    id: "metric-time", name: "总学习时长", dataKind: "record", unit: "h",
    aggregate: "sum", window: { kind: "all-history" }, comparator: ">=",
    target: 10, targetMax: null, baseline: 0, weight: 1, required: true
  };
  const records = [
    { metricId: metric.id, date: "2026-10-14", value: 1.2, note: "上午", line: 1 },
    { metricId: metric.id, date: "2026-10-14", value: 0.44, note: "下午", line: 2 },
    { metricId: metric.id, date: "2026-10-14", value: 0.2, note: "", line: 3 },
    { metricId: metric.id, date: "2026-10-14", value: 0.1, note: "", line: 4 },
    { metricId: metric.id, date: "2026-10-15", value: 2.64, note: "", line: 5 },
    { metricId: metric.id, date: "2026-10-16", value: 1.16, note: "", line: 6 }
  ];
  const evaluation = {
    metric, records, value: 5.74, satisfied: false, strictSatisfied: false,
    coverage: null, coverageComplete: true, rawProgress: 54.4, contribution: 54.4
  };
  const project = { file: { path: "Projects/学习.md" }, metricEvaluations: [evaluation] };
  const plugin = {
    getDossierMetricSelection: (_file: any, id: string) => id,
    getDossierMetricRange: () => 30,
    openProjectMetricRecord: () => undefined
  };
  const original = Element.prototype.createDiv;
  Element.prototype.createDiv = function(options: any = {}) {
    const cls = typeof options === "string" ? options : options?.cls ?? "";
    if (cls.includes("sws-project-data-chart-shell")) throw new Error("chart-boundary");
    return original.call(this, options);
  };
  try { assert.throws(() => renderProjectData(plugin, root, { project }), /chart-boundary/); }
  finally { Element.prototype.createDiv = original; }
  const chartStyleControls = elements(root).find((el: any) => String(el.className || "").includes("sws-project-v6-chart-style-controls"));
  assert.ok(chartStyleControls, "project chart exposes manual style switching");
  const chartStyleButtons = elements(chartStyleControls).filter((el: any) => el.tagName === "button");
  assert.deepEqual(chartStyleButtons.map((el: any) => el.text), ["点柱", "点线"]);
  assert.ok(chartStyleButtons[0].className.includes("is-active"), "four visible records default to dot-bar");
  const recordRows = elements(root).filter((el: any) => String(el.className || "").includes("sws-project-data-record-row"));
  assert.equal(recordRows.length, 3, "four source records on three dates produce three cards");
  const plainRow = recordRows.find((el: any) => elements(el).some((part: any) => part.text === "10-15"));
  assert.ok(plainRow && elements(plainRow).some((el: any) => String(el.className ?? "").includes("is-empty")), "ordinary days reserve the details column for alignment");
  const grouped = recordRows.find((el: any) => elements(el).some((part: any) => part.text === "10-14"));
  assert.ok(grouped);
  const labels = elements(grouped).map((part: any) => part.text).join(" ");
  assert.ok(labels.includes("1.94 h") || labels.includes("1.94h"), "same-day values are summed");
  assert.ok(labels.includes("4 条"), "summary keeps a compact count in a fixed column");
  const notes = elements(root).filter((el: any) => String(el.className || "").includes("sws-project-v5-record-note"));
  assert.equal(notes.length, 2);
  assert.ok(notes.some((el: any) => el.text.includes("上午")));
  assert.deepEqual(records.map((r) => r.value), [1.2, 0.44, 0.2, 0.1, 2.64, 1.16], "canonical records remain unchanged");
});

test("Project Thoughts V4 has two real columns, previews canonical text and filters diary-linked snapshots", async () => {
  const root = new Element();
  const file: any = new (obsidian as any).TFile();
  file.path = "知行纪实本末/思论库/2026-10-16 思论-角动量.md";
  file.stat = { ctime: Date.parse("2026-10-16T09:00:00Z"), mtime: Date.parse("2026-10-16T10:00:00Z") };
  const thought = { thoughtId: "t1", title: "角动量", path: file.path, projectName: "示例项目Ⅱ", createdAt: file.stat.ctime };
  const plugin = {
    app: {
      vault: { getAbstractFileByPath: (path: string) => path === file.path ? file : null, cachedRead: async () => "# 角动量\n\n已证明旋转生成元。" },
      metadataCache: { resolvedLinks: { "日记/2026-10-16.md": { [file.path]: 1 } } }
    },
    listProjectThoughts: async () => [thought]
  };
  await renderProjectThoughts(plugin, root, { project: { stableId: "P1", name: "示例项目Ⅱ" } });
  assert.equal(elements(root).filter((el: any) => el.className?.includes("sws-project-v4-primary")).length, 1);
  // Thought contents load after the tab shell commits; flush the background
  // projection and canonical Markdown preview before asserting their rows.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(elements(root).filter((el: any) => el.className?.includes("sws-project-v4-secondary")).length, 1);
  assert.ok(elements(root).some((el: any) => el.className?.includes("sws-project-v4-preview-body") && el.text.includes("已证明旋转生成元")));
  const archived = find(root, (el: any) => el.tagName === "button" && el.text === "已收卷");
  await archived.fire("click");
  assert.ok(elements(root).some((el: any) => el.tagName === "button" && el.className?.includes("sws-project-v4-thought-item") && el.text === ""));
  const search = find(root, (el: any) => el.tagName === "input" && el.type === "search");
  search.value = "不存在的思论";
  await search.fire("input");
  assert.ok(elements(root).some((el: any) => el.text === "没有匹配的思论。"));
});

test("Focus final settlement appends one retry-safe canonical Project next action", () => {
  const source = [
    "# Project",
    "",
    "## 项目任务",
    "",
    "## 结项清单",
    "",
    "## 指标记录",
    "",
    "# 项目日志",
    ""
  ].join("\n");
  const first = appendFocusNextAction(source, "验证 marker 层级", "focus-session-1");
  assert.equal(first.created, true);
  const second = appendFocusNextAction(first.content, "验证 marker 层级", "focus-session-1");
  assert.equal(second.created, false);
  const tasks = parseProjectTasks(second.content).filter(task => task.id === "PT-FOCUS-focus-session-1");
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, "验证 marker 层级");
});

test("real Data empty renderer invokes metric creation with the current Project", async () => {
  const root = new Element();
  const project = { metricEvaluations: [] };
  let received: any = "unset";
  const plugin = { openProjectMetricEditor: (target: any, metric: any) => { received = [target, metric]; } };
  renderProjectData(plugin, root, { project });
  const create = find(root, (element: any) => element.tagName === "button" && element.text === "+ 新建指标");
  await create.fire("click");
  assert.deepEqual(received, [project, null]);
});

test("real populated Data renderer invokes record action with the selected metric", async () => {
  const root = new Element();
  const metric = {
    id: "metric-weight", name: "体重", dataKind: "record", unit: "kg", required: true,
    current: null, aggregate: "latest", window: { kind: "all-history" }, comparator: "<=",
    target: 70, targetMax: null, sustain: 1, sampleFrequency: "manual", legacy: false,
    baseline: 75, weight: 1, needsBaselineConfirmation: false
  };
  const evaluation = {
    metric, value: null, satisfied: false, strictSatisfied: false, coverage: null, coverageComplete: true,
    rawProgress: null, contribution: null, records: [], requiredPeriods: 1, satisfiedPeriods: 0,
    sampleDue: true, sampleRecorded: false, summary: ""
  };
  const project = { file: { path: "Projects/减脂.md" }, metricEvaluations: [evaluation] };
  let received: any = null;
  const plugin = {
    getDossierMetricSelection: (_file: any, fallback: string) => fallback,
    getDossierMetricRange: () => 30,
    openProjectMetricRecord: (target: any, selected: any) => { received = [target, selected]; }
  };
  const original = Element.prototype.createDiv;
  Element.prototype.createDiv = function(options: any = {}) {
    const cls = typeof options === "string" ? options : options?.cls ?? "";
    if (cls.includes("sws-project-data-chart-shell")) throw new Error("actions-rendered");
    return original.call(this, options);
  };
  try {
    assert.throws(() => renderProjectData(plugin, root, { project }), /actions-rendered/);
  } finally {
    Element.prototype.createDiv = original;
  }
  const record = find(root, (element: any) => element.tagName === "button" && element.text === "+ 记录");
  await record.fire("click");
  assert.deepEqual(received, [project, metric]);
});

test("Data presents a single metric without duplicate selector and keeps record creation reachable", async () => {
  const root = new Element();
  const technicalNote = "补记：历史 Focus 专注（未绑定指标，session 08fb71e4-bd61-4e1a-ad58-ee086c1d0155）";
  const metric = {
    id: "metric-weight", name: "体重", dataKind: "record", unit: "kg", required: true,
    current: null, aggregate: "latest", window: { kind: "all-history" }, comparator: "<=",
    target: 70, targetMax: null, sustain: 1, sampleFrequency: "manual", legacy: false,
    baseline: 75, weight: 1, needsBaselineConfirmation: false
  };
  const evaluation = {
    metric, value: null, satisfied: false, strictSatisfied: false, coverage: null, coverageComplete: true,
    rawProgress: null, contribution: null,
    records: [{ metricId: "metric-weight", date: "2026-10-14", value: 1.64, note: technicalNote, line: 1 }],
    requiredPeriods: 1, satisfiedPeriods: 0,
    sampleDue: true, sampleRecorded: false, summary: ""
  };
  const project = { file: { path: "Projects/减脂.md" }, metricEvaluations: [evaluation] };
  let selected: string | null = null;
  let recorded = false;
  const plugin = {
    getDossierMetricSelection: (_file: any, fallback: string) => fallback,
    getDossierMetricRange: () => 30,
    setDossierMetricSelection: (_file: any, id: string) => { selected = id; },
    openProjectMetricRecord: () => { recorded = true; },
    openProjectMetricEditor: () => undefined
  };
  const original = Element.prototype.createDiv;
  Element.prototype.createDiv = function(options: any = {}) {
    const cls = typeof options === "string" ? options : options?.cls ?? "";
    if (cls.includes("sws-project-data-chart-shell")) throw new Error("toolbar-rendered");
    return original.call(this, options);
  };
  try {
    assert.throws(() => renderProjectData(plugin, root, { project }), /toolbar-rendered/);
  } finally {
    Element.prototype.createDiv = original;
  }
  assert.ok(elements(root).some((element: any) => String(element.className || "").includes("sws-project-v6-records")));
  assert.equal(elements(root).filter((element: any) => element.tagName === "button" && String(element.className || "").includes("sws-project-v6-metric-tabs")).length, 0);
  assert.equal(selected, null);
  assert.ok(elements(root).some((element: any) => element.tagName === "details" && element.className.includes("sws-project-data-record-disclosure")));
  assert.ok(elements(root).some((element: any) => element.className.includes("sws-project-v5-record-note") && element.text.includes("历史 Focus 专注")));
  assert.equal(elements(root).some((element: any) => String(element.text).includes("08fb71e4-bd61")), false, "technical session IDs should not appear in the visible record view");
  assert.equal(evaluation.records[0].note, technicalNote, "presentation cleanup must not alter canonical notes");
  const record = find(root, (element: any) => element.tagName === "button" && element.text === "+ 记录");
  await record.fire("click");
  assert.equal(recorded, true);

  project.metricEvaluations.push({ ...evaluation, metric: { ...metric, id: "metric-second", name: "体脂率" } });
  const multiple = new Element();
  Element.prototype.createDiv = function(options: any = {}) {
    const cls = typeof options === "string" ? options : options?.cls ?? "";
    if (cls.includes("sws-project-data-chart-shell")) throw new Error("toolbar-rendered");
    return original.call(this, options);
  };
  try { assert.throws(() => renderProjectData(plugin, multiple, { project }), /toolbar-rendered/); }
  finally { Element.prototype.createDiv = original; }
  const choices = elements(multiple).filter((element: any) => element.tagName === "button" && (element.text === "体重" || element.text === "体脂率"));
  assert.equal(choices.length, 2);
  await choices[1].fire("click");
  assert.equal(selected, "metric-second");
});

test("Empty project thoughts omit filters and preview while preserving creation actions", async () => {
  const root = new Element();
  const plugin = { listProjectThoughts: async () => [] };
  await renderProjectThoughts(plugin, root, { project: { stableId: "P1", name: "示例项目Ⅱ" } });
  const nodes = elements(root);
  assert.ok(nodes.some((node: any) => String(node.className ?? "").includes("sws-project-v4-thought-empty")));
  assert.equal(nodes.some((node: any) => String(node.className ?? "").includes("sws-project-v4-preview")), false);
  assert.equal(nodes.some((node: any) => String(node.className ?? "").includes("sws-project-v4-filters")), false);
  assert.equal(nodes.some((node: any) => node.tagName === "input" && node.type === "search"), false);
  assert.ok(nodes.some((node: any) => node.tagName === "button" && node.text === "+ 新建思论"));
  assert.ok(nodes.some((node: any) => node.tagName === "button" && node.text === "关联已有"));
});

test("Overview checkboxes persist parent and child changes and refresh derived state locally", async () => {
  let markdown = "# 项目待办\n\n- [ ] 父项\n  - [ ] 子一\n  - [x] 子二\n";
  const taskPath = ".smart-workspace/project-tasks/P1.md";
  const project: any = {
    file: { path: "Projects/减脂.md" }, stableId: "P1", sidecar: {}, taskPath, description: "", startDate: null, dueDate: null,
    featuredMetricIds: [], metricEvaluations: [], machineEvents: [], overallWeights: { metrics: 0, todos: 1 }
  };
  const hydrate = () => {
    project.projectTodos = parseProjectTodoMarkdown(markdown);
    const overall = calculateProjectOverallProgress([], project.projectTodos);
    project.overallProgress = overall.value;
    project.metricBlockProgress = overall.metricBlock;
    project.todoBlockProgress = overall.todoBlock;
    project.completionEligible = overall.completionEligible;
  };
  hydrate();
  let refreshes = 0;
  const plugin: any = {
    app: { vault: { adapter: {
      exists: async (path: string) => path === taskPath,
      read: async (path: string) => {
        if (path !== taskPath) throw new Error(path);
        return markdown;
      },
      write: async (path: string, value: string) => {
        if (path !== taskPath) throw new Error(path);
        markdown = value;
      },
      mkdir: async () => undefined
    } } },
    focusController: { store: { history: async () => [] } },
    refreshHomepage: async () => { refreshes += 1; hydrate(); },
    listProjectThoughts: async () => [],
    openFile: async () => undefined,
    openDossierMetricData: async () => undefined
  };
  const renderCheckboxes = async () => {
    const root = new Element();
    await renderProjectOverviewV2(plugin, root, { project });
    assert.ok(elements(root).some((element: any) => element.tagName === "button" && element.attrs["aria-label"] === "添加待办"), "项目总览必须提供快捷输入入口");
    return elements(root).filter((element: any) => element.tagName === "input" && element.type === "checkbox");
  };

  let checkboxes = await renderCheckboxes();
  checkboxes[0].checked = true;
  await checkboxes[0].fire("change");
  assert.match(markdown, /- \[x\] 父项\n  - \[x\] 子一\n  - \[x\] 子二/);
  assert.deepEqual(projectTodoProgress(project.projectTodos), { value: 100, completedTopLevel: 1, totalTopLevel: 1, satisfied: true });
  assert.equal(project.overallProgress, 100);
  assert.equal(project.completionEligible, true);

  checkboxes = await renderCheckboxes();
  checkboxes[0].checked = false;
  await checkboxes[0].fire("change");
  assert.match(markdown, /- \[ \] 父项\n  - \[ \] 子一\n  - \[ \] 子二/);
  assert.equal(project.overallProgress, 0);
  assert.equal(project.completionEligible, false);

  markdown = "# 项目待办\n\n- [ ] 父项\n  - [ ] 子一\n  - [x] 子二\n";
  hydrate();
  checkboxes = await renderCheckboxes();
  checkboxes[1].checked = true;
  await checkboxes[1].fire("change");
  assert.match(markdown, /- \[ \] 父项\n  - \[x\] 子一\n  - \[x\] 子二/);
  assert.equal(project.overallProgress, 100);
  assert.equal(project.completionEligible, true);

  checkboxes = await renderCheckboxes();
  checkboxes[2].checked = false;
  await checkboxes[2].fire("change");
  assert.match(markdown, /- \[ \] 父项\n  - \[x\] 子一\n  - \[ \] 子二/);
  assert.equal(project.overallProgress, 50);
  assert.equal(project.completionEligible, false);
  assert.equal(refreshes, 0, "project todo edits should not reload the whole homepage");
});

test("Project metric gaps name overshoot, shortfall and interval bounds", () => {
  const metric = {
    id: "response-time", name: "切换延迟", dataKind: "record", unit: "ms", required: true,
    current: null, aggregate: "latest", window: { kind: "all-history" }, comparator: "<=",
    target: 50, targetMax: null as number | null, sustain: 1, sampleFrequency: "manual", legacy: false,
    baseline: 120, weight: 1, needsBaselineConfirmation: false
  };
  const evaluation = {
    metric, value: 61, satisfied: false, strictSatisfied: false, coverage: null, coverageComplete: true,
    rawProgress: 0.8, contribution: 0.8, records: [],
    requiredPeriods: 1, satisfiedPeriods: 0, sampleDue: false, sampleRecorded: true, summary: ""
  };
  const project = { file: { path: "Projects/UI.md" }, metricEvaluations: [evaluation] };
  const plugin = {
    getDossierMetricSelection: (_file: any, fallback: string) => fallback,
    getDossierMetricRange: () => 30
  };
  const original = Element.prototype.createDiv;
  const check = (comparator: string, target: number, targetMax: number | null, value: number, satisfied: boolean, label: string, difference: string) => {
    metric.comparator = comparator;
    metric.target = target;
    metric.targetMax = targetMax;
    evaluation.value = value;
    evaluation.satisfied = satisfied;
    evaluation.strictSatisfied = satisfied;
    const root = new Element();
    Element.prototype.createDiv = function(options: any = {}) {
      const cls = typeof options === "string" ? options : options?.cls ?? "";
      if (cls.includes("sws-project-data-chart-shell")) throw new Error("headline-rendered");
      return original.call(this, options);
    };
    try { assert.throws(() => renderProjectData(plugin, root, { project }), /headline-rendered/); }
    finally { Element.prototype.createDiv = original; }
    const texts = elements(root).map((node: any) => node.text);
    assert.ok(texts.includes(label), `expected target label ${label}`);
    assert.ok(texts.includes(difference), `expected gap ${difference}`);
  };
  check("<=", 50, null, 61, false, "超出目标", "11 ms");
  check(">=", 70, null, 61, false, "尚差目标", "9 ms");
  check("between", 30, 50, 25, false, "低于区间", "5 ms");
  check("between", 30, 50, 61, false, "高于区间", "11 ms");
  check("<=", 50, null, 45, true, "目标状态", "已达目标");
});
