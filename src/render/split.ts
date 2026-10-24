export interface SplitOptions {
  minRatio?: number;
  maxRatio?: number;
  minLeftPx?: number;
  minRightPx?: number;
  dividerPx?: number;
  resetRatio?: number;
}

export interface SplitBounds {
  lo: number;
  hi: number;
  stacked: boolean;
}

export function splitBounds(width: number, options: SplitOptions = {}): SplitBounds {
  const { minRatio = 0.35, maxRatio = 0.82, minLeftPx = 240, minRightPx = 200, dividerPx = 0 } = options;
  const stacked = width > 0 && width < minLeftPx + minRightPx + dividerPx;
  if (width <= 0) return { lo: minRatio, hi: maxRatio, stacked: false };
  const lo = Math.max(minRatio, minLeftPx / width);
  const hi = Math.min(maxRatio, 1 - (minRightPx + dividerPx) / width);
  return lo <= hi ? { lo, hi, stacked } : { lo, hi: lo, stacked };
}

export function clampSplitRatio(value: number, width: number, options: SplitOptions = {}): number {
  const { lo, hi } = splitBounds(width, options);
  return Math.min(hi, Math.max(lo, value));
}

/**
 * 创建左右分栏拖动条。
 * - 按容器当前宽度动态 clamp：既受 ratio 约束，也受左右最小像素宽约束。
 * - 窄屏（左右无法同时满足最小宽度）时自动纵向堆叠、隐藏拖动条。
 */
export function createSplitHandle(
  parent: HTMLElement,
  initial: number,
  onCommit: (ratio: number) => Promise<void> | void,
  options: SplitOptions = {}
): HTMLElement {
  const { minRatio = 0.35, maxRatio = 0.82, resetRatio, dividerPx = 0 } = options;

  const handle = parent.createDiv("smart-workspace-split-handle");
  handle.setAttrs({
    role: "separator",
    tabindex: "0",
    title: resetRatio === undefined ? "拖动调整左右比例" : "拖动调整左右比例，双击恢复默认",
    "aria-label": resetRatio === undefined ? "拖动调整左右比例" : "拖动调整左右比例，双击恢复默认",
    "aria-orientation": "vertical",
    "aria-valuemin": String(Math.round(minRatio * 100)),
    "aria-valuemax": String(Math.round(maxRatio * 100)),
    "aria-valuenow": String(Math.round(initial * 100))
  });

  let preferredRatio = initial;
  let appliedRatio = initial;

  const effectiveClamp = (): { lo: number; hi: number } => {
    const { lo, hi } = splitBounds(parent.clientWidth || 800, options);
    return { lo, hi };
  };

  const apply = (value: number, remember = true) => {
    const { lo, hi } = effectiveClamp();
    if (remember) preferredRatio = value;
    appliedRatio = Math.min(hi, Math.max(lo, value));
    parent.style.setProperty("--smart-split", `${appliedRatio * 100}%`);
    handle.setAttr("aria-valuenow", String(Math.round(appliedRatio * 100)));
  };

  // 窄屏检测：左右最小宽度之和超出容器时纵向堆叠并隐藏拖动条
  const applyResponsive = () => {
    const width = parent.clientWidth || 0;
    const { stacked } = splitBounds(width, { ...options, dividerPx });
    parent.toggleClass("is-stacked", stacked);
    handle.toggleClass("is-hidden", stacked);
    if (stacked) return;
    apply(preferredRatio, false);
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const container = parent.getBoundingClientRect();
    const move = (moveEvent: PointerEvent) => apply((moveEvent.clientX - container.left) / Math.max(1, container.width));
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      preferredRatio = appliedRatio;
      void onCommit(Number(appliedRatio.toFixed(3)));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  });

  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    apply(appliedRatio + (event.key === "ArrowRight" ? 0.02 : -0.02));
    preferredRatio = appliedRatio;
    void onCommit(Number(appliedRatio.toFixed(3)));
  });

  if (resetRatio !== undefined) {
    handle.addEventListener("dblclick", (event) => {
      event.preventDefault();
      apply(resetRatio);
      preferredRatio = appliedRatio;
      void onCommit(Number(appliedRatio.toFixed(3)));
    });
  }

  applyResponsive();
  // 容器尺寸变化时重新评估窄屏状态。侧栏动画可能在极短时间内产生大量
  // ResizeObserver 回调，因此同一帧只执行一次；节点离开 DOM 后立即断开。
  let resizeFrame = 0;
  const ownerWindow = parent.ownerDocument.defaultView;
  const observer = new ResizeObserver(() => {
    if (!parent.isConnected) {
      observer.disconnect();
      if (resizeFrame && ownerWindow) ownerWindow.cancelAnimationFrame(resizeFrame);
      resizeFrame = 0;
      return;
    }
    if (resizeFrame || !ownerWindow) return;
    resizeFrame = ownerWindow.requestAnimationFrame(() => {
      resizeFrame = 0;
      applyResponsive();
    });
  });
  observer.observe(parent);

  return handle;
}
