import type { ActiveFocusState, FocusSession, FocusSource } from "./types";
import { focusRoundNumber } from "./time";

export function focusSourcePresentation(source: FocusSource): { label: string; icon: string } {
  const identity = source.kind === "todo" ? "待办" : source.kind === "project" ? "项目" : source.kind === "weekly-focus" ? "本周推进" : "自由专注";
  return { label: [identity, source.projectNameSnapshot].filter(Boolean).join(" · "), icon: source.kind === "todo" ? "list-todo" : source.kind === "project" ? "folder" : source.kind === "weekly-focus" ? "calendar-check" : "timer" };
}
export function completedFocusRounds(session: FocusSession): number {
  return session.plan.mode === "pomodoro" ? session.segments.filter(s => s.kind === "focus" && s.plannedSeconds !== null && s.actualSeconds >= s.plannedSeconds).length : 0;
}
/** Only projects committed segment facts and the existing runtime; never stores another state. */
export function focusVisualState(active: ActiveFocusState | null) {
  const phase = active?.phase;
  const segment = active?.session.segments.at(-1);
  const roundCompleted = Boolean(active && !phase && !active.recoveryRequired && active.session.plan.mode === "pomodoro" && segment?.kind === "focus" && segment.plannedSeconds !== null && segment.actualSeconds >= segment.plannedSeconds);
  const targetReached = Boolean(active && phase?.kind === "focus" && phase.notified && active.session.plan.mode === "classic");
  const kind = !active ? "idle" : active.recoveryRequired ? "recovering" : phase?.pausedAt != null ? "paused" : targetReached ? "target-reached" : roundCompleted ? "round-completed" : !phase ? "awaiting" : phase.kind !== "focus" ? "break" : "running";
  const labels = { idle: "待开始", recovering: "需要恢复", paused: "已暂停", "target-reached": "目标已到 · 仍在计时", "round-completed": "本轮已保存", awaiting: "待继续", break: "休息中", running: "专注中" };
  const icons = { idle: "target", recovering: "triangle-alert", paused: "pause", "target-reached": "timer", "round-completed": "circle-check", awaiting: "play", break: "coffee", running: "timer" };
  return { kind, label: labels[kind], icon: icons[kind], targetReached, roundCompleted,
    round: roundCompleted ? active!.session.segments.filter(s => s.kind === "focus").length : focusRoundNumber(active),
    completedSeconds: roundCompleted ? segment!.actualSeconds : 0 };
}
