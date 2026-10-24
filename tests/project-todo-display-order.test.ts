import assert from "node:assert/strict";
import test from "node:test";
import { parseProjectTodoMarkdown } from "../src/data/project-progress.ts";
import {
  moveProjectTodoDisplayItem,
  moveProjectTodoDisplayItemRelative,
  orderProjectTodoDisplayItems,
  projectTodoDisplayKey,
  type ProjectTodoDisplayOrders
} from "../src/data/project-todo-order.ts";
import { readFile } from "node:fs/promises";

test("project todo display order moves siblings without changing canonical Markdown", () => {
  const markdown = [
    "# 项目",
    "- [ ] 验收 A <!-- sws:project-task:PT-A -->",
    "- [ ] 验收 B <!-- sws:project-task:PT-B -->",
    "## 日常待办",
    "- [ ] 普通 C <!-- sws:project-task:PT-C -->",
    "- [ ] 普通 D <!-- sws:project-task:PT-D -->"
  ].join("\n");
  const items = parseProjectTodoMarkdown(markdown);
  const orders: ProjectTodoDisplayOrders = new Map();
  assert.equal(items[0]?.stableId, "PT-A");
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), [
    "验收 A", "验收 B", "普通 C", "普通 D"
  ]);

  assert.equal(moveProjectTodoDisplayItem(items, "root", items[1]!, "up", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), [
    "验收 B", "验收 A", "普通 C", "普通 D"
  ]);
  assert.equal(markdown, [
    "# 项目",
    "- [ ] 验收 A <!-- sws:project-task:PT-A -->",
    "- [ ] 验收 B <!-- sws:project-task:PT-B -->",
    "## 日常待办",
    "- [ ] 普通 C <!-- sws:project-task:PT-C -->",
    "- [ ] 普通 D <!-- sws:project-task:PT-D -->"
  ].join("\n"), "sorting is presentation-only; source text is unchanged");
});

test("a project with one closure task and one ordinary task can drag both ways", () => {
  const source = [
    "# 项目",
    "- [ ] 转动不变问题的解 <!-- sws:project-task:PT-CLOSURE -->",
    "## 日常待办",
    "- [ ] 能量基下的谐振子 <!-- sws:project-task:PT-NORMAL -->"
  ].join("\n");
  const items = parseProjectTodoMarkdown(source);
  assert.equal(items.length, 2);
  assert.equal(items[0]!.completionCondition, true);
  assert.equal(items[1]!.completionCondition, false);
  const orders: ProjectTodoDisplayOrders = new Map();
  assert.equal(moveProjectTodoDisplayItemRelative(items, "root", items[1]!, items[0]!, "before", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), [
    "能量基下的谐振子", "转动不变问题的解"
  ]);
  assert.equal(moveProjectTodoDisplayItem(items, "root", items[1]!, "down", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), [
    "转动不变问题的解", "能量基下的谐振子"
  ]);
  assert.equal(items[0]!.completionCondition, true, "closure eligibility metadata is unchanged");
  assert.equal(items[1]!.completionCondition, false);
});

test("project todo display sorting can cross the legacy completion-category boundary", () => {
  const items = parseProjectTodoMarkdown([
    "# 项目",
    "- [ ] 验收 A",
    "- [ ] 验收 B",
    "## 日常待办",
    "- [ ] 普通 C",
    "- [ ] 普通 D"
  ].join("\n"));
  const orders: ProjectTodoDisplayOrders = new Map();
  assert.equal(moveProjectTodoDisplayItem(items, "root", items[2]!, "up", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), [
    "验收 A", "普通 C", "验收 B", "普通 D"
  ]);
  assert.equal(moveProjectTodoDisplayItemRelative(items, "root", items[3]!, items[0]!, "before", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), [
    "普通 D", "验收 A", "普通 C", "验收 B"
  ]);
});

test("drag drop places an item before or after its target within the same sibling group", () => {
  const items = parseProjectTodoMarkdown([
    "# 项目",
    "- [ ] A <!-- sws:project-task:PT-A -->",
    "- [ ] B <!-- sws:project-task:PT-B -->",
    "- [ ] C <!-- sws:project-task:PT-C -->",
    "## 日常待办",
    "- [ ] 普通 D <!-- sws:project-task:PT-D -->"
  ].join("\n"));
  const orders: ProjectTodoDisplayOrders = new Map();
  assert.equal(moveProjectTodoDisplayItemRelative(items, "root", items[2]!, items[0]!, "before", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), ["C", "A", "B", "普通 D"]);
  assert.equal(moveProjectTodoDisplayItemRelative(items, "root", items[0]!, items[1]!, "after", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), ["C", "B", "A", "普通 D"]);
  assert.equal(moveProjectTodoDisplayItemRelative(items, "root", items[3]!, items[0]!, "before", orders, "root:pending"), true);
  assert.deepEqual(orderProjectTodoDisplayItems(items, "root", orders, "root:pending").map((item) => item.text), ["C", "B", "普通 D", "A"]);
});

test("nested project todo items reorder within their own parent", () => {
  const items = parseProjectTodoMarkdown([
    "# 项目",
    "- [ ] 父项 <!-- sws:project-task:PT-PARENT -->",
    "  - [ ] 子项 A",
    "  - [ ] 子项 B",
    "- [ ] 另一个父项"
  ].join("\n"));
  const parent = items[0]!;
  const parentKey = projectTodoDisplayKey(parent, "root");
  const orders: ProjectTodoDisplayOrders = new Map();
  assert.equal(moveProjectTodoDisplayItem(parent.children, parentKey, parent.children[1]!, "up", orders, `children:${parentKey}`), true);
  assert.deepEqual(orderProjectTodoDisplayItems(parent.children, parentKey, orders, `children:${parentKey}`).map((item) => item.text), [
    "子项 B", "子项 A"
  ]);
  assert.deepEqual(items.map((item) => item.text), ["父项", "另一个父项"], "canonical tree remains in source order");
});

test("project execution uses live grouped drag and optimistic local creation without a full homepage refresh", async () => {
  const dossier = await readFile(new URL("../src/render/dossier.ts", import.meta.url), "utf8");
  const drag = await readFile(new URL("../src/render/queue-live-drag.ts", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const main = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(dossier, /attachQueueLiveDrag\(container/);
  assert.match(dossier, /wholeRow: true/);
  assert.doesNotMatch(dossier, /handleSelector: "\.sws-project-todo-drag-handle"/);
  assert.doesNotMatch(dossier, /createIconButton\(row, \{ icon: "grip-vertical"/);
  assert.doesNotMatch(dossier, /title\.createSpan\(\{ text: "结项", cls: "sws-project-todo-required" \}\)/);
  assert.doesNotMatch(styles, /\.sws-project-todo-required\s*\{/);
  assert.match(dossier, /changeProjectTodoCondition\(source, item, !item\.completionCondition\)/, "existing closure semantics remain unchanged");
  assert.match(drag, /options\.groupKey\(entry\.item\) !== movingGroupKey/);
  assert.match(dossier, /return entry\?\.orderScopeKey \?\? "";/);
  assert.doesNotMatch(dossier, /entry\.item\.completionCondition \? "completion" : "ordinary"/);
  assert.match(dossier, /const displayedSiblings = orderProjectTodoDisplayItems\(siblings, parentKey, displayOrders, orderScopeKey\);/);
  assert.match(styles, /\.sws-project-local-todo \{ position: relative; display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(styles, /\.sws-project-quiet-task-list \.sws-project-local-todo \{[^}]*cursor: grab;/);
  assert.doesNotMatch(styles, /\.sws-project-local-todo \.sws-project-todo-drag-handle \{ position: absolute;/);
  assert.match(drag, /wholeRow\?: boolean/);
  assert.match(drag, /!options\.wholeRow/);
  assert.match(dossier, /progressBreakdownElement\.setText\(\`指标 \$\{metric\} · 待办 \$\{todos\}（\$\{doneCount\}\/\$\{data\.project\.projectTodos\.length\}）\`\)/);
  assert.match(dossier, /new ProjectProgressWeightsModal\(plugin\.app, data\.project\.overallWeights/);
  assert.match(dossier, /plugin\.saveProjectProgressWeights\(data\.project, nextWeights\)/);
  assert.match(main, /async saveProjectProgressWeights\(project: ProjectItem, weights: ProjectOverallWeights\)/);
  assert.match(main, /current\.weights = normalized/);
  assert.match(main, /this\.markWorkspaceCachesDirty\(new Set\(\["projects"\]\)\)/);
  assert.match(main, /project\.overallWeights = \{ \.\.\.sidecar\.weights \}/);
  assert.match(dossier, /updateProjectTodoProgress\(data\);\s*syncTodoSummary\(\);/);
  assert.match(dossier, /data\.project\.projectTodos = \[\.\.\.data\.project\.projectTodos, optimisticItem\]/);
  const optimisticStart = dossier.indexOf("const optimisticItem");
  const optimisticEnd = dossier.indexOf("try {", optimisticStart);
  assert.match(dossier.slice(optimisticStart, optimisticEnd), /data\.project\.projectTodos = \[\.\.\.data\.project\.projectTodos, optimisticItem\][\s\S]*updateProjectTodoProgress\(data\)[\s\S]*renderTodoRows\(\)/);
  assert.match(dossier, /calculateProjectOverallProgress\(data\.project\.metricEvaluations, data\.project\.projectTodos, data\.project\.overallWeights\)/);
  const mutation = dossier.slice(dossier.indexOf("async function mutateProjectTodo("), dossier.indexOf("async function safeProjectTodoMutation("));
  assert.doesNotMatch(mutation, /refreshHomepage/);
  assert.ok(dossier.indexOf("renderTodoRows();", dossier.indexOf("const optimisticItem")) < dossier.indexOf("await addProjectTodoTitle(plugin, data, title, false"));
});
