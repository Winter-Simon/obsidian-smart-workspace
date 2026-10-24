export type QuickCaptureTarget = "flashnote" | "todo" | "record";

// record is a legacy IPC/pending target, never a new manual capture choice.
export const QUICK_CAPTURE_TARGETS: readonly QuickCaptureTarget[] = ["flashnote", "todo"];

export const QUICK_CAPTURE_LABELS: Record<QuickCaptureTarget, string> = {
  flashnote: "浮记",
  todo: "待办",
  record: "实录"
};

export const QUICK_CAPTURE_PLACEHOLDERS: Record<QuickCaptureTarget, string> = {
  flashnote: "此刻所行所思……",
  todo: "接下来要做什么？",
  record: "刚刚发生了什么？"
};

export function cycleQuickCaptureTarget(target: QuickCaptureTarget, direction: 1 | -1 = 1): QuickCaptureTarget {
  const index = QUICK_CAPTURE_TARGETS.indexOf(target);
  const safeIndex = index < 0 ? (direction === 1 ? -1 : 0) : index;
  return QUICK_CAPTURE_TARGETS[(safeIndex + direction + QUICK_CAPTURE_TARGETS.length) % QUICK_CAPTURE_TARGETS.length];
}
