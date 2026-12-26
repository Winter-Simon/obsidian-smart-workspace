export const minInspectorWidth = 300;
export const maxInspectorWidth = 530;
const inspectorRailWidth = 24;
const compactListWidth = 300;
const regularListWidth = 404; // 356px of card space plus two 24px gutters.
const minSplitWidth = compactListWidth + inspectorRailWidth + minInspectorWidth;
const calendarInspectorBreakpoint = 820;

export function todoInspectorLayout(width: number, calendar: boolean) {
  if (calendar) {
    // The overlay still needs room for its handle. Start the next drag at
    // the visible boundary even when a wider saved preference is clamped.
    const available = Math.floor(width - inspectorRailWidth);
    return { narrow: width < calendarInspectorBreakpoint,
      maxWidth: Math.max(minInspectorWidth, Math.min(maxInspectorWidth, available)) };
  }
  if (width < minSplitWidth) return { narrow: true, maxWidth: maxInspectorWidth };

  // Recover the full list before letting a saved wide inspector grow again.
  const room = Math.floor(width - regularListWidth - inspectorRailWidth);
  return { narrow: false, maxWidth: Math.max(minInspectorWidth, Math.min(maxInspectorWidth, room)) };
}

/** Keep all seven columns aligned with the divider between real layout
 * passes. Bound the temporary scale to 2% and restore native text rendering
 * on a pause, release, cancellation or route change. */
export function calendarResizePreview(layout: HTMLElement) {
  const view = layout.ownerDocument.defaultView!;
  let preview: { content: HTMLElement; total: number; width: number } | undefined;
  let idle = 0;
  const clear = () => {
    if (!preview) return;
    view.clearTimeout(idle);
    const { style } = preview.content;
    style.removeProperty('width');
    style.removeProperty('scale');
    preview.content.classList.remove('is-calendar-resizing');
    preview = undefined;
  };
  function resize(start: number, next: number) {
    if (!preview) {
      const content = layout.querySelector<HTMLElement>(':scope > .sws-calendar-workspace > .sws-calendar-content');
      const width = content?.getBoundingClientRect().width;
      if (!content || !width) return;
      preview = { content, total: width + start, width };
      content.classList.add('is-calendar-resizing');
      content.style.width = width + 'px';
    }
    const width = preview.total - next;
    if (Math.abs(width - preview.width) > preview.width * .02) {
      preview.width = width;
      preview.content.style.width = width + 'px';
    }
    preview.content.style.scale = (width / preview.width) + ' 1';
    view.clearTimeout(idle);
    idle = view.setTimeout(clear, 90);
  }
  return { resize, clear };
}

/** On wide lists both end states have the same line breaks and gutters.
 * Keep the list at full width while sliding the Inspector. Reveal its edge
 * and move just the trailing controls, without reflowing every card per frame.
 * Narrow lists and the calendar need their real grid width throughout. */
export function taskInspectorMotion(layout: HTMLElement, main: HTMLElement, rail: HTMLElement, pane: HTMLElement) {
  const win = layout.ownerDocument.defaultView!;
  let running: Animation[] = [];
  let fallback: number | undefined;
  let from = 0;
  let to = 0;
  const stop = () => {
    if (!running.length) return;
    win.clearTimeout(fallback);
    running[0].onfinish = null;
    for (const animation of running) animation.cancel();
    running = [];
    layout.classList.remove('is-sliding-tasks');
  };
  function toggle(open: boolean, width: number, available: number) {
    const shift = width + inspectorRailWidth;
    if (available - shift <= 520 + 48 || !layout.isConnected ||
        layout.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      stop();
      return;
    }
    // Restart at the actual visible edge, including a second click before
    // the first paint. Reversing a pending animation can seek to its end.
    const progress = running[0]?.effect?.getComputedTiming().progress;
    from = running.length ? from + (to - from) * (progress ?? 0) : open ? 0 : 1;
    to = open ? 1 : 0;
    stop();
    const timing: KeyframeAnimationOptions = {
      duration: Math.max(1, Math.round(190 * Math.sqrt(Math.abs(to - from)))),
      easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both',
    };
    const play = (target: HTMLElement, frames: PropertyIndexedKeyframes) => {
      running.push(target.animate(frames, timing));
    };
    layout.classList.add('is-sliding-tasks');
    const widths = [from * shift, to * shift];
    const edge = { translate: widths.map(w => (shift - w) + 'px') };
    play(pane, edge);
    play(rail, edge);
    play(main, { clipPath: widths.map(w => 'inset(0 ' + (w + 24) + 'px 0 0)') });
    const active = '.sws-r1-today-card:is(.is-selected,:focus-within,:hover,.has-card-progress)';
    const actions = main.querySelectorAll<HTMLElement>('.sws-r1-today-add-submit,' + active +
      ' > :is(.sws-r1-card-actions,.sws-p3-inline-quantity:not([hidden]),.sws-r1-card-subcount)');
    const titles = main.querySelectorAll<HTMLElement>('.sws-r1-today-quick-add input,' + active + ' > .sws-r1-card-body');
    for (const action of Array.from(actions)) play(action, { translate: widths.map(w => -w + 'px') });
    for (const title of Array.from(titles)) play(title, { clipPath: widths.map(w => 'inset(-5px ' + w + 'px -5px -5px)') });
    const highlights = main.querySelectorAll<HTMLElement>('.sws-r1-today-quick-add,.sws-r1-today-card:is(.is-selected,:focus-within,:hover)');
    for (const item of Array.from(highlights)) play(item, { clipPath: widths.map(w => 'inset(-3px ' + w + 'px -3px -3px round 9px)') });
    running[0].onfinish = stop;
    // A backgrounded renderer may not deliver the finish event on time.
    fallback = win.setTimeout(stop, 210);
  }
  return { toggle, stop };
}
