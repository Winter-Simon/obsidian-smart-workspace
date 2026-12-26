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
