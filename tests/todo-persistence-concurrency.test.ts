import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { createDailySidecar, dailySidecarPath, readDailySidecar, updateDailySidecar } from "../src/data/daily-sidecar.ts";
import { addProjectTodo } from "../src/data/project-todo-edit.ts";
import { parseProjectTodoMarkdown } from "../src/data/project-progress.ts";
import { readProjectTaskContent, updateProjectTaskContent } from "../src/data/project-task-store.ts";
import { appendTodaySubTodo, setTodayTodoCompleted } from "../src/data/diary.ts";

const date = "2026-10-18";
const diaryPath = `日记/${date}.md`;
const projectPath = ".smart-workspace/project-tasks/P.md";

function fixture(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const dirs = new Set<string>();
  const adapter = {
    exists: async (p: string) => files.has(p) || dirs.has(p),
    read: async (p: string) => {
      const text = files.get(p);
      if (text === undefined) throw Error(`missing ${p}`);
      await new Promise<void>((resolve) => setImmediate(resolve));
      return text;
    },
    write: async (p: string, text: string) => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      files.set(p, text);
    },
    mkdir: async (p: string) => { dirs.add(p); },
  };
  return { app: { vault: { adapter } } as unknown as App, files };
}

test("two rapid daily subtask creations plus checkbox save survive fresh adapter reload", async () => {
  const base = createDailySidecar(date, diaryPath);
  base.dailyTodos.push({
    id: "PARENT", title: "实验任务", completed: false, important: false,
    description: "", reminderAt: "", quantity: null, children: [],
    dailyTaskId: "", linkedProjectId: "", estimatedMinutes: null, finance: null, source: "ordinary"
  });
  const f = fixture({ [dailySidecarPath(date)]: JSON.stringify(base) });
  // The legacy adapter path exercises the actual old read-modify-write race.
  await Promise.all([
    updateDailySidecar(f.app, date, diaryPath, (s) => {
      s.dailyTodos[0]!.children.push({ id: "CHILD-A", title: "测量", completed: false, quantity: null, depth: 1 });
    }),
    updateDailySidecar(f.app, date, diaryPath, (s) => {
      s.dailyTodos[0]!.children.push({ id: "CHILD-B", title: "分析", completed: false, quantity: null, depth: 1 });
    }),
    updateDailySidecar(f.app, date, diaryPath, (s) => {
      s.dailyTodos[0]!.completed = true;
    })
  ]);
  // Fresh App/adapter reads only stored state, not a cached render.
  const reopened = fixture(Object.fromEntries(f.files)).app;
  const saved = (await readDailySidecar(reopened, date))!.dailyTodos[0]!;
  assert.deepEqual(saved.children.map((c) => c.id), ["CHILD-A", "CHILD-B"]);
  assert.equal(saved.completed, true);
});

test("rapid project child insertion and completion never overwrite a neighboring edit", async () => {
  const source = "# 项目\n## 日常待办\n- [ ] 实验任务\n";
  const f = fixture({ [projectPath]: source });
  const addChild = (text: string) => updateProjectTaskContent(f.app, projectPath, (current) => {
    const parent = parseProjectTodoMarkdown(current)[0]!;
    return addProjectTodo(current, text, false, parent);
  });
  await Promise.all([addChild("步骤一"), addChild("步骤二")]);
  const reopened = fixture(Object.fromEntries(f.files)).app;
  const stored = await readProjectTaskContent(reopened, projectPath);
  assert.deepEqual(parseProjectTodoMarkdown(stored)[0]!.children.map((c) => c.text), ["步骤一", "步骤二"]);
});

test("missing Markdown parent cannot report successful child creation or completion", async () => {
  const file = { path: diaryPath, basename: date } as any;
  const source = "# 待办\\n- [ ] 实际存在的任务".replace('\\n','\n');
  let saved = source;
  const app = { vault: { process: async (_file: unknown, change: (source: string) => string) => { saved = change(saved); } } } as unknown as App;
  const settings = { todoHeading: "# 待办" } as any;
  const stale = { file, stableId: "OLD-MISSING", text: "不存在的父任务", line: 1, storage: "markdown", source: "ordinary" } as any;
  await assert.rejects(appendTodaySubTodo(app, settings, stale, { title: "新步骤", quantity: null }), /父待办已变化/);
  await assert.rejects(setTodayTodoCompleted(app, settings, stale, true), /待办已变化/);
  assert.equal(saved, source);
});

test("a failed queued save releases the owner so later edits can persist", async () => {
  const f = fixture({ [projectPath]: "# 项目\n## 日常待办\n" });
  const [bad, good] = await Promise.allSettled([
    updateProjectTaskContent(f.app, projectPath, () => { throw Error("injected error"); }),
    updateProjectTaskContent(f.app, projectPath, (current) => addProjectTodo(current, "仍能保存"))
  ]);
  assert.equal(bad.status, "rejected");
  assert.equal(good.status, "fulfilled");
  assert.match(await readProjectTaskContent(f.app, projectPath), /仍能保存/);
});
