/** Platform-only event binding. FocusController owns all durable timer mutations. */
export interface FocusPowerMonitor {
  on(event: string, listener: () => void): void;
  removeListener(event: string, listener: () => void): void;
}

export function resolveFocusPowerMonitor(): FocusPowerMonitor | null {
  if (typeof window === "undefined") return null;
  const require = (window as unknown as { require?: (id: string) => any }).require;
  try {
    const electron = require?.("electron");
    const remote = electron?.remote ?? require?.("@electron/remote");
    return remote?.powerMonitor ?? electron?.powerMonitor ?? null;
  } catch { return null; }
}

/**
 * Lock and system suspension are distinct OS signals and may both fire for one
 * display-off period. The coordinator deduplicates them by session identity.
 * Electron does not expose every monitor-only power-off event on Windows.
 */
export function bindFocusScreenPowerEvents(
  screenOff: () => void,
  screenOn: () => void,
  monitor: FocusPowerMonitor | null = resolveFocusPowerMonitor()
): () => void {
  if (!monitor?.on || !monitor.removeListener) return () => {};
  const entries: [string, () => void][] = [
    ["lock-screen", screenOff],
    ["suspend", screenOff],
    ["unlock-screen", screenOn],
    ["resume", screenOn]
  ];
  for (const [name, callback] of entries) monitor.on(name, callback);
  return () => { for (const [name, callback] of entries) monitor.removeListener(name, callback); };
}
