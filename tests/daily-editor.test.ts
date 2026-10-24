import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { elements, find, obsidian, opened } from "./modal-runtime.mjs";
import { parseDailyTemplateTasks } from "../src/data/daily-tasks.ts";
import { isScheduleDueOn } from "../src/data/recurrence.ts";
import { formatDate, addDays } from "../src/utils/date.ts";

const compiled = await build({ entryPoints: [fileURLToPath(new URL("../src/actions/habit-modals.ts", import.meta.url))], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent" });
const library = { exports: {} as any };
new Function("require", "module", "exports", compiled.outputFiles[0].text)((name: string) => { if (name === "obsidian") return obsidian; throw new Error(name); }, library, library.exports);
const { DailyTaskEditorModal, DailyTasksModal, HabitCreateModal } = library.exports;
globalThis.requestAnimationFrame = ((handler: any) => { handler(); return 1; }) as any;
globalThis.window = { getComputedStyle: () => ({ lineHeight: "22" }) } as any;
const button = (root: any, label: string) => find(root, (element: any) => element.tagName === "button" && element.text === label);

test("real Daily editor keeps 10 children collapsed, grows description, and saves anchored recurrence", async () => {
  const initial = parseDailyTemplateTasks(`- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->\n${Array.from({ length: 10 }, (_, index) => `    - [ ] 子任务${index}`).join("\n")}`)[0];
  let saved: any;
  const modal = new DailyTaskEditorModal({}, "修改每日任务", initial, async (value: any) => { saved = value; });
  modal.onOpen();
  assert.equal(elements(modal.contentEl).filter((el: any) => el.tagName === "option" && /^子任务/.test(el.text)).length, 10);
  assert.equal(elements(modal.contentEl).filter((el: any) => el.tagName === "input" && /^子任务/.test(el.value)).length, 0);
  const description = find(modal.contentEl, (el: any) => el.tagName === "textarea");
  assert.equal(description.rows, 2);
  description.scrollHeight = 500; await description.fire("input");
  assert.equal(description.style.height, "134px"); assert.equal(description.style.overflowY, "auto");
  const kind = find(modal.contentEl, (el: any) => el.attrs["aria-label"] === "重复方式");
  kind.value = "interval-days"; await kind.fire("change");
  const interval = find(modal.contentEl, (el: any) => el.attrs["aria-label"] === "重复间隔");
  interval.value = "3"; await interval.fire("input");
  await button(modal.contentEl, "保存").fire("click");
  assert.equal(saved.subtasks.length, 10);
  assert.equal(saved.recurrence.revisions.at(-1).rule.interval, 3);
  assert.equal(isScheduleDueOn(saved.recurrence, formatDate(addDays(new Date(), 1)), "daily"), false);
});

test("selected child edit reuses SubtaskEditModal, supports quantity and contextual deletion", async () => {
  const initial = parseDailyTemplateTasks("- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->\n    - [ ] 子任务\n")[0];
  let saved: any;
  const modal = new DailyTaskEditorModal({}, "修改", initial, async (value: any) => { saved = value; }); modal.onOpen();
  await button(modal.contentEl, "编辑子待办").fire("click");
  const child = opened.at(-1)!;
  const type = find(child.contentEl, (el: any) => el.tagName === "select");
  type.value = "quantity"; await type.fire("change");
  const target = find(child.contentEl, (el: any) => el.attrs.label === "目标").children[0]; target.value = "2"; await target.fire("input");
  await button(child.contentEl, "保存").fire("click");
  await button(modal.contentEl, "保存").fire("click");
  assert.deepEqual(saved.subtasks[0].quantity, { current: 0, total: 2, unit: "" });
  const next = new DailyTaskEditorModal({}, "修改", { ...initial, ...saved }, async (value: any) => { saved = value; }); next.onOpen();
  await button(next.contentEl, "编辑子待办").fire("click");
  await button(opened.at(-1)!.contentEl, "删除子待办").fire("click");
  await button(next.contentEl, "保存").fire("click"); assert.equal(saved.subtasks.length, 0);
});

test("both primary management flows expose stop/reactivate without deleting the template", async () => {
  const tasks = parseDailyTemplateTasks("- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->");
  const calls: any[] = [];
  const setActive = async (id: string, active: boolean) => { calls.push([id, active]); };
  const modal = new DailyTasksModal({}, tasks, new Set([tasks[0].id]), { setHabitActive: setActive, update: async () => tasks, create: async () => tasks, remove: async () => { throw new Error("must not delete"); } }); modal.onOpen();
  await button(modal.contentEl, "停用习惯").fire("click"); await button(modal.contentEl, "重新启用").fire("click");
  const habit = new HabitCreateModal({}, tasks, new Set([tasks[0].id]), async () => {}, { archivedIds: new Set(), setActive }); habit.onOpen();
  await button(habit.contentEl, "停用习惯").fire("click"); await button(habit.contentEl, "重新启用").fire("click");
  assert.deepEqual(calls, [["TASK-READ", false], ["TASK-READ", true], ["TASK-READ", false], ["TASK-READ", true]]);
  assert.equal(tasks.length, 1);
});

test("quantity to plain requires contextual confirmation and saves no quantity metadata", async () => {
  const initial = parseDailyTemplateTasks("- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->\n    - [ ] 章节:0/2章\n")[0];
  let saved: any;
  const modal = new DailyTaskEditorModal({}, "修改", initial, async (value: any) => { saved = value; }); modal.onOpen();
  await button(modal.contentEl, "编辑子待办").fire("click");
  const child = opened.at(-1)!;
  const select = find(child.contentEl, (el: any) => el.tagName === "select"); select.value = "normal"; await select.fire("change");
  await button(child.contentEl, "保存").fire("click");
  assert.notEqual(opened.at(-1), child);
  await button(opened.at(-1)!.contentEl, "确认转换").fire("click");
  await button(modal.contentEl, "保存").fire("click");
  assert.equal(saved.subtasks[0].quantity, null);
});

test("save failure keeps the editor draft and permits a corrected retry", async () => {
  let attempts = 0;
  const modal = new DailyTaskEditorModal({}, "新建", null, async () => { if (++attempts === 1) throw new Error("模拟写入失败"); }); modal.onOpen();
  const name = find(modal.contentEl, (el: any) => el.tagName === "input" && el.type === "text"); name.value = "保留输入"; await name.fire("input");
  await button(modal.contentEl, "保存").fire("click");
  assert.equal(modal.closed, undefined); assert.equal(name.value, "保留输入");
  assert.equal(button(modal.contentEl, "保存").disabled, false);
  await button(modal.contentEl, "保存").fire("click");
  assert.equal(modal.closed, true); assert.equal(attempts, 2);
});
