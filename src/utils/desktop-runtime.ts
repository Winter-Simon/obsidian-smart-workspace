import type { BrowserWindow, Menu, Screen, WebContents } from "electron";

export interface DesktopRuntime {
  BrowserWindow: typeof BrowserWindow;
  screen: Pick<Screen, "getDisplayNearestPoint" | "getCursorScreenPoint" | "getAllDisplays" | "getDisplayMatching" | "getPrimaryDisplay"> & {
    on(event: "display-added" | "display-removed" | "display-metrics-changed", callback: () => void): void;
    removeListener(event: "display-added" | "display-removed" | "display-metrics-changed", callback: () => void): void;
  };
  Menu?: typeof Menu;
  dialog?: {
    showMessageBox(options: import("electron").MessageBoxOptions): Promise<number | import("electron").MessageBoxReturnValue>;
  };
  getCurrentWebContents?(): WebContents;
  require?(id: "node:vm"): typeof import("node:vm");
}

interface DesktopRequire {
  (id: "electron"): { remote?: DesktopRuntime };
  (id: "@electron/remote"): DesktopRuntime | undefined;
}

export function resolveDesktopRuntime(): DesktopRuntime | null {
  if (typeof window === "undefined") return null;
  const load = (window as Window & { require?: DesktopRequire }).require;
  return load?.("electron")?.remote ?? load?.("@electron/remote") ?? null;
}

export function isRendererRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function rendererCommands(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRendererRecord) : [];
}
