import type { AchievementConditionType, AchievementDefinition, AchievementFacts } from "./types";

const guardNames: Record<number, string> = { 7: "初有所成", 14: "持之以恒", 30: "月有所成", 100: "百日 Streak", 365: "年度 Streak" };

export function builtInAchievements(facts: Pick<AchievementFacts, "projects" | "habits" | "decisions">): AchievementDefinition[] {
  const definitions: AchievementDefinition[] = [];
  for (const target of [7, 14, 30, 100, 365]) definitions.push(definition(
    `builtin:guard:${target}`, guardNames[target], `Streak 达到 ${target} 日`, "guard", "guard-days", target
  ));
  for (const habit of facts.habits) for (const target of [7, 30, 100]) definitions.push(definition(
    `builtin:habit:${habit.id}:${target}`, `${habit.name} · 连续 ${target} ${habit.streakUnit ?? "日"}`, `核心习惯连续完成 ${target} ${habit.streakUnit ?? "日"}`, "guard", "habit-streak", target, habit.id
  ));
  for (const [type, label] of [["record-count", "实录"], ["closure-count", "日终收卷"]] as const) {
    for (const target of [30, 100, 365]) definitions.push(definition(
      `builtin:${type}:${target}`, `${label}累计 ${target}`, `累计完成 ${target} 次${label}`, "record", type, target
    ));
  }
  ([
    ["focus-session-count", 1, "首次专注", "完成第一条专注记录"],
    ["focus-session-minutes", 50, "渐入佳境", "单次有效专注达到 50 分钟"],
    ["focus-streak-days", 7, "持之以恒", "连续 7 日存在有效专注"],
    ["focus-week-minutes", 600, "深耕一周", "任一自然周有效专注达到 10 小时"],
    ["focus-total-minutes", 6000, "百尺竿头", "累计有效专注达到 100 小时"]
  ] as const).forEach(([type, target, title, description]) => definitions.push(definition(`builtin:focus:${type}:${target}`, title, description, "record", type, target, "focus")));
  for (const project of facts.projects) {
    const identityKey = project.runtimeKey ?? project.id;
    if (!project.active && !project.completed) continue;
    definitions.push(definition(
      `builtin:project:${identityKey}:completed`, `${project.name} · 项目结项`, "项目完成并正式结项", "project", "project-complete", 1, project.id, project.path, "landmark"
    ));
  }
  for (const decision of facts.decisions) definitions.push(definition(
    `builtin:decision:${decision.id}:formalized`, `${decision.title} · 正式形成`, "决议已经正式形成", "decision", "decision-formalized", 1, decision.id, decision.path, "major"
  ));
  return definitions;
}

function definition(
  id: string, title: string, description: string, category: AchievementDefinition["category"],
  type: AchievementConditionType, target: number, sourceId = "", sourcePath = "",
  importance: AchievementDefinition["importance"] = target >= 100 ? "major" : "minor"
): AchievementDefinition {
  return { id, title, description, category, importance, kind: "tracked", condition: { type, target, sourceId, sourcePath }, builtIn: true };
}
