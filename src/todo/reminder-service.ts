import { setTimeout as setSocketDeadline, clearTimeout as clearSocketDeadline } from 'node:timers';
import { localizeDefaultText, t } from '../i18n/messages';
/** SW-020: one lifecycle-owned scheduler, with crash-durable recipient receipts. */
import { connect as connectNet, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { buildMailMessage, mailCredentialFingerprint, normalizeMailMessage, validateSmtpConfiguration, type ResolvedSmtpConfiguration,
  type LocalMailMessage } from '../actions/email-reminder';
import { DEFAULT_SETTINGS, type SmartHomepageSettings } from '../settings/model';
import type { Todo } from './model';
import { deliveryKey, emptyReminderData, normalizeReminderData, recipientEmail,
  reminderInstant, templateText, uniqueRecipients, validReminderAt,
  systemDeliveryKey, type ReminderDelivery, type ReminderOverride, type ReminderPersisted,
  type ReminderSystemDelivery,
  type ReminderSettings } from './reminder-config';

export interface ReminderSendResult { state: 'sent' | 'failed' | 'unknown'; error?: string }
export type ReminderSender = (config: ResolvedSmtpConfiguration, secret: string,
  message: LocalMailMessage, options?: { allowLoopbackPlaintext?: boolean; timeoutMs?: number; signal?: AbortSignal }) => Promise<ReminderSendResult>;
export type ReminderSystemNotifier = (title: string, body: string, todoId: string) =>
  Promise<{ system: boolean; reason?: string }>;
export interface ReminderConnectionStatus {
  state: 'not-configured' | 'needs-credential' | 'needs-test' | 'connected';
  message: string;
  sender: string;
  recipient: string;
  testedAt?: number;
}
export type ReminderMailTemplates = Pick<ReminderSettings, 'subjectTemplate' | 'template'>;
interface ReminderPreviewOptions extends Partial<ReminderMailTemplates> {
  recipient?: string;
  reminderAt?: string;
}
export interface ReminderMailPreview extends Required<LocalMailMessage> {
  sender: string;
  recipient: string;
}
export interface ReminderServiceOptions {
  canDeliver?: (todoId:string,channel:'mail'|'system')=>boolean;
  ownsMail?:()=>boolean;
  /** Recheck immediately before a notification or external mail transport. */
  assertAllowed?: () => void;
  canScan?: () => boolean;
  readTodos(): Todo[];
  readTodo(id: string): Todo | null;
  projectName(projectId: string | null): string;
  persist(data: ReminderPersisted): Promise<void>;
  credential(settings: SmartHomepageSettings, data: ReminderPersisted): string;
  credentialStatus(settings: SmartHomepageSettings, data: ReminderPersisted): string | null;
  now?: () => Date;
  intervalMs?: number;
  send?: ReminderSender;
  notifySystem?: ReminderSystemNotifier;
  /** Test-only: MUST be used with 127.0.0.1 or ::1; never enabled by plugin. */
  testLoopbackPlaintext?: boolean;
}
const shortError = (error: unknown) => (error instanceof Error ? error.message : '未知发送故障').slice(0, 320);
const active = (task: Todo | null, version: string): task is Todo =>
  !!task && !task.completed && !task.deleted && task.reminderAt === version;
interface PreparedMail {
  pending: ReminderDelivery;
  config: ResolvedSmtpConfiguration;
  secret: string;
}
export function reminderMailSettings(settings: ReminderSettings, recipient: string): SmartHomepageSettings {
  return { ...DEFAULT_SETTINGS, mailProvider: settings.smtp.provider,
    mailSenderAddress: settings.smtp.from, mailRecipientAddress: recipient,
    mailSmtpHost: settings.smtp.host, mailSmtpPort: settings.smtp.port,
    mailSmtpSecurity: settings.smtp.security, mailSmtpUsername: settings.smtp.username };
}
export class TodoReminderService {
  private state: ReminderPersisted;
  private queued = 0;
  private serial: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private timer: number | null = null;
  private running = false;
  private disposed = false;
  private readonly activeSends = new Set<AbortController>();
  private readonly liveMailKeys = new Set<string>();
  private readonly manualMail = new Set<Promise<void>>();
  private scanning: Promise<void> | null = null;
  lastError = '';
  constructor(private readonly options: ReminderServiceOptions, raw: unknown = null) {
    this.state = raw === null ? emptyReminderData() : normalizeReminderData(raw);
  }
  /** Settings search must not copy task overrides or the reminder delivery log. */
  settingsSnapshot(): ReminderSettings { return structuredClone(this.state.settings); }
  snapshot(): ReminderPersisted { return structuredClone(this.state); }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener); return () => this.listeners.delete(listener);
  }
  private notify(): void { for (const listener of this.listeners) listener(); }
  get busy(): boolean {
    return !!(this.queued || this.manualMail.size || this.scanning || this.activeSends.size);
  }
  receive(raw: unknown): void {
    if (this.busy || this.disposed) throw Error('Reminder operation in progress');
    this.state = normalizeReminderData(raw);
    this.notify();
  }
  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    this.queued++;
    const next = this.serial.then(async () => {
      if (this.disposed) throw Error('提醒服务已卸载');
      return action();
    });
    this.serial = next.then(() => { this.queued--; }, error => { this.queued--; this.lastError = shortError(error); this.notify(); });
    return next;
  }
  private async store(next: ReminderPersisted): Promise<void> {
    if (this.disposed) throw Error('提醒服务已卸载，拒绝新的持久化');
    // Do not advance in-memory state if saveData fails, especially for pending.
    await this.options.persist(structuredClone(next));
    this.state = next;
    this.lastError = '';
    this.notify();
  }
  private async record(delivery: ReminderDelivery): Promise<void> {
    const next = this.snapshot();
    next.deliveries[delivery.key] = delivery;
    await this.store(next);
  }
  updateSettings(patch: Partial<ReminderSettings>): Promise<void> {
    return this.enqueue(async () => {
      const next = this.snapshot();
      next.settings = normalizeReminderData({ settings: {
        ...next.settings, ...patch, smtp: { ...next.settings.smtp, ...patch.smtp },
      } }).settings;
      await this.store(next);
    });
  }
  setOverride(todoId: string, patch: Partial<Omit<ReminderOverride, 'todoId'>>): Promise<void> {
    return this.enqueue(async () => {
      if (!this.options.readTodo(todoId)) throw Error('任务不存在');
      const next = this.snapshot(), old = next.overrides[todoId] ?? { todoId };
      next.overrides[todoId] = { ...old, ...patch, todoId,
        ...(patch.recipients ? { recipients: uniqueRecipients(patch.recipients) } : {}) };
      await this.store(next);
    });
  }
  updateSchedule(todoId: string, value: string, change: Pick<ReminderOverride, 'recipients' | 'enabled' | 'systemEnabled'> | null,
    writeSchedule: () => Promise<void | (() => Promise<unknown>)>): Promise<void> {
    return this.enqueue(async () => {
      const task = this.options.readTodo(todoId);
      if (!task) throw Error('任务不存在');
      const previousTime = task.reminderAt;
      const previousOverride = this.state.overrides[todoId];
      const before = this.state.overrides[todoId] ?? { todoId };
      const confirmsRecipients = change !== null && Object.hasOwn(change, 'recipients');
      if (value && before.scheduleUpdatePending === true && !confirmsRecipients)
        throw Error('发送仍暂停。请重新选择提醒本人或联系人，再保存提醒。');
      if (value && before.scheduleUpdatePending === 'enabled'
        && change?.enabled === undefined && change?.systemEnabled === undefined)
        throw Error('发送仍暂停。请重新确认本任务通知渠道设置，再保存提醒。');
      const pending = confirmsRecipients ? true
        : change?.enabled !== undefined || change?.systemEnabled !== undefined ? 'enabled' : undefined;
      if (pending && (!before.scheduleUpdatePending || (pending === true && before.scheduleUpdatePending === 'enabled'))) {
        const paused = this.snapshot();
        paused.overrides[todoId] = { ...before, scheduleUpdatePending: pending };
        await this.store(paused);
      }
      let restoreSchedule: void | (() => Promise<unknown>) = undefined;
      try {
        restoreSchedule = await writeSchedule();
        if (this.options.readTodo(todoId)?.reminderAt !== value) throw Error('提醒时间未确认');
        if (change || before.scheduleUpdatePending) {
          const next = this.snapshot();
          const override = { ...before };
          delete override.scheduleUpdatePending;
          if (change && Object.hasOwn(change, 'recipients')) {
            if (change.recipients) override.recipients = uniqueRecipients(change.recipients);
            else delete override.recipients;
          }
          if (change?.enabled !== undefined) override.enabled = change.enabled;
          if (change?.systemEnabled !== undefined) override.systemEnabled = change.systemEnabled;
          next.overrides[todoId] = override;
          await this.store(next);
        }
      } catch (error) {
        if (restoreSchedule && value !== previousTime && this.options.readTodo(todoId)?.reminderAt === value) {
          try { await restoreSchedule(); }
          catch (restoreError) {
            throw Error(`${shortError(error)}；未能确认原提醒已恢复，提醒发送已暂停。`, { cause: restoreError });
          }
          if (this.options.readTodo(todoId)?.reminderAt === previousTime && !before.scheduleUpdatePending) {
            const next = this.snapshot();
            if (previousOverride) next.overrides[todoId] = previousOverride;
            else delete next.overrides[todoId];
            try { await this.store(next); }
            catch { /* Leave the durable send fence in place when persistence is unavailable. */ }
          }
        }
        if (this.state.overrides[todoId]?.scheduleUpdatePending)
          throw Error(`${shortError(error)}；提醒更新未完成，发送已暂停。请重新保存或清除提醒。`, { cause: error });
        throw error;
      }
    });
  }
  setCredential(encryptedSecret: string, fingerprint: string): Promise<void> {
    return this.enqueue(async () => {
      const next = this.snapshot();
      next.credential = { encryptedSecret, fingerprint, updatedAt: this.now() };
      await this.store(next);
    });
  }
  async sendConnectionTest(): Promise<void> {
    if (this.disposed) throw Error('提醒服务已卸载');
    const state = this.state;
    const recipient = this.defaultRecipient(state.settings);
    const settings = reminderMailSettings(state.settings, recipient);
    const config = validateSmtpConfiguration(settings);
    const blocked = this.options.credentialStatus(settings, state);
    if (blocked) throw Error(blocked);
    const secret = this.options.credential(settings, state);
    if (!secret.trim()) throw Error('邮箱授权码缺失');
    const controller = new AbortController();
    this.activeSends.add(controller);
    try {
      this.options.assertAllowed?.();
      const result = await (this.options.send ?? sendReminderSmtp)(config, secret, {
        subject: '[Smart WorkSpace] 邮件提醒连接测试',
        body: 'Smart WorkSpace 邮件提醒连接测试。收到此邮件即表示连接成功。',
        fromName: localizeDefaultText('reminder.defaultSelfSender', state.settings.selfSenderName),
      }, { allowLoopbackPlaintext: this.options.testLoopbackPlaintext === true, signal: controller.signal });
      if (result.state !== 'sent') throw Error(result.error ?? '测试邮件发送结果未确认');
      const fingerprint = this.connectionFingerprint(settings, state);
      await this.enqueue(async () => {
        const current = reminderMailSettings(this.state.settings, this.defaultRecipient());
        if (fingerprint !== this.connectionFingerprint(current, this.state)) {
          throw Error(`测试邮件已发至 ${config.to}。邮箱配置已变更，请用新配置重新测试。`);
        }
        const next = this.snapshot();
        next.connectionTest = { fingerprint, testedAt: this.now() };
        await this.store(next);
      });
    } finally {
      this.activeSends.delete(controller);
    }
  }
  private defaultRecipient(settings: ReminderSettings = this.state.settings): string {
    const { personalRecipient, defaultRecipients, smtp } = settings;
    return personalRecipient || defaultRecipients[0] || smtp.from;
  }
  private connectionFingerprint(settings: SmartHomepageSettings, state: ReminderPersisted): string {
    return [mailCredentialFingerprint(settings), settings.mailSenderAddress.trim().toLocaleLowerCase(),
      settings.mailRecipientAddress.trim().toLocaleLowerCase(), state.credential.updatedAt].join('|');
  }
  connectionStatus(): ReminderConnectionStatus {
    const state = this.state, recipient = this.defaultRecipient();
    const settings = reminderMailSettings(state.settings, recipient);
    const result = { sender: state.settings.smtp.from, recipient };
    try { validateSmtpConfiguration(settings); }
    catch (error) {
      return { ...result, state: 'not-configured',
        message: error instanceof Error ? error.message : t('reminder.incompleteConfig') };
    }
    let blocked: string | null;
    try { blocked = this.options.credentialStatus(settings, state); }
    catch (error) { blocked = shortError(error); }
    if (blocked) return { ...result, state: 'needs-credential', message: blocked };
    const fingerprint = this.connectionFingerprint(settings, state);
    if (state.connectionTest?.fingerprint === fingerprint) {
      const testedAt = state.connectionTest.testedAt;
      const stamp = testedAt ? new Date(testedAt).toLocaleString() : '';
      return { ...result, state: 'connected', testedAt,
        message: stamp ? t('reminder.verifiedAt', { stamp }) : t('reminder.verifiedConnection') };
    }
    return { ...result, state: 'needs-test', message: t('reminder.awaitingTest') };
  }
  private now() { return (this.options.now ?? (() => new Date()))().getTime(); }
  recipients(todoId: string): string[] {
    const settings = this.state.settings;
    const own = this.defaultRecipient(settings);
    const defaults = settings.personalRecipient ? [settings.personalRecipient]
      : settings.defaultRecipients.length ? settings.defaultRecipients : own ? [own] : [];
    return uniqueRecipients(this.state.overrides[todoId]?.recipients ?? defaults);
  }
  isExplicitlyAddressedToOthers(todoId: string): boolean {
    const override = this.state.overrides[todoId];
    const own = this.defaultRecipient().trim().toLowerCase();
    const recipients = override?.recipients;
    return Boolean(own && recipients?.length && !override?.scheduleUpdatePending
      && !recipients.includes(own));
  }
  enabled(todoId: string): boolean {
    if(this.options.canDeliver && !this.options.canDeliver(todoId,'mail'))return false;
    const override = this.state.overrides[todoId];
    return this.state.settings.enabled && !override?.scheduleUpdatePending && (override?.enabled ?? true);
  }
  systemEnabled(todoId: string): boolean {
    if(this.options.canDeliver && !this.options.canDeliver(todoId,'system'))return false;
    const override = this.state.overrides[todoId];
    return Boolean(this.options.notifySystem) && this.state.settings.systemNotificationsEnabled
      && !override?.scheduleUpdatePending && (override?.systemEnabled ?? true);
  }
  records(todoId: string): ReminderDelivery[] {
    const version = this.options.readTodo(todoId)?.reminderAt;
    return Object.values(this.state.deliveries)
      .filter(item => item.todoId === todoId && item.version === version)
      .sort((a, b) => a.recipient.localeCompare(b.recipient));
  }
  history(todoId: string): ReminderDelivery[] {
    return Object.values(this.state.deliveries).filter(item => item.todoId === todoId)
      .sort((a, b) => b.version.localeCompare(a.version) || a.recipient.localeCompare(b.recipient));
  }
  systemHistory(todoId: string): ReminderSystemDelivery[] {
    return Object.values(this.state.systemDeliveries).filter(item => item.todoId === todoId)
      .sort((a, b) => b.version.localeCompare(a.version));
  }
  preview(todoId: string, draft: ReminderPreviewOptions = {}): ReminderMailPreview {
    const task = this.options.readTodo(todoId);
    if (!task || task.deleted) throw Error('任务已删除或不存在');
    const { settings, overrides } = this.state;
    const override = overrides[todoId];
    return this.composeMail(settings, {
      subjectTemplate: draft.subjectTemplate ?? override?.subjectTemplate ?? settings.subjectTemplate,
      template: draft.template ?? override?.template ?? settings.template,
    }, { ...task, reminderAt: draft.reminderAt ?? task.reminderAt }, this.options.projectName(task.projectId),
    draft.recipient ?? this.recipients(todoId)[0] ?? '');
  }
  exampleMail(scenario: 'self' | 'other', draft: ReminderMailTemplates): ReminderMailPreview {
    const settings = this.state.settings;
    const self = this.defaultRecipient(settings).trim().toLowerCase() || 'me@example.test';
    const other = settings.contacts.find(contact => contact.email !== self)?.email
      ?? (self === 'colleague@example.test' ? 'teammate@example.test' : 'colleague@example.test');
    const sample = scenario === 'self' ? {
      title: '整理本周阅读笔记', description: '整理三篇文献的要点，列出下周要跟进的问题。',
    } : {
      title: '确认项目周报', description: '请补充本周进展和下周计划，发给项目组。',
    };
    const sampleSettings = { ...settings, personalRecipient: self,
      smtp: { ...settings.smtp, from: settings.smtp.from || 'workspace@example.test' } };
    return this.composeMail(sampleSettings, draft, { ...sample, scheduledDate: '2026-11-20',
      reminderAt: '2026-11-20 09:00' }, '每周工作', scenario === 'self' ? self : other);
  }
  private composeMail(settings: ReminderSettings, templates: ReminderMailTemplates,
    task: Parameters<typeof templateText>[1], projectName: string, recipient: string): ReminderMailPreview {
    const to = recipient.trim().toLocaleLowerCase();
    const isSelf = to === this.defaultRecipient(settings).trim().toLocaleLowerCase();
    return { ...normalizeMailMessage({
      subject: templateText(templates.subjectTemplate, task, projectName),
      body: templateText(templates.template, task, projectName),
      fromName: isSelf ? localizeDefaultText('reminder.defaultSelfSender', settings.selfSenderName) : settings.otherSenderName,
    }), sender: settings.smtp.from.trim().toLocaleLowerCase(), recipient: to };
  }
  blockedReason(todoId: string): string | null {
    if(this.options.canDeliver && !this.options.canDeliver(todoId,'mail'))return '请在指定的邮件发送端核对同步与待确认项。';
    const task = this.options.readTodo(todoId);
    if (!task || task.deleted) return '任务不存在或已删除';
    if (task.completed) return '已完成的任务不发送提醒';
    if (!validReminderAt(task.reminderAt)) return '尚未设置有效提醒时间';
    if (this.state.overrides[todoId]?.scheduleUpdatePending) return '提醒更新未完成，发送已暂停。请重新保存或清除提醒。';
    if (!this.state.settings.enabled) return '全局邮件提醒已关闭';
    if (this.state.overrides[todoId]?.enabled === false) return '本任务邮件提醒已关闭';
    const to = this.recipients(todoId);
    if (!to.length) return '尚未指定收件人';
    try {
      const settings = reminderMailSettings(this.state.settings, to[0]);
      validateSmtpConfiguration(settings);
      return this.options.credentialStatus(settings, this.state);
    } catch (error) { return shortError(error); }
  }
  systemBlockedReason(todoId: string): string | null {
    if(this.options.canDeliver&&!this.options.canDeliver(todoId,'system'))return '请先核对这条任务的同步冲突。';
    const task = this.options.readTodo(todoId);
    if (!task || task.deleted) return '任务不存在或已删除';
    if (task.completed) return '已完成的任务不发送提醒';
    if (!validReminderAt(task.reminderAt)) return '尚未设置有效提醒时间';
    if (this.state.overrides[todoId]?.scheduleUpdatePending)
      return '提醒更新未完成，通知已暂停。请重新保存或清除提醒。';
    if (!this.options.notifySystem) return '当前环境无法发送系统通知';
    if (!this.state.settings.systemNotificationsEnabled) return '全局系统通知已关闭';
    if (this.state.overrides[todoId]?.systemEnabled === false) return '本任务系统通知已关闭';
    return null;
  }
  async start(): Promise<void> {
    if (this.running || this.disposed) return;
    this.running = true;
    try {
      if (this.scanning) await this.scanning;
      if (this.disposed) return;
      await (this.scanning ?? this.runScan(true));
      if (!this.disposed)
        this.timer = window.setInterval(() => { void this.tick().catch(() => {}); },
          Math.max(20_000, Math.min(30_000, this.options.intervalMs ?? 25_000)));
    } catch (error) { this.running = false; throw error; }
  }
  /** Cancel transports and drain serialized work before plugin runtime close.
   * A durable pending record is conservatively recovered as unknown at restart. */
  async stop(): Promise<void> {
    this.disposed = true;
    if (this.timer) window.clearInterval(this.timer);
    this.timer = null;
    for (const controller of this.activeSends) controller.abort();
    this.listeners.clear();
    await Promise.allSettled([this.serial, this.scanning, ...this.manualMail]);
  }
  tick(): Promise<void> {
    if (this.disposed) return Promise.reject(Error('提醒服务已卸载'));
    return this.scanning ?? this.runScan(false);
  }
  private runScan(startup: boolean): Promise<void> {
    this.scanning = this.scan(startup).finally(() => { this.scanning = null; });
    return this.scanning;
  }
  private async scan(startup: boolean): Promise<void> {
    if (this.options.canScan && !this.options.canScan()) return;
    this.options.assertAllowed?.();
    if (startup) await this.enqueue(async () => {
      // A crash may occur after server acceptance but before the final receipt.
      for (const entry of Object.values(this.state.deliveries).filter(x => this.options.ownsMail?.()!==false && x.state === 'pending' && !this.liveMailKeys.has(x.key)))
        await this.record({ ...entry, state: 'unknown', error: '重启发现未确认的发送记录；须人工核对后确认补发' });
      for (const entry of Object.values(this.state.systemDeliveries).filter(x => x.state === 'pending'))
        await this.recordSystem({ ...entry, state: 'unknown', error: '重启发现未确认的系统通知记录；请核对后确认重发' });
    });
    const now = this.now();
    const candidates = this.options.readTodos().map(({ todoId, reminderAt }) => ({ todoId, reminderAt }));
    for (const { todoId, reminderAt } of candidates) {
      if (this.disposed) return;
      const due = reminderInstant(reminderAt);
      if (due === null || due > now) continue;
      const expired = () => (startup && now > due) || now - due > this.state.settings.graceMinutes * 60_000;
      const recipients = await this.enqueue(async () => {
        if (!active(this.options.readTodo(todoId), reminderAt)) return [];
        if (this.systemEnabled(todoId)) await this.scanSystem(todoId, reminderAt, now, expired());
        return this.enabled(todoId) ? this.recipients(todoId) : [];
      });
      for (const recipient of recipients) {
        if (this.disposed) return;
        const prepared = await this.enqueue(() => this.scanMail(todoId, reminderAt, recipient, now, expired()));
        if (prepared) await this.deliverMail(prepared);
      }
    }
  }
  private async scanSystem(todoId: string, reminderAt: string, now: number, expired: boolean): Promise<void> {
    const key = systemDeliveryKey(todoId, reminderAt), before = this.state.systemDeliveries[key];
    if (before?.state === 'pending') {
      await this.recordSystem({ ...before, state: 'unknown', error: '系统通知记录未确认；不会自动重发' });
    } else if (!['sent', 'missed', 'unknown'].includes(before?.state ?? '')) {
      if (expired) {
        await this.recordSystem({ key, todoId, version: reminderAt, reminderAt, state: 'missed',
          attemptedAt: now, attempts: before?.attempts ?? 0, error: '提醒已过期，不会自动补发' });
      } else if (before?.state !== 'failed' || (before.attempts ?? 0) < 2) {
        await this.attemptSystem(todoId, reminderAt, false);
      }
    }
  }
  private async scanMail(todoId: string, reminderAt: string, recipient: string, now: number, expired: boolean) {
    if (!this.canSendMail(todoId, reminderAt, recipient)) return;
    const key = deliveryKey(todoId, reminderAt, recipient), before = this.state.deliveries[key];
    if (['sent', 'missed', 'unknown'].includes(before?.state ?? '')) return;
    if (before?.state === 'pending') {
      if (!this.liveMailKeys.has(key))
        await this.record({ ...before, state: 'unknown', error: '发送记录未确认；不会自动重发' });
      return;
    }
    if (expired) {
      await this.record({ key, todoId, version: reminderAt, reminderAt, recipient, state: 'missed',
        attemptedAt: now, attempts: before?.attempts ?? 0, error: '提醒已过期，不会自动补发' });
      return;
    }
    // Initial attempt and one automatic retry on a later tick.
    if (before?.state === 'failed' && (before.attempts ?? 0) >= 2) return;
    return this.prepareMail(todoId, reminderAt, recipient, before, false);
  }
  manualRetry(todoId: string, recipient: string, confirmUnknown = false): Promise<void> {
    const work = this.enqueue(async () => {
      const task = this.options.readTodo(todoId), to = recipientEmail(recipient);
      if (!task || task.deleted || task.completed || !validReminderAt(task.reminderAt))
        throw Error('任务已失效或提醒时间无效');
      if (!this.recipients(todoId).includes(to)) throw Error('收件人已更改');
      const before = this.state.deliveries[deliveryKey(todoId, task.reminderAt, to)];
      if (!before || before.state === 'sent' || before.state === 'pending') throw Error('没有可补发的记录');
      if (before.state === 'unknown' && !confirmUnknown)
        throw Error('发送结果未知，须核对后明确确认补发');
      if (!this.enabled(todoId)) throw Error('请先启用提醒');
      return this.prepareMail(todoId, task.reminderAt, to, before, before.state === 'unknown');
    }).then(async prepared => { if (prepared) await this.deliverMail(prepared); })
      .finally(() => { this.manualMail.delete(work); });
    this.manualMail.add(work);
    return work;
  }
  manualRetrySystem(todoId: string, confirmUnknown = false): Promise<void> {
    return this.enqueue(async () => {
      const task = this.options.readTodo(todoId);
      if (!task || task.deleted || task.completed || !validReminderAt(task.reminderAt))
        throw Error('任务已失效或提醒时间无效');
      const before = this.state.systemDeliveries[systemDeliveryKey(todoId, task.reminderAt)];
      if (!before || before.state === 'sent' || before.state === 'pending') throw Error('没有可重发的系统通知记录');
      if (before.state === 'unknown' && !confirmUnknown)
        throw Error('系统通知结果未知，须核对后明确确认重发');
      if (!this.systemEnabled(todoId)) throw Error(this.systemBlockedReason(todoId) ?? '请先启用系统通知');
      await this.attemptSystem(todoId, task.reminderAt, before.state === 'unknown');
    });
  }
  private async recordSystem(delivery: ReminderSystemDelivery): Promise<void> {
    const next = this.snapshot();
    next.systemDeliveries[delivery.key] = delivery;
    await this.store(next);
  }
  private async attemptSystem(todoId: string, version: string, confirmedUnknown: boolean): Promise<void> {
    const key = systemDeliveryKey(todoId, version), before = this.state.systemDeliveries[key];
    if (before?.state === 'sent' || before?.state === 'unknown' && !confirmedUnknown) return;
    if (!active(this.options.readTodo(todoId), version) || !this.systemEnabled(todoId)) return;
    const pending: ReminderSystemDelivery = { key, todoId, version, reminderAt: version,
      state: 'pending', attemptedAt: this.now(), attempts: (before?.attempts ?? 0) + 1,
      ...(confirmedUnknown ? { manualConfirmedAt: this.now() } : {}) };
    await this.recordSystem(pending); // Durable receipt before invoking the host notification API.
    if (this.disposed) return;
    const task = this.options.readTodo(todoId);
    if (!active(task, version) || !this.systemEnabled(todoId)) {
      await this.recordSystem({ ...pending, state: 'missed', error: '任务完成/删除/改时；取消系统通知' });
      return;
    }
    const title = (task.title || '待办提醒').replace(/[\r\n]+/g, ' ').slice(0, 120);
    const body = [task.description?.trim(), `提醒时间：${version}`].filter(Boolean).join('\n').slice(0, 500);
    try {
      this.options.assertAllowed?.();
      const result = await this.options.notifySystem!(title, body, todoId);
      if (this.disposed) return;
      await this.recordSystem({ ...pending, state: result.system ? 'sent' : 'failed',
        ...(result.system ? { sentAt: this.now() } : { error: result.reason ?? '系统通知未发送' }) });
    } catch (error) {
      if (this.disposed) return;
      await this.recordSystem({ ...pending, state: 'failed', error: shortError(error) });
    }
  }
  private canSendMail(todoId: string, version: string, recipient: string): boolean {
    return active(this.options.readTodo(todoId), version) && this.enabled(todoId) && this.recipients(todoId).includes(recipient);
  }
  private async prepareMail(todoId: string, version: string, recipient: string, before: ReminderDelivery | undefined,
    confirmedUnknown: boolean): Promise<PreparedMail | undefined> {
    if (!this.canSendMail(todoId, version, recipient)) return;
    const key = deliveryKey(todoId, version, recipient);
    const settings = reminderMailSettings(this.state.settings, recipient);
    let config: ResolvedSmtpConfiguration;
    let secret: string;
    try {
      config = validateSmtpConfiguration(settings);
      const block = this.options.credentialStatus(settings, this.state);
      if (block) throw Error(block);
      secret = this.options.credential(settings, this.state);
      if (!secret.trim()) throw Error('邮箱授权码缺失');
    } catch (error) {
      await this.record({ key, todoId, version, reminderAt: version, recipient,
        state: 'failed', attemptedAt: this.now(), attempts: (before?.attempts ?? 0) + 1,
        error: shortError(error) });
      return;
    }
    const pending: ReminderDelivery = {
      key, todoId, version, reminderAt: version, recipient,
      state: 'pending', attemptedAt: this.now(), attempts: (before?.attempts ?? 0) + 1,
      ...(confirmedUnknown ? { manualConfirmedAt: this.now() } : {}),
    };
    await this.record(pending); // Durable write barrier BEFORE first SMTP byte.
    this.liveMailKeys.add(key);
    return { pending, config, secret };
  }
  private async deliverMail({ pending, config, secret }: PreparedMail): Promise<void> {
    const { todoId, version, recipient, key } = pending;
    const controller = new AbortController();
    try {
      if (this.disposed) return;
      if (!this.canSendMail(todoId, version, recipient)) {
        await this.enqueue(() => this.record({ ...pending, state: 'missed', error: '任务或提醒设置已变更；取消发送' }));
        return;
      }
      // Query the current task after saving the pending receipt.
      const message = this.preview(todoId, { recipient: config.to });
      this.activeSends.add(controller);
      let onAbort = () => {};
      const aborted = new Promise<ReminderSendResult>(resolve => {
        onAbort = () => resolve({ state: 'unknown', error: '卸载取消在途发送；最终接收状态未确认' });
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });
      try {
        let result: ReminderSendResult;
        try {
          this.options.assertAllowed?.();
          if(!this.canSendMail(todoId,version,recipient))throw Error('提醒权限或同步状态已变更');
          const transport = (this.options.send ?? sendReminderSmtp)(config, secret, message,
            { allowLoopbackPlaintext: this.options.testLoopbackPlaintext === true, signal: controller.signal });
          result = await Promise.race([transport, aborted]);
        }
        catch {
          // A custom sender exception cannot prove DATA was not transmitted.
          result = { state: 'unknown', error: '发送通道异常，无法确认最终结果' };
        }
        if (this.disposed) return; // no sent/failed write after stop
        await this.enqueue(() => this.record({ ...pending, state: result.state,
          ...(result.state === 'sent' ? { sentAt: this.now() } : {}),
          ...(result.error ? { error: result.error } : {}) }));
      } finally {
        controller.signal.removeEventListener('abort', onAbort);
      }
    } finally {
      this.activeSends.delete(controller);
      this.liveMailKeys.delete(key);
    }
  }
}

class SmtpRefusal extends Error {}
type SmtpReply = { code: number; message: string };
class ReplyReader {
  private raw = '';
  private queue: SmtpReply[] = [];
  private pending: { resolve(value: SmtpReply): void; reject(error: Error): void } | null = null;
  private error: Error | null = null;
  private continuation: string | null = null;
  private readonly data = (chunk: Buffer) => {
    this.raw += chunk.toString('utf8');
    for (let end; (end = this.raw.indexOf('\n')) >= 0;) {
      const line = this.raw.slice(0, end).replace(/\r$/, '');
      this.raw = this.raw.slice(end + 1);
      const match = /^(\d{3})([- ])(.*)$/.exec(line);
      if (!match) continue;
      if (match[2] === '-') { this.continuation = match[1]; continue; }
      if (this.continuation && match[1] !== this.continuation) continue;
      this.continuation = null;
      const reply = { code: Number(match[1]), message: match[3].slice(0, 180) };
      if (this.pending) { const pending = this.pending; this.pending = null; pending.resolve(reply); }
      else this.queue.push(reply);
    }
  };
  private readonly closeHandler = () => this.fail(Error('SMTP 连接关闭'));
  private readonly errorHandler = (e: Error) => this.fail(e);
  private readonly timeoutHandler = () => this.socket.destroy(Error('SMTP 响应超时'));
  constructor(private readonly socket: Socket, ms: number) {
    socket.on('data', this.data); socket.on('close', this.closeHandler); socket.on('error', this.errorHandler);
    socket.on('timeout', this.timeoutHandler);
    socket.setTimeout(ms);
  }
  private fail(e: Error) {
    this.error = e;
    if (this.pending) { const pending = this.pending; this.pending = null; pending.reject(e); }
  }
  read(): Promise<SmtpReply> {
    if (this.queue.length) return Promise.resolve(this.queue.shift()!);
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => { this.pending = { resolve, reject }; });
  }
  dispose() {
    this.socket.off('data', this.data); this.socket.off('close', this.closeHandler);
    this.socket.off('error', this.errorHandler); this.socket.off('timeout', this.timeoutHandler);
    this.socket.setTimeout(0); // No inherited read timeout during TLS upgrade.
  }
}
function checked(reply: SmtpReply, allowed: number[]) {
  if (!allowed.includes(reply.code)) throw new SmtpRefusal('SMTP 返回 ' + reply.code + '：' + reply.message);
}
function connected(socket: Socket, event: 'connect' | 'secureConnect', timeout: number, signal?: AbortSignal) {
  if (socket.destroyed) return Promise.reject(Error('连接被关闭'));
  return new Promise<void>((resolve, reject) => {
    const fail = (error: Error) => { cleanup(); socket.destroy(); reject(error); };
    const ready = () => { cleanup(); resolve(); };
    const failed = (error: Error) => fail(error);
    const closed = () => fail(Error('SMTP 建连或 TLS 握手期间连接已关闭'));
    const aborted = () => fail(Error('SMTP 建连或 TLS 握手已取消'));
    const timer = setSocketDeadline(() => fail(Error(event === 'connect' ? 'SMTP TCP 建连超时' : 'SMTP TLS 握手超时')), timeout);
    const cleanup = () => {
      clearSocketDeadline(timer); socket.off(event, ready);
      socket.off('error', failed); socket.off('close', closed);
      signal?.removeEventListener('abort', aborted);
    };
    socket.once(event, ready); socket.once('error', failed); socket.once('close', closed);
    signal?.addEventListener('abort', aborted, { once: true });
    if (signal?.aborted) aborted();
  });
}
/** Only test flag + literal loopback address permits plaintext SMTP. Production
 * always negotiates TLS, and providers outside loopback are NEVER used by tests. */
export async function sendReminderSmtp(config: ResolvedSmtpConfiguration, secret: string,
  message: LocalMailMessage, options: { allowLoopbackPlaintext?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ReminderSendResult> {
  const testPlaintext = options.allowLoopbackPlaintext === true &&
    (config.host === '127.0.0.1' || config.host === '::1');
  const timeout = Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
    ? Math.max(1, Math.min(60_000, options.timeoutMs!)) : 15_000;
  let socket: Socket | null = null, reader: ReplyReader | null = null;
  let dataCommitted = false, accepted = false;
  const abortSocket = () => socket?.destroy();
  options.signal?.addEventListener('abort', abortSocket, { once: true });
  try {
    if (!secret.trim()) throw Error('授权码为空');
    if (options.signal?.aborted) throw Error('SMTP 发送已取消');
    if (config.security === 'ssl' && !testPlaintext) {
      const tls = connectTls({ host: config.host, port: config.port, servername: config.host, rejectUnauthorized: true });
      socket = tls; await connected(tls, 'secureConnect', timeout, options.signal);
    } else {
      const net = connectNet({ host: config.host, port: config.port });
      socket = net; await connected(net, 'connect', timeout, options.signal);
    }
    reader = new ReplyReader(socket, timeout);
    const command = async (line: string, expected: number[]) => {
      socket!.write(line + '\r\n'); checked(await reader!.read(), expected);
    };
    checked(await reader.read(), [220]);
    await command('EHLO smart-workspace.local', [250]);
    if (config.security === 'starttls' && !testPlaintext) {
      await command('STARTTLS', [220]);
      reader.dispose();
      const tls = connectTls({ socket, servername: config.host, rejectUnauthorized: true });
      socket = tls; await connected(tls, 'secureConnect', timeout, options.signal);
      reader = new ReplyReader(socket, timeout);
      await command('EHLO smart-workspace.local', [250]);
    }
    await command('AUTH LOGIN', [334]);
    await command(Buffer.from(config.username, 'utf8').toString('base64'), [334]);
    await command(Buffer.from(secret, 'utf8').toString('base64'), [235]);
    await command('MAIL FROM:<' + config.from + '>', [250]);
    await command('RCPT TO:<' + config.to + '>', [250, 251]);
    await command('DATA', [354]);
    socket.write(buildMailMessage(config, message).replace(/(^|\r\n)\./g, '$1..') + '\r\n.\r\n');
    dataCommitted = true;
    checked(await reader.read(), [250]);
    accepted = true;
    try { await command('QUIT', [221]); } catch { /* 250 already proves acceptance */ }
    return { state: 'sent' };
  } catch (error) {
    if (accepted) return { state: 'sent' };
    if (error instanceof SmtpRefusal) return { state: 'failed', error: shortError(error) };
    return { state: dataCommitted ? 'unknown' : 'failed',
      error: dataCommitted ? 'DATA 已提交但未确认最终接收；不能自动重发' : shortError(error) };
  } finally {
    options.signal?.removeEventListener('abort', abortSocket);
    reader?.dispose(); socket?.destroy();
  }
}
