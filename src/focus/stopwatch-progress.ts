import { t } from '../i18n/messages';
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
    return {
      percent, kind: "goal", minutes: goal, completedReferences: 0,
      detail: t('focus.goalDetail', { minutes: goal, percent: Math.round(percent) }),
      hint: t('focus.goalHint', { minutes: goal, elapsed: Math.floor(seconds / 60), percent: Math.round(rawPercent) })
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
    detail: t(completed > 0 ? 'focus.referenceDone' : 'focus.referenceFirst', { minutes: reference, count: completed }),
    hint: t('focus.referenceHint', { minutes: reference, done: completed, segment: segmentNumber, percent: Math.round(percent) })
  };
}
