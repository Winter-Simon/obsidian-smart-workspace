import { App, TFile, normalizePath } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { recordCharacterCount } from "./record-supervision";
import { diaryIndexFor } from "./diary-index";
import type { ProjectDispatchData } from "./workspace";
import { projectMetricProgress } from "./workspace";
import { readJourneyEvents, appendJourneyEventToVault, deleteJourneyEventFromVault, upsertManualJourneyEventInVault } from "./journey-service";
import { builtInAchievements } from "../feedback/achievements/builtins";
import { achievementUnlockEvent, evaluateAchievements, inferConsecutiveCompletionDate } from "../feedback/achievements/engine";
import { archiveCustomAchievement, deleteCustomAchievement, parseAchievementImageOverrides, parseCustomAchievements, parseProjectAchievementDisplayOverrides, upsertAchievementImageOverride, upsertCustomAchievement, upsertProjectAchievementDisplayOverride, type ProjectAchievementDisplayOverride } from "../feedback/achievements/markdown";
import type { AchievementDefinition, AchievementFacts, AchievementProgress } from "../feedback/achievements/types";
import type { JourneyEvent } from "../feedback/types";
import { formatDate } from "../utils/date";
import { parseYaml } from "obsidian";
import { inferStreakUnlockDate, type StreakDayFact } from '../feedback/streak';
import { loadDecisions } from "./decisions";
import { resolveProjectSource } from "./project-identity";
import { honorJourneyEvent, isHonorAchievement, manualAchievementEventId } from "../feedback/achievements/honor";
import { isDeprecatedProjectPercentageDefinition, isDeprecatedProjectPercentageEvent } from "../feedback/achievements/legacy-project-stage";
import { habitStreakUnit, inferHabitStreakDate, type HabitDefinition } from "./habits";
import { readDailySidecar } from "./daily-sidecar";
import { readRetainedDailyHistory, retainedRecordWasQualified } from './retained-daily-history';
import { FocusStore } from "../focus/store";
import type { FocusSession } from "../focus/types";
import { startOfDateOnlyWeek } from "../utils/date";
import { achievementMachineStoreAvailable, readAchievementMachineStore, updateAchievementMachineStore } from "./achievement-store-service";

export interface AchievementWorkspace {
  definitions: AchievementDefinition[];
  customDefinitions: AchievementDefinition[];
  progress: AchievementProgress[];
  events: Awaited<ReturnType<typeof readJourneyEvents>>;
  facts: AchievementFacts;
  imageOverrides: Record<string, string>;
  projectDisplayOverrides: Record<string, ProjectAchievementDisplayOverride>;
}

export interface AchievementUnlockResult {
  progress: AchievementProgress;
  event: JourneyEvent;
}

export interface JourneyReconcileResult { updated: number; ambiguous: number; }

/** Explicit, idempotent reconciliation of source-derived Journey fields. Ambiguous identities are never guessed. */
export async function reconcileJourneySources(app: App, settings: SmartHomepageSettings, workspace: AchievementWorkspace): Promise<JourneyReconcileResult> {
  let updated = 0;
  let ambiguous = 0;
  const replacements = new Map<string, JourneyEvent>();
  for (const event of workspace.events) {
    if (event.sourceType !== "project" || event.type !== "project") continue;
    const project = resolveProjectSource(workspace.facts.projects, event.sourceId, event.sourcePath);
    if (!project) { ambiguous++; continue; }
    const next = { ...event, sourceId: project.id, sourcePath: project.path, title: event.id.endsWith(":completed") ? `${project.name} 项目结项` : event.title };
    if (!sameJourneySource(event, next)) replacements.set(event.id, next);
  }
  for (const progress of workspace.progress) {
    const event = progress.journeyEvent;
    if (!event || isHonorAchievement(progress.definition) || !progress.definition.condition) continue;
    const condition = progress.definition.condition;
    const next: JourneyEvent = {
      ...event,
      title: `成就达成：${progress.definition.title}`,
      description: progress.definition.description,
      sourceType: "achievement",
      sourceId: progress.definition.id,
      sourcePath: condition.sourcePath,
      date: condition.type === "decision-formalized" && progress.decisionDate ? progress.decisionDate : event.date
    };
    if (!sameJourneySource(event, next)) replacements.set(event.id, next);
  }
  for (const event of replacements.values()) {
    await upsertManualJourneyEventInVault(app, settings, event);
    updated++;
  }
  return { updated, ambiguous };
}

function sameJourneySource(a: JourneyEvent, b: JourneyEvent): boolean {
  return a.date === b.date && a.title === b.title && a.description === b.description && a.sourceType === b.sourceType && a.sourceId === b.sourceId && a.sourcePath === b.sourcePath;
}

export async function loadAchievementWorkspace(app: App, settings: SmartHomepageSettings, dispatch: ProjectDispatchData): Promise<AchievementWorkspace> {
  const [achievementState, events, history, decisions, focusSessions] = await Promise.all([
    readAchievementState(app, settings), readJourneyEvents(app, settings), achievementTotals(app, settings, dispatch.report.habits.map((item) => item.definition)), loadDecisions(app, settings), new FocusStore(app.vault.adapter).history()
  ]);
  const allCustomDefinitions = achievementState.definitions;
  const customDefinitions = allCustomDefinitions.filter((definition) => !definition.archived && !isDeprecatedProjectPercentageDefinition(definition));
  const imageOverrides = achievementState.imageOverrides;
  const projectDisplayOverrides = achievementState.projectDisplayOverrides;
  const currentProjectFacts: AchievementFacts["projects"] = dispatch.projects.map((project) => ({
    id: project.stableId, runtimeKey: project.runtimeKey, path: project.file.path, name: project.name, progress: projectMetricProgress(project) ?? 0,
    summary: project.semanticSummary, completed: project.completed, active: !project.completed && !project.abolished, cover: project.cover, milestones: project.milestones
  }));
  const historicalProjectFacts: AchievementFacts["projects"] = events
    .filter((event) => event.type === "project" && event.sourceType === "project" && event.id.endsWith(":completed") && event.sourceId)
    .filter((event) => !resolveProjectSource(currentProjectFacts, event.sourceId, event.sourcePath))
    .filter((event, index, all) => all.findIndex((candidate) => candidate.sourceId === event.sourceId) === index)
    .map((event) => ({
      id: event.sourceId,
      runtimeKey: event.sourceId,
      path: event.sourcePath,
      name: event.title.replace(/\s*项目结项\s*$/, "").trim() || event.sourcePath.split("/").pop()?.replace(/\.md$/i, "") || "历史项目",
      summary: `已结项 · ${event.date}`,
      progress: 100,
      completed: true,
      active: false,
      milestones: []
    }));
  const facts: AchievementFacts = {
    // Achievement guard-day definitions are presented as Streak milestones;
    // derive them from the v0.18.3 Streak rule rather than the legacy guard
    // checklist so historical and Today status stay in sync.
    today: formatDate(new Date()), guardCurrent: dispatch.report.streak.current, guardBest: dispatch.report.streak.best,
    records: history.recordDates.length, closures: history.closureDates.length,
    habits: dispatch.report.habits.map((item) => ({ id: item.definition.taskId, name: item.definition.currentName, current: item.streak, streakUnit: habitStreakUnit(item.definition) })),
    projects: [...currentProjectFacts, ...historicalProjectFacts],
    decisions: decisions.map((decision) => ({ id: decision.runtimeKey, runtimeKey: decision.runtimeKey, path: decision.file.path, title: decision.name, date: decision.date })),
    finance: {
      transactionCount: 0,
      reconcileBest: 0,
      positiveMonthCount: 0,
      currentMonth: {
        savingsRate: null,
        budgetUsage: null,
        emergencyFundProgress: null,
        emergencyFundTargetCents: 0
      }
    },
    focus: focusFacts(focusSessions)
  };
  const definitions = [...builtInAchievements(facts).map((definition) => {
    const projectId = definition.category === "project" ? definition.condition?.sourceId.split("::")[0] ?? "" : "";
    const project = projectId ? resolveProjectSource(facts.projects, projectId, definition.condition?.sourcePath ?? "") : null;
    const runtimeKey = project?.runtimeKey ?? project?.id ?? "";
    const legacyDefinitionId = definition.category === "project" ? projectLegacyDefinitionId(definition) : "";
    return { ...definition, imagePath: imageOverrides[definition.id] || (legacyDefinitionId ? imageOverrides[legacyDefinitionId] : "") || (runtimeKey ? imageOverrides[`project:${runtimeKey}`] : "") || (projectId ? imageOverrides[`project:${projectId}`] : "") };
  }), ...customDefinitions];
  const historicalDates = Object.fromEntries(definitions.map((definition) => [definition.id, inferDefinitionDate(definition, history, focusSessions, dispatch.report.streakHistory, dispatch.report.outcome.date)]));
  const visibleEvents = events.filter((event) => !isDeprecatedProjectPercentageEvent(event));
  return { definitions, customDefinitions, progress: evaluateAchievements(definitions, facts, visibleEvents, historicalDates), events: visibleEvents, facts, imageOverrides, projectDisplayOverrides };
}

function projectLegacyDefinitionId(definition: AchievementDefinition): string {
  const { type, target, sourceId } = definition.condition!;
  if (type === "project-complete") return `builtin:project:${sourceId}:completed`;
  if (type === "project-milestone") {
    const [projectId, milestoneId] = sourceId.split("::");
    return `builtin:project:${projectId}:milestone:${milestoneId}`;
  }
  return `builtin:project:${sourceId}:${target}`;
}

/** Only new, date-known unlocks are written. Historical unknown dates stay derived and never become fake today events. */
export async function persistNewAchievementUnlocks(app: App, settings: SmartHomepageSettings, workspace: AchievementWorkspace, historical = false, suppressedIds: ReadonlySet<string> = new Set()): Promise<number> {
  return (await persistNewAchievementUnlockEvents(app, settings, workspace, historical, suppressedIds)).length;
}

/** Persist only engine-confirmed first unlocks and return the exact events written. */
export async function persistNewAchievementUnlockEvents(app: App, settings: SmartHomepageSettings, workspace: AchievementWorkspace, historical = false, suppressedIds: ReadonlySet<string> = new Set()): Promise<AchievementUnlockResult[]> {
  if (!settings.achievementEnabled) return [];
  const results: AchievementUnlockResult[] = [];
  for (const progress of workspace.progress) {
    if (isHonorAchievement(progress.definition)) continue;
    if (!progress.unlocked || progress.journeyEvent || progress.unavailableReason || suppressedIds.has(progress.definition.id)) continue;
    const date = progress.definition.condition?.type === "decision-formalized"
      ? progress.decisionDate
      : historical ? progress.unlockAt : workspace.facts.today;
    if (!date) continue;
    const event = achievementUnlockEvent(progress, date);
    if (await appendJourneyEventToVault(app, settings, event)) results.push({ progress, event });
  }
  return results;
}

export async function saveCustomAchievement(app: App, settings: SmartHomepageSettings, definition: AchievementDefinition): Promise<void> {
  if (achievementMachineStoreAvailable(app)) {
    await updateAchievementMachineStore(app, settings, (store) => {
      const index = store.definitions.findIndex((item) => item.id === definition.id);
      if (index >= 0) store.definitions[index] = definition;
      else store.definitions.push(definition);
    });
  } else {
    const file = await ensureAchievementFile(app, settings);
    await app.vault.process(file, (content) => upsertCustomAchievement(content, definition));
  }
  if (isHonorAchievement(definition)) {
    await upsertManualJourneyEventInVault(app, settings, honorJourneyEvent(definition));
  }
}

export async function removeCustomAchievement(app: App, settings: SmartHomepageSettings, id: string): Promise<void> {
  let definition: AchievementDefinition | undefined;
  if (achievementMachineStoreAvailable(app)) {
    const store = await readAchievementMachineStore(app, settings);
    definition = store.definitions.find((item) => item.id === id);
    await updateAchievementMachineStore(app, settings, (draft) => {
      draft.definitions = draft.definitions.filter((item) => item.id !== id);
    });
  } else {
    const path = normalizePath(settings.achievementDefinitionPath);
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    definition = parseCustomAchievements(await app.vault.cachedRead(file)).find((item) => item.id === id);
    await app.vault.process(file, (content) => deleteCustomAchievement(content, id));
  }
  if (definition && isHonorAchievement(definition)) {
    await deleteJourneyEventFromVault(app, settings, manualAchievementEventId(id));
  }
}

export async function archiveCustomAchievementDefinition(app: App, settings: SmartHomepageSettings, id: string): Promise<void> {
  if (achievementMachineStoreAvailable(app)) {
    await updateAchievementMachineStore(app, settings, (store) => {
      const index = store.definitions.findIndex((item) => item.id === id);
      if (index >= 0) store.definitions[index] = { ...store.definitions[index], archived: true };
    });
    return;
  }
  const path = normalizePath(settings.achievementDefinitionPath);
  const file = app.vault.getAbstractFileByPath(path);
  if (file instanceof TFile) await app.vault.process(file, (content) => archiveCustomAchievement(content, id));
}

export async function readCustomAchievements(app: App, settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">): Promise<AchievementDefinition[]> {
  return (await readAchievementState(app, settings)).definitions;
}

interface AchievementSourceState {
  definitions: AchievementDefinition[];
  imageOverrides: Record<string, string>;
  projectDisplayOverrides: Record<string, ProjectAchievementDisplayOverride>;
}

async function readAchievementState(app: App, settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">): Promise<AchievementSourceState> {
  if (achievementMachineStoreAvailable(app)) {
    const store = await readAchievementMachineStore(app, settings);
    return { definitions: store.definitions, imageOverrides: store.imageOverrides, projectDisplayOverrides: store.projectDisplayOverrides };
  }
  const source = await readAchievementSource(app, settings);
  return {
    definitions: parseCustomAchievements(source),
    imageOverrides: parseAchievementImageOverrides(source),
    projectDisplayOverrides: parseProjectAchievementDisplayOverrides(source)
  };
}

async function readAchievementSource(app: App, settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">): Promise<string> {
  const file = app.vault.getAbstractFileByPath(normalizePath(settings.achievementDefinitionPath));
  return file instanceof TFile ? app.vault.cachedRead(file) : "";
}

export async function saveAchievementImageOverride(app: App, settings: SmartHomepageSettings, id: string, imagePath: string): Promise<void> {
  if (achievementMachineStoreAvailable(app)) {
    await updateAchievementMachineStore(app, settings, (store) => {
      if (imagePath.trim()) store.imageOverrides[id] = imagePath.trim();
      else delete store.imageOverrides[id];
    });
    return;
  }
  const file = await ensureAchievementFile(app, settings);
  await app.vault.process(file, (content) => upsertAchievementImageOverride(content, id, imagePath));
}

export async function saveProjectAchievementDisplayOverride(
  app: App,
  settings: SmartHomepageSettings,
  id: string,
  value: ProjectAchievementDisplayOverride
): Promise<void> {
  if (achievementMachineStoreAvailable(app)) {
    await updateAchievementMachineStore(app, settings, (store) => {
      const normalized = { title: value.title.trim(), description: value.description.trim(), imagePath: value.imagePath.trim() };
      if (!normalized.title && !normalized.description && !normalized.imagePath) delete store.projectDisplayOverrides[id];
      else store.projectDisplayOverrides[id] = normalized;
    });
    return;
  }
  const file = await ensureAchievementFile(app, settings);
  await app.vault.process(file, (content) => upsertProjectAchievementDisplayOverride(content, id, value));
}

interface AchievementHistory {
  recordDates: string[];
  closureDates: string[];
  habitCompletionDates: Record<string, string[]>;
  habits: HabitDefinition[];
}

async function achievementTotals(app: App, settings: SmartHomepageSettings, habits: HabitDefinition[]): Promise<AchievementHistory> {
  const recordDates: string[] = [];
  const closureDates: string[] = [];
  const habitCompletionDates: Record<string, string[]> = {};
  const [entries, retained] = await Promise.all([diaryIndexFor(app).entries(settings), readRetainedDailyHistory(app)]);
  const retainedByDate = new Map(retained.map(day => [day.date, day.sidecar]));
  for (const entry of entries) {
    const date = entry.file.basename;
    const closeSnapshot = (retainedByDate.get(date) ?? await readDailySidecar(app, date))?.closeSnapshot;
    const recordComplete = recordCharacterCount(entry.content, settings.recordHeadings) >= 20;
    if (recordComplete) recordDates.push(date);
    const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(entry.content)?.[1];
    let frontmatter: Record<string, unknown> = {};
    try { frontmatter = raw ? (parseYaml(raw) as Record<string, unknown>) ?? {} : {}; } catch { /* health check owns diagnostics */ }
    const closed = Boolean(closeSnapshot) || frontmatterTruth(frontmatter["日终收卷"]);
    if (closed) closureDates.push(date);
    entry.todos.filter((todo) => todo.dailyTaskId && todo.completed).forEach((todo) => {
      (habitCompletionDates[todo.dailyTaskId] ??= []).push(date);
    });
  }
  const today = formatDate(new Date());
  for (const day of retained.filter(day => day.date <= today)) {
    const snapshot = day.sidecar.closeSnapshot;
    if (snapshot) closureDates.push(day.date);
    if (retainedRecordWasQualified(day)) recordDates.push(day.date);
    for (const todo of day.sidecar.dailyTodos) if (todo.dailyTaskId && todo.completed) (habitCompletionDates[todo.dailyTaskId] ??= []).push(day.date);
  }
  for (const id of Object.keys(habitCompletionDates)) habitCompletionDates[id] = [...new Set(habitCompletionDates[id])].sort();
  return { recordDates: [...new Set(recordDates)].sort(), closureDates: [...new Set(closureDates)].sort(),
    habitCompletionDates, habits };
}

function frontmatterTruth(value: unknown): boolean {
  return value === true || String(value).trim().toLowerCase() === "true";
}

function inferDefinitionDate(definition: AchievementDefinition, history: AchievementHistory, focusSessions: FocusSession[] = [], streakHistory: readonly StreakDayFact[] = [], streakToday = formatDate(new Date())): string {
  if (isHonorAchievement(definition) || !definition.condition) return definition.achievedAt ?? "";
  const { type, target, sourceId } = definition.condition;
  if (type === "guard-days") return inferStreakUnlockDate(streakHistory, target, streakToday);
  if (type === "habit-streak") {
    const dates = history.habitCompletionDates[sourceId] ?? [];
    const habit = history.habits.find((item) => item.taskId === sourceId);
    return habit ? inferHabitStreakDate(habit, dates.map((date) => ({ date, taskId: sourceId, completed: true, text: habit.currentName })), target) : inferConsecutiveCompletionDate(dates, target);
  }
  if (type === "record-count") return history.recordDates[target - 1] ?? "";
  if (type === "closure-count") return history.closureDates[target - 1] ?? "";
  const focus = focusSessions.filter((session) => session.status === "completed" && session.endedAt !== null).sort((left, right) => left.endedAt! - right.endedAt!);
  if (type === "focus-session-count") return focus[target - 1]?.endedAt ? formatDate(new Date(focus[target - 1].endedAt!)) : "";
  if (type === "focus-session-minutes") return focus.find((session) => session.effectiveFocusSeconds >= target * 60)?.endedAt ? formatDate(new Date(focus.find((session) => session.effectiveFocusSeconds >= target * 60)!.endedAt!)) : "";
  if (type === "focus-total-minutes") { let total = 0; for (const session of focus) { total += session.effectiveFocusSeconds / 60; if (total >= target) return formatDate(new Date(session.endedAt!)); } }
  if (type === "focus-streak-days") {
    const dates = [...new Set(focus.map((session) => formatDate(new Date(session.endedAt!))))].sort();
    let run = 0; let prior = "";
    for (const date of dates) { run = !prior || new Date(`${date}T12:00:00`).getTime() - new Date(`${prior}T12:00:00`).getTime() === 86400000 ? run + 1 : 1; if (run >= target) return date; prior = date; }
  }
  if (type === "focus-week-minutes") {
    const weeks = new Map<string, number>();
    for (const session of focus) { const date = formatDate(new Date(session.endedAt!)); const week = startOfDateOnlyWeek(date) ?? date; const total = (weeks.get(week) ?? 0) + session.effectiveFocusSeconds / 60; weeks.set(week, total); if (total >= target) return date; }
  }
  return "";
}

function focusFacts(sessions: FocusSession[]): AchievementFacts["focus"] {
  const completed = sessions.filter((session) => session.status === "completed" && session.endedAt !== null);
  const dates = [...new Set(completed.map((session) => formatDate(new Date(session.endedAt!))))].sort();
  let streak = 0; let best = 0; let prior = "";
  dates.forEach((date) => { streak = !prior || new Date(`${date}T12:00:00`).getTime() - new Date(`${prior}T12:00:00`).getTime() === 86400000 ? streak + 1 : 1; best = Math.max(best, streak); prior = date; });
  const weeks = new Map<string, number>();
  completed.forEach((session) => { const date = formatDate(new Date(session.endedAt!)); const week = startOfDateOnlyWeek(date) ?? date; weeks.set(week, (weeks.get(week) ?? 0) + session.effectiveFocusSeconds / 60); });
  return { sessionCount: completed.length, longestMinutes: Math.max(0, ...completed.map((session) => session.effectiveFocusSeconds / 60)), streakDays: best, bestWeekMinutes: Math.max(0, ...weeks.values()), totalMinutes: completed.reduce((sum, session) => sum + session.effectiveFocusSeconds / 60, 0) };
}

async function ensureAchievementFile(app: App, settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">): Promise<TFile> {
  const path = normalizePath(settings.achievementDefinitionPath.trim());
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  const parts = path.split("/").filter(Boolean); parts.pop();
  let folder = "";
  for (const part of parts) { folder = folder ? `${folder}/${part}` : part; if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder); }
  return app.vault.create(path, "---\n类型: Smart WorkSpace 成就\n---\n\n# 成就\n");
}
