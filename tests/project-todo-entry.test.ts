import test from "node:test";
import assert from "node:assert/strict";
import { calculateProjectOverallProgress, parseProjectTodoMarkdown, setProjectTodoItemCompletion } from "../src/data/project-progress.ts";
import { addProjectTodo, changeProjectTodoCondition, deleteProjectTodo, renameProjectTodo, setProjectTodoDetail } from "../src/data/project-todo-edit.ts";

const source = "---\n项目ID: sample\n---\n\n# 项目待办\n\n- [x] 原有验收条件\n";

test("新建普通项目待办不自动变成结项条件，旧清单仍按结项条件处理", () => {
  const next = addProjectTodo(source, "每日按时起床");
  assert.match(next, /## 日常待办\n- \[ \] 每日按时起床/);
  const [legacy, everyday] = parseProjectTodoMarkdown(next);
  assert.equal(legacy.completionCondition, true);
  assert.equal(everyday.completionCondition, false);
  assert.equal(calculateProjectOverallProgress([], [legacy, everyday]).completionEligible, true);
  assert.equal(calculateProjectOverallProgress([], [everyday]).completionEligible, false);
});

test("新增结项条件始终在普通待办之前，并支持转入转出", () => {
  let content = addProjectTodo(source, "普通任务");
  content = addProjectTodo(content, "成果验收", true);
  assert.ok(content.indexOf("- [ ] 成果验收") < content.indexOf("## 日常待办"));
  const ordinary = parseProjectTodoMarkdown(content)[2];
  content = changeProjectTodoCondition(content, ordinary, true);
  assert.equal(parseProjectTodoMarkdown(content).every((task) => task.completionCondition), true);
  const required = parseProjectTodoMarkdown(content).find((item) => item.text === "普通任务")!;
  content = changeProjectTodoCondition(content, required, false);
  assert.equal(parseProjectTodoMarkdown(content).find((item) => item.text === "普通任务")?.completionCondition, false);
});

test("子待办、重命名与删除只修改对应清单条目", () => {
  let content = addProjectTodo(source, "长期任务");
  let parent = parseProjectTodoMarkdown(content)[1];
  content = addProjectTodo(content, "子任务", false, parent);
  parent = parseProjectTodoMarkdown(content)[1];
  assert.equal(parent.children.length, 1);
  assert.equal(parent.children[0].completionCondition, false);
  content = renameProjectTodo(content, parent.children[0], "新的子任务");
  assert.match(content, /  - \[ \] 新的子任务/);
  parent = parseProjectTodoMarkdown(content)[1];
  content = deleteProjectTodo(content, parent);
  assert.equal(parseProjectTodoMarkdown(content).length, 1);
  assert.match(content, /- \[x\] 原有验收条件/);
});

test("completion refuses stale project line references rather than silently checking a different task", () => {
  const initial = addProjectTodo(source, "父任务");
  const parent = parseProjectTodoMarkdown(initial)[1]!;
  const updated = addProjectTodo(initial, "新增在前面", true);
  assert.throws(() => setProjectTodoItemCompletion(updated, parent, true), /已变化/);
  assert.equal(parseProjectTodoMarkdown(updated).find(x => x.text === "父任务")?.completed, false);
  const fresh = parseProjectTodoMarkdown(updated).find(x => x.text === "父任务")!;
  assert.equal(parseProjectTodoMarkdown(setProjectTodoItemCompletion(updated, fresh, true)).find(x => x.text === "父任务")?.completed, true);
});

test("completing an outdated parent cannot leave newly inserted children unchecked", () => {
  const initial = addProjectTodo(source, "父任务");
  const original = parseProjectTodoMarkdown(initial)[1]!;
  const withChild = addProjectTodo(initial, "刚新增的子待办", false, original);
  assert.throws(() => setProjectTodoItemCompletion(withChild, original, true), /子待办已变化/);
  const next = parseProjectTodoMarkdown(withChild)[1]!;
  const completed = setProjectTodoItemCompletion(withChild, next, true);
  assert.equal(parseProjectTodoMarkdown(completed)[1]!.children[0]!.completed, true);
});

test("过期待办引用拒绝修改，不误操作其他条目", () => {

  const content = addProjectTodo(source, "普通任务");
  const stale = parseProjectTodoMarkdown(content)[1];
  assert.throws(() => renameProjectTodo(content.replace("普通任务", "已在别处修改"), stale, "强制覆盖"), /已变化/);
  assert.throws(() => deleteProjectTodo(content.replace("普通任务", "已在别处修改"), stale), /已变化/);
  assert.throws(() => addProjectTodo(content, "错误\n- [ ] 注入"), /单行/);
});

test("项目待办详情存在同一 Markdown 中，重载、重命名、完成和清空均不丢失标题与子项", () => {
  let content = addProjectTodo(source, "球谐函数");
  let task = parseProjectTodoMarkdown(content)[1]!;
  content = setProjectTodoDetail(content, task, "先分离变量，再核对角向方程");
  assert.match(content, /- \[ \] 球谐函数\n  > 详情：先分离变量，再核对角向方程/);
  task = parseProjectTodoMarkdown(content)[1]!;
  assert.equal(task.detail, "先分离变量，再核对角向方程");
  content = addProjectTodo(content, "计算勒让德多项式", false, task);
  task = parseProjectTodoMarkdown(content)[1]!;
  assert.equal(task.children[0]!.text, "计算勒让德多项式");
  content = renameProjectTodo(content, task, "球谐函数推导");
  task = parseProjectTodoMarkdown(content)[1]!;
  assert.equal(task.detail, "先分离变量，再核对角向方程");
  content = setProjectTodoItemCompletion(content, task, true);
  task = parseProjectTodoMarkdown(content)[1]!;
  assert.equal(task.detail, "先分离变量，再核对角向方程");
  assert.equal(task.children[0]!.completed, true);
  content = setProjectTodoDetail(content, task, "验证归一化条件");
  task = parseProjectTodoMarkdown(content)[1]!;
  assert.equal(task.detail, "验证归一化条件");
  content = setProjectTodoDetail(content, task, "");
  task = parseProjectTodoMarkdown(content)[1]!;
  assert.equal(task.detail, undefined);
  assert.equal(task.children.length, 1);
  assert.doesNotMatch(content, /> 详情：/);
});

test("详情可用于子待办，独立于标题身份，过时编辑不可覆盖外部变化", () => {
  let content = "- [ ] 父项 <!-- sws:project-task:PT-A -->\n  - [ ] 子项\n";
  const parent = parseProjectTodoMarkdown(content)[0]!;
  const child = parent.children[0]!;
  content = setProjectTodoDetail(content, child, "验证端点条件");
  assert.match(content, /  - \[ \] 子项\n    > 详情：验证端点条件/);
  let current = parseProjectTodoMarkdown(content)[0]!;
  assert.equal(current.stableId, "PT-A");
  assert.equal(current.children[0]!.detail, "验证端点条件");
  assert.throws(() => setProjectTodoDetail(content, child, "覆盖"), /详情或分组已变化/);
  assert.throws(() => setProjectTodoDetail(content, current.children[0]!, "插入\n- [ ] 非预期项"), /一行/);
  content = deleteProjectTodo(content, current.children[0]!);
  current = parseProjectTodoMarkdown(content)[0]!;
  assert.equal(current.children.length, 0);
  assert.doesNotMatch(content, /详情：验证端点条件/);
});
