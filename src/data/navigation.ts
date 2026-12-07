export interface NavigationState {
  key: string;
  scrollTop?: number;
}

export interface NavigationHistory<T extends NavigationState> {
  current: T;
  back: T[];
  forward: T[];
}

export function sameNavigationState(a: NavigationState, b: NavigationState): boolean {
  return a.key === b.key;
}

export function navigateTo<T extends NavigationState>(history: NavigationHistory<T>, next: T): NavigationHistory<T> {
  if (sameNavigationState(history.current, next)) return history;
  return { current: next, back: [...history.back, history.current], forward: [] };
}

export function navigateHistoryBack<T extends NavigationState>(history: NavigationHistory<T>): NavigationHistory<T> {
  const previous = history.back.at(-1);
  if (!previous) return history;
  return { current: previous, back: history.back.slice(0, -1), forward: [...history.forward, history.current] };
}

export function navigateHistoryForward<T extends NavigationState>(history: NavigationHistory<T>): NavigationHistory<T> {
  const next = history.forward.at(-1);
  if (!next) return history;
  return { current: next, back: [...history.back, history.current], forward: history.forward.slice(0, -1) };
}

/** Retired experimental workspace must never revive from history, even if an
 * old settings file still retains its previous enabled flag.
 * Keep the legacy parameter for external callers/tests and data compatibility.
 */
export function visibleWorkspaceLevel<T extends string>(level: T, _collectionEnabled: boolean | undefined): T | "dispatch" {
  return level === "collection" ? "dispatch" : level;
}
