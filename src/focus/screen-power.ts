/** Platform-only event binding. FocusController owns all durable timer mutations. */
export interface FocusPowerMonitor {
  on(event: string, listener: () => void): void;
  removeListener(event: string, listener: () => void): void;
}

interface PowerModule { powerMonitor?: FocusPowerMonitor }
interface PowerModuleLoader {
  (id: "electron"): (PowerModule & { remote?: PowerModule }) | undefined;
  (id: "@electron/remote"): PowerModule | undefined;
}

export function resolveFocusPowerMonitor(): FocusPowerMonitor | null {
  if (typeof window === "undefined") return null;
  const load = (window as Window & { require?: PowerModuleLoader }).require;
  try {
    const electron = load?.("electron");
    if (electron?.remote?.powerMonitor) return electron.remote.powerMonitor;
    try {
      return load?.("@electron/remote")?.powerMonitor ?? electron?.powerMonitor ?? null;
    } catch {
      return electron?.powerMonitor ?? null;
    }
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
