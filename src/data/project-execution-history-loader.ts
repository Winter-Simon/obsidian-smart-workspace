import type { App } from "obsidian";
import { listDailySidecarDates, readDailySidecar } from "./daily-sidecar";
import { buildProjectExecutionHistory, type ProjectExecutionHistorySource, type ProjectExecutionWeek } from "./project-execution-history";
import { loadWeeklyFocusStore } from "./weekly-focus";

export async function loadProjectExecutionHistory(app: App, projectId: string): Promise<ProjectExecutionWeek[]> {
  const [weekly, daily] = await Promise.all([
    loadWeeklyFocusStore(app),
    loadDailyCloseSources(app)
  ]);
  return buildProjectExecutionHistory(projectId, weekly.plans, daily);
}

async function loadDailyCloseSources(app: App): Promise<ProjectExecutionHistorySource[]> {
  const dates = await listDailySidecarDates(app);
  const sidecars = await Promise.all(dates.map((date) => readDailySidecar(app, date)));
  return dates.map((date, index) => ({
    date,
    ...(sidecars[index]?.closeSnapshot ? { closeSnapshot: sidecars[index]!.closeSnapshot } : {})
  }));
}
