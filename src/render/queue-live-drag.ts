export const QUEUE_DRAG_THRESHOLD_PX = 5;
export const QUEUE_SIBLING_MOTION_MS = 180;
export const QUEUE_DRAG_CLICK_GUARD_MS = 250;

/** Only suppress the browser's immediate pointer click after a real drag. */
export function shouldSuppressQueueDragClick(clickAt: number, pointerUpAt: number, clickDetail: number): boolean {
  return clickDetail > 0 && clickAt >= pointerUpAt && clickAt - pointerUpAt <= QUEUE_DRAG_CLICK_GUARD_MS;
}

const QUEUE_DRAG_EXCLUSION_SELECTOR = [
  "input",
  "button",
  "select",
  "textarea",
  "a",
  "summary",
  "details",
  "[contenteditable]:not([contenteditable=\"false\"])",
  "[role=\"button\"]",
  "[role=\"link\"]",
  "[data-sws-no-drag]",
  ".smart-workspace-quantity-controls",
  ".smart-homepage-todo-actions",
  ".smart-homepage-todo-detail",
  ".smart-homepage-todo-extra",
  ".smart-homepage-subtodo",
  ".sws-project-execution-stack"
  ,".sws-calendar-drag-handle"
].join(",");

export interface QueueLiveDragEntry<T> {
  key: string;
  item: T;
}

export interface QueueDropPlan<T> {
  target: T;
  placement: "before" | "after";
}

export interface QueueLiveDragOptions<T> {
  entries: QueueLiveDragEntry<T>[];
  readonly?: boolean;
  /** A grouped list accepts drops only inside its own group. */
  requireDropInsideList?: boolean;
  onCommit: (moving: T, target: T, placement: "before" | "after") => Promise<boolean>;
  onError?: (error: unknown) => void;
  /** Reposition in the existing DOM immediately; rollback on rejected Owner write. */
  optimisticDrop?: boolean;
  /** Today only: update actual row order as the pointer crosses slots, drop only persists. */
  liveDomReorder?: boolean;
  /** Repaint position-only affordances after a live DOM move or restore. */
  onLiveOrderChange?: () => void;
  /** Optional transient visual adaptation before measuring row geometry. */
  onDragStart?: (moving: T) => void;
  /** Restore the adapted surface on drop, escape, cancellation or teardown. */
  onDragEnd?: () => void;
  rowSelector?: string;
  keyAttribute?: string;
  /** Null disables a dedicated handle for a queue with a draggable card. */
  handleSelector?: string | null;
  /** Optional clickable task-body surface that also starts a drag after the movement threshold. */
  dragActivationSelector?: string;
  /** Allow the row surface itself to initiate dragging (still excluding interactive controls). */
  wholeRow?: boolean;
  /** Restrict each drag to one logical sibling group even when rows share a flat DOM list. */
  groupKey?: (item: T) => string;
}

const motionProperties = ["transform", "transition", "will-change", "position", "z-index"] as const;
type InlineMotionSnapshot = { name: typeof motionProperties[number]; value: string; priority: string }[];

interface QueueRow<T> extends QueueLiveDragEntry<T> {
  element: HTMLElement;
  top: number;
  height: number;
}

let cancelActiveQueueDrag: (() => void) | null = null;
// Async confirmation may finish after a newer gesture has already begun.
// Only the newest gesture may visually roll back this list on failure.
const queueGestureEpoch = new WeakMap<HTMLElement, number>();

export function queueDragDistanceExceeded(startX: number, startY: number, currentX: number, currentY: number, threshold = QUEUE_DRAG_THRESHOLD_PX): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= threshold;
}

/** Returns the final index among all rows after removing and reinserting sourceIndex. */
export function queueInsertionIndex(draggedCenterY: number, rowMidpoints: readonly number[], sourceIndex: number): number {
  if (sourceIndex < 0 || sourceIndex >= rowMidpoints.length) return sourceIndex;
  // Cross the boundary between two adjacent centers instead of requiring
  // the dragged center to reach the NEXT row's center (a full row of travel).
  let index = sourceIndex;
  while (index > 0 && draggedCenterY < (rowMidpoints[index - 1] + rowMidpoints[index]) / 2) index--;
  while (index < rowMidpoints.length - 1 && draggedCenterY > (rowMidpoints[index] + rowMidpoints[index + 1]) / 2) index++;
  return index;
}

/** Each affected sibling moves by exactly the dragged row's real rendered height. */
export function queueSiblingTranslations(rowCount: number, sourceIndex: number, targetIndex: number, draggedHeight: number): number[] {
  return Array.from({ length: rowCount }, (_, index) => {
    if (sourceIndex < targetIndex && index > sourceIndex && index <= targetIndex) return -draggedHeight;
    if (targetIndex < sourceIndex && index >= targetIndex && index < sourceIndex) return draggedHeight;
    return 0;
  });
}

export function queueDropPlan<T>(items: readonly T[], sourceIndex: number, targetIndex: number): QueueDropPlan<T> | null {
  if (sourceIndex === targetIndex || sourceIndex < 0 || sourceIndex >= items.length || targetIndex < 0 || targetIndex >= items.length) return null;
  const remaining = items.filter((_, index) => index !== sourceIndex);
  if (targetIndex >= remaining.length) return { target: remaining[remaining.length - 1], placement: "after" };
  return { target: remaining[targetIndex], placement: "before" };
}

export function queueAutoScrollVelocity(pointerY: number, viewportTop: number, viewportBottom: number, edgeSize = 56, maxVelocity = 18): number {
  if (viewportBottom <= viewportTop || edgeSize <= 0 || maxVelocity <= 0) return 0;
  if (pointerY < viewportTop + edgeSize) {
    return -maxVelocity * Math.min(1, Math.max(0, (viewportTop + edgeSize - pointerY) / edgeSize));
  }
  if (pointerY > viewportBottom - edgeSize) {
    return maxVelocity * Math.min(1, Math.max(0, (pointerY - (viewportBottom - edgeSize)) / edgeSize));
  }
  return 0;
}

export function isQueueDragExcludedTarget(target: EventTarget | null, row: HTMLElement): boolean {
  const elementType = row.ownerDocument.defaultView?.Element;
  if (!elementType || !(target instanceof elementType)) return true;
  const element = target.closest(QUEUE_DRAG_EXCLUSION_SELECTOR);
  return Boolean(element && element !== row && row.contains(element));
}
/** A click on the title stays a click until movement exceeds the drag threshold.
 * Checkboxes, star/focus actions, and other controls cannot start a row drag.
 * Touch remains handle-only to preserve page scrolling.
 */
export function canStartQueueCardDrag(
  pointerType: string, onHandle: boolean, onBody: boolean, excluded: boolean, wholeRow: boolean
): boolean {
  if (onHandle) return true;
  // Mouse/pen can drag from the full-height task body. Touch stays handle-only
  // so a vertical gesture over the card continues to scroll the task list.
  if (onBody) return isFinePointer(pointerType);
  if (!isFinePointer(pointerType)) return false;
  return wholeRow && !excluded;
}


function isFinePointer(pointerType: string): boolean {
  return pointerType !== "touch";
}

function prefersReducedMotion(ownerWindow: Window): boolean {
  return typeof ownerWindow.matchMedia === "function" && ownerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function scrollContainerFor(element: HTMLElement): HTMLElement {
  let current = element.parentElement;
  while (current) {
    const style = current.ownerDocument.defaultView?.getComputedStyle(current);
    if (style && /(auto|scroll)/.test(style.overflowY) && current.scrollHeight > current.clientHeight) return current;
    current = current.parentElement;
  }
  return (element.ownerDocument.scrollingElement as HTMLElement | null) ?? element.ownerDocument.documentElement;
}

function scrollViewport(container: HTMLElement, ownerWindow: Window): { top: number; bottom: number } {
  if (container === container.ownerDocument.documentElement || container === container.ownerDocument.body || container === container.ownerDocument.scrollingElement) {
    return { top: 0, bottom: ownerWindow.innerHeight };
  }
  const rect = container.getBoundingClientRect();
  return { top: Math.max(0, rect.top), bottom: Math.min(ownerWindow.innerHeight, rect.bottom) };
}

function restoreInlineMotion(element: HTMLElement, snapshot: InlineMotionSnapshot): void {
  for (const { name, value, priority } of snapshot) {
    if (value) element.style.setProperty(name, value, priority);
    else element.style.removeProperty(name);
  }
}

/**
 * Delegated Pointer Events sortable. Legacy views retain transform preview;
 * Today may opt into DOM-first reorder and persist only on release.
 */
export function attachQueueLiveDrag<T>(list: HTMLElement, options: QueueLiveDragOptions<T>): () => void {
  if (options.readonly || options.entries.length < 2) return () => undefined;
  const entryByKey = new Map(options.entries.map((entry) => [entry.key, entry]));
  const rowSelector = options.rowSelector ?? ".smart-homepage-todo";
  const keyAttribute = options.keyAttribute ?? "data-sws-todo-key";
  const { handleSelector = ".sws-queue-drag-handle" } = options;
  let disposed = false;
  let cancelLocalSession: (() => void) | null = null;

  const onPointerDown = (event: PointerEvent) => {
    if (disposed || event.button !== 0 || event.isPrimary === false) return;
    const target = event.targetNode?.instanceOf(Element) ? event.targetNode : null;
    const candidateRow = target?.closest<HTMLElement>(rowSelector);
    if (!candidateRow || candidateRow.parentElement !== list) return;
    const row: HTMLElement = candidateRow;
    const handle = handleSelector && target?.closest(handleSelector);
    const taskSurface = options.dragActivationSelector ? target?.closest(options.dragActivationSelector) : null;
    const bodyCanDrag = isFinePointer(event.pointerType) && Boolean(taskSurface && row.contains(taskSurface));
    const excluded = isQueueDragExcludedTarget(event.targetNode, row);
    if (!canStartQueueCardDrag(event.pointerType, Boolean(handle), bodyCanDrag, excluded, Boolean(options.wholeRow))) return;
    const key = row.getAttribute(keyAttribute) ?? "";
    const candidateEntry = entryByKey.get(key);
    if (!candidateEntry) return;
    // An expanded card contains a second queue. Its grip belongs to the
    // innermost queue that accepted the pointer, even if the root is draggable.
    event.stopPropagation();
    const movingEntry: QueueLiveDragEntry<T> = candidateEntry;
    const epoch = (queueGestureEpoch.get(list) ?? 0) + 1;
    queueGestureEpoch.set(list, epoch);

    cancelActiveQueueDrag?.();
    if (cancelActiveQueueDrag) return;
    const ownerDocument = list.ownerDocument;
    const defaultView = ownerDocument.defaultView;
    if (!defaultView) return;
    const ownerWindow: Window = defaultView;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let pointerX = startX;
    let pointerY = startY;
    let dragging = false;
    let finishing = false;
    let targetIndex = -1;
    let animationFrame = 0;
    let visualFrame = 0;
    let disconnectObserver: MutationObserver | null = null;
    let rows: QueueRow<T>[] = [];
    let sourceIndex = -1;
    let draggedCenterOffset = 0;
    let scrollContainer: HTMLElement | null = null;
    let startScrollTop = 0;
    let originalNext: ChildNode | null = null;
    const snapshots = new Map<HTMLElement, InlineMotionSnapshot>();
    const reduced = prefersReducedMotion(ownerWindow);

    const currentScrollDelta = () => (scrollContainer?.scrollTop ?? startScrollTop) - startScrollTop;
    const rowMidpoints = () => {
      const scrollDelta = currentScrollDelta();
      return rows.map((item) => item.top - scrollDelta + item.height / 2);
    };
    const draggedHeight = () => rows[sourceIndex]?.height ?? row.getBoundingClientRect().height;
    const draggedTargetTransform = (index: number) => {
      if (index === sourceIndex) return 0;
      if (index < sourceIndex) return rows[index].top - rows[sourceIndex].top;
      return rows[index].top + rows[index].height - draggedHeight() - rows[sourceIndex].top;
    };

    const applyInsertion = (nextIndex: number) => {
      if (!dragging || nextIndex === targetIndex) return;
      targetIndex = nextIndex;
      if (options.liveDomReorder) {
        const plan = queueDropPlan(rows.map(item => item.item), sourceIndex, targetIndex);
        const target = plan ? rows.find(item => item.item === plan.target)?.element : null;
        if (plan && !target) return;
        const positions = new Map(rows.map(item => [item.element, item.element.getBoundingClientRect().top]));
        row.style.removeProperty("transform");
        row.classList.add("sws-queue-measuring");
        if (target) list.insertBefore(row, plan!.placement === "before" ? target : target.nextSibling);
        else list.insertBefore(row, originalNext?.parentNode === list ? originalNext : null);
        options.onLiveOrderChange?.();
        // Dragged row remains attached to the cursor even while its DOM slot moves.
        const newTop = row.getBoundingClientRect().top;
        row.classList.remove("sws-queue-measuring");
        row.style.transform = `translate3d(0, ${rows[sourceIndex].top - newTop + pointerY - startY + currentScrollDelta()}px, 0)`;
        if (!reduced) for (const item of rows) {
          if (item.element === row || !item.element.isConnected || typeof item.element.animate !== "function") continue;
          const offset = (positions.get(item.element) ?? 0) - item.element.getBoundingClientRect().top;
          if (Math.abs(offset) > 2) {
            item.element.getAnimations().forEach(animation => animation.cancel());
            item.element.animate([{ transform: `translate3d(0, ${offset}px, 0)` }, { transform: "none" }],
              { duration: 120, easing: "cubic-bezier(.2,.8,.2,1)" });
          }
        }
      } else {
        const translations = queueSiblingTranslations(rows.length, sourceIndex, targetIndex, draggedHeight());
        rows.forEach((item, index) => {
          if (index === sourceIndex) return;
          item.element.style.transform = translations[index] ? `translate3d(0, ${translations[index]}px, 0)` : "translate3d(0, 0, 0)";
          item.element.classList.toggle("is-live-displaced", translations[index] !== 0);
        });
      }
      list.dataset.swsQueueInsertion = String(targetIndex);
    };

    const canDropHere = () => {
      if (!options.requireDropInsideList) return true;
      const bounds = list.getBoundingClientRect();
      return pointerX >= bounds.left && pointerX <= bounds.right && pointerY >= bounds.top && pointerY <= bounds.bottom;
    };
    const updateVisual = () => {
      if (!dragging) return;
      if (!list.isConnected || !row.isConnected) {
        cancelSession(false);
        return;
      }
      const centerY = pointerY + draggedCenterOffset;
      applyInsertion(canDropHere() ? queueInsertionIndex(centerY, rowMidpoints(), sourceIndex) : sourceIndex);
      if (options.liveDomReorder) {
        // Use a layout coordinate, not the currently transformed visual top.
        row.style.removeProperty("transform");
        row.classList.add("sws-queue-measuring");
        const layoutTop = row.getBoundingClientRect().top;
        row.classList.remove("sws-queue-measuring");
        row.style.transform = `translate3d(0, ${rows[sourceIndex].top - layoutTop + pointerY - startY + currentScrollDelta()}px, 0)`;
      } else {
        row.style.transform = `translate3d(0, ${pointerY - startY + currentScrollDelta()}px, 0)`;
      }
    };

    const scheduleVisual = () => {
      if (visualFrame) return;
      visualFrame = ownerWindow.requestAnimationFrame(() => {
        visualFrame = 0;
        updateVisual();
      });
    };

    const overflowOwners: Element[] = [];
    for (let owner = list.parentElement; owner; owner = owner.parentElement) {
      if (owner.matches('.sws-p3-child-list,.sws-p3-inspector-children,.sws-p3-completed')) overflowOwners.push(owner);
    }
    const finishRestore = (animate: boolean, onRestored?: () => void) => {
      if (!dragging) return;
      const duration = !options.liveDomReorder && animate && !reduced ? QUEUE_SIBLING_MOTION_MS : 0;
      rows.forEach((item) => {
        item.element.style.transition = duration ? `transform ${duration}ms cubic-bezier(0.2, 0.8, 0.2, 1)` : "none";
        item.element.classList.remove("sws-queue-measuring");
        item.element.style.removeProperty("transform");
        item.element.classList.add("sws-motion-at-rest");
        item.element.classList.remove("is-live-displaced");
      });
      const cleanup = () => {
        rows.forEach((item) => {
          const snapshot = snapshots.get(item.element);
          if (snapshot) restoreInlineMotion(item.element, snapshot);
          item.element.classList.remove("is-queue-dragging", "sws-queue-motion", "sws-motion-at-rest", "sws-motion-instant");
          item.element.removeAttribute("aria-grabbed");
        });
        for (const owner of overflowOwners) owner.classList.remove("sws-drag-within");
        list.classList.remove("is-queue-live-dragging");
        delete list.dataset.swsQueueInsertion;
        onRestored?.();
      };
      // A zero-duration drop must end *synchronously* on pointerup. Leaving
      // the gesture's global lock until a timer or filesystem receipt blocks
      // the next drag even though the pointer has already been released.
      if (duration === 0) cleanup();
      else ownerWindow.setTimeout(cleanup, duration);
    };

    const teardownListeners = () => {
      ownerDocument.removeEventListener("pointermove", onPointerMove);
      ownerDocument.removeEventListener("pointerup", onPointerUp);
      ownerDocument.removeEventListener("pointercancel", onPointerCancel);
      ownerDocument.removeEventListener("keydown", onKeyDown, true);
      ownerWindow.removeEventListener("blur", onWindowBlur);
      scrollContainer?.removeEventListener("scroll", onScroll);
      disconnectObserver?.disconnect();
      if (animationFrame) ownerWindow.cancelAnimationFrame(animationFrame);
      if (visualFrame) { ownerWindow.cancelAnimationFrame(visualFrame); visualFrame = 0; }
      try { if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId); } catch { /* The row may already be detached. */ }
    };

    const releaseGlobalSession = () => {
      cancelLocalSession = null;
      if (cancelActiveQueueDrag === cancelSession) cancelActiveQueueDrag = null;
      options.onDragEnd?.();
    };

    function cancelSession(animate = true): void {
      if (finishing) return;
      finishing = true;
      teardownListeners();
      if (dragging) {
        if (options.liveDomReorder && list.isConnected) {
          list.insertBefore(row, originalNext?.parentNode === list ? originalNext : null);
          options.onLiveOrderChange?.();
        }
        finishRestore(animate && list.isConnected, releaseGlobalSession);
      } else releaseGlobalSession();
    }

    const beginDragging = () => {
      // Collapsing visible subtasks before the row geometry snapshot prevents
      // a tall parent card from drifting during a drag; membership is unchanged.
      options.onDragStart?.(movingEntry.item);
      const movingGroupKey = options.groupKey?.(movingEntry.item);
      rows = Array.from(list.children)
        .filter((child): child is HTMLElement => child.instanceOf(HTMLElement) && child.matches(rowSelector) && !child.hidden)
        .map((element) => {
          const entry = entryByKey.get(element.getAttribute(keyAttribute) ?? "");
          if (!entry || (options.groupKey && options.groupKey(entry.item) !== movingGroupKey)) return null;
          const rect = element.getBoundingClientRect();
          return { ...entry, element, top: rect.top, height: rect.height };
        })
        .filter((item): item is QueueRow<T> => item !== null);
      sourceIndex = rows.findIndex((item) => item.element === row);
      if (sourceIndex < 0 || rows.length < 2) return;
      dragging = true;
      targetIndex = sourceIndex;
      originalNext = row.nextSibling;
      scrollContainer = scrollContainerFor(list);
      startScrollTop = scrollContainer.scrollTop;
      const draggedRect = row.getBoundingClientRect();
      draggedCenterOffset = draggedRect.top + draggedRect.height / 2 - startY;
      rows.forEach((item) => {
        const style = item.element.style;
        snapshots.set(item.element, motionProperties.map(name => ({
          name, value: style.getPropertyValue(name), priority: style.getPropertyPriority(name),
        })));
        style.removeProperty("will-change");
        if (item.element === row) {
          style.removeProperty("position");
          style.removeProperty("z-index");
        }
        item.element.classList.add("sws-queue-motion");
        item.element.style.transition = reduced || options.liveDomReorder || item.element === row
          ? "none" : `transform ${QUEUE_SIBLING_MOTION_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      });
      for (const owner of overflowOwners) owner.classList.add("sws-drag-within");
      list.classList.add("is-queue-live-dragging");
      row.classList.add("is-queue-dragging");
      row.setAttribute("aria-grabbed", "true");
      ownerDocument.getSelection()?.removeAllRanges();
      try { row.setPointerCapture(pointerId); } catch { /* Document listeners remain the fallback. */ }
      scrollContainer.addEventListener("scroll", onScroll, { passive: true });
      animationFrame = ownerWindow.requestAnimationFrame(autoScrollFrame);
      updateVisual();
    };

    function autoScrollFrame(): void {
      if (!dragging || finishing || !scrollContainer) return;
      const viewport = scrollViewport(scrollContainer, ownerWindow);
      const velocity = queueAutoScrollVelocity(pointerY, viewport.top, viewport.bottom);
      if (velocity) {
        const previous = scrollContainer.scrollTop;
        scrollContainer.scrollTop += velocity;
        if (scrollContainer.scrollTop !== previous) updateVisual();
      }
      animationFrame = ownerWindow.requestAnimationFrame(autoScrollFrame);
    }

    function onScroll(): void {
      scheduleVisual();
    }

    function onPointerMove(moveEvent: PointerEvent): void {
      if (moveEvent.pointerId !== pointerId || finishing) return;
      pointerX = moveEvent.clientX;
      pointerY = moveEvent.clientY;
      if (!dragging && queueDragDistanceExceeded(startX, startY, pointerX, pointerY)) beginDragging();
      if (!dragging) return;
      moveEvent.preventDefault();
      scheduleVisual();
    }

    async function commitDrop(): Promise<void> {
      const plan = queueDropPlan(rows.map((item) => item.item), sourceIndex, targetIndex);
      if (!plan || !canDropHere()) {
        finishRestore(true, releaseGlobalSession);
        return;
      }
      const persistPlan = () => options.onCommit(movingEntry.item, plan.target, plan.placement);
      if (options.liveDomReorder && list.isConnected) {
        // DOM is already in final order: release the pointer/visual session
        // now, not after the asynchronous authority confirmation. The
        // Presenter serializes subsequent reorder commands by DateOrder scope.
        finishRestore(false, releaseGlobalSession);
        const rollbackIfLatest = () => {
          // Preserve the old fail-closed behavior without overriding a newer
          // drag while the previous write/authority receipt was in flight.
          if (queueGestureEpoch.get(list) === epoch && list.isConnected && row.isConnected) {
            list.insertBefore(row, originalNext?.parentNode === list ? originalNext : null);
            options.onLiveOrderChange?.();
          }
        };
        try {
          const committed = await persistPlan();
          if (!committed) { rollbackIfLatest(); options.onError?.(new Error("Queue reorder was not committed")); }
        } catch (error) {
          rollbackIfLatest();
          options.onError?.(error);
        }
        return;
      }
      if (options.optimisticDrop && list.isConnected) {
        const target = rows.find(item => item.item === plan.target)?.element;
        if (target) {
          const originalNext = row.nextSibling;
          // Only this sibling group moves. There is no store write until onCommit.
          rows.forEach(item => {
            item.element.style.removeProperty("transition");
            item.element.style.removeProperty("transform");
            item.element.classList.add("sws-motion-instant", "sws-queue-measuring");
          });
          const first = new Map(rows.map(item => [item.element, item.element.getBoundingClientRect().top]));
          list.insertBefore(row, plan.placement === "before" ? target : target.nextSibling);
          const animateMove = () => {
            if (reduced) return;
            rows.forEach(item => {
              if (!item.element.isConnected || typeof item.element.animate !== "function") return;
              const offset = (first.get(item.element) ?? 0) - item.element.getBoundingClientRect().top;
              if (Math.abs(offset) > 2) item.element.animate([
                { transform: `translate3d(0, ${offset}px, 0)` },
                { transform: "translate3d(0, 0, 0)" }
              ], { duration: QUEUE_SIBLING_MOTION_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
            });
          };
          animateMove();
          finishRestore(false);
          const rollback = () => {
            if (!row.isConnected || !list.isConnected) return;
            const positions = new Map(rows.map(item => [item.element, item.element.getBoundingClientRect().top]));
            list.insertBefore(row, originalNext && originalNext.parentNode === list ? originalNext : null);
            if (reduced) return;
            rows.forEach(item => {
              if (!item.element.isConnected || typeof item.element.animate !== "function") return;
              const offset = (positions.get(item.element) ?? 0) - item.element.getBoundingClientRect().top;
              if (Math.abs(offset) > 2) item.element.animate([
                { transform: `translate3d(0, ${offset}px, 0)` },
                { transform: "translate3d(0, 0, 0)" }
              ], { duration: QUEUE_SIBLING_MOTION_MS, easing: "ease-out" });
            });
          };
          try {
            const committed = await persistPlan();
            if (!committed) rollback();
          } catch (error) {
            rollback();
            options.onError?.(error);
          } finally { releaseGlobalSession(); }
          return;
        }
      }
      const scrollDelta = currentScrollDelta();
      row.style.transition = reduced ? "none" : `transform ${QUEUE_SIBLING_MOTION_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      row.style.transform = `translate3d(0, ${draggedTargetTransform(targetIndex) + scrollDelta}px, 0)`;
      try {
        const committed = await persistPlan();
        if (!committed && list.isConnected) finishRestore(true, releaseGlobalSession);
        else if (list.isConnected) finishRestore(false, releaseGlobalSession);
        else releaseGlobalSession();
      } catch (error) {
        if (list.isConnected) finishRestore(true, releaseGlobalSession);
        else releaseGlobalSession();
        options.onError?.(error);
      }
    }

    function onPointerUp(upEvent: PointerEvent): void {
      if (upEvent.pointerId !== pointerId || finishing) return;
      finishing = true;
      teardownListeners();
      if (!dragging) {
        releaseGlobalSession();
        return;
      }
      upEvent.preventDefault();
      pointerY = upEvent.clientY;
      // Use the last pointer coordinate even if a paint was queued this frame.
      if (dragging) updateVisual();
      // Suppress only the synthetic click belonging to this drag gesture.
      // A new pointerdown proves the next click is an intentional interaction,
      // so it must clear the guard even if Chromium emitted no synthetic click.
      const pointerUpAt = ownerWindow.performance.now();
      let clickGuardTimer = 0;
      function cleanupPostDragClickGuard(): void {
        row.removeEventListener("click", suppressPostDragClick, true);
        row.removeEventListener("pointerdown", clearPostDragClickGuard, true);
        ownerWindow.clearTimeout(clickGuardTimer);
      }
      function clearPostDragClickGuard(): void {
        cleanupPostDragClickGuard();
      }
      function suppressPostDragClick(clickEvent: MouseEvent): void {
        if (!shouldSuppressQueueDragClick(ownerWindow.performance.now(), pointerUpAt, clickEvent.detail)) {
          cleanupPostDragClickGuard();
          return;
        }
        clickEvent.preventDefault();
        clickEvent.stopPropagation();
        clickEvent.stopImmediatePropagation();
        cleanupPostDragClickGuard();
      }
      row.addEventListener("click", suppressPostDragClick, true);
      row.addEventListener("pointerdown", clearPostDragClickGuard, true);
      clickGuardTimer = ownerWindow.setTimeout(cleanupPostDragClickGuard, QUEUE_DRAG_CLICK_GUARD_MS);
      void commitDrop();
    }

    function onPointerCancel(cancelEvent: PointerEvent): void {
      if (cancelEvent.pointerId === pointerId) cancelSession(true);
    }

    function onKeyDown(keyEvent: KeyboardEvent): void {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancelSession(true);
    }

    function onWindowBlur(): void {
      cancelSession(true);
    }

    cancelLocalSession = cancelSession;
    cancelActiveQueueDrag = cancelSession;
    ownerDocument.addEventListener("pointermove", onPointerMove, { passive: false });
    ownerDocument.addEventListener("pointerup", onPointerUp);
    ownerDocument.addEventListener("pointercancel", onPointerCancel);
    ownerDocument.addEventListener("keydown", onKeyDown, true);
    ownerWindow.addEventListener("blur", onWindowBlur);
    disconnectObserver = new MutationObserver(() => {
      if (!list.isConnected) cancelSession(false);
    });
    disconnectObserver.observe(ownerDocument.body, { childList: true, subtree: true });
  };

  list.addEventListener("pointerdown", onPointerDown);
  return () => {
    disposed = true;
    cancelLocalSession?.();
    list.removeEventListener("pointerdown", onPointerDown);
  };
}
