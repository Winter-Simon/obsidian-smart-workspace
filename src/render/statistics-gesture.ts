import type { Period } from './statistics-data';

export interface StatsHit extends Period {
  node: HTMLButtonElement;
  x?: number;
  y?: number;
  bar?: SVGElement;
  caption: string;
  value: string;
  previous?: string;
}

export interface Gestures {
  select: (range: Period) => void;
  mark: (hit?: StatsHit) => void;
  preview: (range?: Period, left?: StatsHit, right?: StatsHit) => void;
}

/** Delegate both surfaces. One roving tab stop per plot, one update per
 * presentation frame. Never walk the vault or reindex records on mousemove. */
export function bindStatisticsGesture(host: HTMLElement, grid: boolean, actions: Gestures) {
  const win = host.ownerDocument.defaultView!;
  let points: StatsHit[] = [];
  let index = new Map<Element, number>();
  let drag: { pointer: number; start: number; last: number; origin: number; y: number; moved: boolean } | undefined;
  let frame = 0, x = 0, y = 0, current = 0, suppressClick = false;
  function preview() {
    frame = 0;
    if (!drag || !points.length) return;
    const node = host.ownerDocument.elementFromPoint(x, grid ? y : drag.y);
    let next = node ? index.get(node) : undefined;
    if (next === undefined && !grid) {
      const box = host.getBoundingClientRect();
      if (x < box.left + points[0].node.offsetLeft) next = 0;
      else if (x >= box.right) next = points.length - 1;
    }
    if (next === undefined || (drag.moved && next === drag.last)) return;
    if (!drag.moved && (grid ? next === drag.start : Math.abs(x - drag.origin) < 4)) return;
    drag.moved = true;
    drag.last = next;
    const left = points[Math.min(drag.start, next)], right = points[Math.max(drag.start, next)];
    host.classList.add('is-dragging');
    actions.mark();
    actions.preview({ start: left.start, end: right.end }, left, right);
  }
  function finish(apply: boolean) {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    const gesture = drag;
    drag = undefined;
    if (!gesture?.moved) return;
    suppressClick = true;
    host.classList.remove('is-dragging');
    actions.preview();
    if (apply) {
      const start = points[Math.min(gesture.start, gesture.last)].start;
      const end = points[Math.max(gesture.start, gesture.last)].end;
      actions.select({ start, end });
    }
  }
  function at(event: Event) { return index.get(event.target as Element); }
  host.onpointerdown = e => {
    const start = at(e);
    suppressClick = false;
    if (drag || start === undefined || !e.isPrimary || e.button !== 0 || (grid && e.pointerType === 'touch')) return;
    drag = { pointer: e.pointerId, start, last: start, origin: e.clientX, y: e.clientY, moved: false };
    points[start].node.setPointerCapture(e.pointerId);
  };
  host.onpointermove = e => {
    if (e.pointerId !== drag?.pointer) return;
    x = e.clientX; y = e.clientY;
    if (!frame) frame = win.requestAnimationFrame(preview);
  };
  host.onpointerup = e => {
    if (e.pointerId !== drag?.pointer) return;
    if (frame) { win.cancelAnimationFrame(frame); x = e.clientX; y = e.clientY; preview(); }
    finish(true);
  };
  host.onpointercancel = host.onlostpointercapture = e => {
    if (e.pointerId === drag?.pointer) finish(false);
  };
  host.onclick = e => {
    const i = at(e);
    if (i === undefined) return;
    if (suppressClick && e.detail) { suppressClick = false; return; }
    const { start, end } = points[i];
    actions.mark();
    actions.select({ start, end });
  };
  host.onkeydown = e => {
    if (e.key === 'Escape' && drag) {
      finish(false);
      suppressClick = true;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    const i = at(e);
    if (i === undefined) return;
    const step = grid ? 7 : 1;
    const targets: Record<string, number> = { ArrowLeft: i - step, ArrowRight: i + step,
      ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: points.length - 1 };
    if (!Object.hasOwn(targets, e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    points[targets[e.key]]?.node.focus({ preventScroll: true });
  };
  const mark = (e: Event) => {
    const i = at(e);
    if (drag || i === undefined) return;
    if (e.type === 'focusin' && i !== current) {
      points[current].node.tabIndex = -1;
      current = i;
      points[current].node.tabIndex = 0;
    }
    actions.mark(points[i]);
  };
  const clear = (e: PointerEvent | FocusEvent) => {
    if (!drag && at(e) !== undefined && !index.has(e.relatedTarget as Element)) actions.mark();
  };
  host.onpointerover = mark;
  host.onpointerout = clear;
  host.addEventListener('focusin', mark);
  host.addEventListener('focusout', clear);
  return {
    set(hits: StatsHit[], selected: number) {
      finish(false);
      points = hits;
      index = new Map(points.map((point,i) => [point.node, i]));
      current = Math.max(0, Math.min(selected, points.length - 1));
      points.forEach(({ node }, i) => { node.tabIndex = i === current ? 0 : -1; });
    },
    cancel: () => finish(false),
  };
}
