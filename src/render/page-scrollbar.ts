import { createDetachedEl } from "../ui/create-detached-el";
/**
 * The Smart WorkSpace page has one vertical scroller: ItemView.contentEl.
 * Some Windows Obsidian scrollbar styles reserve 0px when that scroller is
 * empty and 12px after it overflows. The native scrollbar is suppressed on
 * this one view; a fixed-width, drag-capable indicator sits in the reserved
 * gutter without changing the main content geometry.
 */
export function workspaceScrollThumb(
  scrollHeight: number, clientHeight: number, scrollTop: number, trackHeight: number
): { height: number; top: number; range: number; travel: number } {
  const range = Math.max(0, scrollHeight - clientHeight);
  if (range <= 1 || trackHeight <= 0) return { height: trackHeight, top: 0, range: 0, travel: 0 };
  const height = Math.min(trackHeight, Math.max(28, trackHeight * clientHeight / scrollHeight));
  const travel = Math.max(0, trackHeight - height);
  const top = travel * Math.max(0, Math.min(1, scrollTop / range));
  return { height, top, range, travel };
}

export function installWorkspacePageScrollbar(root: HTMLElement): () => void {
  const host = root.closest<HTMLElement>(".workspace-leaf-content");
  const win = root.ownerDocument.defaultView;
  if (!host || !win) return () => {};
  host.classList.add("sws-page-scroll-managed");
  const outerScrollHosts: HTMLElement[] = [];
  for (let element = host.parentElement; element && element !== root.ownerDocument.body; element = element.parentElement) {
    if (!element.matches(".workspace-leaf, .workspace-tab-container")) continue;
    element.classList.add("sws-page-scroll-ancestor-managed");
    outerScrollHosts.push(element);
  }
  const track = createDetachedEl(root.ownerDocument, "div");
  track.className = "sws-page-scroll-track";
  track.setAttribute("role", "scrollbar");
  track.setAttribute("aria-label", "工作区纵向滚动");
  track.setAttribute("aria-orientation", "vertical");
  if (root.id) track.setAttribute("aria-controls", root.id);
  track.tabIndex = 0;
  const thumb = createDetachedEl(root.ownerDocument, "div");
  thumb.className = "sws-page-scroll-thumb";
  track.appendChild(thumb);
  host.appendChild(track);

  let pending = 0;
  let disposed = false;
  let drag: { id: number; offset: number } | null = null;
  let latest = { height: 0, top: 0, range: 0, travel: 0 };
  let scrollSource: HTMLElement = root;
  let recentScrollSource: HTMLElement | null = null;
  let geometryDirty = true;
  let treeDirty = true;
  let calendar = false;
  let routeElement: HTMLElement | null = null;
  let trackHeight = 0;
  let sourceHeight = 0;
  let sourceClientHeight = 0;
  let candidateList: HTMLElement[] = [];
  let candidateSet = new Set<HTMLElement>();
  const candidates = (): HTMLElement[] => [
    root,
    ...Array.from(root.querySelectorAll<HTMLElement>(
      ".sws-workspace-body, .sws-workspace-main, .smart-workspace-content"
    )),
    host,
    ...outerScrollHosts
  ];
  const actualScroller = (): HTMLElement => {
    const scrollable = candidateList.filter((element) => {
      if (element.scrollHeight <= element.clientHeight + 1) return false;
      const overflow = win.getComputedStyle(element).overflowY;
      return overflow === "auto" || overflow === "scroll";
    });
    if (recentScrollSource && scrollable.includes(recentScrollSource)) return recentScrollSource;
    return scrollable[0] ?? root;
  };
  const setStyle = (element: HTMLElement, name: "top" | "height" | "transform", value: string) => {
    if (element.style[name] !== value) element.style[name] = value;
  };
  const update = () => {
    pending = 0;
    if (disposed || !root.isConnected) return;
    if (treeDirty) {
      treeDirty = false;
      candidateList = candidates();
      candidateSet = new Set(candidateList);
      // Content height can change without the fixed viewport resizing (images,
      // font loading, details motion). Observe the actual content too.
      resizer?.disconnect();
      candidateList.forEach((element) => resizer?.observe(element));
    }
    if (geometryDirty) {
      geometryDirty = false;
      // Complete every layout read before writing styles: no read/write/read.
      const hostRect = host.getBoundingClientRect();
      const rect = root.getBoundingClientRect();
      trackHeight = Math.max(0, rect.height);
      routeElement = root.querySelector<HTMLElement>(".smart-workspace-content");
      calendar = routeElement?.dataset.smartWorkspaceLevel === "calendar";
      scrollSource = actualScroller();
      sourceHeight = scrollSource.scrollHeight;
      sourceClientHeight = scrollSource.clientHeight;
      latest = workspaceScrollThumb(sourceHeight, sourceClientHeight, scrollSource.scrollTop, trackHeight);
      setStyle(track, "top", `${rect.top - hostRect.top}px`);
      setStyle(track, "height", `${trackHeight}px`);
      track.classList.toggle("is-calendar", calendar);
      track.classList.toggle("can-scroll", !calendar && latest.range > 0);
      setStyle(thumb, "height", `${latest.height}px`);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", String(Math.ceil(latest.range)));
    } else {
      // Normal scrolling reads only scrollTop. Cached geometry stays valid until
      // content/viewport invalidation, including theme-dependent outer scrollers.
      latest = workspaceScrollThumb(sourceHeight, sourceClientHeight, scrollSource.scrollTop, trackHeight);
    }
    // The tiny, contained thumb is updated at most once per 32ms while
    // scrolling: a CSS top write every animation frame forces paint/layout
    // on large Today panes even if all geometry reads are cached.
    setStyle(thumb, "top", `${latest.top}px`);
    const value = String(Math.round(scrollSource.scrollTop));
    if (track.getAttribute("aria-valuenow") !== value) track.setAttribute("aria-valuenow", value);
  };
  const invalidate = () => { geometryDirty = true; schedule(); };
  const schedule = (delay = 0) => {
    if (disposed || pending) return;
    // Regular content/viewport invalidation updates immediately; continuous
    // scroll events only move this cosmetic track every 32ms. Avoid rAF,
    // which is throttled in background Obsidian leaves.
    pending = win.setTimeout(update, delay);
  };
  const moveTo = (y: number) => {
    if (latest.travel <= 0) return;
    const top = track.getBoundingClientRect().top;
    const fraction = Math.max(0, Math.min(1, (y - top - (drag?.offset ?? latest.height / 2)) / latest.travel));
    scrollSource.scrollTop = fraction * latest.range;
    schedule();
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || latest.range <= 0 || track.classList.contains("is-calendar")) return;
    event.preventDefault();
    const thumbRect = thumb.getBoundingClientRect();
    const onThumb = event.target === thumb;
    drag = { id: event.pointerId, offset: onThumb ? event.clientY - thumbRect.top : latest.height / 2 };
    track.setPointerCapture(event.pointerId);
    moveTo(event.clientY);
  };
  const move = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) { end(event); return; }
    moveTo(event.clientY);
  };
  const end = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    if (track.hasPointerCapture(event.pointerId)) track.releasePointerCapture(event.pointerId);
  };
  track.addEventListener("pointerdown", down);
  track.addEventListener("pointermove", move);
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", end);
  track.addEventListener("lostpointercapture", end);
  track.addEventListener("keydown", (event) => {
    if (track.classList.contains("is-calendar") || latest.range <= 0) return;
    const increments: Record<string, number> = {
      ArrowDown: 44, ArrowUp: -44,
      PageDown: scrollSource.clientHeight, PageUp: -scrollSource.clientHeight,
      Home: -Infinity, End: Infinity
    };
    if (!(event.key in increments)) return;
    event.preventDefault();
    const value = increments[event.key];
    scrollSource.scrollTop = value === Infinity ? latest.range : value === -Infinity ? 0 : scrollSource.scrollTop + value;
    schedule();
  });
  const onScroll = (event: Event) => {
    const element = event.target as HTMLElement;
    // Ignore Calendar's internal date scroller and nested Todo editors.
    if (!candidateSet.has(element) || calendar) return;
    if (scrollSource !== element) geometryDirty = true;
    recentScrollSource = element;
    schedule(geometryDirty || drag ? 0 : 32);
  };
  const scrollListenerHost = outerScrollHosts.at(-1) ?? host;
  scrollListenerHost.addEventListener("scroll", onScroll, { passive: true, capture: true });
  win.addEventListener("resize", invalidate);
  // Observe content replacements and Todo disclosures. Updates are coalesced
  // to one animation frame and never re-render the workspace.
  const observer = new win.MutationObserver((records) => {
    // The track is hidden in Calendar. Its virtual week rows may change every
    // scroll frame; only a shell/route mutation can make this track relevant.
    if (calendar && routeElement?.isConnected && records.every(({ target }) => !target.contains(routeElement))) return;
    if (records.some((record) => record.type === "childList" || record.attributeName === "data-smart-workspace-level")) treeDirty = true;
    invalidate();
  });
  observer.observe(root, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["data-smart-workspace-level", "hidden", "class", "open"] });
  const resizer = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(invalidate) : null;
  update();
  return () => {
    disposed = true;
    if (pending) win.clearTimeout(pending);
    observer.disconnect();
    resizer?.disconnect();
    scrollListenerHost.removeEventListener("scroll", onScroll, true);
    win.removeEventListener("resize", invalidate);
    host.classList.remove("sws-page-scroll-managed");
    for (const outer of outerScrollHosts) outer.classList.remove("sws-page-scroll-ancestor-managed");
    track.remove();
  };
}
