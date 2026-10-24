import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LazyRootRefreshState, WorkspaceRefreshCoordinator } from "../src/data/refresh-coordinator";
import { DiaryIndex } from "../src/data/diary-index";
import { MarkdownFileCache } from "../src/data/markdown-cache";
import { TodoReminderIndex } from "../src/data/reminder-index";
import { RenderInstrumentation } from "../src/data/render-instrumentation";
import { quantityCompletionChanged, recordQuantityPatch } from "../src/data/quantity-refresh";

const paths = {
  diaryFolder: "日记",
  projectFolder: "项目",
  decisionFolder: "决议",
  reviewFolder: "审议",
  dailyTaskTemplatePath: "模板/每日待办.md"
  ,journeyFilePath: "Smart WorkSpace/历程.md",
  achievementDefinitionPath: "Smart WorkSpace/成就.md"
  ,calendarInboxPath: "Smart WorkSpace/待办箱.md"
};

test("一个 debounce 周期累积多个 dirty domain", () => {
  const coordinator = new WorkspaceRefreshCoordinator();
  coordinator.mark("项目/A.md", paths);
  coordinator.mark("日记/2026-08-23.md", paths);
  coordinator.mark("决议/B.md", paths);
  assert.deepEqual([...coordinator.flush().domains].sort(), ["decisions", "diary", "projects"]);
});

test("未分类 Markdown 不产生任何 Workspace dirty domain", () => {
  const coordinator = new WorkspaceRefreshCoordinator();
  assert.equal(coordinator.mark("知识库/普通笔记.md", paths), false);
  assert.deepEqual([...coordinator.flush().domains], []);
});

test("习惯、历程和成就事实源进入各自 dirty domain", () => {
  const coordinator = new WorkspaceRefreshCoordinator();
  coordinator.mark("模板/习惯库.md", paths);
  coordinator.mark("Smart WorkSpace/历程.md", paths);
  coordinator.mark("Smart WorkSpace/成就.md", paths);
  assert.deepEqual([...coordinator.flush().domains].sort(), ["habits", "journey"]);
});

test("Markdown 待办箱只进入 calendar dirty domain", () => {
  const coordinator = new WorkspaceRefreshCoordinator();
  coordinator.mark("Smart WorkSpace/待办箱.md", paths);
  assert.deepEqual([...coordinator.flush().domains], ["calendar"]);
});

test("Markdown cache 在同一 mtime 下只读取一次", async () => {
  const file = { path: "项目/A.md", stat: { mtime: 1 } } as any;
  let reads = 0;
  const cache = new MarkdownFileCache({ vault: { cachedRead: async () => { reads++; return `version-${reads}`; } } } as any);
  assert.equal(await cache.read(file), "version-1");
  assert.equal(await cache.read(file), "version-1");
  file.stat.mtime = 2;
  assert.equal(await cache.read(file), "version-2");
  cache.rename(file.path, "项目/B.md");
  assert.equal(await cache.read(file), "version-3");
});

test("managed write 默认抑制同路径 Vault 与 metadata 两次事件且会过期", () => {
  const coordinator = new WorkspaceRefreshCoordinator();
  coordinator.beginManagedWrite("日记/A.md", 100, 2);
  assert.equal(coordinator.mark("日记/B.md", paths), true);
  assert.equal(coordinator.consumeManagedEvent("日记/A.md", 101), true);
  assert.equal(coordinator.consumeManagedEvent("日记/A.md", 102), true);
  assert.equal(coordinator.consumeManagedEvent("日记/A.md", 103), false);
  coordinator.beginManagedWrite("日记/C.md", 100, 1);
  assert.equal(coordinator.consumeManagedEvent("日记/C.md", 3000), false);
  coordinator.beginManagedWrite("日记/D.md", 100);
  assert.equal(coordinator.consumeManagedEvent("日记/D.md", 101), true);
  assert.equal(coordinator.consumeManagedEvent("日记/D.md", 102), true);
  assert.equal(coordinator.consumeManagedEvent("日记/D.md", 103), false);
});

test("render instrumentation 可独立统计并重置模块渲染", () => {
  const counters = new RenderInstrumentation();
  counters.increment("todo");
  counters.increment("todo");
  counters.increment("feedback");
  assert.equal(counters.snapshot().todo, 2);
  assert.equal(counters.snapshot().feedback, 1);
  assert.equal(counters.snapshot().full, 0);
  counters.reset();
  assert.equal(counters.get("todo"), 0);
});

test("Today / Week 主路由分别记录首屏可见与后台 fresh", () => {
  const counters = new RenderInstrumentation();
  const today = counters.beginPrimaryRoute("dispatch", 100);
  counters.increment("dispatch-load");
  const todayShell = counters.markPrimaryRouteShellVisible(today, "stale", 112);
  counters.markPrimaryRouteFresh(today, 140);
  assert.equal(todayShell?.inputToShellVisibleMs, 12);
  assert.equal(counters.primaryRouteSnapshot().at(-1)?.inputToFreshMs, 40);
  assert.equal(counters.primaryRouteSnapshot().at(-1)?.loaderCounts["dispatch-load"], 1);

  const week = counters.beginPrimaryRoute("week", 200);
  counters.increment("week-load");
  const weekShell = counters.markPrimaryRouteShellVisible(week, "hit", 209);
  counters.markPrimaryRouteFresh(week, 210);
  assert.equal(weekShell?.inputToShellVisibleMs, 9);
  assert.equal(counters.primaryRouteSnapshot().at(-1)?.loaderCounts["week-load"], 1);
});

test("非活动 root 合并多次 dirty，激活时只取出一次", () => {
  const state = new LazyRootRefreshState<string, string>();
  state.markModules("inactive", ["todo"]);
  state.markModules("inactive", ["todo", "report"]);
  assert.deepEqual([...state.take("inactive").modules].sort(), ["report", "todo"]);
  assert.equal(state.take("inactive").modules.size, 0);
});

test("多个 root 的 dirty 相互隔离且 full refresh 覆盖模块 dirty", () => {
  const state = new LazyRootRefreshState<string, string>();
  state.markModules("active", ["todo"]);
  state.markModules("inactive", ["report"]);
  state.markFull("inactive");
  assert.deepEqual([...state.take("active").modules], ["todo"]);
  const inactive = state.take("inactive");
  assert.equal(inactive.full, true);
  assert.equal(inactive.modules.size, 0);
});

test("一次普通数量 mutation 只记录一次 Todo patch 且不触发 full render", () => {
  const counters = new RenderInstrumentation();
  assert.equal(recordQuantityPatch(counters, 71, 72, 100), false);
  assert.deepEqual([counters.get("todo"), counters.get("full")], [1, 0]);
  assert.equal(quantityCompletionChanged(99, 100, 100), true);
});

test("数量即时预览只 patch 内存反馈条，不加载或重绘 Workspace", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const start = main.indexOf("previewTodoQuantity(");
  const end = main.indexOf("async setHabitActive", start);
  assert.ok(start >= 0 && end > start);
  const preview = main.slice(start, end);
  assert.match(preview, /patchFeedbackStrip/);
  assert.doesNotMatch(preview, /loadProjectDispatchData|refreshHomepage|refreshStatistics/);
});

test("DiaryIndex 未修改文件不重复读取，修改、删除和重命名会失效", async () => {
  const files: any[] = [
    { path: "日记/2026-08-22.md", basename: "2026-08-22", stat: { mtime: 1 } },
    { path: "日记/2026-08-23.md", basename: "2026-08-23", stat: { mtime: 1 } }
  ];
  const contents = new Map(files.map((file) => [file.path, "# 待办\n- [ ] 阅读 <!-- sws-todo:READ -->\n    - 提醒时间：2026-08-23 09:00"]));
  let reads = 0;
  const app = { vault: {
    getMarkdownFiles: () => files,
    cachedRead: async (file: any) => { reads++; return contents.get(file.path) ?? ""; },
    adapter: { exists: async () => false }
  } } as any;
  const index = new DiaryIndex(app);
  const settings = { diaryFolder: "日记", todoHeading: "# 待办" };
  await index.entries(settings as any);
  await index.entries(settings as any);
  assert.equal(reads, 2);
  files[0].stat.mtime = 2;
  await index.entries(settings as any);
  assert.equal(reads, 3);
  files.splice(1, 1);
  await index.entries(settings as any);
  assert.equal(reads, 3);
  index.rename("日记/2026-08-22.md", "日记/2026-08-24.md");
  await index.entries(settings as any);
  assert.equal(reads, 4);
});

test("TodoReminderIndex 首次扫描后只重读变更日记", async () => {
  const files: any[] = [
    { path: "日记/2026-08-22.md", basename: "2026-08-22", extension: "md", stat: { mtime: 1 } },
    { path: "日记/2026-08-23.md", basename: "2026-08-23", extension: "md", stat: { mtime: 1 } }
  ];
  const contents = new Map([
    [files[0].path, "# 待办\n- [ ] 旧提醒 <!-- sws-todo:OLD -->\n  - 提醒时间：2026-08-22 09:00"],
    [files[1].path, "# 待办\n- [ ] 新提醒 <!-- sws-todo:NEW -->\n  - 提醒时间：2026-08-23 09:00"]
  ]);
  let reads = 0;
  let scans = 0;
  const app = { vault: {
    getMarkdownFiles: () => { scans++; return files; },
    getAbstractFileByPath: (path: string) => files.find((file) => file.path === path) ?? null,
    cachedRead: async (file: any) => { reads++; return contents.get(file.path) ?? ""; },
    adapter: { list: async () => ({ files: [], folders: [] }) }
  } } as any;
  const index = new TodoReminderIndex(app);
  const settings = { diaryFolder: "日记", todoHeading: "# 待办" };
  const now = new Date(2026, 7, 23, 12, 0);

  assert.equal((await index.due(settings as any, now)).length, 2);
  assert.equal(reads, 2);
  assert.equal(scans, 1);
  await index.due(settings as any, now);
  assert.equal(reads, 2);
  assert.equal(scans, 1);

  files[1].stat.mtime = 2;
  contents.set(files[1].path, "# 待办\n- [x] 新提醒 <!-- sws-todo:NEW -->\n  - 提醒时间：2026-08-23 09:00");
  index.invalidate(files[1].path);
  assert.deepEqual((await index.due(settings as any, now)).map((item) => item.text), ["旧提醒"]);
  assert.equal(reads, 3);
  assert.equal(scans, 1);

  files.splice(0, 1);
  index.invalidate("日记/2026-08-22.md");
  assert.equal((await index.due(settings as any, now)).length, 0);
  assert.equal(reads, 3);
});
