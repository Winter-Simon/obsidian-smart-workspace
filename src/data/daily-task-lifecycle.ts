import type { App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { archiveHabitDefinition } from "./habits";
import { removeDailyTaskWithSnapshot, restoreDailyTaskSnapshot, type DailyTemplateTask } from "./daily-tasks";

/** Keep Daily template deletion and Habit archival coherent across their two Markdown files. */
export async function removeDailyTaskAndArchiveHabit(
  app: App,
  settings: SmartHomepageSettings,
  taskId: string,
  expectedRaw: string,
  archiveHabit: boolean,
  now = new Date()
): Promise<DailyTemplateTask[]> {
  const snapshot = await removeDailyTaskWithSnapshot(app, settings, taskId, expectedRaw);
  if (!archiveHabit) return snapshot.tasks;
  try {
    await archiveHabitDefinition(app, settings, taskId, now);
  } catch (error) {
    try {
      await restoreDailyTaskSnapshot(app, snapshot);
    } catch (rollbackError) {
      throw new Error(`习惯归档失败，且删除模板的自动回退失败：${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}；原错误：${error instanceof Error ? error.message : String(error)}`);
    }
    throw error;
  }
  return snapshot.tasks;
}
