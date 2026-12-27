import { localizeDefaultText, t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
/** SW-020 shared Inspector reminder controls. No second Todo writer. */
import { setIcon } from 'obsidian';
import { fillInspectorHeading } from './today-inspector-elements';
import { MAIL_PROVIDER_PRESETS } from '../actions/email-reminder';
import { bindReminderDraft, providerLabels, reminderFormAccess } from './reminder-settings-draft';
import { mountReminderScheduleFields } from './reminder-schedule-fields';
import { openReminderEditorDialog } from './reminder-editor-dialog';
import { mountReminderRecipientPicker } from './reminder-recipient-picker';
import { initialTodoReminder, isFutureTodoReminder, reminderDraftFromValue, serializeReminderDraft } from '../data/todo-reminder';
import type { ReminderMailPreview, ReminderMailTemplates, TodoReminderService } from '../todo/reminder-service';
import { DEFAULT_OTHER_SENDER_NAME, DEFAULT_REMINDER_SUBJECT, DEFAULT_REMINDER_TEMPLATE, DEFAULT_SELF_SENDER_NAME,
  REMINDER_VARIABLES, recipientEmail, type ReminderContact, type ReminderOverride, type ReminderSettings } from '../todo/reminder-config';
import type { Todo } from '../todo/model';

export interface ReminderPanelContext {
  service: TodoReminderService;
  saveCredential(secret: string): Promise<void>;
  notifyScheduleFailure?(operation: 'save' | 'clear', todoId: string): void;
}
let context: ReminderPanelContext | null = null;
type SchedulePreferences = Pick<ReminderOverride, 'recipients' | 'enabled' | 'systemEnabled'>;
interface ScheduleIntent {
  operation: 'save' | 'clear';
  value: string;
  draft: { date: string | null; time: string; change: SchedulePreferences | null };
}
interface ScheduleUpdate extends ScheduleIntent {
  error: string | null;
  write: TodoReminderPanelOptions['updateReminderAt'];
}
function createScheduleState() {
  return { updates: new Map<string, ScheduleUpdate>(), listeners: new Set<() => void>() };
}
function animateReminderDisclosure(fold: HTMLDetailsElement, content: HTMLElement): () => void {
  const summary = fold.querySelector('summary')!;
  const win = fold.ownerDocument.defaultView!;
  let motion: Animation | undefined, closing = false;
  const toggle = (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const open = !fold.open || closing;
    const from = fold.open ? content.getBoundingClientRect().height : 0;
    motion?.cancel();
    motion = undefined;
    closing = false;
    content.classList.remove("sws-reminder-animating");
    content.inert = false;
    if (win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      fold.open = open;
      return;
    }
    fold.open = true;
    const to = open ? content.getBoundingClientRect().height : 0;
    closing = !open;
    content.inert = closing;
    content.classList.add("sws-reminder-animating");
    const animation = content.animate(
      [{ height: from + 'px', boxSizing: 'border-box' }, { height: to + 'px', boxSizing: 'border-box' }],
      { duration: 150, easing: 'ease-out', fill: 'both' },
    );
    motion = animation;
    animation.onfinish = () => {
      if (motion !== animation) return;
      fold.open = open;
      closing = false;
      content.inert = false;
      content.classList.remove("sws-reminder-animating");
      motion = undefined;
      animation.cancel();
    };
  };
  summary.addEventListener('click', toggle);
  return () => { summary.removeEventListener('click', toggle); motion?.cancel(); };
}
let scheduleState = createScheduleState();
/** Plugin-owned singleton is shared by Today, Calendar and the Project workbench. */
export function setTodoReminderPanelContext(value: ReminderPanelContext | null): void {
  if (context !== value) scheduleState = createScheduleState();
  context = value;
}
export function getTodoReminderPanelContext(): ReminderPanelContext | null { return context; }
export function pendingTodoReminderUpdates(): number {
  return [...scheduleState.updates.values()].filter(update => update.error === null).length;
}
function startScheduleUpdate(todoId: string, update: ScheduleUpdate): boolean {
  const owner = context, state = scheduleState;
  if (!owner || state.updates.get(todoId)?.error === null) return false;
  const next: ScheduleUpdate = { ...update, error: null };
  const notify = () => { for (const listener of state.listeners) listener(); };
  state.updates.set(todoId, next);
  notify();
  void Promise.resolve().then(() => owner.service.updateSchedule(todoId, next.value,
    next.operation === 'clear' ? null : next.draft.change, () => next.write(next.value))).then(() => {
    state.updates.delete(todoId);
    notify();
  }, error => {
    next.error = error instanceof Error && error.message ? error.message : t('reminder.error');
    notify();
    if (context === owner) owner.notifyScheduleFailure?.(next.operation, todoId);
  });
  return true;
}
export function retryTodoReminderUpdate(todoId: string): void {
  const update = scheduleState.updates.get(todoId);
  if (update?.error) startScheduleUpdate(todoId, update);
}
export interface TodoReminderPanelOptions {
  todoId: string;
  now?: () => Date;
  readTodo(): Todo | null;
  /** Write through the Presenter and return a revision-guarded restore for a later preferences failure. */
  updateReminderAt(value: string): Promise<void | (() => Promise<unknown>)>;
}
function mountReminderEditor(host: HTMLElement, options: TodoReminderPanelOptions, settingsOnly = false,
  schedule?: { previous?: ScheduleUpdate; submit(intent: ScheduleIntent): void }) {
  const owner = context;
  if (!owner) return { dispose() {} };
  const { service } = owner;
  const doc = host.ownerDocument;
  const create = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
    const node = createDetachedEl(doc, tag); node.className = cls; node.textContent = text;
    parent.append(node); return node;
  };
  const details = create(host, 'div', settingsOnly ? 'sws-p3-reminder sws-p3-reminder-settings' : 'sws-p3-reminder sws-p3-reminder-task');
  if (!settingsOnly) create(details, 'h3', '', t('create.reminder'));
  const body = create(details, 'div', 'sws-p3-reminder-body');
  const note = create(body, 'p', 'sws-p3-reminder-status');
  note.setAttribute('role', 'status');
  const line = (label: string) => {
    const row = create(body, 'label', 'sws-p3-reminder-row');
    create(row, 'span', '', label);
    return row;
  };
  const error = create(body, 'p', 'sws-p3-reminder-error'); error.setAttribute('role', 'alert');
  const task = options.readTodo();
  const now = options.now ?? (() => new Date());
  const initialReminder = initialTodoReminder(now(), task?.scheduledDate ?? null, task?.reminderAt);
  const previous = schedule?.previous;
  if (previous?.error) error.textContent = previous.error;
  const retainedPreferences = previous?.draft.change;
  let pickedDate: string | null = previous ? previous.draft.date : initialReminder.date;
  let updateSaveAction = () => {};
  const calendar = mountReminderScheduleFields(body, { date: () => pickedDate,
    onDate(value) { pickedDate = value; preview.textContent = ''; updateSaveAction(); },
    time: previous?.draft.time ?? initialReminder.time, now });
  const { dateRow, date, timeRow, time } = calendar;
  const saveDate = create(body, 'button', '', t('create.saveReminder')); saveDate.type = 'button';
  const clearDate = create(body, 'button', '', t('create.clearReminder')); clearDate.type = 'button';
  let recipientDraft = retainedPreferences?.recipients?.[0];
  let recipientChanged = retainedPreferences != null && Object.hasOwn(retainedPreferences, 'recipients');
  // Task controls are a draft until 保存提醒. Closing the dialog must not persist them.
  let enabledDraft = retainedPreferences?.enabled ?? service.snapshot().overrides[options.todoId]?.enabled ?? true;
  let enabledChanged = retainedPreferences?.enabled !== undefined;
  let systemEnabledDraft = retainedPreferences?.systemEnabled ?? service.snapshot().overrides[options.todoId]?.systemEnabled ?? true;
  let systemEnabledChanged = retainedPreferences?.systemEnabled !== undefined;
  let taskPreferenceRevision = 0;
  updateSaveAction = () => {
    saveDate.textContent = !pickedDate && (enabledChanged || systemEnabledChanged || recipientChanged) ? t('reminder.saveSettings') : t('create.saveReminder');
  };
  let templateDraft = service.snapshot().overrides[options.todoId]?.template ?? '';
  let subjectDraft = service.snapshot().overrides[options.todoId]?.subjectTemplate ?? '';
  let templateChanged = false;
  let templateRevision = 0;
  let globalTemplateDraft = service.snapshot().settings.template;
  let globalSubjectDraft = service.snapshot().settings.subjectTemplate ?? DEFAULT_REMINDER_SUBJECT;
  let globalTemplateChanged = false;
  let globalTemplateRevision = 0;
  const globalRow = line(t('reminder.smtpEnable'));
  const globalEnabled = create(globalRow, 'input'); globalEnabled.type = 'checkbox'; globalEnabled.setAttribute('aria-label', t('reminder.globalEmailEnable'));
  const systemGlobalRow = line(t('reminder.globalSystem'));
  const systemGlobalEnabled = create(systemGlobalRow, 'input'); systemGlobalEnabled.type = 'checkbox';
  systemGlobalEnabled.setAttribute('aria-label', t('reminder.globalSystemEnable'));
  const systemRow = line(t('reminder.system'));
  const systemEnabled = create(systemRow, 'input'); systemEnabled.type = 'checkbox';
  systemEnabled.setAttribute('aria-label', t('reminder.taskSystemEnable'));
  const taskRow = line(t('reminder.email'));
  const enabled = create(taskRow, 'input'); enabled.type = 'checkbox'; enabled.setAttribute('aria-label', t('reminder.taskEmailEnable'));
  for (const row of [globalRow, systemGlobalRow, systemRow, taskRow]) row.classList.add('sws-checkbox-row');
  const contactRow = create(body, 'div', 'sws-p3-reminder-row sws-p3-reminder-recipient');
  create(contactRow, 'span', '', t('reminder.recipient'));
  const contacts = mountReminderRecipientPicker(contactRow, value => {
    recipientChanged = true;
    recipientDraft = value || undefined;
    taskPreferenceRevision++;
    preview.textContent = '';
    updateSaveAction();
    refresh();
  });
  const addContact = create(body, 'div', 'sws-p3-reminder-shortcuts');
  const contactName = create(addContact, 'input'); contactName.placeholder = t('reminder.contactName'); contactName.setAttribute('aria-label', t('reminder.newContactName'));
  const contactEmail = create(addContact, 'input'); contactEmail.placeholder = t('reminder.contactEmail'); contactEmail.setAttribute('aria-label', t('reminder.newContactEmail'));
  const saveContact = create(addContact, 'button', '', t('reminder.saveContact')); saveContact.type = 'button';
  const subjectRow = line(t('reminder.subject'));
  const subject = create(subjectRow, 'input'); subject.setAttribute('aria-label', t('reminder.subject')); subject.maxLength = 2000;
  const templateRow = line(t('reminder.body'));
  const template = create(templateRow, 'textarea'); template.rows = 3; template.setAttribute('aria-label', t('reminder.body')); template.maxLength = 12000;
  const saveTemplate = create(body, 'button', '', t('reminder.saveTaskTemplate')); saveTemplate.type = 'button';
  const globalSubjectRow = line(t('reminder.defaultSubject'));
  const globalSubject = create(globalSubjectRow, 'input');
  globalSubject.setAttribute('aria-label', t('reminder.defaultSubject')); globalSubject.maxLength = 2000;
  const globalTemplateRow = line(t('reminder.defaultBody'));
  const globalTemplate = create(globalTemplateRow, 'textarea');
  globalTemplate.rows = 4; globalTemplate.setAttribute('aria-label', t('reminder.defaultBody')); globalTemplate.maxLength = 12000;
  const saveGlobalTemplate = create(body, 'button', '', t('reminder.saveTemplate')); saveGlobalTemplate.type = 'button';
  const previewButton = create(body, 'button', '', t('reminder.preview')); previewButton.type = 'button';
  const preview = create(body, 'div', 'sws-p3-reminder-preview');
  const history = create(body, 'div', 'sws-p3-reminder-history');
  const connectionPrimary = create(body, 'div', 'sws-p3-reminder-connection-primary');
  const field = (parent: HTMLElement, label: string, type = 'text') => {
    const row = create(parent, 'label', 'sws-p3-reminder-row'); create(row, 'span', '', label);
    const input = create(row, 'input'); input.type = type; input.setAttribute('aria-label', label);
    return input;
  };
  const menu = (parent: HTMLElement, label: string) => {
    const choice = create(parent, 'span', 'sws-p3-reminder-choice');
    const select = create(choice, 'select');
    select.setAttribute('aria-label', label);
    const arrow = create(choice, 'span');
    arrow.setAttribute('aria-hidden', 'true');
    setIcon(arrow, 'chevron-down');
    return select;
  };
  const providerRow = create(connectionPrimary, 'label', 'sws-p3-reminder-row'); create(providerRow, 'span', '', t('reminder.provider'));
  const provider = menu(providerRow, t('reminder.provider'));
  const chooseProvider = create(provider, 'option', '', t('reminder.chooseProvider')); chooseProvider.value = ''; chooseProvider.disabled = true;
  for (const [value, label] of Object.entries(providerLabels)) {
    const option = create(provider, 'option', '', t(label)); option.value = value;
  }
  const sender = field(connectionPrimary, t('reminder.sender'), 'email');
  const defaultRecipientInput = field(connectionPrimary, t('reminder.defaultRecipient'), 'email');
  defaultRecipientInput.placeholder = t('reminder.defaultRecipientHint');
  const selfSenderName = field(connectionPrimary, t('reminder.selfSenderName')); selfSenderName.maxLength = 160;
  const otherSenderName = field(connectionPrimary, t('reminder.otherSenderName')); otherSenderName.maxLength = 160;
  const credential = field(connectionPrimary, t('reminder.credential'), 'password'); credential.autocomplete = 'new-password';
  credential.placeholder = t('reminder.credentialHint');
  const providerHelp = create(connectionPrimary, 'p', 'sws-p3-reminder-provider-help');
  const connectionMeta = create(connectionPrimary, 'p', 'sws-p3-reminder-connection-meta');
  connectionPrimary.prepend(providerRow, sender.parentElement!, credential.parentElement!);
  sender.placeholder = t('reminder.emailExample');
  const connectionActions = create(body, 'div', 'sws-p3-reminder-settings-actions');
  const saveSmtp = create(connectionActions, 'button', 'mod-cta', t('reminder.saveSmtp')); saveSmtp.type = 'button';
  const testConnection = create(connectionActions, 'button', '', t('reminder.testEmail')); testConnection.type = 'button';
  testConnection.title = t('reminder.testEmailHelp');
  const advanced = create(body, 'details', 'sws-p3-reminder-advanced');
  const smtp = create(advanced, 'div', 'sws-p3-reminder-smtp');
  const hostInput = field(smtp, t('reminder.smtpHost'));
  const port = field(smtp, t('reminder.smtpPort'), 'number');
  const username = field(smtp, t('reminder.smtpUsername'));
  const tlsRow = create(smtp, 'label', 'sws-p3-reminder-row'); create(tlsRow, 'span', '', t('reminder.connectionSecurity'));
  const security = menu(tlsRow, t('reminder.connectionSecurity'));
  for (const item of ['ssl', 'starttls']) { const option = create(security, 'option', '', item.toUpperCase()); option.value = item; }
  const detached = createDetachedEl(doc, 'div');
  let historyDisclosure: HTMLDetailsElement | null = null;
  let deliveryOptions: HTMLDetailsElement | null = null;
  let templateStatus: HTMLElement | undefined;
  const disclosure = (parent: HTMLDetailsElement, label: string, icon: string) => {
    const summary = create(parent, 'summary', 'sws-p3-reminder-disclosure');
    const leading = create(summary, 'span', 'sws-p3-reminder-disclosure-icon');
    setIcon(leading, icon); leading.setAttribute('aria-hidden', 'true');
    create(summary, 'span', 'sws-p3-reminder-disclosure-label', label);
    const status = create(summary, 'span', 'sws-p3-reminder-disclosure-status');
    const chevron = create(summary, 'span', 'sws-p3-reminder-disclosure-chevron');
    setIcon(chevron, 'chevron-down'); chevron.setAttribute('aria-hidden', 'true');
    return status;
  };
  let deliveryStatus = '';
  const group = (heading: string, nodes: HTMLElement[], className = '', status?: HTMLElement) => {
    const section = create(body, 'section', 'sws-p3-reminder-group ' + className);
    const header = status ? create(section, 'div', 'sws-p3-reminder-connection-header') : section;
    create(header, 'h4', 'sws-p3-reminder-group-heading', heading);
    if (status) header.append(status);
    nodes.forEach(node => section.append(node));
    return section;
  };
  disclosure(advanced, t('reminder.advancedSmtp'), 'settings');
  const connectionGroup = group(t('reminder.verifyEmail'), [connectionPrimary, advanced, connectionActions, error],
    'sws-p3-reminder-connection-group', note);
  const runtimeNote = create(body, 'p', 'sws-p3-reminder-runtime-note',
    t('reminder.deliveryHelp'));
  const channelGroup = group(t('reminder.channels'), [globalRow, runtimeNote, systemGlobalRow], 'sws-p3-reminder-channels');
  const contactsFold = create(body, 'details', 'sws-p3-reminder-settings-fold');
  const contactsStatus = disclosure(contactsFold, t('reminder.manageContacts'), 'users');
  const contactsContent = create(contactsFold, 'div', 'sws-p3-reminder-settings-fold-content');
  const contactList = create(contactsContent, 'ul', 'sws-p3-reminder-contact-list');
  contactsContent.append(addContact);
  const templatesFold = create(body, 'details', 'sws-p3-reminder-settings-fold sws-p3-reminder-template-settings');
  disclosure(templatesFold, t('reminder.templates'), 'file-text');
  const templatesContent = create(templatesFold, 'div', 'sws-p3-reminder-settings-fold-content');
  const variables = create(templatesContent, 'p', 'sws-p3-reminder-template-variables',
    REMINDER_VARIABLES.map(name => `{{${name}}}`).join('  '));
  const templateActions = create(templatesContent, 'div', 'sws-p3-reminder-settings-actions');
  templateActions.append(saveGlobalTemplate);
  templatesContent.prepend(globalSubjectRow, globalTemplateRow, variables);
  const references = create(templatesContent, 'section', 'sws-p3-reminder-examples');
  create(references, 'h4', 'sws-p3-reminder-group-heading', t('reminder.examples'));
  const scenario = menu(references, t('reminder.exampleScenario'));
  for (const [value, label] of [['self', t('reminder.self')], ['other', t('reminder.other')]]) {
    const option = create(scenario, 'option', '', label); option.value = value;
  }
  references.append(preview);
  const deliveryGroup = group(t('reminder.deliverySettings'), [defaultRecipientInput.parentElement!, selfSenderName.parentElement!, otherSenderName.parentElement!]);
  const saveDelivery = create(deliveryGroup, 'button', '', t('reminder.saveDelivery'));
  saveDelivery.type = 'button';
  const deliveryError = create(deliveryGroup, 'p', 'sws-p3-reminder-error');
  deliveryError.setAttribute('role', 'alert');
  const settingsGroups = [channelGroup, connectionGroup, deliveryGroup, contactsFold, templatesFold];
  const stopDisclosureMotion: (() => void)[] = [];
  if (settingsOnly) {
    const preferences: Record<string,HTMLElement> = {
      enabled:globalRow, systemNotificationsEnabled:systemGlobalRow, 'smtp.provider':providerRow,
      'smtp.from':sender.parentElement!, credential:credential.parentElement!, 'smtp.host':hostInput.parentElement!,
      'smtp.port':port.parentElement!, 'smtp.username':username.parentElement!, 'smtp.security':tlsRow,
      personalRecipient:defaultRecipientInput.parentElement!, selfSenderName:selfSenderName.parentElement!,
      otherSenderName:otherSenderName.parentElement!, contacts:contactsFold, subjectTemplate:globalSubjectRow, template:globalTemplateRow,
    };
    for (const [key,row] of Object.entries(preferences)) row.dataset.pref='mail.'+key;
    body.append(...settingsGroups);
    for (const node of [dateRow, timeRow, saveDate, clearDate, systemRow, taskRow,
      contactRow, subjectRow, templateRow, saveTemplate, previewButton, history]) detached.append(node);
  } else {
    for (const node of settingsGroups) detached.append(node);
    const scheduleGrid = create(body, 'div', 'sws-p3-reminder-schedule-grid');
    scheduleGrid.append(dateRow, timeRow);
    const mail = create(body, 'details', 'sws-p3-reminder-options');
    deliveryOptions = mail;
    disclosure(mail, t('reminder.emailOptions'), 'mail');
    const fields = create(mail, 'div', 'sws-p3-reminder-options-fields');
    const content = create(fields, 'details', 'sws-p3-reminder-template');
    templateStatus = disclosure(content, t('reminder.customTemplate'), 'file-text');
    const actions = create(content, 'div', 'sws-p3-reminder-template-actions');
    actions.append(saveTemplate);
    content.insertBefore(subjectRow, actions);
    content.insertBefore(templateRow, actions);
    const message = create(fields, 'div', 'sws-p3-reminder-message');
    message.append(content, previewButton);
    fields.prepend(systemRow, taskRow);
    fields.append(preview);
    const records = create(body, 'details', 'sws-p3-reminder-history-fold');
    historyDisclosure = records;
    create(records, 'summary', '', t('reminder.deliveryHistory'));
    const recordsContent = create(records, 'div', 'sws-p3-reminder-history-content');
    recordsContent.append(history);
    stopDisclosureMotion.push(animateReminderDisclosure(mail, fields), animateReminderDisclosure(records, recordsContent));
    const footer = host.querySelector('.sws-p3-reminder-dialog-footer');
    if (footer) host.append(footer);
    footer?.prepend(clearDate);
    footer?.append(saveDate);
    body.prepend(scheduleGrid);
    scheduleGrid.after(contactRow, error, note, mail, records);
  }
  let disposed = false;
  let savingPreferences = false;
  const perform = async (fn: () => Promise<unknown>, feedback = error) => {
    feedback.textContent = '';
    try { await fn(); if (!disposed) refresh(); }
    catch (e) { if (!disposed) { feedback.textContent = e instanceof Error ? e.message : t('reminder.error'); refresh(); } }
  };
  const dialog = host.closest('dialog');
  const cancelSchedule = host.querySelector<HTMLButtonElement>('.sws-p3-reminder-cancel');
  const setSavingPreferences = (busy: boolean) => {
    savingPreferences = busy;
    contacts.setDisabled(busy);
    for (const control of [saveDate, clearDate, date, time, enabled, systemEnabled, cancelSchedule]) {
      if (control) control.disabled = busy;
    }
    if (busy) dialog?.setAttribute('aria-busy', 'true');
    else dialog?.removeAttribute('aria-busy');
    refresh();
  };
  const scheduleDraft = (): ScheduleIntent['draft'] => ({
    date: pickedDate, time: time.value,
    change: recipientChanged || enabledChanged || systemEnabledChanged ? {
      ...(recipientChanged ? { recipients: recipientDraft ? [recipientDraft] : undefined } : {}),
      ...(enabledChanged ? { enabled: enabledDraft } : {}),
      ...(systemEnabledChanged ? { systemEnabled: systemEnabledDraft } : {}),
    } : null,
  });
  saveDate.addEventListener('click', () => {
    if (savingPreferences || disposed) return;
    error.textContent = '';
    const draft = scheduleDraft();
    if (draft.date) {
      const value = serializeReminderDraft({ date: draft.date, time: draft.time });
      if (value) {
        if (!isFutureTodoReminder(value, now())) {
          error.textContent = time.disabled
            ? t('create.futureReminder')
            : t('create.pastReminder');
          (time.disabled ? date : time).focus();
          return;
        }
        schedule?.submit({ operation: 'save', value, draft });
        return;
      }
    } else if (draft.change && !previous?.error) {
      const change = draft.change;
      const revision = taskPreferenceRevision;
      setSavingPreferences(true);
      void perform(async () => {
        await service.setOverride(options.todoId, change);
        if (taskPreferenceRevision === revision) recipientChanged = enabledChanged = systemEnabledChanged = false;
      }).finally(() => { if (!disposed) setSavingPreferences(false); });
      return;
    }
    error.textContent = t('create.invalidReminder');
  });
  clearDate.addEventListener('click', () => {
    if (!savingPreferences && !disposed) schedule?.submit({ operation: 'clear', value: '', draft: scheduleDraft() });
  });
  globalEnabled.addEventListener('change', () => { void perform(() => service.updateSettings({ enabled: globalEnabled.checked })); });
  systemGlobalEnabled.addEventListener('change', () => {
    void perform(() => service.updateSettings({ systemNotificationsEnabled: systemGlobalEnabled.checked }));
  });
  enabled.addEventListener('change', () => {
    enabledDraft = enabled.checked; enabledChanged = true; taskPreferenceRevision++; updateSaveAction(); refresh();
  });
  systemEnabled.addEventListener('change', () => {
    systemEnabledDraft = systemEnabled.checked; systemEnabledChanged = true; taskPreferenceRevision++; updateSaveAction(); refresh();
  });
  const validatedRecipient = (value: string) => {
    try { return recipientEmail(value); }
    catch { throw Error(t('reminder.invalidTo')); }
  };
  saveContact.addEventListener('click', () => { void perform(async () => {
    const address = validatedRecipient(contactEmail.value);
    const name = contactName.value.trim();
    if (!name) throw Error(t('reminder.missingContact'));
    const state = service.snapshot();
    const entry: ReminderContact = { id: 'contact-' + Date.now().toString(36),
      name: name.slice(0, 100), email: address };
    await service.updateSettings({ contacts: [...state.settings.contacts, entry] });
    contactName.value = ''; contactEmail.value = '';
  }); });
  const formatMailPreview = (message: ReminderMailPreview) => {
    const from = message.sender ? `${message.fromName} <${message.sender}>` : message.fromName;
    return [
      t('reminder.previewFrom', { name: from }),
      t('reminder.previewTo', { recipient: message.recipient || t('reminder.recipientNotSet') }),
      t('reminder.previewSubject', { subject: message.subject }),
      '',
      message.body,
    ].join('\n');
  };
  const editTemplate = () => {
    subjectDraft = subject.value;
    templateDraft = template.value;
    templateChanged = true;
    templateRevision++;
    preview.textContent = '';
  };
  subject.addEventListener('input', editTemplate);
  template.addEventListener('input', editTemplate);
  saveTemplate.addEventListener('click', () => { void perform(async () => {
    const revision = templateRevision;
    await service.setOverride(options.todoId, { subjectTemplate: subjectDraft.trim() || undefined, template: templateDraft.trim() || undefined });
    if (templateRevision === revision) templateChanged = false;
  }); });
  const globalMailDraft = (): ReminderMailTemplates => ({
    subjectTemplate: globalSubjectDraft.trim() || DEFAULT_REMINDER_SUBJECT,
    template: globalTemplateDraft.trim() ? globalTemplateDraft : DEFAULT_REMINDER_TEMPLATE,
  });
  const refreshExample = () => {
    if (!settingsOnly || !templatesFold.open) return;
    preview.textContent = formatMailPreview(service.exampleMail(scenario.value === 'other' ? 'other' : 'self', globalMailDraft()));
  };
  const editGlobalTemplate = () => {
    globalSubjectDraft = globalSubject.value;
    globalTemplateDraft = globalTemplate.value;
    globalTemplateChanged = true;
    globalTemplateRevision++;
    refreshExample();
  };
  globalSubject.addEventListener('input', editGlobalTemplate);
  globalTemplate.addEventListener('input', editGlobalTemplate);
  scenario.addEventListener('change', refreshExample);
  templatesFold.addEventListener('toggle', refreshExample);
  saveGlobalTemplate.addEventListener('click', () => { void perform(async () => {
    const revision = globalTemplateRevision;
    await service.updateSettings(globalMailDraft());
    if (globalTemplateRevision === revision) globalTemplateChanged = false;
  }); });
  previewButton.addEventListener('click', () => { void perform(async () => {
    const data = service.snapshot();
    const reminderAt = pickedDate ? serializeReminderDraft({ date: pickedDate, time: time.value }) : '';
    if (reminderAt === null) throw Error(t('create.invalidReminder'));
    const recipients = recipientChanged ? [recipientDraft || service.connectionStatus().recipient] : service.recipients(options.todoId);
    preview.textContent = (recipients.length ? recipients : ['']).map(recipient => formatMailPreview(service.preview(options.todoId, {
      recipient, reminderAt,
      ...(templateChanged ? { subjectTemplate: subjectDraft.trim() || data.settings.subjectTemplate,
        template: templateDraft.trim() || data.settings.template } : {}),
    }))).join('\n\n────────\n\n');
  }); });
  for (const input of [date, time]) input.addEventListener('change', () => { preview.textContent = ''; });
  let connectionTesting = false;
  const smtpDraft = bindReminderDraft(saveSmtp, [sender, hostInput, port, username, provider, security, credential], () => {
    deliveryStatus = '';
    testConnection.disabled = true;
    note.textContent = t('reminder.dirtyConfig');
    connectionMeta.dataset.state = 'dirty';
  });
  const deliveryDraft = bindReminderDraft(saveDelivery, [defaultRecipientInput, selfSenderName, otherSenderName], () => {
    deliveryError.textContent = '';
    testConnection.disabled = true;
  });
  provider.addEventListener('change', () => {
    const key = provider.value as ReminderSettings['smtp']['provider'];
    if (!key) { advanced.open = false; refresh(); return; }
    if (key === 'custom') { advanced.open = true; refresh(); return; }
    const preset = MAIL_PROVIDER_PRESETS[key];
    hostInput.value = preset.host;
    port.value = String(preset.port);
    security.value = preset.security;
    username.value = '';
    advanced.open = false;
    refresh();
  });
  testConnection.addEventListener('click', () => {
    if (smtpDraft.dirty || deliveryDraft.dirty || connectionTesting) return;
    connectionTesting = true;
    testConnection.disabled = true;
    deliveryStatus = '';
    void perform(async () => {
      await service.sendConnectionTest();
      deliveryStatus = t('reminder.testSent', { recipient: service.connectionStatus().recipient });
    }).finally(() => {
      connectionTesting = false;
      refresh();
    });
  });
  saveSmtp.addEventListener('click', () => {
    void perform(() => smtpDraft.save(async () => {
      refresh();
      const providerKey = provider.value as ReminderSettings['smtp']['provider'];
      if (!providerKey) throw Error(t('reminder.providerRequired'));
      const authorization = credential.value;
      await service.updateSettings({ smtp: { provider: providerKey, from: sender.value.trim(), host: hostInput.value.trim(),
        port: Number(port.value), security: security.value as ReminderSettings['smtp']['security'], username: username.value.trim() } });
      if (authorization.trim()) {
        await owner.saveCredential(authorization);
        if (credential.value === authorization) credential.value = '';
      }
      deliveryStatus = service.connectionStatus().message;
    }));
  });
  saveDelivery.addEventListener('click', () => {
    void perform(() => deliveryDraft.save(async () => {
      const recipient = defaultRecipientInput.value.trim() ? validatedRecipient(defaultRecipientInput.value) : '';
      const old = service.settingsSnapshot();
      const savedRecipient = old.personalRecipient || old.defaultRecipients[0] || '';
      const patch: Partial<ReminderSettings> = {
        selfSenderName: selfSenderName.value.trim() || DEFAULT_SELF_SENDER_NAME,
        otherSenderName: otherSenderName.value.trim() || DEFAULT_OTHER_SENDER_NAME,
      };
      if (recipient !== savedRecipient) {
        patch.personalRecipient = recipient || undefined;
        patch.defaultRecipients = recipient ? [recipient] : [];
      }
      await service.updateSettings(patch);
      deliveryStatus = service.connectionStatus().message;
    }), deliveryError);
  });
  const refresh = () => {
    if (disposed) return;
    const data = service.snapshot(), current = options.readTodo(), override = data.overrides[options.todoId];
    const systemRecords = service.systemHistory(options.todoId);
    const allRecords = [
      ...service.history(options.todoId).map(record => ({ ...record, channel: 'email' as const })),
      ...systemRecords.map(record => ({ ...record, recipient: t('reminder.system'), channel: 'system' as const })),
    ].sort((a, b) => b.version.localeCompare(a.version));
    if (historyDisclosure) historyDisclosure.hidden = !allRecords.length;
    const pending = override?.scheduleUpdatePending;
    if (pending === 'enabled' && deliveryOptions && !enabledChanged && !systemEnabledChanged) deliveryOptions.open = true;
    const chosenRecipient = recipientChanged ? recipientDraft : override?.recipients?.[0];
    const hasSchedule = Boolean(reminderDraftFromValue(current?.reminderAt ?? ''));
    const connection = service.connectionStatus();
    note.textContent = savingPreferences ? t('reminder.preferencesSaving')
      : settingsOnly ? smtpDraft.saving ? t('reminder.savingConfig')
        : smtpDraft.dirty ? t('reminder.dirtyConfig') : deliveryStatus || connection.message : pending
      ? t(pending === 'enabled' ? 'reminder.confirmChannels' : 'reminder.confirmDeliveryRecipient')
      : '';
    note.hidden = settingsOnly ? false : !note.textContent;
    clearDate.hidden = !hasSchedule && !pending && previous?.operation !== 'clear';
    const access = reminderFormAccess(data.settings.enabled, connection.state, {
      smtpDirty: smtpDraft.dirty, deliveryDirty: deliveryDraft.dirty, testing: connectionTesting,
    });
    testConnection.disabled = !access.test;
    if (settingsOnly) {
      connectionGroup.dataset.unavailable = String(!data.settings.enabled);
      deliveryGroup.dataset.unavailable = String(!access.sender);
      for (const section of [contactsFold, templatesFold]) section.dataset.unavailable = String(!access.extras);
    }
    globalEnabled.checked = data.settings.enabled;
    systemGlobalEnabled.checked = data.settings.systemNotificationsEnabled;
    if (!enabledChanged) enabledDraft = override?.enabled ?? true;
    enabled.checked = enabledDraft;
    if (!systemEnabledChanged) systemEnabledDraft = override?.systemEnabled ?? true;
    systemEnabled.checked = systemEnabledDraft;
    if (!templateChanged) { templateDraft = override?.template ?? ''; subjectDraft = override?.subjectTemplate ?? ''; }
    if (doc.activeElement !== template) template.value = templateDraft;
    if (doc.activeElement !== subject) subject.value = subjectDraft;
    if (templateStatus) templateStatus.textContent = t(templateDraft.trim() || subjectDraft.trim()
      ? 'reminder.templateCustom' : 'reminder.templateDefault');
    if (!globalTemplateChanged) {
      globalTemplateDraft = data.settings.template;
      globalSubjectDraft = data.settings.subjectTemplate ?? DEFAULT_REMINDER_SUBJECT;
    }
    if (doc.activeElement !== globalTemplate) globalTemplate.value = globalTemplateDraft;
    if (doc.activeElement !== globalSubject) globalSubject.value = globalSubjectDraft;
    refreshExample();
    contactsStatus.textContent = t('reminder.contactsCount', { count: data.settings.contacts.length });
    if (settingsOnly) {
      contactList.replaceChildren();
      for (const contact of data.settings.contacts) create(contactList, 'li', '', `${contact.name} · ${contact.email}`);
    }
    date.textContent = pickedDate ?? t('date.chooseDate');
    updateSaveAction();
    const choices: { value: string; label: string; detail?: string }[] = [{ value: '', label: t('reminder.remindSelf') },
      ...data.settings.contacts.map(contact => ({ value: contact.email, label: contact.name, detail: contact.email }))];
    if (chosenRecipient && !data.settings.contacts.some(contact => contact.email === chosenRecipient)) {
      choices.push({ value: chosenRecipient, label: chosenRecipient });
    }
    contacts.setChoices(choices, pending === true && !recipientChanged ? null : chosenRecipient ?? '');
    const c = data.settings.smtp;
    if (settingsOnly && !smtpDraft.dirty) {
      sender.value = c.from;
      hostInput.value = c.host;
      port.value = String(c.port);
      username.value = c.username;
      provider.value = c.provider;
      security.value = c.security;
    }
    if (settingsOnly) {
      if (!deliveryDraft.dirty) {
        defaultRecipientInput.value = data.settings.personalRecipient || data.settings.defaultRecipients[0] || '';
        const savedSelfSender = data.settings.selfSenderName ?? DEFAULT_SELF_SENDER_NAME;
        selfSenderName.value = savedSelfSender === DEFAULT_SELF_SENDER_NAME ? '' : savedSelfSender;
        selfSenderName.placeholder = localizeDefaultText('reminder.defaultSelfSender', DEFAULT_SELF_SENDER_NAME);
        otherSenderName.value = data.settings.otherSenderName ?? DEFAULT_OTHER_SENDER_NAME;
      }
      if (!smtpDraft.dirty) provider.value = c.provider === 'custom' && !c.host ? '' : c.provider;
      const selectedProvider = provider.value as ReminderSettings['smtp']['provider'] | '';
      const preset = selectedProvider && selectedProvider !== 'custom' ? MAIL_PROVIDER_PRESETS[selectedProvider] : null;
      providerHelp.textContent = preset
        ? t('reminder.presetHelp', { host: preset.host, port: preset.port, security: preset.security.toUpperCase(), help: t(preset.helpKey) })
        : selectedProvider === 'custom' ? t('reminder.customProviderHelp')
          : t('reminder.chooseProviderHelp');
      advanced.hidden = false;
      credential.placeholder = connection.state === 'needs-credential'
        ? t('reminder.enterCredential') : t('reminder.credentialHint');
      connectionMeta.textContent = t('reminder.summary', { sender: connection.sender || t('reminder.unset'), recipient: connection.recipient || t('reminder.useSender') });
      connectionMeta.dataset.state = smtpDraft.dirty ? 'dirty' : connection.state;
    }
    history.replaceChildren();
    for (const record of allRecords) {
      const line = create(history, 'div', 'sws-p3-reminder-record');
      const channelLabel = t(record.channel === 'system' ? 'reminder.system' : 'reminder.historyEmail');
      const stateLabel = t(({ pending: 'reminder.historyPending', sent: 'reminder.historySent',
        missed: 'reminder.historyMissed', failed: 'reminder.historyFailed', unknown: 'reminder.historyUnknown' } as const)[record.state]);
      create(line, 'span', '', record.reminderAt + ' · ' + channelLabel + ' · ' + record.recipient + ' · ' + stateLabel);
      if (record.error) create(line, 'span', '', record.error);
      if (record.version === current?.reminderAt &&
        (record.state === 'failed' || record.state === 'missed' || record.state === 'unknown')) {
        const retry = create(line, 'button', '', record.channel === 'system'
          ? record.state === 'unknown' ? t('reminder.confirmResendNotification') : t('reminder.resendNotification')
          : record.state === 'unknown' ? t('reminder.confirmResend') : t('reminder.resend'));
        retry.type = 'button';
        retry.addEventListener('click', () => { void perform(() => record.channel === 'system'
          ? service.manualRetrySystem(options.todoId, record.state === 'unknown')
          : service.manualRetry(options.todoId, record.recipient, record.state === 'unknown')); });
      }
    }
  };
  const unsubscribe = service.subscribe(refresh);
  refresh();
  return { refresh, dispose() {
    disposed = true;
    for (const stop of stopDisclosureMotion) stop();
    contacts.dispose(); calendar?.dispose(); unsubscribe(); details.remove();
  } };
}

/** Settings is the only place that exposes SMTP, credentials and contact editing. */
export function mountTodoReminderSettings(host: HTMLElement) {
  return mountReminderEditor(host, { todoId:'__settings__', readTodo:()=>null, updateReminderAt:async()=>{} }, true);
}
/** One quiet Inspector section; the editor remains transient and shares the canonical Todo writer. */
export function mountTodoReminderPanel(host: HTMLElement, options: TodoReminderPanelOptions) {
  const doc = host.ownerDocument;
  const state = scheduleState, owner = context;
  const section = createDetachedEl(doc, 'section'); section.className = 'sws-p3-reminder-section sws-p3-property';
  const heading = createDetachedEl(doc, 'div');
  fillInspectorHeading(heading, t('reminder.heading'), 'bell');
  const button = createDetachedEl(doc, 'button'); button.type = 'button'; button.className = 'sws-p3-reminder-shortcut';
  button.textContent = t('create.setReminder'); button.setAttribute('aria-label',t('create.reminder'));
  const status = createDetachedEl(doc, 'span'); status.className = 'sws-p3-reminder-update-status'; status.setAttribute('role', 'status');
  section.append(heading, button, status); host.append(section);
  const updateSummary = () => {
    const update = state.updates.get(options.todoId), pending = update?.error === null;
    const reminder = reminderDraftFromValue(pending ? update.value : options.readTodo()?.reminderAt ?? '');
    const schedule = reminder ? reminder.date + ' · ' + reminder.time : '';
    button.textContent = schedule || t('create.setReminder');
    button.classList.toggle('has-reminder', Boolean(schedule));
    button.setAttribute('aria-label', schedule ? t('reminder.scheduled', { schedule }) : t('create.reminder'));
    button.setAttribute('aria-disabled', String(pending));
    const message = !update ? '' : update.operation === 'clear'
      ? t(pending ? 'reminder.clearing' : 'reminder.clearFailed')
      : t(pending ? 'reminder.saving' : 'reminder.saveFailed');
    status.dataset.failed = String(Boolean(update?.error));
    if (status.textContent !== message) status.textContent = message;
  };
  let dialog: ReturnType<typeof openReminderEditorDialog> | null = null;
  let editor: ReturnType<typeof mountReminderEditor> | null = null;
  const close = (restoreFocus = true) => {
    dialog?.close(restoreFocus);
    updateSummary();
  };
  button.addEventListener('click', () => {
    const previous = state.updates.get(options.todoId);
    if (dialog || !owner || owner !== context || previous?.error === null) return;
    dialog = openReminderEditorDialog(button, content => {
      editor=mountReminderEditor(content,options,false,{ previous, submit(intent) {
        if (startScheduleUpdate(options.todoId, { ...intent, error: null, write: value => options.updateReminderAt(value) })) close();
      } });
      return () => {
        editor?.dispose(); editor=null; dialog=null;
        updateSummary();
      };
    });
  });
  state.listeners.add(updateSummary);
  updateSummary();
  return {
    refresh() { editor?.refresh?.(); updateSummary(); },
    dispose(retainView = false) {
      state.listeners.delete(updateSummary); close(false);
      if (!retainView) section.remove();
    },
  };
}
