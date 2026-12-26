import type { Component } from "obsidian";

export interface ElectronGlobalShortcutLike {
  register: (accelerator: string, callback: () => void) => boolean;
  unregister: (accelerator: string) => void;
  isRegistered?: (accelerator: string) => boolean;
}

export interface GlobalShortcutResult {
  ok: boolean;
  accelerator: string;
  reason?: "unsupported" | "invalid" | "unavailable";
}

const MODIFIER_LABELS: Record<string, string> = {
  alt: "Alt",
  ctrl: "Ctrl",
  control: "Ctrl",
  shift: "Shift",
  super: "Super",
  meta: "Super"
};
const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Super"];
const NAMED_KEYS = new Map([
  ["space", "Space"], ["tab", "Tab"], ["enter", "Enter"], ["return", "Enter"],
  ["backspace", "Backspace"], ["delete", "Delete"], ["insert", "Insert"],
  ["home", "Home"], ["end", "End"], ["pageup", "PageUp"], ["pagedown", "PageDown"],
  ["up", "Up"], ["down", "Down"], ["left", "Left"], ["right", "Right"]
]);

/** Normalize a conservative Windows/Electron accelerator without accepting modifier-only globals. */
export function normalizeGlobalShortcut(raw: string): string | null {
  const parts = raw.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const modifiers = new Set<string>();
  let key = "";
  for (const part of parts) {
    const modifier = MODIFIER_LABELS[part.toLocaleLowerCase()];
    if (modifier) {
      modifiers.add(modifier);
      continue;
    }
    if (key) return null;
    const upper = part.toLocaleUpperCase();
    const named = NAMED_KEYS.get(part.toLocaleLowerCase());
    if (/^[A-Z0-9]$/.test(upper)) key = upper;
    else if (/^F(?:[1-9]|1\d|2[0-4])$/.test(upper)) key = upper;
    else if (named) key = named;
    else return null;
  }
  if (!key || modifiers.size === 0) return null;
  return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key].join("+");
}

export class GlobalFlashnoteShortcutController {
  private registeredAccelerator = "";
  private readonly api: ElectronGlobalShortcutLike | null;

  constructor(api: ElectronGlobalShortcutLike | null) { this.api = api; }

  get accelerator(): string { return this.registeredAccelerator; }
  get supported(): boolean { return this.api !== null; }
  get registered(): boolean {
    if (!this.registeredAccelerator || !this.api) return false;
    return this.api.isRegistered?.(this.registeredAccelerator) ?? true;
  }

  enable(raw: string, callback: () => void): GlobalShortcutResult {
    const accelerator = normalizeGlobalShortcut(raw);
    if (!accelerator) return { ok: false, accelerator: raw, reason: "invalid" };
    if (!this.api) return { ok: false, accelerator, reason: "unsupported" };
    if (accelerator === this.registeredAccelerator && this.registered) return { ok: true, accelerator };
    return this.replace(accelerator, callback);
  }

  replace(raw: string, callback: () => void): GlobalShortcutResult {
    const accelerator = normalizeGlobalShortcut(raw);
    if (!accelerator) return { ok: false, accelerator: raw, reason: "invalid" };
    if (!this.api) return { ok: false, accelerator, reason: "unsupported" };
    if (accelerator === this.registeredAccelerator && this.registered) return { ok: true, accelerator };
    let registered = false;
    try { registered = this.api.register(accelerator, callback); } catch { registered = false; }
    if (!registered) return { ok: false, accelerator, reason: "unavailable" };
    const previous = this.registeredAccelerator;
    this.registeredAccelerator = accelerator;
    if (previous && previous !== accelerator) this.api.unregister(previous);
    return { ok: true, accelerator };
  }

  disable(): void {
    if (this.api && this.registeredAccelerator) this.api.unregister(this.registeredAccelerator);
    this.registeredAccelerator = "";
  }

  dispose(): void { this.disable(); }
}

// A renderer reload may skip plugin unload while Electron keeps the process-wide bindings.
export function releaseShortcutsOnPageHide(
  owner: Pick<Component, "registerDomEvent">,
  target: Window,
  shortcuts: Record<"flashnote" | "focus" | "thought", GlobalFlashnoteShortcutController>,
): void {
  owner.registerDomEvent(target, "pagehide", () => {
    for (const controller of Object.values(shortcuts)) {
      try { controller.disable(); }
      catch (error) { console.warn("[Smart WorkSpace] Failed to release a global shortcut on page hide", error); }
    }
  });
}

/** Renderer-safe access through Obsidian's existing Electron remote bridge; no helper process. */
export function resolveElectronGlobalShortcut(): ElectronGlobalShortcutLike | null {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const electron = runtimeWindow.require?.("electron") as { globalShortcut?: ElectronGlobalShortcutLike; remote?: { globalShortcut?: ElectronGlobalShortcutLike } } | undefined;
    if (electron?.remote?.globalShortcut) return electron.remote.globalShortcut;
    if (electron?.globalShortcut) return electron.globalShortcut;
    const remote = runtimeWindow.require?.("@electron/remote") as { globalShortcut?: ElectronGlobalShortcutLike } | undefined;
    return remote?.globalShortcut ?? null;
  } catch {
    return null;
  }
}
