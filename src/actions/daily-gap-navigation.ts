/** Close the modal before opening an Obsidian file or project. */
export function navigateFromDailyGap(close: () => void, open: () => void): void {
  close();
  open();
}
