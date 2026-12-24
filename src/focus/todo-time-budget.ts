import { t } from '../i18n/messages';
import type { FocusSession, FocusSource } from "./types";

export interface TodoTimeBudget { estimateSeconds: number; priorSeconds: number | null; todoId?: string; }
export interface TodoTimeBudgetView { text: string; compact: string; overtime: boolean; usedSeconds: number | null; remainingSeconds: number | null; overtimeSeconds: number | null; percent: number | null; }
export function todoBudgetEstimate(source: FocusSource): number | null {
  const minutes = source.estimatedMinutes;
  return source.kind === "todo" && typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0 && Number.isFinite(minutes * 60) ? minutes * 60 : null;
}
/** Only stable task identity and confirmed archives count. A failed history read is unknown, never zero. */
export function captureTodoTimeBudget(source: FocusSource, history: readonly FocusSession[] | null, excludeId?: string): TodoTimeBudget | undefined {
  const estimateSeconds = todoBudgetEstimate(source);
  if (estimateSeconds === null) return undefined;
  if (!source.todoId || history === null) return { estimateSeconds, priorSeconds: null };
  const seen = new Set<string>();
  let priorSeconds = 0;
  for (const session of history) {
    if (session.status !== "completed" || session.source.kind !== "todo" || session.source.todoId !== source.todoId || session.id === excludeId || seen.has(session.id)) continue;
    if (!Number.isFinite(session.effectiveFocusSeconds) || session.effectiveFocusSeconds < 0) return { estimateSeconds, priorSeconds: null };
    seen.add(session.id); priorSeconds += session.effectiveFocusSeconds;
  }
  return { estimateSeconds, priorSeconds, todoId: source.todoId };
}
function duration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}
export function todoTimeBudgetView(session: Pick<FocusSession, "source" | "todoBudget">, liveSeconds: number): TodoTimeBudgetView | null {
  const estimate = todoBudgetEstimate(session.source);
  if (estimate === null) return null;
  const snapshot = session.todoBudget;
  const prior = snapshot?.priorSeconds;
  if (!snapshot || snapshot.estimateSeconds !== estimate || !session.source.todoId || snapshot.todoId !== session.source.todoId || prior == null || !Number.isFinite(prior) || prior < 0 || !Number.isFinite(liveSeconds) || liveSeconds < 0)
    return { text: t("focus.budgetUnknown"), compact: "—", overtime: false, usedSeconds: null, remainingSeconds: null, overtimeSeconds: null, percent: null };
  const usedSeconds = prior + liveSeconds;
  if (!Number.isFinite(usedSeconds)) return { text: t("focus.budgetUnknown"), compact: "—", overtime: false, usedSeconds: null, remainingSeconds: null, overtimeSeconds: null, percent: null };
  const remainingSeconds = Math.max(0, estimate - usedSeconds);
  const overtimeSeconds = Math.max(0, usedSeconds - estimate);
  const time = duration(Math.ceil(overtimeSeconds || remainingSeconds));
  const compact = overtimeSeconds > 0 ? '+' + time : remainingSeconds > 0 ? time : '00:00';
  const text = t(overtimeSeconds > 0 ? 'focus.budgetOver' : remainingSeconds > 0 ? 'focus.budgetRemaining' : 'focus.budgetUsed', { time });
  return { text, compact, overtime: overtimeSeconds > 0, usedSeconds, remainingSeconds, overtimeSeconds, percent: Math.min(100, 100 * usedSeconds / estimate) };
}
