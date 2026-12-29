import type { ActiveFocusState, FocusSession, FocusSource } from "./types";
import { focusRoundNumber } from "./time";
import { smartPhasePaused } from "./smart-focus-clock";
import { t } from '../i18n/messages';

export function focusSourcePresentation(source: FocusSource): { label: string; icon: string } {
  const identity = source.kind === "todo" ? t('navigation.tasks') : source.kind === "project" ? t('focus.projectSource') : source.kind === "weekly-focus" ? t('focus.weeklySource') : t('focus.noAssociation');
  return { label: [identity, source.projectNameSnapshot].filter(Boolean).join(" · "), icon: source.kind === "todo" ? "list-todo" : source.kind === "project" ? "folder" : source.kind === "weekly-focus" ? "calendar-check" : "timer" };
}
export function completedFocusRounds(session: FocusSession): number {
  return session.plan?.mode === "pomodoro" ? session.segments.filter(s => s.kind === "focus" && s.plannedSeconds !== null && s.actualSeconds >= s.plannedSeconds).length : 0;
}
/** Only projects committed segment facts and the existing runtime; never stores another state. */
export function focusVisualState(active: ActiveFocusState | null, tracking?:{initializing:boolean;blockedLabel?:string}) {
  const phase = active?.phase;
  const segment = active?.session.segments.at(-1);
  const roundCompleted = Boolean(active && !phase && !active.recoveryRequired && active.session.plan.mode === "pomodoro" && segment?.kind === "focus" && segment.plannedSeconds !== null && segment.actualSeconds >= segment.plannedSeconds);
  const targetReached = Boolean(active && phase?.kind === "focus" && phase.notified && active.session.plan.mode === "classic");
  const kind = !active ? "idle" : active.recoveryRequired ? "recovering" : (phase?.pausedAt != null || smartPhasePaused(phase)) ? "paused" : targetReached ? "target-reached" : roundCompleted ? "round-completed" : !phase ? "awaiting" : phase.kind !== "focus" ? "break" : "running";
  const labels = { idle: t('focus.idle'), recovering: t('focus.recovering'), paused: t('focus.paused'), "target-reached": t('focus.goalReached'), "round-completed": t('focus.roundSaved'), awaiting: t('focus.awaiting'), break: t('focus.breaking'), running: t('focus.working') };
  const icons = { idle: "target", recovering: "triangle-alert", paused: "pause", "target-reached": "timer", "round-completed": "circle-check", awaiting: "play", break: "coffee", running: "timer" };
  const smart = !active?.recoveryRequired && phase?.kind === "focus" ? phase.smart?.state : undefined;
  const smartFeedback = smart?.kind === "grace" || smart?.kind === "interrupted" ? smart.kind : null;
  const manualPaused = phase?.pausedAt != null;
  const reason = smart?.kind === "grace" || smart?.kind === "interrupted" ? smart.reason : null;
  const remaining = smart?.kind === "grace" ? Math.max(0,Math.ceil(((phase?.smart?.graceMs??0)-(smart.observedAt-smart.since))/1000)) : 0;
  const smartLabel = smartFeedback === "grace" ? (tracking?.initializing&&reason==="unknown"?t('focus.identifying'):t('focus.observing', { seconds: remaining }))
    : smartFeedback === "interrupted" ? (tracking?.blockedLabel === '追踪未知 · 已中断' ? t('focus.trackingUnknown')
      : tracking?.blockedLabel === '专注中断' ? t('focus.interrupted')
        : tracking?.blockedLabel ?? (reason === "unknown" ? t('focus.trackingUnknown') : t('focus.interrupted'))) : "";
  return { kind, label: smartLabel ? (manualPaused ? t('focus.isPaused') + ' · ' + smartLabel : smartLabel) : labels[kind],
    icon: smartFeedback ? "circle-alert" : icons[kind], smartFeedback, smartLabel, manualPaused, targetReached, roundCompleted,
    round: roundCompleted ? active!.session.segments.filter(s => s.kind === "focus").length : focusRoundNumber(active),
    completedSeconds: roundCompleted ? segment!.actualSeconds : 0 };
}
