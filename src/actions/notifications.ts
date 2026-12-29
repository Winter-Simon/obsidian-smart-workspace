import { Notice, Platform } from "obsidian";
import { buildWindowsToastXml, FLASHNOTE_TOAST_INPUT_ID, parseWindowsToastActivation, SmartNotificationAction, withNotificationContextToken } from "../data/notification-toast";
import { cacheNotificationImage } from "../data/notification-cache";
import { WINDOWS_TOAST_SHORTCUT_CODE } from "./windows-toast-shortcut";
import { NotificationContextBridge, notificationRestoreAction, type NotificationWindowContext } from "../data/notification-context";

export interface NotificationResult {
  system: boolean;
  reason?: string;
}

export type NotificationContext = NotificationWindowContext;

const notificationContextBridge = new NotificationContextBridge();
const windowsToastHelpers = new Set<{ kill: () => void }>();
let activeFlashnoteHelper: { kill: () => void } | null = null;

export function consumeNotificationContext(token: string): NotificationContext | undefined {
  return notificationContextBridge.consume(token);
}

export function clearNotificationContexts(): void {
  notificationContextBridge.clear();
  windowsToastHelpers.forEach((helper) => helper.kill());
  windowsToastHelpers.clear();
  activeFlashnoteHelper = null;
}

export type NotificationTimeoutType = "default" | "never";

export interface SmartNotificationIdentity {
  appUserModelId: string;
  appName: string;
  imagePath?: string;
  fallbackImagePath?: string;
  cacheRoot?: string;
  launchUri?: string;
  action: SmartNotificationAction;
  persistent?: boolean;
}

interface ElectronWindow {
  isMinimized?: () => boolean;
  isFocused?: () => boolean;
  restore?: () => void;
  show?: () => void;
  focus?: () => void;
  minimize?: () => void;
  blur?: () => void;
}

interface ElectronLike {
  app?: ElectronApp;
  Notification?: ElectronNotificationConstructor;
  remote?: {
    app?: ElectronApp;
    getCurrentWindow?: () => ElectronWindow;
    Notification?: ElectronNotificationConstructor;
  };
}

interface ElectronApp {
  getAppUserModelId?: () => string;
}

interface ElectronNotificationOptions {
  title: string;
  body: string;
  silent?: boolean;
  timeoutType?: NotificationTimeoutType;
  icon?: string;
}

interface ElectronNotification {
  show: () => void;
  close?: () => void;
  on?: (event: "click", listener: () => void) => void;
}

interface ElectronNotificationConstructor {
  new(options: ElectronNotificationOptions): ElectronNotification;
  isSupported?: () => boolean;
}

interface ReadableLike {
  on?: (event: "data", listener: (chunk: unknown) => void) => void;
}

interface ChildProcessLike {
  stdout?: ReadableLike;
  stderr?: ReadableLike;
  on?: (event: "error" | "exit", listener: (value?: unknown) => void) => void;
  kill: () => void;
}

type InlineCaptureHandler = (value: string, context: NotificationContext | undefined) => Promise<void> | void;

function getElectron(): ElectronLike | null {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => ElectronLike };
    return runtimeWindow.require?.("electron") ?? null;
  } catch {
    return null;
  }
}

function getElectronWindow(): ElectronWindow | null {
  try {
    const electron = getElectron();
    const legacyWindow = electron?.remote?.getCurrentWindow?.();
    if (legacyWindow) return legacyWindow;
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const remote = runtimeWindow.require?.("@electron/remote") as { getCurrentWindow?: () => ElectronWindow } | undefined;
    return remote?.getCurrentWindow?.() ?? null;
  } catch {
    return null;
  }
}

export function captureWindowContext(): NotificationContext {
  const electronWindow = getElectronWindow();
  return {
    wasMinimized: Boolean(electronWindow?.isMinimized?.()),
    wasFocused: Boolean(electronWindow?.isFocused?.() ?? activeDocument.hasFocus())
  };
}

export function bringObsidianToFront(): void {
  const electronWindow = getElectronWindow();

  try {
    if (electronWindow?.isMinimized?.()) {
      electronWindow.restore?.();
    }
    electronWindow?.show?.();
    electronWindow?.focus?.();
  } finally {
    window.focus();
  }
}

export function restoreWindowAfterNotification(context?: NotificationContext | null): void {
  const action = notificationRestoreAction(context);
  if (action === "none") return;
  const electronWindow = getElectronWindow();

  try {
    if (action === "minimize") {
      electronWindow?.minimize?.();
      return;
    }

    if (action === "blur") {
      electronWindow?.blur?.();
    }
  } catch (error) {
    console.debug("[Smart WorkSpace] notification window restoration unavailable", error);
  }
}

export async function sendSmartNotification(
  title: string,
  body: string,
  preferSystem: boolean,
  identity?: SmartNotificationIdentity,
  onClick?: (context: NotificationContext) => void,
  onInlineCapture?: InlineCaptureHandler
): Promise<NotificationResult> {
  const context = captureWindowContext();
  let activationToken = "";
  let effectiveIdentity = identity;
  if (preferSystem && identity?.action === "flashnote") {
    activationToken = notificationContextBridge.capture(context);
    effectiveIdentity = {
      ...identity,
      launchUri: withNotificationContextToken(identity.launchUri ?? "obsidian://smart-workspace?target=flashnote", activationToken)
    };
  }
  const cachedImage = identity
    ? cacheNotificationImage(identity.imagePath, identity.fallbackImagePath, identity.cacheRoot)
    : {};
  if (cachedImage.reason) {
    console.warn(`[Smart WorkSpace] notification image fallback: ${cachedImage.reason}`);
  }
  if (preferSystem) {
    const windowsResult = await sendWindowsToast(title, body, effectiveIdentity, cachedImage.uri, activationToken, onInlineCapture, onClick);
    if (windowsResult.system) return windowsResult;
    if (activationToken) notificationContextBridge.discard(activationToken);
    const timeoutType: NotificationTimeoutType = identity?.action === "flashnote" ? "never" : "default";
    const electronResult = sendElectronNotification(title, body, timeoutType, cachedImage.cachedPath, context, onClick);
    if (electronResult.system) return electronResult;
  }

  if (preferSystem && "Notification" in window) {
    try {
      let permission = Notification.permission;
      if (permission === "default") {
        permission = await Notification.requestPermission();
      }

      if (permission === "granted") {
        const notification = new Notification(title, {
          body,
          silent: false
        });
        notification.onclick = () => {
          bringObsidianToFront();
          onClick?.(context);
          notification.close();
        };
        return { system: true };
      }

      new Notice(`${title}：${body}`);
      return { system: false, reason: `系统通知权限为 ${permission}` };
    } catch (error) {
      new Notice(`${title}：${body}`);
      return { system: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  new Notice(`${title}：${body}`);
  return { system: false, reason: "未启用系统通知" };
}

async function sendWindowsToast(
  title: string,
  body: string,
  identity: SmartNotificationIdentity | undefined,
  imageUri?: string,
  activationToken = "",
  onInlineCapture?: InlineCaptureHandler,
  onFallbackClick?: (context: NotificationContext) => void
): Promise<NotificationResult> {
  if (!identity || !Platform.isWin) {
    return { system: false, reason: "不是 Windows 自定义通知" };
  }
  const requestedAt = Date.now();

  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const childProcess = runtimeWindow.require?.("child_process") as {
      spawn?: (file: string, args: string[], options: Record<string, unknown>) => ChildProcessLike;
    } | undefined;
    const processModule = runtimeWindow.require?.("process") as { env?: Record<string, string | undefined>; execPath?: string } | undefined;
    if (!childProcess?.spawn) return { system: false, reason: "Windows 通知工具不可用" };

    if (identity.action === "flashnote" && activeFlashnoteHelper) {
      activeFlashnoteHelper.kill();
      activeFlashnoteHelper = null;
    }

    const toastXml = buildWindowsToastXml({
      title,
      body,
      imageUri,
      launchUri: identity.launchUri,
      action: identity.action,
      persistent: identity.persistent
    });
    const script = [
      "$ErrorActionPreference='Stop'",
      "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] > $null",
      "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime] > $null",
      "[Windows.Foundation.TypedEventHandler`2, Windows.Foundation, ContentType=WindowsRuntime] > $null",
      "$key='HKCU\\Software\\Classes\\AppUserModelId\\'+$env:SMART_TOAST_AUMID",
      "$shortcutPath=Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Smart WorkSpace\\Notification.lnk'",
      "if(!(Test-Path -LiteralPath $shortcutPath)){Add-Type -TypeDefinition $env:SMART_TOAST_SHORTCUT_CODE -Language CSharp;[SmartWorkspaceToastShortcut]::Create($shortcutPath,$env:SMART_TOAST_ICON_SOURCE,$env:SMART_TOAST_AUMID);(Get-Item -LiteralPath $shortcutPath -Force).Attributes=[System.IO.FileAttributes]::Hidden}",
      "$iconDir=$env:SMART_TOAST_CACHE_DIR",
      "if(!$iconDir){$iconDir=Join-Path $env:TEMP 'smart-workspace-notifications'}",
      "New-Item -ItemType Directory -Force -Path $iconDir | Out-Null",
      "$iconPath=Join-Path $iconDir 'obsidian.png'",
      "$refreshIcon=!(Test-Path -LiteralPath $iconPath)",
      "if(!$refreshIcon -and (Test-Path -LiteralPath $env:SMART_TOAST_ICON_SOURCE)){$refreshIcon=(Get-Item -LiteralPath $env:SMART_TOAST_ICON_SOURCE).LastWriteTimeUtc -gt (Get-Item -LiteralPath $iconPath).LastWriteTimeUtc}",
      "if($refreshIcon){try{Add-Type -AssemblyName System.Drawing;$icon=[System.Drawing.Icon]::ExtractAssociatedIcon($env:SMART_TOAST_ICON_SOURCE);$bitmap=$icon.ToBitmap();$bitmap.Save($iconPath,[System.Drawing.Imaging.ImageFormat]::Png);$bitmap.Dispose();$icon.Dispose()}catch{$iconPath=$env:SMART_TOAST_ICON_SOURCE}}",
      "reg.exe add $key /v DisplayName /t REG_SZ /d $env:SMART_TOAST_APP_NAME /f | Out-Null",
      "reg.exe add $key /v IconUri /t REG_EXPAND_SZ /d $iconPath /f | Out-Null",
      "reg.exe add $key /v IconBackgroundColor /t REG_SZ /d '00FFFFFF' /f | Out-Null",
      "$xml=New-Object Windows.Data.Xml.Dom.XmlDocument",
      "$xml.LoadXml($env:SMART_TOAST_XML)",
      "$toast=[Windows.UI.Notifications.ToastNotification]::new($xml)",
      "$events=[System.Collections.Concurrent.ConcurrentQueue[object]]::new()",
      "$signal=[System.Threading.ManualResetEventSlim]::new($false)",
      "$activatedHandler=[Windows.Foundation.TypedEventHandler[Windows.UI.Notifications.ToastNotification,System.Object]]{param($sender,$eventArgs);$events.Enqueue(@{kind='activated';eventArgs=$eventArgs});$signal.Set()}",
      "$dismissedHandler=[Windows.Foundation.TypedEventHandler[Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications.ToastDismissedEventArgs]]{param($sender,$eventArgs);$reason=[string]$eventArgs.Reason;if($reason -ne 'TimedOut'){$events.Enqueue(@{kind='dismissed';reason=$reason});$signal.Set()}}",
      "$failedHandler=[Windows.Foundation.TypedEventHandler[Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications.ToastFailedEventArgs]]{param($sender,$eventArgs);$events.Enqueue(@{kind='failed';eventArgs=$eventArgs});$signal.Set()}",
      "$activatedToken=$toast.add_Activated($activatedHandler)",
      "$dismissedToken=$toast.add_Dismissed($dismissedHandler)",
      "$failedToken=$toast.add_Failed($failedHandler)",
      "try{[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:SMART_TOAST_AUMID).Show($toast);[Console]::Out.WriteLine('{\"kind\":\"ready\"}');[Console]::Out.Flush();$signal.Wait()|Out-Null;$eventItem=$null;if($events.TryDequeue([ref]$eventItem)){if($eventItem.kind -eq 'activated'){$eventArgs=$eventItem.eventArgs;$input=@{};if($null -ne $eventArgs.UserInput){foreach($inputKey in $eventArgs.UserInput.Keys){$input[[string]$inputKey]=[string]$eventArgs.UserInput[$inputKey]}};$payload=@{kind='activated';argument=[string]$eventArgs.Arguments;input=$input}|ConvertTo-Json -Compress;[Console]::Out.WriteLine($payload)}elseif($eventItem.kind -eq 'dismissed'){$payload=@{kind='dismissed';reason=[string]$eventItem.reason}|ConvertTo-Json -Compress;[Console]::Out.WriteLine($payload)}else{[Console]::Out.WriteLine('{\"kind\":\"failed\"}')};[Console]::Out.Flush()}}finally{$toast.remove_Activated($activatedToken);$toast.remove_Dismissed($dismissedToken);$toast.remove_Failed($failedToken);$signal.Dispose()}"
    ].join("\n");
    const env = {
      ...(processModule?.env ?? {}),
      SMART_TOAST_AUMID: identity.appUserModelId,
      SMART_TOAST_APP_NAME: identity.appName,
      SMART_TOAST_CACHE_DIR: identity.cacheRoot ?? "",
      SMART_TOAST_ICON_SOURCE: processModule?.execPath ?? "",
      SMART_TOAST_SHORTCUT_CODE: WINDOWS_TOAST_SHORTCUT_CODE,
      SMART_TOAST_XML: toastXml,
    };
    await new Promise<void>((resolve, reject) => {
      const helper = childProcess.spawn?.(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
        { windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] }
      );
      if (!helper) { reject(new Error("Windows Toast helper 无法启动")); return; }
      let cancelled = false;
      const managedHelper = {
        kill: () => {
          cancelled = true;
          helper.kill();
        }
      };
      windowsToastHelpers.add(managedHelper);
      if (identity.action === "flashnote") activeFlashnoteHelper = managedHelper;
      let ready = false;
      let terminal = false;
      let stdoutBuffer = "";
      let stderr = "";
      const finishContext = () => { if (activationToken) notificationContextBridge.discard(activationToken); };
      helper.stdout?.on?.("data", (chunk) => {
        stdoutBuffer += String(chunk);
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? "";
        lines.map((line) => line.trim()).filter(Boolean).forEach((line) => {
          if (line === '{"kind":"ready"}') {
            ready = true;
            if (identity.action === "flashnote" && process.env.SMART_CAPTURE_DEBUG === "1") {
              console.debug(`[Smart WorkSpace] flashnote toast request→ready +${Date.now() - requestedAt}ms`);
            }
            resolve();
            return;
          }
          const activation = parseWindowsToastActivation(line);
          if (activation?.argument === "capture") {
            terminal = true;
            const context = activationToken ? notificationContextBridge.consume(activationToken) : undefined;
            const value = activation.input[FLASHNOTE_TOAST_INPUT_ID] ?? "";
            if (onInlineCapture) {
              void Promise.resolve(onInlineCapture(value, context)).catch(() => {
                bringObsidianToFront();
                onFallbackClick?.(context ?? { wasMinimized: false, wasFocused: false });
              });
            } else {
              bringObsidianToFront();
              onFallbackClick?.(context ?? { wasMinimized: false, wasFocused: false });
            }
            return;
          }
          if (line.startsWith('{"kind":"dismissed"')) {
            terminal = true;
            finishContext();
            return;
          }
          if (line === '{"kind":"failed"}') {
            terminal = true;
            const context = activationToken ? notificationContextBridge.consume(activationToken) : captureWindowContext();
            bringObsidianToFront();
            onFallbackClick?.(context ?? captureWindowContext());
          }
        });
      });
      helper.stderr?.on?.("data", (chunk) => { stderr += String(chunk); });
      helper.on?.("error", (error) => {
        windowsToastHelpers.delete(managedHelper);
        if (activeFlashnoteHelper === managedHelper) activeFlashnoteHelper = null;
        if (ready && !terminal && !cancelled) {
          terminal = true;
          const context = activationToken ? notificationContextBridge.consume(activationToken) : captureWindowContext();
          bringObsidianToFront();
          onFallbackClick?.(context ?? captureWindowContext());
        }
        finishContext();
        if (!ready) reject(error instanceof Error ? error : new Error(String(error)));
      });
      helper.on?.("exit", () => {
        windowsToastHelpers.delete(managedHelper);
        if (activeFlashnoteHelper === managedHelper) activeFlashnoteHelper = null;
        if (ready && !terminal && !cancelled) {
          const context = activationToken ? notificationContextBridge.consume(activationToken) : captureWindowContext();
          bringObsidianToFront();
          onFallbackClick?.(context ?? captureWindowContext());
        }
        if (!terminal) finishContext();
        if (!ready) reject(new Error(stderr.trim() || "Windows Toast helper 提前退出"));
      });
    });
    return { system: true };
  } catch (error) {
    return { system: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function sendElectronNotification(title: string, body: string, timeoutType: NotificationTimeoutType, icon: string | undefined, context: NotificationContext, onClick?: (context: NotificationContext) => void): NotificationResult {
  try {
    const electron = getElectron();
    const NotificationCtor = electron?.remote?.Notification ?? electron?.Notification;
    if (!NotificationCtor) return { system: false, reason: "Electron Notification 不可用" };
    if (NotificationCtor.isSupported && !NotificationCtor.isSupported()) return { system: false, reason: "当前系统不支持 Electron Notification" };

    const notification = new NotificationCtor({
      title,
      body,
      silent: false,
      timeoutType,
      icon
    });
    notification.on?.("click", () => {
      bringObsidianToFront();
      onClick?.(context);
      notification.close?.();
    });
    notification.show();
    return { system: true };
  } catch (error) {
    return { system: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
