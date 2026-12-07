import { isAsciiControl } from "../utils/ascii-controls";
export type SmartNotificationAction = "flashnote" | "homepage" | "review";
export const FLASHNOTE_TOAST_INPUT_ID = "flashnoteInput";

export interface WindowsToastActivation {
  kind: "activated";
  argument: string;
  input: Record<string, string>;
}

export interface WindowsToastContent {
  title: string;
  body: string;
  imageUri?: string;
  launchUri?: string;
  action: SmartNotificationAction;
  persistent?: boolean;
}

export function normalizeNotificationAppName(value: string): string {
  const normalized = Array.from(value).filter(character => !isAsciiControl(character)).join("").trim().slice(0, 64);
  return normalized || "Obsidian";
}

export function smartWorkspaceLaunchUri(action: SmartNotificationAction, vault = "", contextToken = ""): string {
  const query = new URLSearchParams();
  if (vault.trim()) query.set("vault", vault.trim());
  query.set("target", action);
  if (contextToken.trim()) query.set("context", contextToken.trim());
  return `obsidian://smart-workspace?${query.toString()}`;
}

export function withNotificationContextToken(launchUri: string, contextToken: string): string {
  if (!contextToken.trim()) return launchUri;
  const separator = launchUri.includes("?") ? "&" : "?";
  return `${launchUri}${separator}context=${encodeURIComponent(contextToken.trim())}`;
}

export function filePathToUri(path: string): string {
  const normalized = path.trim().replace(/\\/g, "/");
  if (!normalized) return "";
  if (/^[a-z][a-z\d+.-]*:/i.test(normalized) && !/^[a-z]:\//i.test(normalized)) return normalized;

  const prefixed = /^[a-z]:\//i.test(normalized)
    ? `file:///${normalized}`
    : normalized.startsWith("//")
      ? `file:${normalized}`
      : `file:///${normalized.replace(/^\/+/, "")}`;
  return encodeURI(prefixed).replace(/#/g, "%23");
}

export function buildWindowsToastXml(content: WindowsToastContent): string {
  const launchUri = content.launchUri?.trim() || smartWorkspaceLaunchUri(content.action);
  const launch = ` launch="${escapeXml(launchUri)}" activationType="protocol"`;
  const persistence = content.persistent ? " scenario=\"reminder\" duration=\"long\"" : "";
  const image = content.imageUri
    ? `<image placement="appLogoOverride" hint-crop="none" src="${escapeXml(content.imageUri)}"/>`
    : "";
  const actions = content.action === "flashnote"
    ? `<actions><input id="${FLASHNOTE_TOAST_INPUT_ID}" type="text"/><action content="记下" arguments="capture" activationType="foreground" hint-inputId="${FLASHNOTE_TOAST_INPUT_ID}"/><action content="关闭" arguments="dismiss" activationType="system"/></actions>`
    : "";

  const bodyText = content.body ? `<text>${escapeXml(content.body)}</text>` : "";
  return `<toast${launch}${persistence}><visual><binding template="ToastGeneric">${image}<text>${escapeXml(content.title)}</text>${bodyText}</binding></visual>${actions}</toast>`;
}

export function parseWindowsToastActivation(line: string): WindowsToastActivation | null {
  try {
    const value = JSON.parse(line) as { kind?: unknown; argument?: unknown; input?: unknown };
    if (value.kind !== "activated" || typeof value.argument !== "string" || !value.input || typeof value.input !== "object" || Array.isArray(value.input)) return null;
    const input: Record<string, string> = {};
    for (const [key, item] of Object.entries(value.input as Record<string, unknown>)) {
      if (typeof item === "string") input[key] = item;
    }
    return { kind: "activated", argument: value.argument, input };
  } catch {
    return null;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
