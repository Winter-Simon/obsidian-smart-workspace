import test from "node:test";
import assert from "node:assert/strict";
import { builtInAchievements } from "../src/feedback/achievements/builtins.ts";
import { achievementEventId, achievementUnlockEvent, evaluateAchievement, evaluateAchievements, inferConsecutiveCompletionDate, inferGuardUnlockDate } from "../src/feedback/achievements/engine.ts";
import { archiveCustomAchievement, createAchievementId, deleteCustomAchievement, parseAchievementImageOverrides, parseCustomAchievements, upsertAchievementImageOverride, upsertCustomAchievement } from "../src/feedback/achievements/markdown.ts";
import { appendJourneyEvent, deleteJourneyEvent, filterJourneyEvents, parseJourneyEvents, upsertJourneyEvent } from "../src/feedback/journey.ts";
import type { AchievementDefinition, AchievementFacts, AchievementProgress } from "../src/feedback/achievements/types.ts";
import { groupProjectAchievements } from "../src/feedback/achievements/grouping.ts";
import { deriveDecisionDate } from "../src/data/decision-date.ts";
import { isAchievementImagePath } from "../src/data/achievement-image.ts";
import { achievementPersonalRecords, achievementStateIcon, achievementVisualState, nextAchievementProgress, recentAchievementProgress } from "../src/feedback/achievements/presentation.ts";
import { achievementRemovalAction, canEditAchievementCondition } from "../src/feedback/achievements/permissions.ts";
import { honorAchievementDateError, honorJourneyEvent, manualAchievementEventId } from "../src/feedback/achievements/honor.ts";
import {
  achievementBrowseCategory,
  achievementBrowseVisualState,
  achievementEntryMatchesStatus,
  achievementWallEntries,
  journeyDisplayTitle,
  projectAchievementBrowseStatus,
  type AchievementWallEntry
} from "../src/feedback/achievements/wall.ts";
import { activateAchievementImagePreview, isAchievementImagePreviewKey } from "../src/render/achievement-image-trigger.ts";
import { isDeprecatedProjectPercentageDefinition, isDeprecatedProjectPercentageEvent } from "../src/feedback/achievements/legacy-project-stage.ts";

const facts: AchievementFacts = {
  today: "2026-08-23", guardCurrent: 6, guardBest: 6, records: 40, closures: 10,
  habits: [{ id: "H-1", name: "运动", current: 29 }],
  projects: [{ id: "P-1", path: "项目/甲.md", name: "甲", progress: 48, completed: false, active: true, milestones: [{ id: "M-1", name: "基础课", completed: false, threshold: 35 }] }],
  decisions: [{ id: "决议/甲.md", path: "决议/甲.md", title: "甲决议", date: "2023-09-08" }],
  finance: {
    transactionCount: 42,
    reconcileBest: 8,
    positiveMonthCount: 5,
    currentMonth: {
      savingsRate: 18.5,
      budgetUsage: 72.3,
      emergencyFundProgress: 50,
      emergencyFundTargetCents: 500000
    }
  }
};

const custom = (overrides: Partial<AchievementDefinition> = {}): AchievementDefinition => ({
  id: "A-1", title: "半年守成", description: "连续守成180日", category: "custom", importance: "major", builtIn: false,
  kind: "tracked", condition: { type: "guard-days", target: 180, sourceId: "", sourcePath: "" }, ...overrides
});

const honor = (overrides: Partial<AchievementDefinition> = {}): AchievementDefinition => ({
  id: "H-1", title: "竞赛一等奖", description: "真实历史荣誉", category: "custom", importance: "landmark", builtIn: false,
  kind: "honor", achievedAt: "2025-05-20", sourcePath: "荣誉/证书.md", ...overrides
});

test("scheduled habit achievement labels use occurrences and preserve previously recorded unlocks", () => {
  const scheduled: AchievementFacts = { ...facts, habits: [{ ...facts.habits[0], streakUnit: "次" }] };
  const definition = builtInAchievements(scheduled).find((item) => item.id === "builtin:habit:H-1:30")!;
  assert.match(definition.title, /连续 30 次/);
  assert.equal(achievementPersonalRecords(scheduled).find((item) => item.label === "运动连续")?.unit, "次");
  const oldDefinition = builtInAchievements(facts).find((item) => item.id === definition.id)!;
  const event = achievementUnlockEvent(evaluateAchievement(oldDefinition, facts, []), "2026-08-01");
  const original = JSON.stringify(event);
  const result = evaluateAchievement(definition, scheduled, [event], "2026-08-20");
  assert.equal(result.unlockAt, "2026-08-01");
  assert.equal(result.unlocked, true);
  assert.equal(JSON.stringify(event), original);
});

function projectStatusFixture(id: string, name: string, progressValue: number, completed: boolean, terminalUnlockAt = "") {
  const projectFacts: AchievementFacts = {
    ...facts,
    projects: [{ id, path: `项目/${name}.md`, name, progress: progressValue, completed, active: !completed, milestones: [] }]
  };
  const definitions = builtInAchievements(projectFacts).filter((definition) => definition.category === "project");
  const terminal = definitions.find((definition) => definition.condition?.type === "project-complete")!;
  const events = terminalUnlockAt
    ? [achievementUnlockEvent(evaluateAchievement(terminal, projectFacts, []), terminalUnlockAt)]
    : [];
  const progress = evaluateAchievements(definitions, projectFacts, events);
  const entry = achievementWallEntries(progress, projectFacts, "all", "project", true)[0];
  assert.equal(entry?.kind, "project");
  if (!entry || entry.kind !== "project") throw new Error("project fixture did not produce an aggregate entry");
  return { facts: projectFacts, progress, entry };
}

function assertExclusiveStatus(entry: AchievementWallEntry, expected: "unlocked" | "progress" | "locked"): void {
  const matches = (["unlocked", "progress", "locked"] as const)
    .filter((status) => achievementEntryMatchesStatus(entry, status));
  assert.deepEqual(matches, [expected]);
}

test("内置成就覆盖守成、习惯、累计记录、项目和决议稳定 ID，且财政成就已退役", () => {
  const definitions = builtInAchievements(facts);
  assert.ok(definitions.some((item) => item.id === "builtin:guard:7"));
  assert.ok(definitions.some((item) => item.id === "builtin:habit:H-1:30"));
  assert.ok(definitions.some((item) => item.id === "builtin:record-count:30"));
  assert.equal(definitions.some((item) => item.id.startsWith("builtin:finance:")), false);
  assert.ok(definitions.some((item) => item.id === "builtin:project:P-1:completed"));
  assert.equal(definitions.some((item) => item.category === "project" && item.condition?.type !== "project-complete"), false);
  assert.ok(definitions.some((item) => item.id === "builtin:decision:决议/甲.md:formalized"));
});

test("守成和习惯阈值边界，解锁后不因当前 streak 下降而撤销", () => {
  const guard7 = builtInAchievements(facts).find((item) => item.id === "builtin:guard:7")!;
  assert.equal(evaluateAchievement(guard7, facts, []).unlocked, false);
  assert.equal(evaluateAchievement(guard7, { ...facts, guardCurrent: 7, guardBest: 7 }, []).unlocked, true);
  const event = achievementUnlockEvent(evaluateAchievement(guard7, { ...facts, guardBest: 7 }, []), "2026-08-23");
  assert.equal(evaluateAchievement(guard7, { ...facts, guardCurrent: 0, guardBest: 0 }, [event]).unlocked, true);
  const habit30 = builtInAchievements(facts).find((item) => item.id === "builtin:habit:H-1:30")!;
  assert.equal(evaluateAchievement(habit30, facts, []).unlocked, false);
  assert.equal(evaluateAchievement(habit30, { ...facts, habits: [{ ...facts.habits[0], current: 30 }] }, []).unlocked, true);
});

test("项目跨越25、50、75不再生成内置阶段定义", () => {
  const changed = { ...facts, projects: [{ ...facts.projects[0], progress: 80 }, { id: "P-2", path: "其他/甲.md", name: "甲", progress: 20, completed: false, active: true, milestones: [] }] };
  const definitions = builtInAchievements(changed);
  assert.equal(definitions.filter((item) => item.category === "project").length, 2);
  assert.equal(definitions.some(isDeprecatedProjectPercentageDefinition), false);
});

test("旧项目百分比事件保留原文但从展示数据中过滤", () => {
  const oldEvent = { id: "sws:journey:event:project:P-1:25", date: "2026-08-20", type: "project" as const, importance: "minor" as const, title: "甲 达到 25%", description: "", sourceType: "project", sourceId: "P-1", sourcePath: "项目/甲.md", autoGenerated: true };
  assert.equal(isDeprecatedProjectPercentageEvent(oldEvent), true);
  assert.equal(isDeprecatedProjectPercentageEvent({ ...oldEvent, id: "sws:journey:event:project:P-1:completed", title: "甲 项目结项" }), false);
});

test("历史守成和连续习惯可推断真实首次达成日期", () => {
  const rule = { requireRecord: true, requireClose: true, requireCoreHabit: false, coreHabitId: "" };
  const days = Array.from({ length: 8 }, (_, index) => ({ date: `2026-08-${String(index + 1).padStart(2, "0")}`, recordComplete: true, closed: true, coreHabitComplete: false, rule }));
  assert.equal(inferGuardUnlockDate(days, 7), "2026-08-07");
  assert.equal(inferConsecutiveCompletionDate(days.map((item) => item.date), 7), "2026-08-07");
  assert.equal(inferConsecutiveCompletionDate(["2026-08-01", "2026-08-03"], 2), "");
});

test("自定义成就 Markdown 可新增、修改、删除并保持稳定 ID", () => {
  const first = upsertCustomAchievement("# 成就\n", custom({ imagePath: "附件/成就/守成.png" }));
  assert.equal(parseCustomAchievements(first)[0].id, "A-1");
  assert.equal(parseCustomAchievements(first)[0].imagePath, "附件/成就/守成.png");
  assert.equal(parseCustomAchievements(first)[0].archived, false);
  const second = upsertCustomAchievement(first, custom({ title: "长期守成" }));
  assert.equal(parseCustomAchievements(second)[0].title, "长期守成");
  assert.equal(parseCustomAchievements(deleteCustomAchievement(second, "A-1")).length, 0);
  assert.notEqual(createAchievementId(1, 0.1), createAchievementId(2, 0.1));
});

test("旧自定义 Markdown 无类型字段时继续按 tracked 解析", () => {
  const legacy = "# 成就\n\n<!-- sws:achievement:legacy -->\n## 旧守成\n- 名称：旧守成\n- 说明：旧格式\n- 条件：guard-days\n- 目标：30\n- 来源ID：\n- 来源路径：\n- 级别：minor\n- 图片：\n- 归档：否\n<!-- /sws:achievement -->\n";
  const parsed = parseCustomAchievements(legacy)[0];
  assert.equal(parsed.kind, "tracked");
  assert.equal(parsed.condition?.type, "guard-days");
});

test("荣誉记录显式往返 kind/achievedAt 且不伪造 condition", () => {
  const markdown = upsertCustomAchievement("# 成就\n", honor());
  assert.match(markdown, /- 类型：honor/);
  assert.match(markdown, /- 达成日期：2025-05-20/);
  assert.doesNotMatch(markdown, /- 条件：|- 目标：/);
  const parsed = parseCustomAchievements(markdown)[0];
  assert.equal(parsed.kind, "honor");
  assert.equal(parsed.achievedAt, "2025-05-20");
  assert.equal(parsed.condition, undefined);
  const progress = evaluateAchievement(parsed, facts, []);
  assert.equal(progress.unlocked, true);
  assert.equal(progress.unlockAt, "2025-05-20");
  assert.equal(progress.target, 1);
});

test("荣誉日期允许历史日期并拒绝未来日期", () => {
  assert.equal(honorAchievementDateError("2025-05-20", "2026-08-23"), "");
  assert.match(honorAchievementDateError("2026-08-24", "2026-08-23"), /不能晚于今天/);
  assert.match(honorAchievementDateError("2026-02-30", "2026-08-23"), /有效/);
  assert.equal(evaluateAchievement(honor({ achievedAt: "2026-08-24" }), facts, []).unlocked, false);
});

test("荣誉修改复用 deterministic event，改日期移动同一事件，删除同步移除", () => {
  const first = honorJourneyEvent(honor());
  assert.equal(first.id, manualAchievementEventId("H-1"));
  assert.equal(first.date, "2025-05-20");
  assert.equal(first.autoGenerated, false);
  const initial = upsertJourneyEvent("# 历程\n", first);
  const changed = honorJourneyEvent(honor({ achievedAt: "2024-03-08", title: "竞赛特等奖" }));
  const updated = upsertJourneyEvent(initial, changed);
  const events = parseJourneyEvents(updated);
  assert.equal(events.length, 1);
  assert.equal(events[0].id, first.id);
  assert.equal(events[0].date, "2024-03-08");
  assert.equal(events[0].title, "竞赛特等奖");
  assert.equal(parseJourneyEvents(deleteJourneyEvent(updated, first.id)).length, 0);
});

test("自定义成就归档只标记隐藏，不删除定义块", () => {
  const source = upsertCustomAchievement("# 成就\n", custom({ title: "项目破局", condition: { type: "project-progress", target: 80, sourceId: "P-1", sourcePath: "项目/甲.md" } }));
  const archived = archiveCustomAchievement(source, "A-1");
  const parsed = parseCustomAchievements(archived)[0];
  assert.equal(parsed.archived, true);
  assert.match(archived, /归档：是/);
  assert.match(archived, /项目破局/);
});

test("自设成就权限区分未达成退出和已达成归档", () => {
  const definition = custom({ condition: { type: "project-progress", target: 80, sourceId: "P-1", sourcePath: "项目/甲.md" } });
  assert.equal(canEditAchievementCondition(definition, false), true);
  assert.equal(canEditAchievementCondition(definition, true), false);
  assert.equal(achievementRemovalAction(definition, false), "delete");
  assert.equal(achievementRemovalAction(definition, true), "archive");
  assert.equal(achievementRemovalAction({ ...definition, builtIn: true }, false), null);
  assert.equal(canEditAchievementCondition(honor(), true), false);
  assert.equal(achievementRemovalAction(honor(), true), "delete");
});

test("内置成就和项目组图片覆盖在成就 Markdown 中往返并可移除", () => {
  let source = upsertAchievementImageOverride("# 成就\n", "builtin:guard:7", "附件/初成.webp");
  source = upsertAchievementImageOverride(source, "project:P-1", "附件/项目甲.jpg");
  assert.deepEqual(parseAchievementImageOverrides(source), {
    "builtin:guard:7": "附件/初成.webp", "project:P-1": "附件/项目甲.jpg"
  });
  source = upsertAchievementImageOverride(source, "builtin:guard:7", "");
  assert.deepEqual(parseAchievementImageOverrides(source), { "project:P-1": "附件/项目甲.jpg" });
  assert.equal(isAchievementImagePath("附件/图.png"), true);
  assert.equal(isAchievementImagePath("附件/说明.pdf"), false);
});

test("每个项目只有一个 completion badge，非项目成就保持独立", () => {
  const changed = { ...facts, projects: [
    { ...facts.projects[0], progress: 100, completed: true },
    { ...facts.projects[0], id: "P-2", path: "项目/乙.md", name: "乙", progress: 30, completed: false }
  ] };
  const evaluated = evaluateAchievements([...builtInAchievements(changed), custom()], changed, []);
  const grouped = groupProjectAchievements(evaluated, changed);
  assert.equal(grouped.groups.length, 2);
  assert.equal(grouped.groups.find((group) => group.projectId === "P-1")?.completed, true);
  assert.deepEqual(grouped.groups.map((group) => group.achievements.length), [1, 1]);
  assert.equal(grouped.groups.every((group) => group.achievements[0].definition.condition?.type === "project-complete"), true);
  assert.equal(grouped.standalone.some((item) => item.definition.id === "A-1"), true);
});

test("自设项目条件成就不进入内建项目阶段分组", () => {
  const projectCustom = custom({ id: "A-project", condition: { type: "project-progress", target: 80, sourceId: "P-1", sourcePath: "项目/甲.md" } });
  const evaluated = evaluateAchievements([...builtInAchievements(facts), projectCustom], facts, []);
  const grouped = groupProjectAchievements(evaluated, facts);
  assert.equal(grouped.groups.some((group) => group.achievements.some((item) => item.definition.id === "A-project")), false);
  assert.equal(grouped.standalone.some((item) => item.definition.id === "A-project"), true);
});

test("成就状态统一显示完成、进行中和未开始三态图示", () => {
  const definition = builtInAchievements(facts).find((item) => item.id === "builtin:guard:7")!;
  const idle = evaluateAchievement(definition, { ...facts, guardCurrent: 0, guardBest: 0 }, []);
  const progress = evaluateAchievement(definition, { ...facts, guardCurrent: 3, guardBest: 3 }, []);
  const complete = evaluateAchievement(definition, { ...facts, guardCurrent: 7, guardBest: 7 }, []);
  assert.equal(achievementStateIcon(achievementVisualState(idle)), "diamond");
  assert.equal(achievementStateIcon(achievementVisualState(progress)), "sparkles");
  assert.equal(achievementStateIcon(achievementVisualState(complete)), "award");
  assert.equal(achievementVisualState(idle, true), "progress");
});

test("成就首页派生最近获得、下一成就和真实个人纪录", () => {
  const definitions = builtInAchievements(facts);
  const record = definitions.find((item) => item.id === "builtin:record-count:30")!;
  const progress = evaluateAchievements(definitions, facts, [
    achievementUnlockEvent(evaluateAchievement(record, facts, []), "2026-08-20")
  ]);
  assert.equal(recentAchievementProgress(progress)[0]?.definition.id, record.id);
  assert.equal(nextAchievementProgress(progress)?.definition.id, "builtin:habit:H-1:30");
  assert.deepEqual(achievementPersonalRecords(facts).slice(0, 5), [
    { label: "最佳守成", value: 6, unit: "日" },
    { label: "累计实录", value: 40, unit: "篇" },
    { label: "累计收卷", value: 10, unit: "次" },
    { label: "运动连续", value: 29, unit: "日" }
  ]);
});

test("状态与展示类别是独立维度，honor 与 tracked custom 不混类", () => {
  const honorProgress = evaluateAchievement(honor(), facts, []);
  const trackedProgress = evaluateAchievement(custom(), facts, []);
  assert.equal(achievementBrowseCategory(honorProgress), "honor");
  assert.equal(achievementBrowseCategory(trackedProgress), "custom");
  assert.deepEqual(
    achievementWallEntries([honorProgress, trackedProgress], facts, "unlocked", "honor", true)
      .map((entry) => entry.kind === "achievement" ? entry.item.definition.id : entry.group.projectId),
    ["H-1"]
  );
  assert.deepEqual(
    achievementWallEntries([honorProgress, trackedProgress], facts, "progress", "custom", true)
      .map((entry) => entry.kind === "achievement" ? entry.item.definition.id : entry.group.projectId),
    ["A-1"]
  );
});

test("项目聚合状态以 project-complete 为终结真相且三态严格互斥", () => {
  const selection = projectStatusFixture("P-selection", "毛泽东选集", 94.4, false);
  assert.equal(selection.entry.group.achievements.filter((item) => item.unlocked).length, 0);
  assert.equal(selection.entry.status, "progress");
  assert.equal(projectAchievementBrowseStatus(selection.entry.group), "progress");
  assert.equal(achievementBrowseVisualState(selection.entry.status), "progress");
  assertExclusiveStatus(selection.entry, "progress");
  assert.equal(achievementWallEntries(selection.progress, selection.facts, "unlocked", "project", true).length, 0);
  assert.equal(achievementWallEntries(selection.progress, selection.facts, "progress", "project", true).length, 1);
  assert.equal(achievementWallEntries(selection.progress, selection.facts, "locked", "project", true).length, 0);

  const biography = projectStatusFixture("P-biography", "毛泽东传", 100, false, "2026-08-31");
  assert.equal(biography.entry.group.completed, false, "fixture intentionally keeps the live completed flag false");
  assert.equal(biography.entry.group.achievements.find((item) => item.definition.condition?.type === "project-complete")?.unlocked, true);
  assert.equal(biography.entry.status, "unlocked");
  assert.equal(projectAchievementBrowseStatus(biography.entry.group), "unlocked");
  assert.equal(achievementBrowseVisualState(biography.entry.status), "complete");
  assertExclusiveStatus(biography.entry, "unlocked");
  assert.equal(achievementWallEntries(biography.progress, biography.facts, "unlocked", "project", true).length, 1);
  assert.equal(achievementWallEntries(biography.progress, biography.facts, "progress", "project", true).length, 0);
  assert.equal(achievementWallEntries(biography.progress, biography.facts, "locked", "project", true).length, 0);

  const untouched = projectStatusFixture("P-locked", "未启动项目", 0, false);
  assert.equal(untouched.entry.status, "progress");
  assert.equal(achievementBrowseVisualState(untouched.entry.status), "progress");
  assertExclusiveStatus(untouched.entry, "progress");
  assert.equal(achievementWallEntries(untouched.progress, untouched.facts, "unlocked", "project", true).length, 0);
  assert.equal(achievementWallEntries(untouched.progress, untouched.facts, "progress", "project", true).length, 1);
  assert.equal(achievementWallEntries(untouched.progress, untouched.facts, "locked", "project", true).length, 0);
});

test("项目徽章在 completion definition 缺失时只回退 completed truth", () => {
  const fixture = projectStatusFixture("P-legacy", "旧项目", 75, false);
  const withoutTerminal = { ...fixture.entry.group, achievements: [] };
  assert.equal(projectAchievementBrowseStatus(withoutTerminal), "progress");
  assert.equal(projectAchievementBrowseStatus({ ...withoutTerminal, completed: true }), "unlocked");
});

test("已解锁项目排序日期只取 completion unlockAt", () => {
  const projectFacts: AchievementFacts = {
    ...facts,
    today: "2026-09-03",
    projects: [
      { id: "P-A", path: "项目/甲.md", name: "甲", progress: 100, completed: false, active: true, milestones: [] },
      { id: "P-B", path: "项目/乙.md", name: "乙", progress: 100, completed: false, active: true, milestones: [] }
    ]
  };
  const definitions = builtInAchievements(projectFacts).filter((definition) => definition.category === "project");
  const definition = (id: string) => definitions.find((item) => item.condition?.sourceId === id && item.condition.type === "project-complete")!;
  const unlock = (item: AchievementDefinition, date: string) => achievementUnlockEvent(evaluateAchievement(item, projectFacts, []), date);
  const events = [
    unlock(definition("P-A"), "2026-08-10"),
    unlock(definition("P-B"), "2026-08-20")
  ];
  const progress = evaluateAchievements(definitions, projectFacts, events);
  const entries = achievementWallEntries(progress, projectFacts, "unlocked", "project", true);
  assert.deepEqual(entries.map((entry) => entry.kind === "project" ? entry.group.projectId : ""), ["P-B", "P-A"]);
  assert.deepEqual(entries.map((entry) => entry.latestUnlockAt), ["2026-08-20", "2026-08-10"]);
});

test("已解锁奖杯视图按获得日期倒序且不受未达成显示设置阻断", () => {
  const earlier = evaluateAchievement(honor({ id: "H-old", title: "早期荣誉", achievedAt: "2024-01-02" }), facts, []);
  const later = evaluateAchievement(honor({ id: "H-new", title: "近期荣誉", achievedAt: "2026-01-02" }), facts, []);
  const ids = achievementWallEntries([earlier, later, evaluateAchievement(custom(), facts, [])], facts, "unlocked", "all", false)
    .map((entry) => entry.kind === "achievement" ? entry.item.definition.id : entry.group.projectId);
  assert.deepEqual(ids, ["H-new", "H-old"]);
});

test("已解锁项目是一张只含 completion truth 的 badge", () => {
  const projectFacts: AchievementFacts = { ...facts, projects: [{ ...facts.projects[0], progress: 100, completed: true, milestones: [{ id: "M-future", name: "可选阶段", completed: false, threshold: null }] }] };
  const projectProgress = evaluateAchievements(
    builtInAchievements(projectFacts).filter((definition) => definition.category === "project"),
    projectFacts,
    []
  );
  const entries = achievementWallEntries(projectProgress, projectFacts, "unlocked", "project", true);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, "project");
  if (entries[0].kind !== "project") return;
  assert.equal(entries[0].group.achievements.length, 1);
  assert.equal(entries[0].group.achievements[0].definition.condition?.type, "project-complete");
  assert.equal(entries[0].group.achievements[0].unlocked, true);
});

test("Journey 标题只在展示层去成就与 leading date 前缀", () => {
  const title = "成就达成：2026-08-12-关于实行健康生活方式的决议";
  assert.equal(journeyDisplayTitle(title), "关于实行健康生活方式的决议");
  assert.equal(title, "成就达成：2026-08-12-关于实行健康生活方式的决议");
  assert.equal(journeyDisplayTitle("2023-09-08-关于开始自我规范化发展的决议 · 正式形成"), "关于开始自我规范化发展的决议 · 正式形成");
  assert.equal(journeyDisplayTitle("2026-08-13 — 关于双轨制的日记改革决议"), "关于双轨制的日记改革决议");
  assert.equal(journeyDisplayTitle("2025/12/26_关于记录日常化轻量化的决议"), "关于记录日常化轻量化的决议");
  assert.equal(journeyDisplayTitle("2026.08.13 关于双轨制的日记改革决议"), "关于双轨制的日记改革决议");
  assert.equal(journeyDisplayTitle("2026年度阅读总结"), "2026年度阅读总结");
  assert.equal(journeyDisplayTitle("关于2026-08-12之后的计划"), "关于2026-08-12之后的计划");
});

test("图片预览激活隔离父 summary，且只接受 Enter / Space 单次按键", () => {
  let prevented = 0;
  let stopped = 0;
  let opened = 0;
  activateAchievementImagePreview({
    preventDefault: () => prevented++,
    stopPropagation: () => stopped++
  }, () => opened++);
  assert.deepEqual({ prevented, stopped, opened }, { prevented: 1, stopped: 1, opened: 1 });
  assert.equal(isAchievementImagePreviewKey("Enter"), true);
  assert.equal(isAchievementImagePreviewKey(" "), true);
  assert.equal(isAchievementImagePreviewKey("Spacebar"), false);
  assert.equal(isAchievementImagePreviewKey("Enter", true), false);
});

test("决议日期优先 frontmatter，其次 model，再次文件名前缀且从不使用文件时间", () => {
  assert.equal(deriveDecisionDate({ 日期: "2023-09-08" }, "2020-01-01-旧名", "2022-02-02"), "2023-09-08");
  assert.equal(deriveDecisionDate({}, "2020-01-01-旧名", "2022-02-02"), "2022-02-02");
  assert.equal(deriveDecisionDate({}, "2020-01-01-旧名"), "2020-01-01");
  assert.equal(deriveDecisionDate({}, "没有日期"), "");
  const decision = builtInAchievements(facts).find((item) => item.condition?.type === "decision-formalized")!;
  assert.equal(evaluateAchievement(decision, facts, []).decisionDate, "2023-09-08");
  const staleEvent = {
    id: "sws:journey:event:legacy-decision", date: "2026-09-05", type: "decision" as const, importance: "major" as const,
    title: "旧标题", description: "", sourceType: "decision", sourceId: decision.condition!.sourceId,
    sourcePath: decision.condition!.sourcePath, autoGenerated: true
  };
  assert.equal(evaluateAchievement(decision, facts, [staleEvent]).unlockAt, "2023-09-08");
});

test("八类自定义条件派生进度，来源缺失不会误解锁", () => {
  const conditions = [
    ["guard-days", 6, ""], ["habit-streak", 29, "H-1"], ["project-progress", 48, "P-1"],
    ["project-complete", 0, "P-1"], ["record-count", 40, ""], ["closure-count", 10, ""],
    ["finance-reconcile-streak", 8, ""], ["finance-positive-months", 5, ""]
  ] as const;
  conditions.forEach(([type, current, sourceId], index) => {
    const progress = evaluateAchievement(custom({ id: `A-${index}`, condition: { type, target: 100, sourceId, sourcePath: sourceId === "P-1" ? "项目/甲.md" : "" } }), facts, []);
    assert.equal(progress.current, current);
  });
  assert.equal(evaluateAchievement(custom({ condition: { type: "finance-emergency-fund", target: 50, sourceId: "", sourcePath: "" } }), facts, []).current, 50);
  const missing = evaluateAchievement(custom({ condition: { type: "project-progress", target: 80, sourceId: "missing", sourcePath: "旧项目.md" } }), facts, []);
  assert.match(missing.unavailableReason, /来源项目已不存在/);
  assert.equal(missing.unlocked, false);
});

test("解锁事件 ID 幂等，历史已知与日期未知状态明确", () => {
  const definition = custom({ condition: { type: "guard-days", target: 6, sourceId: "", sourcePath: "" } });
  const progress = evaluateAchievement(definition, facts, []);
  assert.equal(progress.unlocked, true);
  assert.equal(progress.unlockDateKnown, false);
  const event = achievementUnlockEvent(progress, facts.today);
  assert.equal(event.id, achievementEventId("A-1"));
  const markdown = appendJourneyEvent(appendJourneyEvent("", event), event);
  assert.equal(parseJourneyEvents(markdown).length, 1);
  assert.equal(evaluateAchievement(definition, facts, parseJourneyEvents(markdown)).unlockAt, facts.today);
});

test("旧生平和新自定历史都映射为自定分类", () => {
  const old = "# 历程\n\n## 2026\n\n### 2026-08\n\n- **08-20｜生平｜旧记录**\n  <!-- sws:journey:event:old -->\n";
  assert.equal(filterJourneyEvents(parseJourneyEvents(old), "life").length, 1);
  const event = achievementUnlockEvent(evaluateAchievement(custom({ condition: { type: "guard-days", target: 1, sourceId: "", sourcePath: "" } }), facts, []), facts.today);
  assert.match(appendJourneyEvent("", event), /｜自定｜/);
});

test("成就保留成就与年表，已移除收集工作区但兼容旧导航记录", async () => {
  const { readFile } = await import("node:fs/promises");
  const [header, homepage, workspace, main] = await Promise.all([
    readFile(new URL("../src/render/header.ts", import.meta.url), "utf8"), readFile(new URL("../src/render/journey.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/workspace.ts", import.meta.url), "utf8"), readFile(new URL("../src/main.ts", import.meta.url), "utf8")
  ]);
  assert.match(header, /id: "statistics", label: "统计"/);
  assert.doesNotMatch(header, /id: "collection"/);
  assert.match(header, /id: "journey", label: "成就"/);
  assert.match(homepage, /id: "achievements"[\s\S]*id: "timeline"/);
  assert.doesNotMatch(homepage, /id: "collection"[\s\S]*label: "馆藏"/);
  assert.match(workspace, /renderWeeklyStatus/);
  assert.match(main, /journeyTab: JourneyTab/);
  assert.match(main, /collectionTab: CollectionTab/);
  assert.doesNotMatch(main, /renderCollectionWorkspace|patchCollectionWorkspace/);
  assert.match(main, /journeyAchievementStatusFilter: AchievementStatusFilter/);
  assert.match(main, /journeyAchievementCategoryFilter: AchievementBrowseCategory \| "all"/);
  assert.match(main, /journey:\$\{snapshot\.journeyTab\}:\$\{snapshot\.journeyAchievementStatusFilter\}:\$\{snapshot\.journeyAchievementCategoryFilter\}/);
});

test("统计只保留月年习惯，成就勋章墙保持结构化布局", async () => {
  const { readFile } = await import("node:fs/promises");
  const [workspace, journey, styles] = await Promise.all([
    readFile(new URL("../src/render/workspace.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/journey.ts", import.meta.url), "utf8"),
    readFile(new URL("../styles.css", import.meta.url), "utf8")
  ]);
  const statistics = await readFile(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  assert.doesNotMatch(workspace, /smart-workspace-report-left/);
  assert.doesNotMatch(workspace, /smart-workspace-report-right/);
  assert.match(statistics, /"month"/);
  assert.match(statistics, /"year"/);
  assert.match(statistics, /"habits"/);
  assert.doesNotMatch(statistics, /"overview"|"week"|"finance"/);
  assert.match(journey, /sws-achievement-badge-grid/);
  assert.match(journey, /sws-achievement-dashboard/);
  assert.match(journey, /sws-achievement-records-label/);
  assert.match(styles, /\.sws-achievement-dashboard[^}]*grid-template-columns:\s*\.82fr 1\.35fr \.8fr 1fr/s);
  assert.match(styles, /\.sws-journey-workspace[^}]*width:\s*100%[^}]*max-width:\s*var\(--sws-layout-grid-max, 1680px\)/s);
  assert.match(styles, /@container sws-journey \(min-width: 1160px\)[\s\S]*?\.sws-achievement-badge-grid[\s\S]*?grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@container sws-journey \(min-width: 860px\) and \(max-width: 1159px\)[\s\S]*?grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@container sws-journey \(min-width: 1480px\)[\s\S]*?grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(styles, /--sws-layout-grid-max:\s*1680px/);
  assert.match(styles, /data-smart-workspace-level="journey"[\s\S]*?--sws-route-content-max:\s*var\(--sws-layout-grid-max\)/);
  assert.match(styles, /@container smart-homepage-page \(min-width: 1500px\)[\s\S]*?data-smart-workspace-level="journey"[\s\S]*?max-width:\s*var\(--sws-route-content-max\)/);
  assert.match(styles, /@container smart-homepage-page \(min-width: 1900px\)[\s\S]*?\.sws-achievement-badge-grid[\s\S]*?repeat\(5, minmax\(260px, 320px\)\)[\s\S]*?justify-content:\s*center/);
  assert.match(styles, /\.sws-achievement-records[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\)/s);
  assert.match(journey, /createEl\("details"/);
  assert.match(journey, /data-project-achievement/);
  assert.match(journey, /copy\.createSpan\(\{ text: item\.unlockAt, cls: "sws-journey-meta" \}\)/);
  assert.doesNotMatch(journey, /activeStageIndex|sws-project-badge-growth|sws-project-badge-stages/);
  assert.doesNotMatch(journey, /sws-project-achievement-group|sws-achievement-card/);
  assert.match(styles, /grid-template-columns:\s*minmax\(0, 1fr\) clamp\(220px, 28%, 320px\)/);
  assert.match(styles, /\.smart-natural-week\s*\{[^}]*grid-column:\s*1 \/ -1/s);
  assert.doesNotMatch(journey, /源文件不存在\/已移动/);
  assert.match(journey, /if \(resolved\) createButton\(detail/);
  assert.match(journey, /appendBadgeIcon\(visual, state\)/);
  assert.match(journey, /setIcon\(mark, icon \|\| achievementStateIcon\(state\)\)/);
  assert.doesNotMatch(journey, /setText\(achievementStateGlyph/);
  assert.match(styles, /\.sws-achievement-badge-grid[^}]*align-items:\s*start/s);
  assert.match(styles, /\.sws-achievement-badge\s*\{[^}]*align-self:\s*start/s);
  assert.match(journey, /sws-achievement-badge-media-viewport/);
  assert.match(styles, /\.sws-achievement-badge-media\s*\{[^}]*width:\s*3\.6rem[^}]*height:\s*3\.6rem[^}]*contain:\s*layout paint[^}]*overflow:\s*hidden/s);
  assert.match(styles, /\.sws-achievement-badge-media-viewport\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(styles, /\.sws-achievement-badge-media > \.sws-achievement-badge-media-viewport > img[^}]*width:\s*100%[^}]*height:\s*100%[^}]*max-width:\s*none[^}]*object-fit:\s*contain/s);
  assert.doesNotMatch(styles, /\.sws-achievement-badge-mark\.has-image/);
  assert.match(styles, /\.sws-achievement-badge\.is-idle[^}]*border-style:\s*solid/s);
  assert.match(styles, /\.sws-achievement-badge\.is-progress[^}]*border-color:\s*color-mix\(in srgb, var\(--interactive-accent\) 15%/s);
  assert.match(styles, /\.sws-achievement-badge\.is-complete[^}]*border-color:\s*color-mix\(in srgb, #b77b20 28%/s);
  assert.match(styles, /\.sws-achievement-highlight[^}]*border-color:\s*transparent/s);
  assert.match(styles, /\.sws-achievement-filter-chips button\.is-active[^}]*background:\s*color-mix\(in srgb, var\(--interactive-accent\) 8%/s);
  assert.match(journey, /guardCurrent === 0 \? " is-zero" : ""/);
  assert.match(styles, /\.sws-journey-number\.is-streak\.is-zero[^}]*color:\s*var\(--text-muted\)/s);
  assert.match(styles, /\.sws-achievement-badge\.is-progress/);
  assert.match(styles, /\.sws-achievement-badge\.is-complete/);
  assert.match(journey, /createEl\("details", \{ cls: `sws-journey-event/);
  assert.match(journey, /sws-journey-date-group/);
  assert.match(journey, /sws-journey-event-detail/);
  assert.match(journey, /resolveAchievementSource\(event, data/);
  assert.match(journey, /plugin\.openFile\(resolved\.path\)/);
  assert.doesNotMatch(journey, /源文件不存在\/已移动/);
  assert.match(journey, /achievementWallEntries\([\s\S]*journeyAchievementStatusFilter[\s\S]*journeyAchievementCategoryFilter/);
  assert.match(journey, /ACHIEVEMENT_STATUS_FILTERS[^\n]*"已解锁"[^\n]*"进行中"[^\n]*"待解锁"/);
  assert.match(journey, /ACHIEVEMENT_CATEGORY_FILTERS[^\n]*"自设"[^\n]*"荣誉"/);
  assert.match(journey, /is-trophy-view/);
  assert.match(journey, /journeyDisplayTitle\(journeyEventCurrentTitle\(event, data\)\)/);
  assert.match(journey, /createButton\(tabs, \{ text: "刷新", onClick: \(\) => plugin\.reconcileJourneySources\(\) \}\)/);
  assert.doesNotMatch(journey, /刷新成就 \/ 来源对账/);
  assert.match(journey, /journeyDisplayTitle\(item\.definition\.title\)/);
  assert.match(journey, /journeyDisplayTitle\(next\.definition\.title\)/);
  assert.match(journey, /journeyDisplayTitle\(group\.projectName\)/);
  assert.doesNotMatch(journey, /text: (?:item|next)\.definition\.title/);
  assert.doesNotMatch(journey, /text: group\.projectName/);
  assert.doesNotMatch(journey, /createEl\("strong"/);
  assert.match(styles, /--sws-journey-title-weight:\s*560/);
  assert.match(styles, /--sws-type-card-title:\s*15px/);
  assert.match(styles, /--sws-type-meta:\s*12px/);
  assert.match(styles, /--sws-type-micro:\s*11\.5px/);
  assert.match(styles, /\.sws-journey-title\.is-event[^}]*font-weight:\s*520/s);
  assert.match(styles, /\.sws-journey-year[^}]*font-weight:\s*570/s);
  assert.match(styles, /\.sws-journey-month[^}]*font-weight:\s*520/s);
  assert.match(styles, /--sws-journey-event-accent/);
});

test("整个勋章墙共用 canonical collapsed geometry，open detail 不参与 sibling 高度", async () => {
  const { readFile } = await import("node:fs/promises");
  const [journey, styles, fixture] = await Promise.all([
    readFile(new URL("../src/render/journey.ts", import.meta.url), "utf8"),
    readFile(new URL("../styles.css", import.meta.url), "utf8"),
    readFile(new URL("./achievement-wall-geometry-fixture.html", import.meta.url), "utf8")
  ]);
  const gridRule = /\.sws-achievement-badge-grid\s*\{([^}]*)\}/m.exec(styles)?.[1] ?? "";
  const summaryRule = /^\.sws-achievement-badge > summary\s*\{([^}]*)\}/m.exec(styles)?.[1] ?? "";
  const titleRule = /\.sws-achievement-badge-copy > \.sws-journey-title\s*\{([^}]*)\}/m.exec(styles)?.[1] ?? "";
  assert.match(styles, /--sws-achievement-collapsed-size:\s*7\.5rem/);
  assert.match(gridRule, /grid-template-columns:\s*repeat\(auto-fill,/);
  assert.match(gridRule, /align-items:\s*start/);
  assert.doesNotMatch(styles, /\.sws-achievement-badge-grid\.is-trophy-view[^}]*align-items:\s*stretch/s);
  assert.doesNotMatch(styles, /\.sws-achievement-badge-grid\.is-trophy-view:has\(/);
  assert.match(styles, /\.sws-achievement-badge\s*\{[^}]*align-self:\s*start/s);
  assert.match(summaryRule, /grid-template-rows:\s*minmax\(0,\s*1fr\)\s+4px/);
  assert.match(summaryRule, /block-size:\s*var\(--sws-achievement-collapsed-size\)/);
  assert.match(summaryRule, /min-block-size:\s*var\(--sws-achievement-collapsed-size\)/);
  assert.match(summaryRule, /max-block-size:\s*var\(--sws-achievement-collapsed-size\)/);
  assert.match(titleRule, /overflow:\s*hidden/);
  assert.match(titleRule, /-webkit-line-clamp:\s*3/);
  assert.match(styles, /\.sws-achievement-badge-copy > \.sws-journey-meta[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s);
  assert.match(styles, /\.sws-achievement-badge-progress[^}]*grid-row:\s*2/s);
  assert.doesNotMatch(styles, /\.sws-project-badge-growth|\.sws-project-badge-stages|\.sws-project-badge-stage/);
  assert.doesNotMatch(styles, /\.sws-achievement-badge\.is-landmark[^}]*border-width:\s*2px/s);
  assert.match(journey, /renderAchievementBadge\(plugin, grid,/);
  assert.match(journey, /renderProjectBadge\(plugin, grid,/);
  assert.match(journey, /cls: "sws-journey-title", attr: \{ title \}/);
  assert.match(journey, /cls: "sws-journey-title", attr: \{ title: projectTitle \}/);
  assert.match(journey, /renderProjectBadge\(plugin, grid, entry\.group, entry\.status/);
  assert.match(journey, /const state = achievementBrowseVisualState\(status\)/);
  assert.doesNotMatch(journey, /const state = group\.completed \? "complete"/);
  assert.match(fixture, /\[\[960, 4\], \[720, 3\], \[480, 2\], \[240, 1\]\]/);
  assert.match(fixture, /getBoundingClientRect\(\)/);
  assert.match(fixture, /heightSpread <= 1/);
  assert.match(fixture, /topSpread <= 1/);
  assert.match(fixture, /bottomSpread <= 1/);
  assert.match(fixture, /gapSpread <= 1/);
  assert.match(fixture, /summaryOverflow <= 1/);
  assert.match(fixture, /collapsed sibling \$\{index\} changed height/);
  assert.match(fixture, /summary \$\{index\} changed height while opening/);
  assert.match(fixture, /all:[\s\S]*unlocked:[\s\S]*progress:[\s\S]*locked:[\s\S]*honor:/);
});

test("只读图片预览保持可访问的触发、事件隔离和视口几何", async () => {
  const { readFile } = await import("node:fs/promises");
  const [journey, modals, main, styles] = await Promise.all([
    readFile(new URL("../src/render/journey.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/actions/feedback-modals.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../styles.css", import.meta.url), "utf8")
  ]);
  assert.match(journey, /visual\.createEl\("button", \{[\s\S]*type: "button"[\s\S]*"aria-label": `查看成就图片：\$\{title\}`/);
  assert.match(journey, /frame\.addEventListener\("click"[^\n]*activateAchievementImagePreview/);
  assert.match(journey, /frame\.addEventListener\("keydown"[\s\S]*isAchievementImagePreviewKey[\s\S]*activateAchievementImagePreview/);
  assert.match(journey, /else appendBadgeIcon\(visual, state\)/);
  assert.equal((journey.match(/appendBadgeMark\(plugin, summary/g) ?? []).length, 2);
  assert.match(main, /openAchievementImagePreview\(imageSrc: string, caption: string, trigger: HTMLElement\)/);
  assert.match(main, /new AchievementImagePreviewModal\(this\.app, imageSrc, caption, trigger\)\.open\(\)/);
  assert.match(modals, /export class AchievementImagePreviewModal extends Modal/);
  assert.match(modals, /sws-achievement-image-preview-figure/);
  assert.match(modals, /figure\.createEl\("figcaption", \{ text: this\.caption \}\)/);
  assert.match(modals, /图片暂时无法显示/);
  assert.match(modals, /image\.addEventListener\("error"[\s\S]*image\.hidden = true[\s\S]*error\.hidden = false/);
  assert.match(modals, /if \(this\.trigger\.isConnected\) this\.trigger\.focus\(\)/);
  assert.match(modals, /text: "关闭"/);
  assert.match(styles, /\.sws-achievement-image-preview\s*\{[^}]*width:\s*min\(90vw, 72rem\)[^}]*max-width:\s*90vw/s);
  assert.match(styles, /\.sws-achievement-image-preview-stage > \.sws-achievement-image-preview-image[^}]*max-width:\s*min\(100%, 90vw\)[^}]*max-height:\s*82vh[^}]*object-fit:\s*contain/s);
  assert.match(styles, /\.sws-achievement-badge-media:focus-visible/);
});

test("荣誉保存链路写入手动 event 且不会进入自动解锁庆祝", async () => {
  const { readFile } = await import("node:fs/promises");
  const [service, main, renderer] = await Promise.all([
    readFile(new URL("../src/data/achievement-service.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/journey.ts", import.meta.url), "utf8")
  ]);
  assert.match(service, /upsertManualJourneyEventInVault\(app, settings, honorJourneyEvent\(definition\)\)/);
  assert.match(service, /deleteJourneyEventFromVault\(app, settings, manualAchievementEventId\(id\)\)/);
  assert.match(service, /if \(isHonorAchievement\(progress\.definition\)\) continue/);
  assert.match(main, /isHonorAchievement\(definition\) \? \[\] : await persistNewAchievementUnlockEvents/);
  assert.match(main, /if \(isHonorAchievement\(progress\.definition\)\) return/);
  assert.match(renderer, /const animate = !honor && plugin\.shouldAnimateAchievement/);
});
