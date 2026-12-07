/** SW-020 reminder facts. Todo.reminderAt alone owns scheduling; this file owns
 * only preferences, addressing, templates and receipt history. */
import { reminderDraftFromValue, serializeReminderDraft } from '../data/todo-reminder';
import type { Todo } from './model';
import type { MailCredentialState } from '../actions/email-reminder';
import type { SmartMailProvider, SmartMailSecurity } from '../settings/model';

export type ReminderDeliveryState = 'pending' | 'sent' | 'missed' | 'failed' | 'unknown';
export interface ReminderContact { id: string; name: string; email: string }
export interface ReminderSmtpSettings {
  provider: SmartMailProvider;
  from: string;
  host: string;
  port: number;
  security: SmartMailSecurity;
  username: string;
}
export interface ReminderSettings {
  enabled: boolean;
  systemNotificationsEnabled: boolean;
  defaultRecipients: string[];
  personalRecipient?: string;
  contacts: ReminderContact[];
  selfSenderName: string;
  otherSenderName: string;
  subjectTemplate: string;
  /** Message body; persisted under the original V1 key. */
  template: string;
  replyTo?: string;
  graceMinutes: number;
  smtp: ReminderSmtpSettings;
}
export interface ReminderOverride {
  todoId: string;
  recipients?: string[];
  subjectTemplate?: string;
  template?: string;
  enabled?: boolean;
  systemEnabled?: boolean;
  scheduleUpdatePending?: true | 'enabled';
}
export interface ReminderDelivery {
  key: string;
  todoId: string;
  version: string;
  reminderAt: string;
  recipient: string;
  state: ReminderDeliveryState;
  attemptedAt: number;
  sentAt?: number;
  error?: string;
  attempts?: number;
  manualConfirmedAt?: number;
}
export interface ReminderSystemDelivery {
  key: string;
  todoId: string;
  version: string;
  reminderAt: string;
  state: ReminderDeliveryState;
  attemptedAt: number;
  sentAt?: number;
  error?: string;
  attempts?: number;
  manualConfirmedAt?: number;
}
export interface ReminderPersisted {
  version: 1;
  settings: ReminderSettings;
  overrides: Record<string, ReminderOverride>;
  deliveries: Record<string, ReminderDelivery>;
  systemDeliveries: Record<string, ReminderSystemDelivery>;
  connectionTest?: { fingerprint: string; testedAt: number };
  credential: MailCredentialState;
}
export const REMINDER_VARIABLES = ['任务名称', '任务描述', '计划日期', '提醒时间', '项目名称'] as const;
export const DEFAULT_REMINDER_SUBJECT = '{{任务名称}}';
export const DEFAULT_REMINDER_TEMPLATE = '{{任务描述}}';
export const DEFAULT_SELF_SENDER_NAME = '我的待办';
export const DEFAULT_OTHER_SENDER_NAME = 'Smart WorkSpace';
export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false, systemNotificationsEnabled: true, defaultRecipients: [], contacts: [],
  selfSenderName: DEFAULT_SELF_SENDER_NAME, otherSenderName: DEFAULT_OTHER_SENDER_NAME,
  subjectTemplate: DEFAULT_REMINDER_SUBJECT,
  template: DEFAULT_REMINDER_TEMPLATE, graceMinutes: 5,
  smtp: { provider: 'custom', from: '', host: '', port: 465, security: 'ssl', username: '' },
};
export const EMPTY_REMINDER_CREDENTIAL: MailCredentialState = {
  encryptedSecret: '', fingerprint: '', updatedAt: 0,
};
const EMAIL = /^[^\s<>@|]+@[^\s<>@|]+\.[^\s<>@|]+$/;
export function validReminderAt(value: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$/.test(value)) return false;
  const draft = reminderDraftFromValue(value);
  return draft !== null && serializeReminderDraft(draft) === value;
}
export function reminderInstant(value: string): number | null {
  if (!validReminderAt(value)) return null;
  const ms = new Date(value.replace(' ', 'T') + ':00').getTime();
  return Number.isFinite(ms) ? ms : null;
}
export function recipientEmail(value: string): string {
  const normalized = value.trim().toLocaleLowerCase();
  if (!EMAIL.test(normalized) || normalized.length > 254) throw new Error('收件邮箱地址格式无效。');
  return normalized;
}
export function uniqueRecipients(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean).map(recipientEmail))];
}
export function deliveryKey(todoId: string, version: string, recipient: string): string {
  return todoId + '|' + version + '|' + recipientEmail(recipient);
}
export function systemDeliveryKey(todoId: string, version: string): string {
  return todoId + '|' + version + '|system';
}
const string = (v: unknown, max = 2000) => typeof v === 'string' ? v.slice(0, max) : '';
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const addresses = (v: unknown) => Array.isArray(v) ? [...new Set(v.flatMap(x => {
  if (typeof x !== 'string') return [];
  try { return [recipientEmail(x)]; } catch { return []; }
}))] : [];
export function emptyReminderData(): ReminderPersisted {
  return { version: 1, settings: structuredClone(DEFAULT_REMINDER_SETTINGS),
    overrides: {}, deliveries: {}, systemDeliveries: {}, credential: { ...EMPTY_REMINDER_CREDENTIAL } };
}
/** Load only THIS isolated plugin's saved reminder namespace. Ignore unknown
 * fields, never deserialize task content into the reminder state. */
export function normalizeReminderData(raw: unknown): ReminderPersisted {
  const state = emptyReminderData();
  const value = object(raw), options = object(value.settings), smtp = object(options.smtp);
  const provider = options.smtp && ['qq', 'netease163', 'netease126', 'custom'].includes(string(smtp.provider))
    ? string(smtp.provider) as SmartMailProvider : 'custom';
  state.settings = {
    enabled: options.enabled === true,
    systemNotificationsEnabled: options.systemNotificationsEnabled !== false,
    defaultRecipients: addresses(options.defaultRecipients),
    ...(typeof options.personalRecipient === 'string' ? { personalRecipient: string(options.personalRecipient, 254) } : {}),
    contacts: Array.isArray(options.contacts) ? options.contacts.flatMap(contact => {
      const c = object(contact);
      try { return [{ id: string(c.id, 100), name: string(c.name, 100), email: recipientEmail(string(c.email)) }]; }
      catch { return []; }
    }).filter(contact => contact.id) : [],
    selfSenderName: string(options.selfSenderName, 160).trim() || DEFAULT_SELF_SENDER_NAME,
    otherSenderName: string(options.otherSenderName, 160).trim() || DEFAULT_OTHER_SENDER_NAME,
    subjectTemplate: string(options.subjectTemplate, 2000).trim() || DEFAULT_REMINDER_SUBJECT,
    template: string(options.template, 12000) || DEFAULT_REMINDER_TEMPLATE,
    replyTo: string(options.replyTo, 254),
    graceMinutes: Number.isInteger(options.graceMinutes) ? Math.max(0, Math.min(120, Number(options.graceMinutes))) : 5,
    smtp: {
      provider,
      from: string(smtp.from, 254),
      host: string(smtp.host, 253),
      port: Number.isInteger(smtp.port) ? Number(smtp.port) : 465,
      security: smtp.security === 'starttls' ? 'starttls' : 'ssl',
      username: string(smtp.username, 254),
    },
  };
  for (const [todoId, item] of Object.entries(object(value.overrides))) {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(todoId)) continue;
    const o = object(item);
    state.overrides[todoId] = { todoId, ...(Array.isArray(o.recipients) ? { recipients: addresses(o.recipients) } : {}),
      ...(typeof o.subjectTemplate === 'string' && o.subjectTemplate.trim() ? { subjectTemplate: o.subjectTemplate.slice(0, 2000) } : {}),
      ...(typeof o.template === 'string' ? { template: o.template.slice(0, 12000) } : {}),
      ...(typeof o.enabled === 'boolean' ? { enabled: o.enabled } : {}),
      ...(typeof o.systemEnabled === 'boolean' ? { systemEnabled: o.systemEnabled } : {}),
      ...(o.scheduleUpdatePending === true || o.scheduleUpdatePending === 'enabled'
        ? { scheduleUpdatePending: o.scheduleUpdatePending } : {}) };
  }
  for (const [key, item] of Object.entries(object(value.deliveries))) {
    const d = object(item), recipient = string(d.recipient, 254), version = string(d.version, 16);
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(string(d.todoId)) || !validReminderAt(version)
      || !['pending', 'sent', 'missed', 'failed', 'unknown'].includes(string(d.state))) continue;
    try {
      if (deliveryKey(string(d.todoId), version, recipient) !== key) continue;
      state.deliveries[key] = { key, todoId: string(d.todoId), version,
        reminderAt: version, recipient: recipientEmail(recipient),
        state: d.state as ReminderDeliveryState,
        attemptedAt: typeof d.attemptedAt === 'number' && Number.isFinite(d.attemptedAt) ? d.attemptedAt : 0,
        ...(typeof d.sentAt === 'number' && Number.isFinite(d.sentAt) ? { sentAt: d.sentAt } : {}),
        ...(typeof d.error === 'string' ? { error: d.error.slice(0, 450) } : {}),
        attempts: Number.isInteger(d.attempts) ? Math.min(Math.max(0, Number(d.attempts)), 1000) : 0,
        ...(typeof d.manualConfirmedAt === 'number' ? { manualConfirmedAt: d.manualConfirmedAt } : {}),
      };
    } catch { /* reject malformed stored address */ }
  }
  for (const [key, item] of Object.entries(object(value.systemDeliveries))) {
    const d = object(item), todoId = string(d.todoId), version = string(d.version, 16);
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(todoId) || !validReminderAt(version)
      || systemDeliveryKey(todoId, version) !== key
      || !['pending', 'sent', 'missed', 'failed', 'unknown'].includes(string(d.state))) continue;
    state.systemDeliveries[key] = { key, todoId, version, reminderAt: version,
      state: d.state as ReminderDeliveryState,
      attemptedAt: typeof d.attemptedAt === 'number' && Number.isFinite(d.attemptedAt) ? d.attemptedAt : 0,
      ...(typeof d.sentAt === 'number' && Number.isFinite(d.sentAt) ? { sentAt: d.sentAt } : {}),
      ...(typeof d.error === 'string' ? { error: d.error.slice(0, 450) } : {}),
      attempts: Number.isInteger(d.attempts) ? Math.min(Math.max(0, Number(d.attempts)), 1000) : 0,
      ...(typeof d.manualConfirmedAt === 'number' && Number.isFinite(d.manualConfirmedAt)
        ? { manualConfirmedAt: d.manualConfirmedAt } : {}),
    };
  }
  const connectionTest = object(value.connectionTest);
  if (typeof connectionTest.fingerprint === 'string' && connectionTest.fingerprint.length <= 1024
    && typeof connectionTest.testedAt === 'number' && Number.isFinite(connectionTest.testedAt)) {
    state.connectionTest = { fingerprint: connectionTest.fingerprint, testedAt: connectionTest.testedAt };
  }
  const credential = object(value.credential);
  state.credential = { encryptedSecret: string(credential.encryptedSecret, 8192),
    fingerprint: string(credential.fingerprint, 1024),
    updatedAt: typeof credential.updatedAt === 'number' && Number.isFinite(credential.updatedAt) ? credential.updatedAt : 0 };
  return state;
}
export function templateText(template: string, task: Pick<Todo,
  'title' | 'description' | 'scheduledDate' | 'reminderAt'>, projectName: string): string {
  const values: Record<(typeof REMINDER_VARIABLES)[number], string> = {
    '任务名称': task.title || '', '任务描述': task.description || '',
    '计划日期': task.scheduledDate || '', '提醒时间': task.reminderAt || '',
    '项目名称': projectName || '',
  };
  return template.replace(/\{\{(任务名称|任务描述|计划日期|提醒时间|项目名称)\}\}/g,
    (_, field: keyof typeof values) => values[field]);
}
