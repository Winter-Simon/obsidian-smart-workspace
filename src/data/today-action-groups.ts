import type { TodayProjectAction } from "./project-review";

/** Partition adjacent items only: preserve the user-chosen action sequence. */
export interface TodayProjectActionRun {
  projectId: string;
  projectName: string;
  actions: TodayProjectAction[];
  commonKind: TodayProjectAction["kind"] | null;
}

export function consecutiveTodayProjectActionRuns(actions: readonly TodayProjectAction[]): TodayProjectActionRun[] {
  const runs: TodayProjectActionRun[] = [];
  for (const action of actions) {
    const last = runs[runs.length - 1];
    if (last && last.projectId === action.projectId) {
      last.actions.push(action);
      if (last.commonKind !== action.kind) last.commonKind = null;
    } else {
      runs.push({ projectId: action.projectId, projectName: action.projectName, actions: [action], commonKind: action.kind });
    }
  }
  return runs;
}
