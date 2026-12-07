/** Motion-only drawer: the host shell and list DOM never get replaced during a selection.
 * Closed drawers remain mounted so CSS can animate both directions without timers.
 */
export function setR1DrawerOpen(panel: HTMLElement, open: boolean): void {
  panel.toggleClass("is-open", open);
  panel.setAttr("aria-hidden", String(!open));
  panel.inert = !open;
}

export function createR1Drawer(panel: HTMLElement): {
  open(): void;
  close(): void;
  isOpen(): boolean;
} {
  setR1DrawerOpen(panel, false);
  return {
    open: () => setR1DrawerOpen(panel, true),
    close: () => setR1DrawerOpen(panel, false),
    isOpen: () => panel.classList.contains("is-open")
  };
}
