import test from "node:test";
import assert from "node:assert/strict";
import { appendDailyTemplateTask, backfillGeneratedDailyTaskIds, deleteDailyTemplateTask, ensureDailyTaskIds, mergeLegacyDailyTasks, parseDailyTemplateTasks, readDailyTaskTemplate, reconcileDailyTaskContent, removeDailyTask, renameDailyTemplateTask, updateDailyTemplateTask } from "../src/data/daily-tasks.ts";
import { readFile } from "node:fs/promises";
import { TODO_LEAD_CLASS } from "../src/data/todo-layout.ts";
import { renderDailyTaskOccurrence } from "../src/data/daily-tasks.ts";
import { updateDailyTask } from "../src/data/daily-tasks.ts";

test("actual Daily writer rejects stale editor and preserves unrelated concurrent template additions", async () => {
  const original = "- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->";
  const task = parseDailyTemplateTasks(original)[0];
  let content = original;
  const file = { path: "template.md", extension: "md" };
  const app = { vault: { getAbstractFileByPath: () => file, cachedRead: async () => original, process: async (_file: any, transform: any) => { content = transform(content); } } } as any;
  const settings = { dailyTaskTemplatePath: file.path } as any;
  content = original.replace("阅读", "已修改");
  await assert.rejects(updateDailyTask(app, settings, task.id, { ...task, text: "旧编辑器" }, task.raw), /重新打开/);
  assert.match(content, /已修改/);
  content = `${original}\n\n- [ ] 并发新增 <!-- sws-daily-task:TASK-OTHER -->`;
  await updateDailyTask(app, settings, task.id, { ...task, text: "新标题" }, task.raw);
  assert.deepEqual(parseDailyTemplateTasks(content).map((item) => item.text), ["新标题", "并发新增"]);
});

test("actual Daily removal rejects a stale modal instead of deleting newer template content", async () => {
  const original = "- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->";
  let content = "- [ ] 改名后的阅读 <!-- sws-daily-task:TASK-READ -->\n\n- [ ] 并发新增 <!-- sws-daily-task:TASK-OTHER -->";
  const file = { path: "template.md", extension: "md" };
  const app = { vault: { getAbstractFileByPath: () => file, cachedRead: async () => original, process: async (_file: any, transform: any) => { content = transform(content); } } } as any;
  const settings = { dailyTaskTemplatePath: file.path } as any;
  await assert.rejects(removeDailyTask(app, settings, "TASK-READ", original), /重新打开后删除/);
  assert.match(content, /改名后的阅读/);
  assert.match(content, /并发新增/);
});

test("root quantity and conversion provenance round-trip; fresh occurrence resets current without losing target", () => {
  const content = appendDailyTemplateTask("", { text: "阅读", description: "每次两章", quantity: { current: 1, total: 2, unit: "章" }, subtasks: [], preservedMetadata: ["<!-- sws:provenance:source-project -->"] }, "TASK-CONVERTED");
  const task = parseDailyTemplateTasks(content)[0];
  assert.equal(task.text, "阅读");
  assert.deepEqual(task.quantity, { current: 1, total: 2, unit: "章" });
  const renamed = renameDailyTemplateTask(content, task.id, "新阅读");
  assert.deepEqual(parseDailyTemplateTasks(renamed)[0].quantity, task.quantity);
  assert.match(renamed, /sws:provenance:source-project/);
  const occurrence = renderDailyTaskOccurrence(task);
  assert.match(occurrence, /阅读:0\/2章/);
  assert.match(content, /阅读:1\/2章/);
});

const template = `- [ ] 运动计划
    任务描述：完成锻炼
    - [ ] 俯卧撑:0/100

- [ ] 阅读计划 <!-- sws-daily-task:TASK-READ -->
    - [ ] 阅读时长:0/90
`;

test("读取模板任务并为旧任务安全补充稳定 ID", () => {
  const normalized = ensureDailyTaskIds(template, () => "TASK-SPORT");
  assert.equal(normalized.changed, true);
  assert.equal(normalized.tasks.length, 2);
  assert.deepEqual(normalized.tasks.map((item) => item.text), ["运动计划", "阅读计划"]);
  assert.deepEqual(normalized.tasks.map((item) => item.id), ["TASK-SPORT", "TASK-READ"]);
  assert.match(normalized.content, /运动计划 <!-- sws-daily-task:TASK-SPORT -->/);
  assert.match(normalized.content, /任务描述：完成锻炼/);
});

test("修改每日任务名称保持 ID 和子任务不变", () => {
  const next = renameDailyTemplateTask(template, "TASK-READ", "晚间阅读");
  const task = parseDailyTemplateTasks(next).find((item) => item.id === "TASK-READ");
  assert.equal(task?.text, "晚间阅读");
  assert.match(task?.raw ?? "", /阅读时长:0\/90/);
});

test("修改名称保留未知 top-level 元数据且元数据不进入可见标题", () => {
  const source = "- [ ] 阅读 <!-- sws-daily-task:TASK-READ --> <!-- user-note --> <!-- sws:future:keep -->\n";
  assert.equal(parseDailyTemplateTasks(source)[0].text, "阅读");
  const renamed = renameDailyTemplateTask(source, "TASK-READ", "新标题");
  assert.match(renamed, /<!-- user-note -->/);
  assert.match(renamed, /<!-- sws:future:keep -->/);
  assert.equal(parseDailyTemplateTasks(renamed)[0].text, "新标题");
});

test("删除和新建只改变模板，不追溯已生成的今日内容", () => {
  const todayGenerated = template;
  const migrated = ensureDailyTaskIds(template, () => "TASK-SPORT").content;
  const removed = deleteDailyTemplateTask(migrated, "TASK-READ");
  const next = appendDailyTemplateTask(removed, "晚间复盘", "TASK-REVIEW");
  assert.deepEqual(parseDailyTemplateTasks(next).map((item) => item.id), ["TASK-SPORT", "TASK-REVIEW"]);
  assert.match(todayGenerated, /阅读计划/);
  assert.doesNotMatch(next, /阅读计划/);
});

test("旧设置只补充模板中缺失的任务，不制造重复", () => {
  const legacy = `- [ ] 阅读计划\n\n- [ ] 写作计划\n`;
  const merged = mergeLegacyDailyTasks(template, legacy);
  assert.equal((merged.match(/阅读计划/g) ?? []).length, 1);
  assert.equal((merged.match(/写作计划/g) ?? []).length, 1);
});

test("迁移只给今日同名普通任务补 ID，不改文字、状态或项目任务", () => {
  const today = `# 待办

- [x] 运动计划
    - [x] 俯卧撑:100/100
- [ ] 项目甲
    - 任务来源：[[项目/项目甲.md]]
`;
  const next = backfillGeneratedDailyTaskIds(today, [{ id: "TASK-SPORT", text: "运动计划" }, { id: "TASK-PROJECT", text: "项目甲" }]);
  assert.match(next, /- \[x\] 运动计划 <!-- sws-daily-task:TASK-SPORT -->/);
  assert.match(next, /俯卧撑:100\/100/);
  assert.doesNotMatch(next, /TASK-PROJECT/);
});

test("每日任务可读取完整描述、普通子待办和数量型子待办", () => {
  const task = parseDailyTemplateTasks(template)[0];
  assert.equal(task.description, "完成锻炼");
  assert.equal(task.subtasks[0]?.text, "俯卧撑");
  assert.deepEqual(task.subtasks[0]?.quantity, { current: 0, total: 100, unit: "" });
});

test("每日任务完整编辑原位保留主任务 ID、完成状态和无关块", () => {
  const content = `前置说明\n\n- [x] 运动计划 <!-- sws-daily-task:TASK-SPORT -->\n    任务描述：旧描述\n    - [ ] 俯卧撑:2/100个 <!-- child-meta -->\n    - [ ] 仰卧起坐\n    其他模板字段：保留\n\n- [ ] 另一个任务 <!-- sws-daily-task:TASK-OTHER -->\n`;
  const task = parseDailyTemplateTasks(content)[0];
  const next = updateDailyTemplateTask(content, task.id, {
    text: "每日运动",
    description: "新描述",
    subtasks: [
      { text: "俯卧撑加强", completed: false, indent: "    ", metadata: "<!-- child-meta -->", quantity: { current: 2, total: 120, unit: "个" } },
      { text: "深蹲", completed: false, indent: "    ", metadata: "", quantity: null }
    ]
  });
  assert.match(next, /- \[x\] 每日运动 <!-- sws-daily-task:TASK-SPORT -->/);
  assert.match(next, /任务描述：新描述/);
  assert.match(next, /俯卧撑加强:2\/120个 <!-- child-meta -->/);
  assert.match(next, /- \[ \] 深蹲/);
  assert.doesNotMatch(next, /仰卧起坐/);
  assert.match(next, /- \[ \] 另一个任务 <!-- sws-daily-task:TASK-OTHER -->/);
  assert.match(next, /前置说明/);
});

test("新建每日任务支持描述、子待办和数量目标", () => {
  const next = appendDailyTemplateTask("", {
    text: "阅读计划",
    description: "完成阅读",
    subtasks: [{ text: "阅读时长", completed: false, indent: "    ", metadata: "", quantity: { current: 0, total: 90, unit: "分钟" } }]
  }, "TASK-READ");
  const task = parseDailyTemplateTasks(next)[0];
  assert.equal(task.id, "TASK-READ");
  assert.equal(task.description, "完成阅读");
  assert.equal(task.subtasks[0]?.quantity?.total, 90);
});

test("existing full diary 只补缺失每日任务并保留已有完成、数量、children 与普通 todo", () => {
  const expected = parseDailyTemplateTasks(ensureDailyTaskIds(template, () => "TASK-SPORT").content);
  const diary = `# 1 实录\n\n# 2 待办\n\n- [x] 运动计划 <!-- sws-daily-task:TASK-SPORT -->\n    - [x] 俯卧撑:73/100\n    - [ ] 手工增加的 child\n\n- [x] 普通 todo <!-- sws-todo:MANUAL -->\n\n# 3 浮记\n`;
  const result = reconcileDailyTaskContent(diary, "# 2 待办", expected);
  assert.equal(result.changed, true);
  assert.deepEqual(result.addedIds, ["TASK-READ"]);
  assert.match(result.content, /- \[x\] 运动计划[\s\S]*俯卧撑:73\/100[\s\S]*手工增加的 child/);
  assert.match(result.content, /- \[x\] 普通 todo <!-- sws-todo:MANUAL -->/);
  assert.equal((result.content.match(/TASK-SPORT/g) ?? []).length, 1);
  assert.equal((result.content.match(/TASK-READ/g) ?? []).length, 1);
});

test("daily reconcile repeated run 幂等且不会重置已有状态", () => {
  const expected = parseDailyTemplateTasks(ensureDailyTaskIds(template, () => "TASK-SPORT").content);
  const diary = "# 2 待办\n\n- [x] 阅读计划 <!-- sws-daily-task:TASK-READ -->\n    - [x] 阅读时长:45/90\n";
  const first = reconcileDailyTaskContent(diary, "# 2 待办", expected);
  const second = reconcileDailyTaskContent(first.content, "# 2 待办", expected);
  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(second.content, first.content);
  assert.match(second.content, /阅读时长:45\/90/);
});

test("inactive task 可在 expected 集合上排除且不会被补入", () => {
  const tasks = parseDailyTemplateTasks(ensureDailyTaskIds(template, () => "TASK-SPORT").content);
  const active = tasks.filter((task) => task.id !== "TASK-SPORT");
  const result = reconcileDailyTaskContent("# 2 待办\n", "# 2 待办", active);
  assert.deepEqual(result.addedIds, ["TASK-READ"]);
  assert.doesNotMatch(result.content, /TASK-SPORT/);
});

test("普通读取缺失模板安全返回 null 且不创建文件", async () => {
  let created = 0;
  const app = { vault: {
    getAbstractFileByPath: () => null,
    create: async () => { created++; throw new Error("should not create"); },
    cachedRead: async () => ""
  } } as any;
  const result = await readDailyTaskTemplate(app, { dailyTaskTemplatePath: "模板/每日任务.md" } as any);
  assert.equal(result, null);
  assert.equal(created, 0);
});

test("手动补齐入口复用 canonical reconcile helper", async () => {
  const main = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  const method = main.slice(main.indexOf("async repairTodayDailyTasks"), main.indexOf("async openHabitCreateModal"));
  assert.match(method, /reconcileTodayDailyTasks\(this\.app, this\.settings\)/);
});

test("Today 只呈现一条全宽今日待办队列，重复规则仍由数据层维护", async () => {
  const source = await readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  assert.match(source, /title: "今日待办"/);
  assert.match(source, /renderUnifiedQueue\(plugin, column, todos/);
  assert.doesNotMatch(source, /每日待办|一般待办|smart-workspace-duty-columns/);
});

test("普通和数量型 Todo 共用复选框与文字的左侧排列 class", () => {
  assert.equal(TODO_LEAD_CLASS, "smart-homepage-todo-lead");
});
