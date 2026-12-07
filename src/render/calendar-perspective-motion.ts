export interface CalendarPerspectiveMotion {
  play(): void;
  cancel(): void;
}

/** Only explicit perspective changes slide. Native week scrolling stays untouched. */
export function captureCalendarPerspectiveMotion(stage: HTMLElement, direction: 1 | -1): CalendarPerspectiveMotion | undefined {
  const ownerWindow = stage.ownerDocument.defaultView;
  if (!ownerWindow || !stage.isConnected || ownerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof stage.animate !== "function") return;
  const viewport = stage.querySelector<HTMLElement>(".sws-calendar-week-scroll");
  const content = stage.parentElement;
  if (!viewport || !content) return;
  const rect = viewport.getBoundingClientRect();
  const contentRect = content.getBoundingClientRect();
  if (!rect.height || !rect.width) return;
  const snapshot = viewport.cloneNode(true) as HTMLElement;
  snapshot.className = "sws-calendar-week-scroll sws-calendar-perspective-snapshot";
  snapshot.setAttribute("aria-hidden", "true");
  snapshot.setAttribute("inert", "");
  snapshot.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"));
  snapshot.style.top = `${rect.top - contentRect.top}px`;
  snapshot.style.left = `${rect.left - contentRect.left}px`;
  snapshot.style.width = `${rect.width}px`;
  snapshot.style.height = `${rect.height}px`;
  snapshot.scrollTop = viewport.scrollTop;
  content.style.setProperty("--sws-calendar-perspective-height", `${rect.height}px`);
  content.classList.add("is-calendar-perspective-moving");
  content.append(snapshot);
  let frame = 0;
  let cancelled = false;
  const animations: Animation[] = [];
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (frame) ownerWindow.cancelAnimationFrame(frame);
    animations.forEach((animation) => animation.cancel());
    snapshot.remove();
    content.classList.remove("is-calendar-perspective-moving");
    content.style.removeProperty("--sws-calendar-perspective-height");
    stage.removeEventListener("wheel", cancel);
    stage.removeEventListener("pointerdown", cancel);
  };
  stage.addEventListener("wheel", cancel, { passive: true });
  stage.addEventListener("pointerdown", cancel);
  return {
    cancel,
    play: () => {
      if (cancelled) return;
      // Let the newly mounted week controller measure and paint before sliding.
      frame = ownerWindow.requestAnimationFrame(() => {
        frame = 0;
        if (cancelled || !stage.isConnected) { cancel(); return; }
        const incoming = stage.querySelector<HTMLElement>(".sws-calendar-week-scroll");
        if (!incoming) { cancel(); return; }
        const incomingRect = incoming.getBoundingClientRect();
        const liveContentRect = content.getBoundingClientRect();
        snapshot.style.top = `${incomingRect.top - liveContentRect.top}px`;
        snapshot.style.left = `${incomingRect.left - liveContentRect.left}px`;
        snapshot.style.width = `${incomingRect.width}px`;
        // Only the date viewport moves. Weekday labels stay fixed as the coordinate frame.
        // Old/new viewport heights can still differ after host geometry is reconciled.
        const distance = direction * (direction < 0 ? incomingRect.height : rect.height);
        const timing: KeyframeAnimationOptions = { duration: 320, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "both" };
        animations.push(snapshot.animate([{ transform: "translateY(0)" }, { transform: `translateY(${-distance}px)` }], timing));
        const incomingAnimation = incoming.animate([{ transform: `translateY(${distance}px)` }, { transform: "translateY(0)" }], timing);
        animations.push(incomingAnimation);
        void incomingAnimation.finished.catch(() => {}).then(cancel);
      });
    }
  };
}
