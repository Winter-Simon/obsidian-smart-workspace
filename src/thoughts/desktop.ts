import type { BrowserWindow } from "electron";
import { isRendererRecord, resolveDesktopRuntime, type DesktopRuntime } from "../utils/desktop-runtime";
import { TFile, type App } from "obsidian";
import { bindFocusHostLifecycleCleanup } from "../focus/desktop-float";
import { keepDesktopOwnerAwake } from "../utils/desktop-awake";
import { ThoughtRegistry, type ThoughtBounds, type ThoughtMonitor, type ThoughtRecoveryStore } from "./registry";
import { isThoughtDraftPath, ThoughtWorkspace } from "./workspace";
import { isThoughtLibraryPath } from "./library";
import { THOUGHT_WINDOW_HTML } from "./view";
import type { ThoughtTheme } from "./theme";
import type { ThoughtMarkdownProjection } from "./markdown";

export interface ThoughtDisplay { id: string | number; scaleFactor: number; workArea: ThoughtBounds }
export interface ThoughtDesktopRuntime {
  remote: DesktopRuntime;
  preloadPath: string;
  editorScript?: string;
  launcherScript?: string;
  loadEditorScript?(): string;
  loadLauncherScript?(): string;
  iconPath?: string;
  machineKey: string;
  ownerKey: string;
  recovery?: ThoughtRecoveryStore;
  previousCleanup?(): Promise<void> | undefined;
  retainCleanup?(promise: Promise<void>): void;
}
export interface ThoughtDesktopBridge {
  today(): string; accelerator(): string; openInPlugin(path: string): Promise<void>; ready?(): Promise<void>;
  projects?(): Promise<Array<{ id: string; name: string }>>;
  theme?(): ThoughtTheme; pinGlyph?(): string;
  render?(source: string, path: string): Promise<ThoughtMarkdownProjection>;
  openLink?(href: string, path: string): Promise<void>;
  dispose?(): void;
}
interface ThoughtWindowSlot { win: BrowserWindow; ready: Promise<void>; error: string; closing: boolean; themeSeen?: string; boundsTimer?: number }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Keep bundled JavaScript byte-for-byte intact when inserting it into HTML.
 * String.replace(string, string) expands dollar replacement tokens found in
 * CodeMirror's literal source. A callback prevents blank native windows.
 */
export function thoughtWindowDocument(ownerKey: string, editorScript: string): string {
  const script = editorScript.replace(/<\/script/gi, "<\\/script");
  return THOUGHT_WINDOW_HTML
    .replace('<meta charset="utf-8">', () => `<meta charset="utf-8"><meta name="sws-thought-owner" content="${ownerKey}">`)
    .replace("<!--THOUGHT_EDITOR_SCRIPT-->", () => `<script>${script}</script>`);
}

/** Existing Electron remote capability, confined to the desktop feature. */
export function resolveThoughtDesktopRuntime(app: App, pluginDirectory: string): ThoughtDesktopRuntime | null {
  if (typeof window === "undefined") return null;
  try {
    const host = window as unknown as { require?: { (id: "path"): typeof import("node:path"); (id: "os"): typeof import("node:os"); (id: "crypto"): typeof import("node:crypto"); (id: "fs"): typeof import("node:fs") }; __swsThoughtCleanup?: Record<string, Promise<void>> };
    const require = host.require;
    const remote = resolveDesktopRuntime();
    if (!remote?.BrowserWindow || !remote.screen) return null;
    const adapter = app.vault.adapter as unknown as { getBasePath?: () => string };
    const base = adapter.getBasePath?.();
    if (!base || !require) return null;
    const path = require("path"), os = require("os"), crypto = require("crypto");
    const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex").slice(0, 20);
    const ownerKey = digest(base);
    const machineKey = digest(`${os.hostname()}\n${os.homedir()}`);
    const nativeFs = require("fs");
    const fs = nativeFs.promises;
    let cachedEditorScript: string | undefined;
    let cachedLauncherScript: string | undefined;
    const recoveryFolder = path.join(os.homedir(), "AppData", "Local", "SmartWorkSpace", "thought-window-recovery", `${ownerKey}-${machineKey}`);
    const recoveryPath = (id: string) => { if (!/^[a-z0-9-]{8,80}$/i.test(id)) throw new Error("无效的思论标识"); return path.join(recoveryFolder, `${id}.json`); };
    return {
      remote, ownerKey, machineKey, preloadPath: path.join(base, pluginDirectory, "assets", "thought-preload.cjs"),
      // Avoid synchronous 500 KB file I/O during Obsidian startup. The
      // launcher needs only its own tiny bundle, not CodeMirror.
      loadEditorScript: () => cachedEditorScript ??= nativeFs.readFileSync(path.join(base, pluginDirectory, "assets", "thought-editor.js"), "utf8"),
      loadLauncherScript: () => cachedLauncherScript ??= nativeFs.readFileSync(path.join(base, pluginDirectory, "assets", "thought-launcher.js"), "utf8"),
      iconPath: path.join(base, pluginDirectory, "assets", "smart-workspace-icon.ico"),
      recovery: {
        read: async (id) => { try { const draft: unknown = JSON.parse(await fs.readFile(recoveryPath(id), "utf8"));
          if (!isRendererRecord(draft) || draft.thoughtId !== id || typeof draft.content !== "string" ||
              typeof draft.baseHash !== "string" || typeof draft.updatedAt !== "number") throw new Error("思论恢复记录格式无效。");
          return { thoughtId: id, content: draft.content, baseHash: draft.baseHash, updatedAt: draft.updatedAt, conflict: draft.conflict === true }; } catch (error) { if ((error as { code?: string }).code === "ENOENT") return null; throw error; } },
        write: async (draft) => { await fs.mkdir(recoveryFolder, { recursive: true }); const target = recoveryPath(draft.thoughtId); await fs.writeFile(`${target}.tmp`, JSON.stringify(draft), "utf8"); await fs.rename(`${target}.tmp`, target); },
        remove: async (id) => { try { await fs.unlink(recoveryPath(id)); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; } }
      },
      previousCleanup: () => host.__swsThoughtCleanup?.[ownerKey],
      retainCleanup: (promise) => { (host.__swsThoughtCleanup ??= {})[ownerKey] = promise; }
    };
  } catch { return null; }
}

/** Electron bounds are already DIP. Select a surviving work area, then fully clamp. */
export function clampThoughtBounds(bounds: ThoughtBounds | undefined, displays: ThoughtDisplay[], preferred?: ThoughtDisplay): ThoughtBounds {
  if (!displays.length) throw new Error("没有可用显示器");
  const overlap = (area: ThoughtBounds) => !bounds ? 0 : Math.max(0, Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)) * Math.max(0, Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y));
  const matching = displays.slice().sort((a, b) => overlap(b.workArea) - overlap(a.workArea))[0];
  const area = (bounds && overlap(matching.workArea) > 0 ? matching : preferred ?? matching).workArea;
  const width = Math.min(area.width, Math.max(Math.min(360, area.width), bounds?.width ?? 360));
  const height = Math.min(area.height, Math.max(Math.min(260, area.height), bounds?.height ?? 260));
  return {
    x: Math.round(Math.max(area.x, Math.min(bounds?.x ?? area.x + (area.width - width) / 2, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(bounds?.y ?? area.y + (area.height - height) / 2, area.y + area.height - height))),
    width: Math.round(width), height: Math.round(height)
  };
}

/** One native BrowserWindow per stable thoughtId. All content commands return to the plugin owner. */
export class ThoughtDesktopWindows {
  readonly workspace: ThoughtWorkspace;
  private projectOptions: Array<{ id: string; name: string }> = [];
  private loadingProjects: Promise<void> | null = null;
  private slots = new Map<string, ThoughtWindowSlot>();
  private opening = new Map<string, Promise<void>>();
  private launcher: ThoughtWindowSlot | null = null;
  private launcherOpening: Promise<void> | null = null;
  private disposed = false;
  private cleanupPromise: Promise<void> | null = null;
  private initializePromise: Promise<void> | null = null;
  private unsubscribe: () => void;
  private unbindHost: () => void;
  private releaseAwake: (() => void) | null = null;
  private themeTimer?: number;
  private theme?: ThoughtTheme;
  private themeKey = "";
  private displayChanged = () => { for (const [id, slot] of this.slots) void this.rememberBounds(id, slot, true).catch((error) => this.fail(slot, error)); };
  private app: App;
  private runtime: ThoughtDesktopRuntime;
  private bridge: ThoughtDesktopBridge;
  constructor(app: App, runtime: ThoughtDesktopRuntime, bridge: ThoughtDesktopBridge, workspace?: ThoughtWorkspace) {
    this.app = app; this.runtime = runtime; this.bridge = bridge;
    this.workspace = workspace ?? new ThoughtWorkspace(app, new ThoughtRegistry(app.vault.adapter, runtime.machineKey, runtime.recovery));
    this.unsubscribe = this.workspace.subscribe((id) => {
      if (id) this.paint(id); else for (const id of this.slots.keys()) this.paint(id);
      this.paintLauncher();
    });
    this.unbindHost = bindFocusHostLifecycleCleanup(() => { void this.dispose().catch((error) => console.error("[Smart WorkSpace] thought host shutdown failed", error)); });
  }
  initialize(): Promise<void> {
    return this.initializePromise ??= (async () => {
      await this.runtime.previousCleanup?.();
      await this.bridge.ready?.();
      if (this.disposed) throw new Error("思论窗口已停止");
      const marker = encodeURIComponent(`<meta name="sws-thought-owner" content="${this.runtime.ownerKey}">`);
      for (const win of this.runtime.remote.BrowserWindow.getAllWindows?.() ?? []) {
        if (!win.isDestroyed?.() && win.webContents?.getURL?.().includes(marker)) win.destroy();
      }
      await this.workspace.initialize();
      if (this.bridge.theme) { this.refreshTheme(); this.themeTimer = window.setInterval(() => { if (this.slots.size || this.launcher) this.refreshTheme(); }, 1000); }
      for (const event of ["display-added", "display-removed", "display-metrics-changed"] as const) this.runtime.remote.screen.on?.(event, this.displayChanged);
    })().catch((error) => { this.initializePromise = null; throw error; });
  }
  get windowCount(): number { return this.slots.size; }
  refreshTheme(): void {
    const theme = this.bridge.theme?.(); if (!theme) return;
    const key = JSON.stringify(theme); if (key === this.themeKey) return;
    this.theme = theme; this.themeKey = key;
    for (const slot of [...this.slots.values(), ...(this.launcher ? [this.launcher] : [])]) this.sendTheme(slot);
  }
  private sendTheme(slot: ThoughtWindowSlot): void {
    if (slot.win.isDestroyed() || slot.themeSeen === this.themeKey && this.themeKey) return;
    slot.themeSeen = this.themeKey;
    slot.win.webContents.send("sws-thought-state", { kind: "theme", theme: this.theme, pinGlyph: this.bridge.pinGlyph?.() });
    if (this.theme) slot.win.setBackgroundColor?.(this.theme.paper);
  }
  private keepOwnerAwake(): void {
    this.releaseAwake ??= keepDesktopOwnerAwake(this.runtime.remote.getCurrentWebContents?.());
  }
  private nativeWindow(bounds: ThoughtBounds, launcher = false): ThoughtWindowSlot {
    if (this.disposed) throw new Error("思论窗口已关闭");
    this.keepOwnerAwake();
    const win = new this.runtime.remote.BrowserWindow({
      ...bounds, minWidth: Math.min(bounds.width, launcher ? 320 : 360), minHeight: Math.min(bounds.height, launcher ? 160 : 260),
      title: "思论 · Smart WorkSpace", show: false, frame: false, hasShadow: launcher,
      resizable: !launcher, maximizable: !launcher, minimizable: true, skipTaskbar: launcher, alwaysOnTop: launcher,
      backgroundColor: "#fdfcfb", ...(this.runtime.iconPath ? { icon: this.runtime.iconPath } : {}),
      webPreferences: { preload: this.runtime.preloadPath, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
    });
    const script = launcher
      ? this.runtime.loadLauncherScript?.() ?? this.runtime.launcherScript ?? this.runtime.editorScript ?? ""
      : this.runtime.loadEditorScript?.() ?? this.runtime.editorScript ?? "";
    const html = thoughtWindowDocument(this.runtime.ownerKey, script);
    const slot: ThoughtWindowSlot = { win, ready: Promise.resolve(), error: "", closing: false };
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    slot.ready = win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.webContents.on("preload-error", (_event, _path: string, error: Error) => this.fail(slot, error));
    return slot;
  }
  private displays(): ThoughtDisplay[] { return this.runtime.remote.screen.getAllDisplays(); }
  private currentDisplay(): ThoughtDisplay { const screen = this.runtime.remote.screen; return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()); }
  private reveal(slot: ThoughtWindowSlot): void {
    if (slot.win.isMinimized()) slot.win.restore();
    slot.win.show(); slot.win.focus();
  }
  private applyBounds(slot: ThoughtWindowSlot, bounds: ThoughtBounds): void {
    let requested = { ...bounds };
    // At fractional Windows scaling, conversion through physical pixels can
    // round one DIP outward. Correct against the native result, not a fixed offset.
    for (let attempt = 0; attempt < 3; attempt++) {
      slot.win.setBounds(requested);
      const actual = slot.win.getNormalBounds() as ThoughtBounds;
      if (["x", "y", "width", "height"].every((key) => actual[key as keyof ThoughtBounds] === bounds[key as keyof ThoughtBounds])) return;
      requested = { x: requested.x + bounds.x - actual.x, y: requested.y + bounds.y - actual.y,
        width: requested.width + bounds.width - actual.width, height: requested.height + bounds.height - actual.height };
    }
  }
  async showLauncher(): Promise<void> {
    if (this.launcherOpening) return this.launcherOpening;
    this.launcherOpening = (async () => {
      const startedAt = performance.now();
      await this.initialize();
      const initializedAt = performance.now();
      if (this.launcher && !this.launcher.win.isDestroyed()) {
        this.paintLauncher(); this.reveal(this.launcher);
        this.updateProjectOptionsInBackground();
        this.logSlowLauncher(startedAt, initializedAt, true);
        return;
      }
      const area = this.currentDisplay().workArea, create = !this.workspace.list().length;
      const width = Math.min(460, area.width), height = Math.min(create ? 200 : 435, area.height);
      const slot = this.nativeWindow({ x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height }, true);
      this.launcher = slot;
      slot.win.on("closed", () => { if (this.launcher === slot) this.launcher = null; });
      slot.win.webContents.on("ipc-message", (_event, channel: string, command: unknown) => {
        if (channel === "sws-thought-command" && this.launcher === slot) void this.launcherCommand(slot, command).catch((error) => this.fail(slot, error));
      });
      await slot.ready;
      this.paintLauncher(create);
      if (slot.error) throw new Error(slot.error);
      this.reveal(slot);
      this.updateProjectOptionsInBackground();
      this.logSlowLauncher(startedAt, initializedAt, false);
    })().finally(() => { this.launcherOpening = null; });
    return this.launcherOpening;
  }
  private logSlowLauncher(startedAt: number, initializedAt: number, reused: boolean): void {
    const totalMs = performance.now() - startedAt;
    if (totalMs < 700) return;
    console.warn("[Smart WorkSpace] slow thought launcher", {
      totalMs: Math.round(totalMs),
      initializationMs: Math.round(initializedAt - startedAt),
      nativeWindowMs: Math.round(totalMs - (initializedAt - startedAt)),
      reused
    });
  }
  private paintLauncher(create = false): void {
    const slot = this.launcher;
    if (!slot || slot.win.isDestroyed()) return;
    this.refreshTheme(); this.sendTheme(slot);
    slot.win.webContents.send("sws-thought-state", { kind: "launcher", records: this.workspace.list(), projects: this.projectOptions, today: this.bridge.today(), accelerator: this.bridge.accelerator(), create, error: slot.error });
  }
  private async refreshProjectOptions(): Promise<void> {
    if (!this.bridge.projects) return;
    if (this.loadingProjects) return this.loadingProjects;
    this.loadingProjects = (async () => {
      const options = await this.bridge.projects!();
      this.projectOptions = options;
    })().finally(() => { this.loadingProjects = null; });
    return this.loadingProjects;
  }
  private updateProjectOptionsInBackground(): void {
    if (!this.bridge.projects) return;
    void this.refreshProjectOptions().then(() => {
      this.paintLauncher(!this.workspace.list().length);
      for (const id of this.slots.keys()) this.paint(id);
    }).catch((error) => console.warn("[Smart WorkSpace] project options unavailable", error));
  }
  private async launcherCommand(slot: ThoughtWindowSlot, input: unknown): Promise<void> {
    if (!input || typeof input !== "object" || this.disposed) return;
    const command = input as Record<string, unknown>;
    if (command.action === "ready") { this.paintLauncher(!this.workspace.list().length); return; }
    if (command.action === "close") { slot.win.close(); return; }
    if (command.action === "launcher-mode") {
      const area = this.currentDisplay().workArea, width = Math.min(command.create ? 430 : 460, area.width), height = Math.min(command.create ? 210 : 435, area.height);
      slot.win.setBounds({ x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height });
      return;
    }
    if (slot.closing) return;
    if (command.action === "create" && typeof command.title === "string" || command.action === "open" && typeof command.thoughtId === "string") {
      slot.closing = true;
      try {
        const selected = command.action === "create" && typeof command.projectId === "string" && command.projectId
          ? this.projectOptions.find((entry) => entry.id === command.projectId) : undefined;
        if (command.action === "create" && command.projectId && !selected) throw new Error("所选项目已不存在，请重新选择。");
        const id = command.action === "create"
          ? await this.workspace.create(this.bridge.today(), command.title as string, selected?.id ?? null, selected?.name ?? "")
          : command.thoughtId as string;
        await this.open(id);
        slot.win.close();
      } finally { slot.closing = false; }
    }
  }
  open(id: string): Promise<void> {
    if (this.opening.has(id)) return this.opening.get(id)!;
    const promise = (async () => {
      await this.initialize();
      const projection = await this.workspace.open(id);
      const existing = this.slots.get(id);
      if (existing && !existing.win.isDestroyed()) {
        this.paint(id); this.reveal(existing);
        this.updateProjectOptionsInBackground();
        return;
      }
      let bounds = clampThoughtBounds(projection.record.bounds, this.displays(), this.currentDisplay());
      if (!projection.record.bounds && this.slots.size) bounds = clampThoughtBounds({ ...bounds, x: bounds.x + this.slots.size * 24, y: bounds.y + this.slots.size * 24 }, this.displays(), this.currentDisplay());
      const slot = this.nativeWindow(bounds);
      this.slots.set(id, slot);
      const changed = () => {
        if (slot.boundsTimer) window.clearTimeout(slot.boundsTimer);
        slot.boundsTimer = window.setTimeout(() => { slot.boundsTimer = undefined; void this.rememberBounds(id, slot, true).catch((error) => this.fail(slot, error)); }, 180);
      };
      slot.win.on("move", changed); slot.win.on("resize", changed);
      slot.win.on("restore", () => slot.win.setAlwaysOnTop(this.workspace.projection(id).record.alwaysOnTop));
      slot.win.on("close", (event) => { event.preventDefault(); void this.close(id).catch((error) => this.fail(slot, error)); });
      slot.win.on("closed", () => { if (slot.boundsTimer) window.clearTimeout(slot.boundsTimer); if (this.slots.get(id) === slot) this.slots.delete(id); });
      slot.win.webContents.on("ipc-message", (_event, channel: string, command: unknown) => {
        if (channel === "sws-thought-command" && this.slots.get(id) === slot) void this.command(id, slot, command).catch((error) => this.fail(slot, error));
      });
      slot.win.webContents.on("render-process-gone", () => { void this.workspace.preserve(id).catch((error) => console.error("[Smart WorkSpace] thought recovery failed", error)); slot.win.destroy(); });
      await slot.ready;
      if (this.disposed) { slot.win.destroy(); return; }
      // Windows may add a few non-client DIP during a frameless constructor.
      // Apply the recorded outer bounds after load so reopen does not grow them.
      this.applyBounds(slot, bounds);
      this.paint(id);
      slot.win.setAlwaysOnTop(projection.record.alwaysOnTop);
      await this.rememberBounds(id, slot);
      if (slot.error) throw new Error(slot.error);
      this.reveal(slot);
      this.updateProjectOptionsInBackground();
    })().catch((error) => {
      const slot = this.slots.get(id);
      if (slot && !slot.win.isVisible()) slot.win.destroy();
      throw error;
    }).finally(() => { this.opening.delete(id); });
    this.opening.set(id, promise);
    return promise;
  }
  private paint(id: string, extra: Record<string, unknown> = {}): void {
    const slot = this.slots.get(id);
    if (!slot || slot.win.isDestroyed()) return;
    const projection = this.workspace.projection(id);
    this.sendTheme(slot);
    slot.win.setTitle(`${projection.record.title} · 思论 · Smart WorkSpace`);
    slot.win.webContents.send("sws-thought-state", { kind: "editor", ...projection, projectId: this.workspace.library.byId(id)?.projectId ?? null, projects: this.projectOptions, paused: projection.paused || this.disposed, windowError: slot.error, ...extra });
  }
  private async command(id: string, slot: ThoughtWindowSlot, input: unknown): Promise<void> {
    if (!input || typeof input !== "object") return;
    const command = input as Record<string, unknown>;
    if (this.disposed && !["ready", "retry", "close"].includes(String(command.action))) return;
    if (command.action === "edit" && typeof command.content === "string") {
      this.workspace.edit(id, command.content, typeof command.replacement === "number" ? command.replacement : undefined); return;
    }
    if (command.action === "preview" && typeof command.content === "string" && Number.isSafeInteger(command.request) && this.bridge.render) {
      const current = this.workspace.projection(id);
      if (command.content !== current.content || command.replacement !== current.replacement) return;
      try {
        const rendered = await this.bridge.render(current.content, current.record.path);
        if (!slot.win.isDestroyed() && this.workspace.pathFor(id) === current.record.path) slot.win.webContents.send("sws-thought-state", {kind:"preview",...rendered,content:current.content,request:command.request});
      } catch(error) {
        // Preview failure is not a save failure. Keep the original Markdown
        // editable and report a preview-specific status, never slot.error.
        if (!slot.win.isDestroyed() && this.workspace.pathFor(id) === current.record.path) slot.win.webContents.send("sws-thought-state", {kind:"preview-error",content:current.content,request:command.request,message:errorText(error)});
      }
      return;
    }
    if (command.action === "link" && typeof command.href === "string" && !/^\s*(?:javascript|data|file|vbscript|obsidian):/i.test(command.href)) {
      await this.bridge.openLink?.(command.href, this.workspace.pathFor(id)); return;
    }
    const record = this.workspace.projection(id).record;
    slot.error = "";
    switch (command.action) {
      case "ready": this.paint(id); break;
      case "pin": slot.win.setAlwaysOnTop(!record.alwaysOnTop); await this.workspace.setAlwaysOnTop(id, !record.alwaysOnTop); this.paint(id); break;
      case "resident": await this.workspace.setResident(id, !record.resident); break;
      case "set-project": {
        const target = command.projectId === "" ? undefined
          : this.projectOptions.find((entry) => entry.id === command.projectId);
        if (command.projectId && !target) throw new Error("项目不存在，请刷新后重试。");
        await this.workspace.assignProject(id, target?.id ?? null, target?.name ?? "");
        break;
      }
      case "minimize": { const remembered = this.rememberBounds(id, slot); slot.win.minimize(); await remembered; break; }
      case "maximize": if (slot.win.isMaximized()) slot.win.unmaximize(); else slot.win.maximize(); break;
      case "close": await this.close(id); break;
      case "retry": await this.workspace.flush([id]); await this.workspace.registry.persist(); slot.win.setAlwaysOnTop(this.workspace.projection(id).record.alwaysOnTop); this.paint(id); break;
      case "reload": await this.workspace.reload(id); this.paint(id); break;
      case "retain": await this.workspace.retain(id); break;
      case "rename": if (typeof command.title === "string") { await this.workspace.rename(id, command.title); this.paint(id, { renamed: true }); } break;
      case "delete": {
        await this.capture(id, slot);
        await this.workspace.trash(id);
        slot.win.destroy();
        break;
      }
      case "open-plugin": await this.workspace.flush([id]); await this.bridge.openInPlugin(this.workspace.pathFor(id)); break;
    }
  }
  private fail(slot: ThoughtWindowSlot, error: unknown): void {
    slot.error = errorText(error);
    if (this.launcher === slot) this.paintLauncher();
    else for (const [id, item] of this.slots) if (item === slot) this.paint(id);
  }
  private async capture(id: string, slot: ThoughtWindowSlot): Promise<void> {
    if (slot.win.isDestroyed()) return;
    const snapshot: unknown = await slot.win.webContents.executeJavaScript("window.snapshotThought?.()");
    if (isRendererRecord(snapshot) && typeof snapshot.content === "string") this.workspace.edit(id, snapshot.content, typeof snapshot.replacement === "number" ? snapshot.replacement : undefined);
  }
  private async rememberBounds(id: string, slot: ThoughtWindowSlot, clamp = false): Promise<void> {
    if (slot.win.isDestroyed()) return;
    const original = slot.win.getNormalBounds();
    const bounds = clampThoughtBounds(original, this.displays(), this.currentDisplay());
    if (clamp && !slot.win.isMaximized() && !slot.win.isMinimized() && JSON.stringify(original) !== JSON.stringify(bounds)) this.applyBounds(slot, bounds);
    const display = this.runtime.remote.screen.getDisplayMatching(bounds) as ThoughtDisplay;
    const monitor: ThoughtMonitor = { id: String(display.id), scaleFactor: display.scaleFactor, workArea: display.workArea };
    await this.workspace.setBounds(id, bounds, monitor);
  }
  async close(id: string): Promise<void> {
    const slot = this.slots.get(id);
    if (!slot || slot.closing) return;
    slot.closing = true;
    try {
      await this.capture(id, slot); await this.workspace.flush([id]); await this.rememberBounds(id, slot); slot.win.destroy();
      if (this.disposed && this.slots.size === 0) this.runtime.retainCleanup?.(Promise.resolve());
    }
    finally { slot.closing = false; }
  }
  /** Freeze canonical writes while the existing close/merge/archive operation owns the drafts. */
  async prepareArchive(date: string): Promise<() => void> {
    const ids = this.workspace.idsForDate(date), release = this.workspace.pause(ids);
    try {
      for (const id of ids) { const slot = this.slots.get(id); if (slot) await this.capture(id, slot); }
      await this.workspace.flush(ids, true);
      return release;
    } catch (error) { release(); throw error; }
  }
  async created(file: TFile): Promise<void> { if (isThoughtDraftPath(file.path) || isThoughtLibraryPath(file.path)) { await this.initialize(); await this.workspace.attach(file); } }
  async modified(file: TFile): Promise<void> { await this.workspace.externalModify(file); }
  async renamed(oldPath: string, newPath: string): Promise<void> {
    if (this.workspace.registry.records.some((r) => r.path === oldPath || r.path.startsWith(`${oldPath}/`))) await this.workspace.followRename(oldPath, newPath);
    else if (isThoughtDraftPath(newPath) || isThoughtLibraryPath(newPath)) { const file = this.app.vault.getAbstractFileByPath(newPath); if (file instanceof TFile) await this.created(file); }
  }
  async deleted(path: string): Promise<void> {
    if (this.workspace.registry.records.some((r) => r.path === path || r.path.startsWith(`${path}/`))) await this.workspace.deleted(path);
  }
  dispose(): Promise<void> {
    if (this.cleanupPromise) return this.cleanupPromise;
    this.disposed = true;
    if (this.themeTimer) window.clearInterval(this.themeTimer);
    this.bridge.dispose?.();
    this.unbindHost();
    let safeToClose = false;
    this.cleanupPromise = (async () => {
      if (this.slots.size) await Promise.allSettled([...this.opening.values()]);
      const failures: unknown[] = [];
      for (const [id, slot] of this.slots) {
        try { await this.capture(id, slot); } catch (error) { failures.push(error); }
        try { await this.rememberBounds(id, slot); } catch (error) { failures.push(error); }
      }
      await this.workspace.shutdown();
      if (failures.length) throw new AggregateError(failures, "思论窗口尚未安全关闭。");
      safeToClose = true;
    })().catch((error) => {
      for (const slot of this.slots.values()) this.fail(slot, new Error("插件已停止；未保存草稿仍保留在此窗口，可复制原文或重试保存后关闭。"));
      throw error;
    }).finally(() => {
      this.unsubscribe();
      for (const event of ["display-added", "display-removed", "display-metrics-changed"] as const) this.runtime.remote.screen.removeListener?.(event, this.displayChanged);
      this.launcher?.win.destroy();
      for (const slot of this.slots.values()) { if (slot.boundsTimer) window.clearTimeout(slot.boundsTimer); if (safeToClose) slot.win.destroy(); }
      if (safeToClose) this.slots.clear();
      this.releaseAwake?.(); this.releaseAwake = null;
    });
    this.runtime.retainCleanup?.(this.cleanupPromise);
    return this.cleanupPromise;
  }
}
