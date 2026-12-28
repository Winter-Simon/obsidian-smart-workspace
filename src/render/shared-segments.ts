import { statButton } from './statistics-format';

interface Segment<T> { id: T; label: string; glyph?: string; }

/** A critically damped thumb. Retargeting keeps position and velocity. Only
 * the thumb moves during a drag, the data changes once on release. */
export function slidingSegments<T extends string>(host: HTMLElement, label: string, items: readonly Segment<T>[],
  active: T, choose: (value: T) => void) {
  const count = items.length;
  const bound = (value: number) => Math.max(0, Math.min(value, count - 1));
  const win = host.ownerDocument.defaultView!;
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
  const track = host.createDiv({ cls: 'sws-sr-switch sws-sr-tabs',
    attr: { role: 'group', 'aria-label': label, style: '--sr-count:' + Math.max(1, count) } });
  const thumb = track.createSpan({ cls: 'sws-sr-thumb', attr: { 'aria-hidden': 'true' } });
  const buttons = items.map(({id, label, glyph}) => {
    const b = statButton(track, 'sws-sr-tab', label, glyph);
    b.createSpan({ text: label });
    b.dataset.swsSegmentValue = id;
    return b;
  });
  track.hidden = !count;
  let selected = bound(items.findIndex(item => item.id === active));
  let at = selected, target = selected, velocity = 0, frame = 0, then = 0, lit = -1;
  let ignoreClick = false;
  let drag: { pointer: number; slot: number; x: number; width: number; moved: boolean } | undefined;
  function draw() {
    thumb.style.transform = 'translate3d(' + (at * 100) + '%,0,0)';
    const near = Math.round(at);
    if (near === lit) return;
    lit = near;
    buttons.forEach((button, i) => button.classList.toggle('is-near', i === near));
  }
  function step(now: number) {
    frame = 0;
    if (track.isConnected === false) { cancel(true); return; }
    // This is the analytic solution, so it stays stable across stalled
    // frames. Capping the elapsed time makes the thumb lag after a repaint.
    const dt = Math.max(0, now - then) / 1000, spring = 29;
    then = Math.max(then, now);
    const delta = at - target, decay = Math.exp(-spring * dt), c = velocity + spring * delta;
    at = bound(target + (delta + c * dt) * decay);
    velocity = (velocity - c * spring * dt) * decay;
    if (reduce.matches || (Math.abs(at - target) < .0007 && Math.abs(velocity) < .026)) {
      at = target;
      velocity = 0;
    } else frame = win.requestAnimationFrame(step);
    draw();
  }
  function travel(to: number, snap = false) {
    const next = bound(to);
    if (frame && next !== target) then = win.performance.now();
    target = next;
    if (snap || reduce.matches || (at === target && !velocity)) {
      if (frame) win.cancelAnimationFrame(frame);
      frame = velocity = 0;
      at = target;
      draw();
    } else if (!frame) {
      then = win.performance.now();
      frame = win.requestAnimationFrame(step);
    }
  }
  function commit(index: number, focus = false, notify = true) {
    if (!buttons[index]) return;
    const changed = selected !== index;
    selected = index;
    buttons.forEach((b,i) => {
      b.setAttribute('aria-pressed', String(i === index));
      b.tabIndex = i === index ? 0 : -1;
    });
    travel(index);
    if (focus) buttons[index].focus({ preventScroll: true });
    if (changed && notify) choose(items[index].id);
  }
  function cancel(snap = false) {
    drag = undefined;
    track.classList.remove('is-held');
    travel(selected, snap);
  }
  function finish(event: PointerEvent, cancelled: boolean) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const current = drag;
    const to = current.moved ? Math.round(bound(current.slot + (event.clientX - current.x) / current.width)) : current.slot;
    if (cancelled) { cancel(); return; }
    drag = undefined;
    track.classList.remove('is-held');
    ignoreClick = true;
    commit(to, true);
  }
  buttons.forEach((button, slot) => {
    button.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0 || drag) return;
      ignoreClick = false;
      drag = { pointer: e.pointerId, slot, x: e.clientX, width: Math.max(1, button.getBoundingClientRect().width), moved: false };
      track.classList.add('is-held');
      button.setPointerCapture(e.pointerId);
      travel(slot);
    };
    button.onclick = e => { if (!ignoreClick || !e.detail) commit(slot); ignoreClick = false; };
  });
  track.onpointermove = e => {
    if (e.pointerId !== drag?.pointer) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    travel(drag.slot + dx / drag.width, true);
  };
  track.onpointerup = e => finish(e, false);
  track.onpointercancel = track.onlostpointercapture = e => finish(e, true);
  track.onkeydown = e => {
    if (e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !count) return;
    if (e.key === 'Escape' && drag) { ignoreClick = true; cancel(); }
    else if (e.key === 'Home') commit(0, true);
    else if (e.key === 'End') commit(count - 1, true);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') commit((selected + count + (e.key === 'ArrowLeft' ? -1 : 1)) % count, true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  commit(selected);
  return {
    track, buttons,
    set(id: T) {
      const index = items.findIndex(item => item.id === id);
      if (index < 0) return;
      if (drag) { ignoreClick = true; cancel(true); }
      commit(index, false, false);
    },
    stop: () => cancel(true),
  };
}
