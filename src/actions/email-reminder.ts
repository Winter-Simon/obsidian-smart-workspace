import { t, type MessageKey } from "../i18n/messages";
import { createIdSuffix } from "../utils/stable-id";
import { normalizeHeaderControls } from "../utils/ascii-controls";
import * as timers from "node:timers";
import type { Socket } from "net";
import type { TLSSocket } from "tls";
import type { SmartHomepageSettings, SmartMailProvider, SmartMailSecurity } from "../settings/model";

export interface MailCredentialState {
  encryptedSecret: string;
  fingerprint: string;
  updatedAt: number;
}

export const DEFAULT_MAIL_CREDENTIAL_STATE: MailCredentialState = {
  encryptedSecret: "",
  fingerprint: "",
  updatedAt: 0
};

export interface MailProviderPreset {
  id: Exclude<SmartMailProvider, "custom">;
  label: string;
  host: string;
  port: number;
  security: SmartMailSecurity;
  helpKey: MessageKey;
}

export const MAIL_PROVIDER_PRESETS: Record<Exclude<SmartMailProvider, "custom">, MailProviderPreset> = {
  qq: {
    id: "qq",
    label: "QQ 邮箱",
    host: "smtp.qq.com",
    port: 465,
    security: "ssl",
    helpKey: "reminder.providerHelpqq"
  },
  netease163: {
    id: "netease163",
    label: "网易 163 邮箱",
    host: "smtp.163.com",
    port: 465,
    security: "ssl",
    helpKey: "reminder.providerHelp163"
  },
  netease126: {
    id: "netease126",
    label: "网易 126 邮箱",
    host: "smtp.126.com",
    port: 465,
    security: "ssl",
    helpKey: "reminder.providerHelp126"
  }
};

export interface ResolvedSmtpConfiguration {
  host: string;
  port: number;
  security: SmartMailSecurity;
  username: string;
  from: string;
  to: string;
}

export interface LocalMailMessage {
  subject: string;
  body: string;
  fromName?: string;
}

export function todoReminderMailMessage(todoText: string, reminderAt: string, description = ""): LocalMailMessage {
  const time = /(?:^|\s)(\d{1,2}:\d{2})$/.exec(reminderAt.trim())?.[1] ?? reminderAt.trim();
  const title = stripHeaderBreaks(todoText).slice(0, 150) || "待办";
  const body = description.trim() || "该待办今天即将到期。";
  return {
    subject: `${title} · ${time}`,
    body: `${body}\n\n由 Smart WorkSpace 本地提醒发送`
  };
}

interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

interface SmtpResponse {
  code: number;
  text: string;
}

const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const SMTP_TIMEOUT_MS = 15_000;

export function resolveSmtpConfiguration(settings: SmartHomepageSettings): ResolvedSmtpConfiguration {
  const preset = settings.mailProvider === "custom" ? null : MAIL_PROVIDER_PRESETS[settings.mailProvider];
  const from = normalizeEmail(settings.mailSenderAddress);
  const to = normalizeEmail(settings.mailRecipientAddress) || from;
  const username = (settings.mailSmtpUsername || from).trim();
  return {
    // Presets provide defaults, not hard overrides: users may expand Advanced
    // and replace a host/port/security value for a provider-specific account.
    host: (settings.mailSmtpHost || preset?.host || "").trim(),
    port: Math.round(Number(settings.mailSmtpPort)) || preset?.port || 465,
    security: settings.mailSmtpSecurity || preset?.security || "ssl",
    username,
    from,
    to
  };
}

export function validateSmtpConfiguration(settings: SmartHomepageSettings): ResolvedSmtpConfiguration {
  const config = resolveSmtpConfiguration(settings);
  if (!EMAIL_RE.test(config.from)) throw new Error(t('reminder.invalidFrom'));
  if (!EMAIL_RE.test(config.to)) throw new Error(t('reminder.invalidTo'));
  if (!config.username || /[\r\n]/.test(config.username)) throw new Error(t('reminder.invalidUser'));
  if (!HOST_RE.test(config.host)) throw new Error(t('reminder.invalidHost'));
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error(t('reminder.invalidPort'));
  if (config.security !== "ssl" && config.security !== "starttls") throw new Error(t('reminder.invalidSecurity'));
  return config;
}

export function mailCredentialFingerprint(settings: SmartHomepageSettings): string {
  const config = resolveSmtpConfiguration(settings);
  return [settings.mailProvider, config.username.toLocaleLowerCase(), config.host.toLocaleLowerCase(), config.port, config.security].join("|");
}

export function hasMatchingMailCredential(state: MailCredentialState, settings: SmartHomepageSettings): boolean {
  return Boolean(state.encryptedSecret && state.fingerprint === mailCredentialFingerprint(settings));
}

export function encryptMailSecret(secret: string): string {
  const clean = secret.trim();
  if (!clean) throw new Error("授权码不能为空。");
  const storage = resolveElectronSafeStorage();
  if (!storage?.isEncryptionAvailable()) throw new Error("当前环境无法使用系统安全存储，未保存授权码。");
  return storage.encryptString(clean).toString("base64");
}

export function decryptMailSecret(state: MailCredentialState, settings: SmartHomepageSettings): string {
  if (!hasMatchingMailCredential(state, settings)) throw new Error("当前邮箱配置尚未保存匹配的授权码。");
  const storage = resolveElectronSafeStorage();
  if (!storage?.isEncryptionAvailable()) throw new Error("当前环境无法使用系统安全存储，不能读取邮箱授权码。");
  try {
    return storage.decryptString(Buffer.from(state.encryptedSecret, "base64"));
  } catch {
    throw new Error("已保存的邮箱授权码无法在当前系统账户中解密，请重新保存授权码。");
  }
}

export function mailCredentialStorageAvailable(): boolean {
  try {
    return resolveElectronSafeStorage()?.isEncryptionAvailable() === true;
  } catch {
    return false;
  }
}

export async function sendLocalSmtpMail(settings: SmartHomepageSettings, secret: string, message: LocalMailMessage): Promise<void> {
  const config = validateSmtpConfiguration(settings);
  if (!secret.trim()) throw new Error("邮箱授权码为空。");
  const socket = await openSmtpSocket(config);
  try {
    await expectResponse(socket, [220]);
    await command(socket, "EHLO smart-workspace.local", [250]);
    let transport: Socket = socket;
    if (config.security === "starttls") {
      await command(transport, "STARTTLS", [220]);
      transport = await upgradeToTls(transport, config.host);
      await command(transport, "EHLO smart-workspace.local", [250]);
    }
    await command(transport, "AUTH LOGIN", [334]);
    await command(transport, Buffer.from(config.username, "utf8").toString("base64"), [334]);
    await command(transport, Buffer.from(secret, "utf8").toString("base64"), [235]);
    await command(transport, `MAIL FROM:<${config.from}>`, [250]);
    await command(transport, `RCPT TO:<${config.to}>`, [250, 251]);
    await command(transport, "DATA", [354]);
    transport.write(`${dotStuff(buildMailMessage(config, message))}\r\n.\r\n`);
    const accepted = await readResponse(transport);
    ensureCode(accepted, [250]);
    try {
      await command(transport, "QUIT", [221]);
    } catch {
      // The message was already accepted. Some providers close immediately.
    }
    transport.end();
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export function buildMailMessage(config: ResolvedSmtpConfiguration, message: LocalMailMessage): string {
  const { subject, body: content, fromName } = normalizeMailMessage(message);
  const body = Buffer.from(content.replace(/\n/g, "\r\n"), "utf8").toString("base64");
  const wrappedBody = body.match(/.{1,76}/g)?.join("\r\n") ?? "";
  return [
    `From: ${fromName === "Smart WorkSpace" ? fromName : encodeMimeHeader(fromName)} <${config.from}>`,
    `To: <${config.to}>`,
    `Subject: ${encodeMimeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${mailMessageId()}@smart-workspace.local>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "X-Mailer: Smart WorkSpace",
    "",
    wrappedBody
  ].join("\r\n");
}

export function normalizeMailMessage(message: LocalMailMessage): Required<LocalMailMessage> {
  const header = (value: string | undefined, max: number) =>
    Array.from(normalizeHeaderControls(value ?? "").trim()).slice(0, max).join("");
  return { subject: header(message.subject, 180) || "Smart WorkSpace 待办提醒",
    body: message.body.replace(/\r\n?/g, "\n"),
    fromName: header(message.fromName, 80) || "Smart WorkSpace" };
}

function encodeMimeHeader(value: string): string {
  const encode = (part: string) => `=?UTF-8?B?${Buffer.from(part, "utf8").toString("base64")}?=`;
  const words: string[] = [];
  let part = "", bytes = 0;
  for (const character of value) {
    const length = Buffer.byteLength(character, "utf8");
    if (bytes + length > 42) {
      words.push(encode(part));
      part = "";
      bytes = 0;
    }
    part += character;
    bytes += length;
  }
  if (part) words.push(encode(part));
  return words.join("\r\n ");
}

function normalizeEmail(value: string): string {
  return String(value ?? "").trim().toLocaleLowerCase();
}

function stripHeaderBreaks(value: string): string {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim();
}

function resolveElectronSafeStorage(): SafeStorageLike | null {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const electron = runtimeWindow.require?.("electron") as {
      safeStorage?: SafeStorageLike;
      remote?: { safeStorage?: SafeStorageLike; require?: (id: string) => unknown };
    } | undefined;
    if (electron?.safeStorage) return electron.safeStorage;
    if (electron?.remote?.safeStorage) return electron.remote.safeStorage;
    const legacyRemoteElectron = electron?.remote?.require?.("electron") as { safeStorage?: SafeStorageLike } | undefined;
    if (legacyRemoteElectron?.safeStorage) return legacyRemoteElectron.safeStorage;
    const remote = runtimeWindow.require?.("@electron/remote") as { require?: (id: string) => unknown } | undefined;
    const remoteElectron = remote?.require?.("electron") as { safeStorage?: SafeStorageLike } | undefined;
    return remoteElectron?.safeStorage ?? null;
  } catch {
    return null;
  }
}

function resolveNodeSmtpRuntime(): { net: typeof import("net"); tls: typeof import("tls") } {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const net = runtimeWindow.require?.("net") as typeof import("net") | undefined;
    const tls = runtimeWindow.require?.("tls") as typeof import("tls") | undefined;
    if (net?.connect && tls?.connect) return { net, tls };
  } catch {
    // Fall through to the explicit platform error below.
  }
  throw new Error("当前平台不支持本地 SMTP；请在桌面版 Obsidian 中使用邮件提醒。");
}

function mailMessageId(): string {
  return createIdSuffix();
}

async function openSmtpSocket(config: ResolvedSmtpConfiguration): Promise<Socket> {
  const runtime = resolveNodeSmtpRuntime();
  if (config.security === "ssl") {
    const socket = runtime.tls.connect({ host: config.host, port: config.port, servername: config.host, rejectUnauthorized: true });
    await waitForSocket(socket, "secureConnect");
    socket.setTimeout(SMTP_TIMEOUT_MS, () => socket.destroy(new Error("SMTP 连接超时。")));
    socket.setNoDelay(true);
    return socket;
  }
  const socket = runtime.net.connect({ host: config.host, port: config.port });
  await waitForSocket(socket, "connect");
  socket.setTimeout(SMTP_TIMEOUT_MS, () => socket.destroy(new Error("SMTP 连接超时。")));
  socket.setNoDelay(true);
  return socket;
}

async function upgradeToTls(socket: Socket, host: string): Promise<TLSSocket> {
  const tlsSocket = resolveNodeSmtpRuntime().tls.connect({ socket, servername: host, rejectUnauthorized: true });
  await waitForSocket(tlsSocket, "secureConnect");
  tlsSocket.setTimeout(SMTP_TIMEOUT_MS, () => tlsSocket.destroy(new Error("SMTP TLS 连接超时。")));
  return tlsSocket;
}

function waitForSocket(socket: Socket, event: "connect" | "secureConnect"): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off(event, onReady);
      socket.off("error", onError);
    };
    const onReady = () => { cleanup(); resolve(); };
    const onError = (error: Error) => { cleanup(); reject(error); };
    socket.once(event, onReady);
    socket.once("error", onError);
  });
}

async function command(socket: Socket, text: string, expected: number[]): Promise<SmtpResponse> {
  socket.write(`${text}\r\n`);
  const response = await readResponse(socket);
  ensureCode(response, expected);
  return response;
}

async function expectResponse(socket: Socket, expected: number[]): Promise<SmtpResponse> {
  const response = await readResponse(socket);
  ensureCode(response, expected);
  return response;
}

function readResponse(socket: Socket): Promise<SmtpResponse> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = timers.setTimeout(() => finish(new Error("等待 SMTP 响应超时。")), SMTP_TIMEOUT_MS);
    const onData = (chunk: Buffer | string) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        const match = /^(\d{3})\s(.*)$/.exec(lines[index]);
        if (!match) continue;
        cleanup();
        resolve({ code: Number(match[1]), text: lines.slice(0, index + 1).join("\n") });
        return;
      }
    };
    const onError = (error: Error) => finish(error);
    const onClose = () => finish(new Error("SMTP 连接已关闭。"));
    const cleanup = () => {
      timers.clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const finish = (error: Error) => { cleanup(); reject(error); };
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

function ensureCode(response: SmtpResponse, expected: number[]): void {
  if (expected.includes(response.code)) return;
  const firstLine = response.text.split("\n").pop()?.replace(/[\r\n]/g, " ").slice(0, 220) ?? "";
  throw new Error(`SMTP 返回 ${response.code}：${firstLine}`);
}

function dotStuff(message: string): string {
  return message.replace(/(^|\r\n)\./g, "$1..");
}
