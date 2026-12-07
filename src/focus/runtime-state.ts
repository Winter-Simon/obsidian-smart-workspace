import type { ActiveFocusState } from "./types";
import { smartPhasePaused } from "./smart-focus-clock";

/** Runtime-only lifecycle. Persisted Focus schema remains ActiveFocusState v1. */
export type FocusRuntimeKind = "idle" | "running" | "paused" | "awaiting" | "recovering" | "finishing";

const ALLOWED_TRANSITIONS: Record<FocusRuntimeKind, ReadonlySet<FocusRuntimeKind>> = {
  idle: new Set(["idle", "running"]),
  running: new Set(["running", "paused", "awaiting", "recovering", "finishing"]),
  paused: new Set(["paused", "running", "recovering", "finishing"]),
  awaiting: new Set(["awaiting", "running", "recovering", "finishing"]),
  recovering: new Set(["recovering", "running", "paused", "awaiting", "finishing"]),
  finishing: new Set(["finishing", "idle"])
};

export function focusRuntimeKind(active: ActiveFocusState | null): FocusRuntimeKind {
  if (!active) return "idle";
  if (active.session.endedAt !== null) return "finishing";
  if (active.recoveryRequired) return "recovering";
  if (!active.phase) return "awaiting";
  if (active.phase.pausedAt !== null || smartPhasePaused(active.phase)) return "paused";
  return "running";
}

export function assertFocusRuntimeInvariant(active: ActiveFocusState | null): void {
  if (!active) return;
  const { session, phase } = active;
  if (session.endedAt === null && session.status !== "active") throw new Error("专注运行态与会话状态不一致。");
  if (session.endedAt !== null && session.status === "active") throw new Error("已结束专注仍标记为 active。");
  if (session.endedAt !== null && phase !== null) throw new Error("已结束专注不能保留活动阶段。");
  if (active.lastHeartbeatAt < session.startedAt) throw new Error("专注心跳早于会话开始时间。");
  if (phase && phase.startedAt < session.startedAt) throw new Error("专注阶段早于会话开始时间。");
  if (phase && phase.pausedAt !== null && phase.pausedAt < phase.startedAt) throw new Error("专注暂停时间早于阶段开始时间。");
}

export function assertFocusRuntimeTransition(from: FocusRuntimeKind, to: FocusRuntimeKind): void {
  if (!ALLOWED_TRANSITIONS[from].has(to)) throw new Error(`非法专注生命周期转换：${from} -> ${to}`);
}

export function canFocusRuntimeTransition(from: FocusRuntimeKind, to: FocusRuntimeKind): boolean {
  return ALLOWED_TRANSITIONS[from].has(to);
}
