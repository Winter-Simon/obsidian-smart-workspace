export interface TodoRect {
  top: number;
  left: number;
}

export interface TodoMotionDelta {
  key: string;
  x: number;
  y: number;
}

export type TodoMotionAxis = "y" | "xy";

export interface TodoMotionOptions {
  axis?: TodoMotionAxis;
  duration?: number;
  epsilon?: number;
}

/** Capture layout by canonical stable todo identity, never by array index. */
export function captureTodoRects(root: ParentNode, selector = "[data-sws-todo-key]"): Map<string, TodoRect> {
  const rects = new Map<string, TodoRect>();
  root.querySelectorAll<HTMLElement>(selector).forEach((element) => {
    const key = element.dataset.swsTodoKey;
    if (!key || rects.has(key)) return;
    const rect = element.getBoundingClientRect();
    rects.set(key, { top: rect.top, left: rect.left });
  });
  return rects;
}

/** Return only stable items whose real screen position changed. New/removed keys are ignored. */
export function todoMotionDeltas(before: ReadonlyMap<string, TodoRect>, after: ReadonlyMap<string, TodoRect>, options: Pick<TodoMotionOptions, "axis" | "epsilon"> = {}): TodoMotionDelta[] {
  const axis = options.axis ?? "xy";
  const epsilon = options.epsilon ?? 0.5;
  const deltas: TodoMotionDelta[] = [];
  after.forEach((next, key) => {
    const previous = before.get(key);
    if (!previous) return;
    const x = axis === "y" ? 0 : previous.left - next.left;
    const y = previous.top - next.top;
    if (Math.abs(x) <= epsilon && Math.abs(y) <= epsilon) return;
    deltas.push({ key, x, y });
  });
  return deltas;
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function shouldAnimateTodoMotion(reducedPreference?: boolean): boolean {
  return !(reducedPreference ?? reducedMotion());
}

/** Apply a short transform-only FLIP pass after canonical DOM replacement. */
export function animateTodoReorder(root: HTMLElement, before: ReadonlyMap<string, TodoRect>, options: TodoMotionOptions = {}): void {
  if (!shouldAnimateTodoMotion()) return;
  const duration = options.duration ?? 160;
  const after = captureTodoRects(root);
  const deltas = todoMotionDeltas(before, after, options);
  if (!deltas.length) return;
  const byKey = new Map(Array.from(root.querySelectorAll<HTMLElement>("[data-sws-todo-key]")).map((element) => [element.dataset.swsTodoKey ?? "", element]));
  const cleanup = (element: HTMLElement) => {
    element.style.removeProperty("transform");
    element.style.removeProperty("transition");
    element.classList.remove("sws-motion-instant", "sws-motion-at-rest");
    element.removeEventListener("transitionend", onTransitionEnd);
  };
  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.propertyName === "transform") cleanup(event.currentTarget as HTMLElement);
  };
  deltas.forEach(({ key, x, y }) => {
    const element = byKey.get(key);
    if (!element) return;
    element.style.removeProperty("transition");
    element.classList.add("sws-motion-instant");
    element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    element.addEventListener("transitionend", onTransitionEnd);
    element.win.requestAnimationFrame(() => {
      element.classList.remove("sws-motion-instant");
      element.style.transition = `transform ${duration}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      element.style.removeProperty("transform");
      element.classList.add("sws-motion-at-rest");
    });
    window.setTimeout(() => cleanup(element), duration + 80);
  });
}
