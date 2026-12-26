interface WidthBounds { width: number; min: number; max: number }
interface WidthControl {
  bounds: () => WidthBounds;
  preview: (width: number) => void;
  commit: (width: number) => void;
  restore: () => void;
  enabled?: () => boolean;
  right?: boolean;
  step?: number | (() => number);
  ariaValue?: (width: number) => number;
}

const clamp = (width: number, {min, max}: WidthBounds) => Math.round(Math.max(min, Math.min(max, width)));

/** Sample the visible width once, even when a preference was clamped by the
 * surrounding pane. Move events only replace the target for the next paint.
 * Release has its own final coordinate, including between two animation frames. */
export function bindDeferredWidth(handle: HTMLElement, control: WidthControl): () => void {
  const view = handle.ownerDocument.defaultView!;
  const direction = control.right ? -1 : 1;
  let drag: (WidthBounds & { id: number; x: number }) | undefined;
  let frame = 0, pending = 0, drawn = 0;
  const value = (width: number) => String(Math.round(control.ariaValue?.(width) ?? width));
  const report = (width: number) => handle.setAttribute('aria-valuenow', value(width));
  const measure = () => {
    const bounds = control.bounds();
    handle.setAttribute('aria-valuemin', value(bounds.min));
    handle.setAttribute('aria-valuemax', value(bounds.max));
    report(bounds.width);
    return bounds;
  };
  const enabled = () => !handle.hidden && !handle.inert && !drag && (control.enabled?.() ?? true);
  function paint() {
    frame = 0;
    if (!drag || pending === drawn) return;
    if (!handle.isConnected) { cancel(); return; }
    drawn = pending;
    control.preview(drawn);
    report(drawn);
  }
  function finish(width?: number) {
    if (!drag) return;
    const start = drag;
    drag = undefined;
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0;
    view.removeEventListener('keydown', escape, true);
    view.removeEventListener('blur', cancel);
    view.removeEventListener('resize', cancel);
    handle.classList.remove('is-guiding');
    if (handle.hasPointerCapture(start.id)) handle.releasePointerCapture(start.id);
    if (width === undefined || width === Math.round(start.width) || !handle.isConnected) {
      control.restore();
      report(start.width);
    } else {
      control.commit(width);
      report(width);
    }
  }
  function cancel() { finish(); }
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  }
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.addEventListener('focus', () => { if (enabled()) measure(); });
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || !enabled()) return;
    event.preventDefault();
    drag = { id: event.pointerId, x: event.clientX, ...measure() };
    drawn = pending = Math.round(drag.width);
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-guiding');
    view.addEventListener('keydown', escape, true);
    view.addEventListener('blur', cancel);
    view.addEventListener('resize', cancel);
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    pending = clamp(drag.width + direction * (event.clientX - drag.x), drag);
    if (!frame && pending !== drawn) frame = view.requestAnimationFrame(paint);
  });
  handle.addEventListener('pointerup', event => {
    if (drag?.id === event.pointerId) finish(clamp(drag.width + direction * (event.clientX - drag.x), drag));
  });
  for (const event of ['pointercancel', 'lostpointercapture'] as const) {
    handle.addEventListener(event, e => { if (drag?.id === e.pointerId) cancel(); });
  }
  handle.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !enabled()) return;
    event.preventDefault();
    const b = measure();
    const step = (typeof control.step === 'function' ? control.step() : control.step ?? 16) * direction;
    const next = event.key === 'Home' ? b.min : event.key === 'End' ? b.max
      : b.width + (event.key === 'ArrowLeft' ? -step : step);
    const width = clamp(next, b);
    if (width === Math.round(b.width)) return;
    control.commit(width);
    report(width);
  });
  return cancel;
}

/** Ratio preferences are percentages to assistive technology. Keep pointer
 * geometry in pixels and convert only at the component boundary. */
export function bindDeferredRatio(handle: HTMLElement, parent: HTMLElement,
  read: (total: number) => { ratio: number; lo: number; hi: number },
  commit: (ratio: number) => void) {
  let total = 1, start = 0, lo = 0, hi = 1;
  const ratio = (width: number) => Math.min(hi, Math.max(lo, width / total));
  const paint = (value: number) => parent.style.setProperty('--smart-split', value * 100 + '%');
  return bindDeferredWidth(handle, {
    bounds() {
      total = Math.max(1, parent.clientWidth);
      const b = read(total);
      start = b.ratio; lo = b.lo; hi = b.hi;
      return { width: start * total, min: lo * total, max: hi * total };
    },
    step: () => total * .02,
    ariaValue: width => width * 100 / total,
    preview: width => paint(ratio(width)),
    restore: () => paint(start),
    commit: width => commit(ratio(width)),
  });
}
