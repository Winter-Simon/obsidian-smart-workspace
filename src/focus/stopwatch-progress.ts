/** The orb ring measures a task's explicit time goal, or a clearly labelled reference interval.
 * It never ends or completes a stopwatch session by itself.
 * The ten-minute history stamps remain independent of this display. */
export interface StopwatchOrbProgress {
  percent: number;
  kind: "goal" | "reference";
  minutes: number;
  completedReferences: number;
  detail: string;
  hint: string;
}
export function stopwatchOrbProgress(
  effectiveFocusSeconds: number,
  explicitTodoGoalMinutes: number | null | undefined,
  referenceMinutes = 25
): StopwatchOrbProgress {
  const seconds = Number.isFinite(effectiveFocusSeconds) ? Math.max(0, effectiveFocusSeconds) : 0;
  const goal = Number(explicitTodoGoalMinutes);
  if (explicitTodoGoalMinutes != null && Number.isFinite(goal) && goal > 0) {
    const rawPercent = seconds / (goal * 60) * 100;
    const percent = Math.min(100, rawPercent);
    const label = `待办目标 ${goal} 分钟`;
    return {
      percent, kind: "goal", minutes: goal, completedReferences: 0,
      detail: `目标${goal}分 · ${Math.round(percent)}%`,
      hint: `${label} · 已用 ${Math.floor(seconds / 60)} 分钟 · ${Math.round(rawPercent)}%（只显示进度，不自动完成）`
    };
  }
  const reference = Number.isFinite(referenceMinutes) && referenceMinutes > 0
    ? Math.round(referenceMinutes) : 25;
  const totalPeriodSeconds = reference * 60;
  const completed = Math.floor(seconds / totalPeriodSeconds);
  const offset = seconds % totalPeriodSeconds;
  const percent = offset === 0 && completed > 0 ? 100 : offset / totalPeriodSeconds * 100;
  // At an exact boundary the full ring corresponds to the completed interval.
  const segmentNumber = offset === 0 && completed > 0 ? completed : completed + 1;
  return {
    percent, kind: "reference", minutes: reference, completedReferences: completed,
    detail: completed > 0 ? `参考${reference}分 · 已满${completed}段` : `参考${reference}分 · 第1段`,
    hint: `本次专注 · 参考每 ${reference} 分钟一段 · 已完成 ${completed} 段 · 第 ${segmentNumber} 段进度 ${Math.round(percent)}%（正向计时不断开）`
  };
}
