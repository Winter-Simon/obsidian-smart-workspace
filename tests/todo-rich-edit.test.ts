import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { appendSubTodoAt, replaceTodoBlockDetails, replaceTodoLineDetails } from "../src/data/todo-edit.ts";
import { parseTodayTodosCore } from "../src/data/todo-parse.ts";

const file = { path: "日记/2026-09-02.md", basename: "2026-09-02" } as any;

test("Rich Edit 一次写入标题、描述、数量、提醒和要事并保留 marker/source metadata", async () => {
  const source = [
    "# 待办",
    "- [ ] 旧标题 <!-- user-note --> <!-- sws-daily-task:H-1 --> <!-- sws-todo:T-1 --> <!-- sws-source:keep -->",
    "    <small>任务描述：旧描述</small>",
    "    - 提醒时间：2026-09-02 08:00",
    "    - [ ] 子项 <!-- sws-todo:S-1 -->"
  ].join("\n");
  const todo = parseTodayTodosCore(source, "# 待办", file)[0];
  const content = replaceTodoBlockDetails(source, todo.line, {
    title: "新标题", description: "新的办理标准", quantity: { current: 2, total: 5, unit: "章" },
    reminderAt: "2026-09-02 09:30", important: true
  }, todo.stableId);
  assert.match(content, /- \[ \] 新标题:2\/5章/);
  assert.match(content, /任务描述：新的办理标准/);
  assert.match(content, /提醒时间：2026-09-02 09:30/);
  assert.match(content, /<!-- user-note -->/);
  assert.match(content, /<!-- sws-daily-task:H-1 -->/);
  assert.match(content, /<!-- sws-todo:T-1 -->/);
  assert.match(content, /<!-- sws-source:keep -->/);
  assert.match(content, /<!-- sws-important -->/);
  assert.match(content, /子项/);
});

test("Rich Edit 数量转普通只移除 quantity，不丢 stable marker 和描述", async () => {
  const source = "# 待办\n- [ ] 阅读:2/5章 <!-- sws-todo:T-2 -->\n    <small>任务描述：说明</small>";
  const todo = parseTodayTodosCore(source, "# 待办", file)[0];
  const content = replaceTodoBlockDetails(source, todo.line, { title: "阅读", description: "说明", quantity: null, reminderAt: "", important: false }, todo.stableId);
  assert.doesNotMatch(content, /:2\/5章/);
  assert.match(content, /<!-- sws-todo:T-2 -->/);
  assert.match(content, /任务描述：说明/);
});

test("Rich Edit 正文读取后回写不会重复转义 HTML 字符", async () => {
  const source = "# 待办\n- [ ] 校对 <!-- sws-todo:T-ESC -->\n    <small>任务描述：A &amp; B &lt; C</small>";
  const todo = parseTodayTodosCore(source, "# 待办", file)[0];
  assert.equal(todo.description, "A & B < C");
  const content = replaceTodoBlockDetails(source, todo.line, {
    title: todo.text, description: todo.description, quantity: null, reminderAt: "", important: false
  }, todo.stableId);
  assert.match(content, /任务描述：A &amp; B &lt; C/);
  assert.doesNotMatch(content, /&amp;amp;|&amp;lt;/);
});

test("新增数量子待办 current 固定从 0 开始并立即写 stable marker", async () => {
  const source = "# 待办\n- [ ] 父项 <!-- sws-todo:T-3 -->";
  const content = appendSubTodoAt(source, 2, { title: "阅读时长", quantity: { current: 99, total: 90, unit: "分钟" } }, "todo-new");
  assert.match(content, /    - \[ \] 阅读时长:0\/90分钟 <!-- sws-todo:todo-new -->/);
});

test("子待办普通与数量可双向转换并保留 stable marker", async () => {
  const quantity = replaceTodoLineDetails("    - [ ] 子项 <!-- sws-todo:S-4 -->", { title: "子项", quantity: { current: 1, total: 3, unit: "次" } }, "S-4");
  assert.match(quantity, /子项:1\/3次 <!-- sws-todo:S-4 -->/);
  const normal = replaceTodoLineDetails(quantity, { title: "子项完成", quantity: null }, "S-4");
  assert.match(normal, /子项完成 <!-- sws-todo:S-4 -->/);
  assert.doesNotMatch(normal, /:1\/3次/);
});

test("Quick Create 输入即时反馈、后台队列写入，失败恢复草稿", async () => {
  const [main, dispatch, calendar, modals] = await Promise.all([
    readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/calendar.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/actions/modals.ts", import.meta.url), "utf8")
  ]);
  assert.doesNotMatch(main, /TodoDescriptionModal|openTodoDescriptionModal|openCalendarDetailedTodo|addDetailedTodo/);
  assert.doesNotMatch(calendar, /详细创建|创建选项/);
  assert.doesNotMatch(modals, /class TodoDescriptionModal|详细创建待办/);
  const quick = dispatch.slice(dispatch.indexOf("function renderManualTodoCreateForm"), dispatch.indexOf("function renderQueueTodo"));
  const submit = quick.slice(quick.indexOf("const submit = ()"), quick.indexOf('button.addEventListener'));
  assert.ok(submit.indexOf('input.value = ""') < submit.indexOf("void drain()"), "clear field synchronously");
  assert.match(submit, /queue\.push\(stage\(value\)\)/);
  assert.match(quick, /while \(queue\.length\)/);
  assert.match(quick, /await plugin\.addTodo\(job\.text, \{ silent: true, skipRefresh: true, stableId: job\.stableId, date: job\.date \}\)/);
  assert.match(quick, /job\.checked = check\.checked/);
  assert.match(quick, /while \(storedChecked !== job\.checked\)/);
  assert.match(quick, /mutateDailyTodoInstance\(plugin\.app, plugin\.settings, job\.date, job\.stableId/);
  assert.match(quick, /await plugin\.refreshHomepageModules\(\["today-todos"\]\)/);
  assert.match(quick, /if \(!input\.value\.trim\(\)\) input\.value = job\.text/);
  assert.match(quick, /if \(draft && !liveInput\.value\) liveInput\.value = draft/);
  assert.match(main, /if \(!options\.skipRefresh\) await this\.refreshHomepageModules\(\["today-todos"\]\)/);
  const modalSubmit = modals.slice(modals.indexOf("export class TodoInputModal"), modals.indexOf("export class SubtaskInputModal"));
  assert.match(modalSubmit, /catch \(error\)/);
  assert.match(modalSubmit, /this\.submitted = false/);
  assert.match(modalSubmit, /smart-workspace-modal-error/);
});

test("项目数量叶子仍由 ownership helper 拦截通用编辑", async () => {
  const main = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  const method = main.slice(main.indexOf("openSubTodoEditModal"), main.indexOf("confirmDeleteSubTodo"));
  assert.match(method, /isProjectQuantityLeaf\(owner, todo\)/);
  assert.match(method, /不能在通用编辑器中更改类型/);
});

test("Todo Rich Edit 使用两行起步 auto-grow，并把 active quantity 放在更多属性之外", async () => {
  const source = await readFile(new URL("../src/actions/modals.ts", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(source, /area\.inputEl\.rows = 2/);
  assert.match(source, /resizeTodoDescription/);
  assert.match(source, /this\.quantityGroup = this\.contentEl\.createDiv\("sws-todo-quantity-editor"\)/);
  assert.match(source, /Number\.isFinite\(nextQuantity\.total\)/);
  assert.match(styles, /\.sws-todo-rich-edit-modal textarea[\s\S]*?max-height/);
});

test("Todo Rich Edit normal/quantity 切换保留 modal 内 draft，保存普通时只提交 null quantity", async () => {
  const source = await readFile(new URL("../src/actions/modals.ts", import.meta.url), "utf8");
  assert.match(source, /if \(this\.type === "quantity" && !this\.value\.quantity\) this\.value\.quantity = \{ current: 0, total: 0, unit: "" \}/);
  assert.match(source, /quantity: nextQuantity \? \{ \.\.\.nextQuantity \} : null/);
  assert.match(source, /保存后该待办将不再保留数量进度/);
});
