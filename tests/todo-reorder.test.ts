import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { insertUserCreatedTopLevelTodo, placeTopLevelTodo, reorderSiblingSubTodo, reorderTopLevelTodo, setTodoImportantAndReposition } from "../src/data/todo-reorder.ts";
import { parseTodayTodosCore } from "../src/data/todo-parse.ts";
import { deriveActiveQueuePresentation } from "../src/data/todo-presentation.ts";

const heading = "# 2 待办";

test("顶层待办排序移动完整 Markdown 块", () => {
  const source = `${heading}
- [ ] A <!-- sws-todo:A -->
    - 任务描述：保留
    - [ ] A1 <!-- sws-todo:A1 -->
- [ ] B <!-- sws-todo:B -->
    - 提醒时间：08:30
- [ ] C <!-- sws-todo:C -->
`;
  const moved = reorderTopLevelTodo(source, heading, "B", "up");
  assert.ok(moved.indexOf("- [ ] B") < moved.indexOf("- [ ] A"));
  assert.match(moved, /提醒时间：08:30/);
  assert.match(moved, /任务描述：保留/);
});

test("同父子待办重排保留子树且不跨父", () => {
  const source = `${heading}
- [ ] 父 <!-- sws-todo:P -->
    - [ ] 子A <!-- sws-todo:A -->
        - [ ] 孙A <!-- sws-todo:A1 -->
    - [ ] 子B <!-- sws-todo:B -->
- [ ] 其他 <!-- sws-todo:O -->
    - [ ] 子C <!-- sws-todo:C -->
`;
  const moved = reorderSiblingSubTodo(source, 4, "up");
  assert.ok(moved.indexOf("子B") < moved.indexOf("子A"));
  assert.ok(moved.indexOf("孙A") > moved.indexOf("子A"));
  assert.equal(reorderSiblingSubTodo(source, 6, "up"), source);
});

test("Star 变更重要性并持久化分组位置", () => {
  const source = `${heading}
- [ ] 要事 <!-- sws-todo:I --> <!-- sws-important -->
- [ ] 普通A <!-- sws-todo:A -->
- [ ] 普通B <!-- sws-todo:B -->
`;
  const promoted = setTodoImportantAndReposition(source, heading, "B", true);
  assert.match(promoted.split(/\r?\n/)[2], /普通B.*sws-important/);
  const demoted = setTodoImportantAndReposition(promoted, heading, "I", false);
  assert.ok(demoted.indexOf("普通B") < demoted.indexOf("要事"));
});

test("同组拖动写回后按新视觉顺序立即重新派生 ordinal", () => {
  const source = `${heading}
- [ ] 普通A <!-- sws-todo:A -->
- [ ] 要事A <!-- sws-todo:I1 --> <!-- sws-important -->
- [ ] 普通B <!-- sws-todo:B -->
- [ ] 要事B <!-- sws-todo:I2 --> <!-- sws-important -->
`;
  const moved = reorderTopLevelTodo(source, heading, "B", "up");
  const file = { path: "日记/2026-09-03.md", basename: "2026-09-03" } as any;
  const presentation = deriveActiveQueuePresentation(parseTodayTodosCore(moved, heading, file));
  assert.deepEqual(presentation.entries.map(({ item, ordinal }) => [item.stableId, ordinal]), [
    ["I1", 1], ["I2", 2], ["B", 3], ["A", 4]
  ]);
});

test("同组拖放移动完整 Markdown 块，跨组拖放严格 no-op", () => {
  const source = `${heading}
- [ ] 要事 <!-- sws-todo:I --> <!-- sws-important -->
- [ ] 普通A <!-- sws-todo:A -->
    - 任务描述：保留
- [ ] 普通B <!-- sws-todo:B -->
`;
  const before = placeTopLevelTodo(source, heading, "B", "A", "before");
  assert.ok(before.indexOf("普通B") < before.indexOf("普通A"));
  assert.equal(placeTopLevelTodo(source, heading, "A", "I", "after"), source);
  assert.equal(placeTopLevelTodo(source, heading, "I", "A", "before"), source);
  assert.match(before, /任务描述：保留/);
});

test("keyboard reorder 只在同 importance group 内移动并在边界 no-op", () => {
  const source = `${heading}
- [ ] 普通A <!-- sws-todo:A -->
- [ ] 要事A <!-- sws-todo:I1 --> <!-- sws-important -->
- [ ] 普通B <!-- sws-todo:B -->
- [ ] 要事B <!-- sws-todo:I2 --> <!-- sws-important -->
`;
  const ordinaryMoved = reorderTopLevelTodo(source, heading, "B", "up");
  assert.ok(ordinaryMoved.indexOf("普通B") < ordinaryMoved.indexOf("普通A"));
  const importantMoved = reorderTopLevelTodo(source, heading, "I2", "up");
  assert.ok(importantMoved.indexOf("要事B") < importantMoved.indexOf("要事A"));
  assert.equal(reorderTopLevelTodo(source, heading, "A", "up"), source);
  assert.equal(reorderTopLevelTodo(source, heading, "I2", "down"), source);
});

test("Star 独占分组变更：升为 important 尾，降为 ordinary 首", () => {
  const source = `${heading}
- [ ] 要事A <!-- sws-todo:I1 --> <!-- sws-important -->
- [ ] 普通A <!-- sws-todo:A -->
- [ ] 要事B <!-- sws-todo:I2 --> <!-- sws-important -->
- [ ] 普通B <!-- sws-todo:B -->
`;
  const promoted = setTodoImportantAndReposition(source, heading, "B", true);
  assert.ok(promoted.indexOf("要事B") < promoted.indexOf("普通B"));
  assert.match(promoted.match(/^- \[ \] 普通B.*$/m)?.[0] ?? "", /sws-important/);
  const demoted = setTodoImportantAndReposition(promoted, heading, "I1", false);
  const ordinaryOrder = ["要事A", "普通A", "普通B"].map((name) => demoted.indexOf(name));
  assert.ok(ordinaryOrder[0] < ordinaryOrder[1] && ordinaryOrder[0] < ordinaryOrder[2]);
  assert.doesNotMatch(demoted.match(/^- \[ \] 要事A.*$/m)?.[0] ?? "", /sws-important/);
});

test("用户新建 ordinary 插入组首且连续创建 newest-first，并保留非任务文本", () => {
  const source = `${heading}
队列说明
- [ ] 要事 <!-- sws-todo:I --> <!-- sws-important -->
- [ ] 旧普通 <!-- sws-todo:OLD -->

# 3 其他
保留
`;
  const withA = insertUserCreatedTopLevelTodo(source, heading, "- [ ] A <!-- sws-todo:A -->");
  const withB = insertUserCreatedTopLevelTodo(withA, heading, "- [ ] B <!-- sws-todo:B -->");
  assert.ok(withB.indexOf("要事") < withB.indexOf("- [ ] B"));
  assert.ok(withB.indexOf("- [ ] B") < withB.indexOf("- [ ] A"));
  assert.ok(withB.indexOf("- [ ] A") < withB.indexOf("旧普通"));
  assert.match(withB, /队列说明/);
  assert.match(withB, /# 3 其他\n保留/);
});

test("无 important 时新 ordinary 成为第一项；important 新建进入 important 尾", () => {
  const ordinary = `${heading}\n- [ ] 旧A <!-- sws-todo:A -->\n- [ ] 旧B <!-- sws-todo:B -->`;
  const inserted = insertUserCreatedTopLevelTodo(ordinary, heading, "- [ ] 新 <!-- sws-todo:N -->");
  assert.ok(inserted.indexOf("- [ ] 新") < inserted.indexOf("旧A"));
  const mixed = `${heading}\n- [ ] 要事A <!-- sws-todo:I1 --> <!-- sws-important -->\n- [ ] 普通 <!-- sws-todo:O -->`;
  const newImportant = insertUserCreatedTopLevelTodo(mixed, heading, "- [ ] 要事B <!-- sws-todo:I2 --> <!-- sws-important -->", true);
  assert.ok(newImportant.indexOf("要事A") < newImportant.indexOf("要事B"));
  assert.ok(newImportant.indexOf("要事B") < newImportant.indexOf("普通"));
});

test("日期 Todo 写入 Sidecar，Inbox 沿用 ordinary-head helper，自动项目编入仍追加", () => {
  const diary = readFileSync(new URL("../src/data/diary.ts", import.meta.url), "utf8");
  const calendar = readFileSync(new URL("../src/data/calendar-mutation.ts", import.meta.url), "utf8");
  const appendTodoBody = diary.slice(diary.indexOf("export async function appendTodo"), diary.indexOf("export interface ProjectTodoQuota"));
  const appendProjectBody = diary.slice(diary.indexOf("export async function appendProjectTodo"), diary.indexOf("export async function loadTodayTodos"));
  const appendCalendarBody = calendar.slice(calendar.indexOf("export async function appendCalendarTodo"), calendar.indexOf("export async function transferCalendarTodo"));
  assert.match(appendTodoBody, /addDailyTodoInstance/);
  assert.match(appendCalendarBody, /addDailyTodoInstance/);
  assert.match(appendCalendarBody, /insertUserCreatedTopLevelTodo/);
  assert.match(appendProjectBody, /appendUnderHeading/);
  assert.doesNotMatch(appendProjectBody, /insertUserCreatedTopLevelTodo/);
});

test("Dispatch live drag 与 Calendar HTML5 drag 都拒绝跨 importance group，placement API 不携带 important mutation", () => {
  const dispatch = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const liveDrag = readFileSync(new URL("../src/render/queue-live-drag.ts", import.meta.url), "utf8");
  const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(dispatch, /const activeTodos = \[\.\.\.keyTodos, \.\.\.ordinaryTodos\]/);
  assert.match(dispatch, /entries:\s*activeTodos/);
  assert.match(liveDrag, /single importance group/);
  assert.match(calendar, /DragGroupType\(target\.important\)/);
  assert.match(calendar, /moving\.important !== target\.important/);
  assert.doesNotMatch(dispatch, /placeTodoInQueue\(moving, target, placement, target\.important\)/);
  assert.doesNotMatch(calendar, /placeTodoInQueue\(moving, target, placement, target\.important\)/);
  const method = main.slice(main.indexOf("async placeTodoInQueue"), main.indexOf("async moveSubTodoInQueue"));
  assert.match(method, /moving\.important !== target\.important/);
  assert.doesNotMatch(method, /important\?: boolean/);
});
