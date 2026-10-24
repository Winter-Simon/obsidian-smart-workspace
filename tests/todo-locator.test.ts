import test from "node:test";
import assert from "node:assert/strict";
import { locateTodoTask, parseTodayTodosCore } from "../src/data/todo-parse.ts";
import { appendSubTodoAt, deleteTodoBlock, deleteTodoLine, setTodoImportantMarker, updateTodoText } from "../src/data/todo-edit.ts";
import { updateTodoLineQuantity } from "../src/data/todo-line.ts";
import type { TodayTodo, TodoLocator } from "../src/data/todo-types.ts";

// 测试用假文件（parseTodayTodosCore 只用到 path/basename）
const fakeFile: Pick<TodayTodo["file"], "path" | "basename"> = {
  basename: "2026-08-20",
  path: "知行纪实本末/2026-08-20.md"
};

const HEADING = "# 待办";

function sample(): string {
  return `# 待办

- [ ] 晨读:1/10页
  - 任务描述：今日晨读计划
- [ ] 背单词:40/80个
  - 任务描述：英语单词
- [ ] 跑步:0/5公里
  - 任务描述：晚间跑步
`;
}

test("parseTodayTodos 解析顶层与子任务", () => {
  const todos = parseTodayTodosCore(sample(), HEADING, fakeFile);
  assert.equal(todos.length, 3);
  assert.equal(todos[1].text, "背单词");
  assert.equal(todos[1].quantity?.current, 40);
  assert.equal(todos[1].quantity?.total, 80);
  assert.equal(todos[1].quantity?.unit, "个");
});

test("locateTodoTask 按任务身份定位，不依赖行号", () => {
  const todos = parseTodayTodosCore(sample(), HEADING, fakeFile);
  const locator: TodoLocator = { taskText: "背单词", depth: 0, lineHint: 5 };
  const target = locateTodoTask(todos, locator);
  assert.ok(target);
  assert.equal(target.line, 4); // 真实行号（0 基）
  assert.equal(target.text, "背单词");
});

test("locateTodoTask 中间插入任务描述后仍能定位正确任务", () => {
  // 模拟：解析时 line=4 指向背单词；随后在它上面插了一行任务描述
  const todos = parseTodayTodosCore(sample(), HEADING, fakeFile);
  const locator: TodoLocator = { taskText: "背单词", depth: 0, lineHint: 4 };
  // 文件变化：插入一行「任务描述：额外插入」到第 2 行后
  const lines = sample().split(/\r?\n/);
  lines.splice(2, 0, "  - 任务描述：额外插入的行");
  const modified = lines.join("\n");
  const modifiedTodos = parseTodayTodosCore(modified, HEADING, fakeFile);
  const target = locateTodoTask(modifiedTodos, locator);
  assert.ok(target, "应仍能找到背单词任务");
  assert.equal(target.line, 5); // 因插入下移一行
  assert.equal(target.text, "背单词");
  assert.equal(target.quantity?.total, 80);
  // 任务描述文本完全不变
  assert.match(lines[6], /任务描述：英语单词/);
});

test("locateTodoTask 找不到时返回 null，不误匹配描述", () => {
  const todos = parseTodayTodosCore(sample(), HEADING, fakeFile);
  const missing: TodoLocator = { taskText: "不存在的任务", depth: 0, lineHint: 3 };
  assert.equal(locateTodoTask(todos, missing), null);
});

test("locateTodoTask 定位子任务需匹配父任务文本", () => {
  const content = `# 待办

- [ ] 大任务:0/1项
  - [ ] 子任务:1/2个
`;
  const todos = parseTodayTodosCore(content, HEADING, fakeFile);
  const child = locateTodoTask(todos, { taskText: "子任务", depth: 1, parentText: "大任务", lineHint: 3 });
  assert.ok(child);
  assert.equal(child.text, "子任务");
  // 父任务不同则不应命中
  assert.equal(locateTodoTask(todos, { taskText: "子任务", depth: 1, parentText: "其他任务", lineHint: 3 }), null);
});

test("parseTodayTodos 将旧草案调查待办降级为普通待办", () => {
  const content = `# 待办

- [ ] 普通任务
- [ ] 调查《草案》：统计数据
    - 任务来源：[[个人工作区/发展与改革委员会/草案.md|草案]]
    - 草案调查ID：INV-20260821-001
    - 调度日期：2026-08-21
`;
  const todos = parseTodayTodosCore(content, HEADING, fakeFile);
  assert.equal(todos.length, 2);
  assert.equal(todos[0].draftInvestigationId, "");
  assert.equal(todos[0].draftPath, "");
  assert.equal(todos[0].source, "ordinary");
  assert.equal(todos[1].text, "调查《草案》：统计数据");
  assert.equal(todos[1].completed, false);
  assert.equal(todos[1].draftInvestigationId, "");
  assert.equal(todos[1].draftPath, "");
  assert.equal(todos[1].sourcePath, "");
  assert.equal(todos[1].source, "ordinary");
});

test("parseTodayTodos 识别每日模板稳定 ID 与项目来源", () => {
  const content = `# 待办

- [ ] 阅读计划 <!-- sws-daily-task:TASK-READ -->
- [ ] 项目任务
    - 任务来源：[[项目/项目任务.md]]
    - 调度日期：2026-08-21
`;
  const todos = parseTodayTodosCore(content, HEADING, fakeFile);
  assert.equal(todos[0].text, "阅读计划");
  assert.equal(todos[0].dailyTaskId, "TASK-READ");
  assert.equal(todos[0].source, "daily-template");
  assert.equal(todos[1].source, "project");
});

test("修改主待办保留描述、子待办和稳定 ID", () => {
  const content = `# 待办\n\n- [ ] 阅读计划 <!-- sws-daily-task:TASK-READ -->\n  - 任务描述：保持不变\n  - [ ] 第一章\n`;
  const next = updateTodoText(content, 2, "晚间阅读");
  assert.match(next, /- \[ \] 晚间阅读 <!-- sws-daily-task:TASK-READ -->/);
  assert.match(next, /任务描述：保持不变/);
  assert.match(next, /- \[ \] 第一章/);
});

test("修改数量型子待办保留进度和单位", () => {
  const content = `# 待办\n\n- [ ] 阅读\n  - [ ] 阅读时长:30/90分钟\n`;
  const next = updateTodoText(content, 3, "专注阅读");
  assert.match(next, /- \[ \] 专注阅读:30\/90分钟/);
});

test("数量输入使用绝对当前值而不是增量累加", () => {
  const line = "- [ ] 阅读时长:8/20分钟 <!-- sws-todo:READ -->";
  const next = updateTodoLineQuantity(line, 13, 20, "READ");
  assert.match(next, /阅读时长:13\/20分钟/);
  assert.doesNotMatch(next, /21\/20/);
});

test("删除子待办不删除主待办及相邻子待办", () => {
  const content = `# 待办\n\n- [ ] 阅读\n  - [ ] 第一章\n  - [ ] 第二章\n`;
  const next = deleteTodoLine(content, 3);
  assert.match(next, /- \[ \] 阅读/);
  assert.doesNotMatch(next, /第一章/);
  assert.match(next, /第二章/);
});

test("删除主待办会删除其描述和全部子待办但保留相邻主任务", () => {
  const content = `# 待办\n\n- [ ] 阅读\n  - 任务描述：整块删除\n  - [ ] 第一章\n- [ ] 锻炼\n`;
  const next = deleteTodoBlock(content, 2, 5);
  assert.doesNotMatch(next, /阅读|整块删除|第一章/);
  assert.match(next, /- \[ \] 锻炼/);
});

test("增加子待办写入主任务块末尾且支持数量型内容", () => {
  const content = `# 待办\n\n- [ ] 阅读\n  - 任务描述：计划\n- [ ] 锻炼\n`;
  const next = appendSubTodoAt(content, 4, "阅读时长:0/90分钟");
  assert.match(next, /任务描述：计划\n    - \[ \] 阅读时长:0\/90分钟\n- \[ \] 锻炼/);
});

test("今日要事标记附着 stable Todo 且不进入可见文本", () => {
  const line = setTodoImportantMarker("- [ ] 编写报告 <!-- sws-todo:T-1 -->", true);
  const content = `# 待办\n\n${line}\n`;
  const [todo] = parseTodayTodosCore(content, HEADING, fakeFile);
  assert.equal(todo.important, true);
  assert.equal(todo.stableId, "T-1");
  assert.equal(todo.text, "编写报告");
  assert.doesNotMatch(setTodoImportantMarker(line, false), /sws-important/);
});
