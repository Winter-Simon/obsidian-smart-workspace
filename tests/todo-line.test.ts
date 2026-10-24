import test from "node:test";
import assert from "node:assert/strict";
import { parseTodoLine, serializeTodoLine, updateTodoLineQuantity } from "../src/data/todo-line.ts";
import { copyTodoSubtree } from "../src/data/calendar.ts";
import { parseTodayTodosCore } from "../src/data/todo-parse.ts";

const id = "auto-abc";

test("数量更新始终序列化为一个数量和一个稳定 ID", () => {
  let line = `- [ ] 俯卧撑×100:71/100 <!-- sws-todo:${id} -->`;
  for (const current of [72, 73, 80, 50, 51, 52, 53, 54, 55, 56]) {
    line = updateTodoLineQuantity(line, current, 100, id);
    assert.equal((line.match(/:\d+\/100/g) ?? []).length, 1);
    assert.equal((line.match(/sws-todo:auto-abc/g) ?? []).length, 1);
    assert.equal(parseTodoLine(line)?.quantity?.current, current);
  }
  assert.equal(line, `- [ ] 俯卧撑×100:56/100 <!-- sws-todo:${id} -->`);
});

test("损坏数量读取最后值并在写入时懒修复", () => {
  const broken = `- [ ] 俯卧撑×100:71/100 <!-- sws-todo:${id} -->:72/100`;
  const parsed = parseTodoLine(broken);
  assert.equal(parsed?.text, "俯卧撑×100");
  assert.deepEqual(parsed?.quantity, { current: 72, total: 100, unit: "" });
  assert.equal(updateTodoLineQuantity(broken, 73, 100), `- [ ] 俯卧撑×100:73/100 <!-- sws-todo:${id} -->`);
});

test("损坏后缀缺少单位时继承旧数量单位", () => {
  const broken = `    - [ ] 跑步:71/100公里 <!-- sws-todo:${id} -->:72/100`;
  assert.deepEqual(parseTodoLine(broken)?.quantity, { current: 72, total: 100, unit: "公里" });
  assert.equal(updateTodoLineQuantity(broken, 73, 100), `    - [ ] 跑步:73/100公里 <!-- sws-todo:${id} -->`);
});

test("序列化保留用户注释、日任务和重要标记", () => {
  const line = `- [ ] 阅读:2/10页 <!-- 我的备注 --> <!-- sws-daily-task:TASK-1 --> <!-- sws-important --> <!-- sws-todo:${id} -->`;
  const next = updateTodoLineQuantity(line, 3, 10);
  assert.match(next, /<!-- 我的备注 -->/);
  assert.match(next, /sws-daily-task:TASK-1/);
  assert.match(next, /sws-important/);
  assert.match(next, /sws-todo:auto-abc/);
  assert.equal(parseTodoLine(next)?.text, "阅读");
});

test("达到目标勾选，低于目标取消勾选且 ID 稳定", () => {
  const complete = updateTodoLineQuantity(`- [ ] 阅读:9/10页 <!-- sws-todo:${id} -->`, 10, 10);
  assert.match(complete, /^- \[x\]/);
  const reopened = updateTodoLineQuantity(complete, 9, 10);
  assert.match(reopened, /^- \[ \]/);
  assert.equal(parseTodoLine(reopened)?.stableId, id);
});

test("更新第三个数量子任务不改变父任务和兄弟任务", () => {
  const lines = [
    `- [ ] 运动 <!-- sws-todo:parent -->`,
    `    - [ ] 俯卧撑:1/10次 <!-- sws-todo:child-1 -->`,
    `    - [ ] 仰卧起坐:2/10次 <!-- sws-todo:child-2 -->`,
    `    - [ ] 平板支撑:3/10次 <!-- sws-todo:child-3 -->`
  ];
  const before = [...lines];
  lines[3] = updateTodoLineQuantity(lines[3], 4, 10);
  assert.deepEqual(lines.slice(0, 3), before.slice(0, 3));
  assert.equal(lines[3], `    - [ ] 平板支撑:4/10次 <!-- sws-todo:child-3 -->`);
});

test("今日待办解析坏数据时 text 不含数量和 SWS marker", () => {
  const content = `# 待办\n\n- [ ] 俯卧撑×100:71/100 <!-- sws-todo:${id} -->:72/100\n`;
  const todos = parseTodayTodosCore(content, "# 待办", { path: "日记.md", basename: "日记" });
  assert.equal(todos[0].text, "俯卧撑×100");
  assert.equal(todos[0].quantity?.current, 72);
  assert.equal(todos[0].stableId, id);
});

test("解析和序列化保持规范行幂等", () => {
  const line = `  - [x] 编写报告:10/10页 <!-- 注释 --> <!-- sws-important --> <!-- sws-todo:${id} -->`;
  const parsed = parseTodoLine(line);
  assert.ok(parsed);
  assert.equal(serializeTodoLine(parsed), line);
});

test("财政待办元数据可稳定解析并在复制时清除已记账标记", () => {
  const line = `- [ ] 手机费 <!-- sws-finance-sourceType:finance --> <!-- sws-finance-financeType:refund --> <!-- sws-finance-plannedAmount:3900 --> <!-- sws-finance-categoryId:CAT-1 --> <!-- sws-finance-accountId:ACC-1 --> <!-- sws-finance-originalTransactionId:FIN-7 --> <!-- sws-finance-postedTransactionId:FIN-9 --> <!-- sws-todo:finance-1 -->`;
  const parsed = parseTodoLine(line);
  assert.equal(parsed?.finance?.type, "refund");
  assert.equal(parsed?.finance?.amountCents, 3900);
  assert.equal(parsed?.finance?.originalTransactionId, "FIN-7");
  assert.equal(parsed?.finance?.postedTransactionId, "FIN-9");
  const copied = copyTodoSubtree(line, () => "COPY-1");
  assert.match(copied, /sws-finance-sourceType:finance/);
  assert.match(copied, /sws-finance-originalTransactionId:FIN-7/);
  assert.doesNotMatch(copied, /sws-finance-postedTransactionId:/);
  assert.match(copied, /sws-todo:COPY-1/);
});
