import type { DailyCloseMainlineSnapshot, DailyCloseNextActionSnapshot, DailyGapSnapshot } from "./daily-sidecar";
import { projectNextAction } from "./project-detail";
import type { KeyEvent } from "./key-events";
import type { ProjectDispatchData } from "./workspace";
import type { DailyFocusDigest } from "../focus/daily-digest";
import { parseDateOnly } from "../utils/date";

/** A historical backfill must target a real date strictly before today. */
export function isValidHistoricalCloseoutDate(date: string, today: string): boolean {
  return Boolean(parseDateOnly(date) && parseDateOnly(today) && date < today);
}


export interface DailyCloseInput {
  resultNote: string;
  keyEvents: KeyEvent[];
  record: string;
}

export interface DailyCloseSnapshotContext {
  mainline?: DailyCloseMainlineSnapshot;
  nextAction?: DailyCloseNextActionSnapshot;
}

export interface DailyClosePreview extends DailyCloseSnapshotContext {
  progress: number;
  grade: string;
  todoCompleted: number;
  todoTotal: number;
  commitmentCompleted: number;
  commitmentTotal: number;
  inventoryCompleted: number;
  inventoryTotal: number;
  projectActionCompleted: number;
  projectActionTotal: number;
  gap: DailyGapSnapshot;
  focusDigest?: DailyFocusDigest;
}

export function shouldOfferPreviousClose(hasDiary: boolean, draftCount: number, closed: boolean): boolean {
  return (hasDiary || draftCount > 0) && !closed;
}

export function shouldOfferPreviousGraceCorrection(hasDiary: boolean, closed: boolean, hasCloseSnapshot: boolean): boolean {
  return hasDiary && closed && hasCloseSnapshot;
}

/** Freeze historical context only; live mainline/task ownership stays elsewhere. */
export function buildDailyCloseSnapshotContext(data: ProjectDispatchData): DailyCloseSnapshotContext {
  const mainline = data.mainline ? {
    sourceKind: data.mainline.ref.kind,
    title: data.mainline.title,
    completed: data.mainline.completed,
    ...(data.mainline.projectId ? { projectId: data.mainline.projectId } : {}),
    ...(data.mainline.projectName ? { projectName: data.mainline.projectName } : {}),
    ...(data.mainline.weeklyOutcome ? { weeklyOutcome: data.mainline.weeklyOutcome } : {})
  } satisfies DailyCloseMainlineSnapshot : undefined;

  const project = data.mainline?.projectId
    ? data.projects.find((item) => item.stableId === data.mainline?.projectId)
    : undefined;
  const nextTitle = project && project.lifecycleState !== "completed" && project.lifecycleState !== "abolished"
    ? projectNextAction(project.projectTodos)
    : null;
  const nextAction = project && nextTitle ? {
    projectId: project.stableId,
    projectName: project.name,
    title: nextTitle
  } satisfies DailyCloseNextActionSnapshot : undefined;
  return {
    ...(mainline ? { mainline } : {}),
    ...(nextAction ? { nextAction } : {})
  };
}

export function buildDailyClosePreview(data: ProjectDispatchData): DailyClosePreview {
  const scoreItems = data.report.todayProgress.items ?? [];
  const commitments = scoreItems.filter((item) => item.category === "keyTasks");
  const inventory = scoreItems.filter((item) => item.category === "normalTodos");
  return {
    ...buildDailyCloseSnapshotContext(data),
    progress: data.report.todayProgress.value,
    grade: data.report.outcome.grade,
    todoCompleted: data.report.todoCompleted,
    todoTotal: data.report.todoTotal,
    commitmentCompleted: commitments.filter((item) => item.progress >= 1).length,
    commitmentTotal: commitments.length,
    inventoryCompleted: inventory.filter((item) => item.progress >= 1).length,
    inventoryTotal: inventory.length,
    projectActionCompleted: data.projectActions.filter((action) => action.status === "completed").length,
    projectActionTotal: data.projectActions.length,
    gap: data.gap,
    ...(data.focusDigest && data.focusDigest.sessionCount > 0 ? { focusDigest: data.focusDigest } : {})
  };
}
