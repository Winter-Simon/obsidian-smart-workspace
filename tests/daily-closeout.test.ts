import test from "node:test";
import assert from "node:assert/strict";
import { projectCompletedDailyTodosToFlashnotes, saveCloseoutDiary } from "../src/data/closeout-save.ts";
import { appendCloseoutThoughtSnapshots, buildCloseoutMaterials } from "../src/data/closeout-materials.ts";
import type { WeekDiaryDay } from "../src/data/diary.ts";
import type { ProjectDispatchData } from "../src/data/workspace.ts";

test("收卷先写并读回 frontmatter 关键事件，再写并读回实录", async () => {
  let content = "---\n关键事件: []\n---\n# 1 实录\n\n旧文\n\n# 3 浮记\n\n- 08:00 读书\n";
  const calls: string[] = [];
  await saveCloseoutDiary(
    { keyEvents: [{ title: "由用户留下的事", sources: ["[[2026-09-27#3 浮记]]"] }], record: "用户写下的一段实录" },
    ["# 1 实录"],
    async (transform) => { content = transform(content); calls.push(content.includes("用户写下的一段实录") ? "record" : "events"); },
    async () => { calls.push("read"); return content; }
  );
  assert.deepEqual(calls, ["events", "read", "record", "read"]);
  assert.match(content, /关键事件:\n  - "由用户留下的事"/);
  assert.doesNotMatch(content, /来源：/);
  assert.match(content, /# 1 实录\n用户写下的一段实录/);
});

test("关键事件或实录未通过读回校验时停止后续阶段", async () => {
  let content = "# 1 实录\n\n";
  let writes = 0;
  await assert.rejects(saveCloseoutDiary(
    { keyEvents: [{ title: "事件", sources: [] }], record: "实录" }, ["# 1 实录"],
    async (transform) => { writes++; content = transform(content); },
    async () => "# 1 实录\n\n"
  ), /关键事件保存失败/);
  assert.equal(writes, 1);

  writes = 0;
  await assert.rejects(saveCloseoutDiary(
    { keyEvents: [], record: "实录" }, ["# 1 实录"],
    async (transform) => { writes++; content = transform(content); },
    async () => writes === 1 ? content : "# 1 实录\n旧文\n# 关键事件\n"
  ), /实录保存失败/);
  assert.equal(writes, 2);
});

test("完成的 daily Todo 在收卷时幂等投影为普通浮记，ledger 可修复写入后的重试", () => {
  const sidecar = {
    dailyTodos: [
      { id: "A", title: "整理专利修改稿", completed: true, completedAt: "2026-09-28T07:00:00.000Z" },
      { id: "B", title: "未完成", completed: false },
      { id: "C", title: "已投影", completed: true }
    ],
    todoProjectionLedger: ["C"]
  } as never;
  const first = projectCompletedDailyTodosToFlashnotes("# 3 浮记\n", sidecar, "# 3 浮记");
  assert.deepEqual(first.projectedIds, ["A"]);
  assert.match(first.content, /完成 · 整理专利修改稿/);
  assert.doesNotMatch(first.content, /\[x\]|\[ \]/);
  const retry = projectCompletedDailyTodosToFlashnotes(first.content, sidecar, "# 3 浮记");
  assert.equal((retry.content.match(/完成 · 整理专利修改稿/g) ?? []).length, 1);
  assert.deepEqual(retry.projectedIds, ["A"]);
});

test("素材投影保留不同 owner 和可靠 Diary 来源，不凭空给 Todo/Project/Focus 造链接", () => {
  const day = {
    flashnotes: ["08:00 读书"],
    thoughts: [{ title: "文章", subtitles: ["小标题"], content: ["### 小标题", "正文"], preview: ["正文"], sourceHeading: "4.1 文章" }]
  } as unknown as WeekDiaryDay;
  const data = {
    todos: [{ stableId: "T1", text: "完成要事", important: true, completed: true }],
    projectActions: [{ id: "P1", title: "推进项目", projectName: "项目甲", status: "completed" }],
    focusDigest: { groups: [{ key: "F1", label: "研究", sessionCount: 1, notes: [{ time: "09:00", subject: "研究", note: "专注事实" }] }] }
  } as unknown as ProjectDispatchData;
  const groups = buildCloseoutMaterials("2026-09-27", "# 3 浮记\n- 08:00 读书\n# 4 思论\n## 4.1 文章\n### 小标题\n正文", day, data, ["# 3 浮记"], ["# 4 思论"]);
  assert.deepEqual(groups.map((group) => group.kind), ["flashnote", "thought", "todo", "project", "focus"]);
  assert.equal(groups[0].items[0]?.source, "[[2026-09-27#3 浮记]]");
  assert.equal(groups[0].items[0]?.time, "08:00");
  assert.equal(groups[0].items[0]?.title, "读书");
  assert.equal(groups[1].items[0]?.source, "[[2026-09-27#4.1 文章]]");
  assert.deepEqual(groups[1].items[0]?.subtitles, ["小标题"]);
  assert.equal(groups[1].items[0]?.body, "正文");
  assert.doesNotMatch(groups[1].items[0]?.body ?? "", /^###\s/m);
  assert.equal(groups[2].items[0]?.source, undefined);
  assert.equal(groups[3].items[0]?.source, undefined);
  assert.equal(groups[4].items[0]?.source, undefined);
});

test("Focus 自动日志与原生专注数据归专注，不进入浮记", () => {
  const flashnotes = ["18:42 专注 · Smart WorkSpace开发 · 46 分钟 · 本次做到：大改版 下一步：修正工作台"];
  const data = {
    todos: [], projectActions: [],
    focusDigest: { groups: [
      { key: "covered", label: "Smart WorkSpace", sessionCount: 1, notes: [{ time: "19:28", subject: "Smart WorkSpace开发", note: "本次做到：大改版\n下一步：修正工作台" }] },
      { key: "partial", label: "学习", sessionCount: 2, notes: [
        { time: "19:28", subject: "Smart WorkSpace开发", note: "本次做到：大改版\n下一步：修正工作台" },
        { time: "21:00", subject: "量子力学", note: "整理生成元" }
      ] }
    ] }
  } as unknown as ProjectDispatchData;
  const day = { flashnotes, thoughts: [] } as unknown as WeekDiaryDay;
  const groups = buildCloseoutMaterials("2026-09-27", "# 2 浮记\n", day, data, ["# 2 浮记"], ["# 3 思论"]);
  assert.deepEqual(groups[0].items, []);
  assert.deepEqual(groups[4].items.map((item) => item.id), ["focus:covered", "focus:partial"]);
  assert.equal(groups[4].items[1]?.status, "2 次专注");
  assert.match(groups[4].items[1]?.body ?? "", /整理生成元/);
  assert.match(groups[4].items[0]?.body ?? "", /大改版/);
  assert.deepEqual(day.flashnotes, flashnotes);
});

test("非 Focus 浮记即使含有同样备注，也不遮蔽 Focus 素材", () => {
  const day = { flashnotes: ["18:42 本次做到：大改版"], thoughts: [] } as unknown as WeekDiaryDay;
  const data = { todos: [], projectActions: [], focusDigest: { groups: [{ key: "F1", label: "开发", sessionCount: 1, notes: [{ time: "19:00", subject: "开发", note: "本次做到：大改版" }] }] } } as unknown as ProjectDispatchData;
  const groups = buildCloseoutMaterials("2026-09-27", "# 2 浮记\n", day, data, ["# 2 浮记"], ["# 3 思论"]);
  assert.equal(groups[4].items.length, 1);
});

test("无备注 Focus 的自动日志从浮记剔除，但保留专注原始记录", () => {
  const day = { flashnotes: ["09:00 专注 · 阅读 · 25 分钟", "15:00 专注 · 写作 · 40 分钟"], thoughts: [] } as unknown as WeekDiaryDay;
  const data = { todos: [], projectActions: [], focusDigest: { groups: [
    { key: "reading", label: "阅读", sessionCount: 1, notes: [] },
    { key: "writing", label: "写作", sessionCount: 1, notes: [] }
  ] } } as unknown as ProjectDispatchData;
  const groups = buildCloseoutMaterials("2026-09-27", "# 2 浮记\n", day, data, ["# 2 浮记"], ["# 3 思论"]);
  assert.equal(groups[0].items.length, 0);
  assert.deepEqual(groups[4].items.map((item) => item.id), ["focus:reading", "focus:writing"]);
});
test("当专注 digest 暂不可用时，自动日志仍在专注分类可见", () => {
  const day = { flashnotes: ["09:00 专注 · 学习 · 54 分钟", "11:00 新想法", "14:00 专注 · 阅读 · 80 分钟"], thoughts: [] } as unknown as WeekDiaryDay;
  const data = { todos: [], projectActions: [], focusDigest: { groups: [] } } as unknown as ProjectDispatchData;
  const groups = buildCloseoutMaterials("2026-10-22", "# 3 浮记\n", day, data, ["# 3 浮记"], ["# 4 思论"]);
  assert.deepEqual(groups[0].items.map((item) => item.title), ["新想法"]);
  assert.deepEqual(groups[4].items.map((item) => item.title), ["专注 · 学习 · 54 分钟", "专注 · 阅读 · 80 分钟"]);
});

test("今日独立思论库和临时思论纳入素材，保持原文件链接与去重", () => {
  const groups = buildCloseoutMaterials("2026-10-22", "# 4 思论\n", { flashnotes: [], thoughts: [] } as unknown as WeekDiaryDay,
    { todos: [], projectActions: [], focusDigest: { groups: [] } } as unknown as ProjectDispatchData, ["# 3 浮记"], ["# 4 思论"]);
  const file = { path: "知行纪实本末/思论库/2026-10-22 思论-分块对角化.md" };
  const snapshots = [
    {kind: "thought" as const, title: "分块对角化", content: "第一段思考", file},
    {kind: "thought" as const, title: "分块对角化", content: "第一段思考", file},
    {kind: "record" as const, title: "实录", content: "记录", file: { path: "temp-record.md" }},
    {kind: "thought" as const, title: "额外思论", content: "推导", file: { path: "临时稿.md" }}
  ];
  appendCloseoutThoughtSnapshots(groups, "# 4 思论\n", snapshots);
  assert.deepEqual(groups[1].items.map((entry) => entry.title), ["分块对角化", "额外思论"]);
  assert.equal(groups[1].items[0]?.source, "[[知行纪实本末/思论库/2026-10-22 思论-分块对角化]]");
  assert.equal(groups[1].items[0]?.body, "第一段思考");
  const mergedDiary = "# 4 思论\n## 4.1 分块对角化\n第一段思考\n[[知行纪实本末/思论库/2026-10-22 思论-分块对角化|打开原思论]]";
  const second = buildCloseoutMaterials("2026-10-22", mergedDiary, { flashnotes: [], thoughts: [] } as unknown as WeekDiaryDay,
    { todos: [], projectActions: [], focusDigest: { groups: [] } } as unknown as ProjectDispatchData, ["# 3 浮记"], ["# 4 思论"]);
  appendCloseoutThoughtSnapshots(second, mergedDiary, snapshots);
  assert.deepEqual(second[1].items.map((entry) => entry.title), ["额外思论"]);
});
