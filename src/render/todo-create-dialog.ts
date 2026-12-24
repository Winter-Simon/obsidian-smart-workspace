import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { mountReminderScheduleFields } from './reminder-schedule-fields';
import { isFutureTodoReminder, nextWholeHourReminder, reminderDraftFromValue, serializeReminderDraft } from '../data/todo-reminder';
import { t } from '../i18n/messages';

export function reminderAtFromLocalInput(value: string): string | null {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const instant = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)));
  if (instant.getUTCFullYear() !== Number(year) || instant.getUTCMonth() + 1 !== Number(month)
      || instant.getUTCDate() !== Number(day) || instant.getUTCHours() !== Number(hour)
      || instant.getUTCMinutes() !== Number(minute)) return null;
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

export function reminderLocalInput(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(value);
  return match && reminderAtFromLocalInput(`${match[1]}T${match[2]}`) !== null ? `${match[1]}T${match[2]}` : '';
}

export interface TodoCreateDialogOptions {
  date: string;
  now?: () => Date;
  anchor: HTMLElement;
  sharedReminderEditor?: boolean;
  onSubmit(value: { title: string; reminderAt: string }): Promise<void> | void;
}

export interface TodoReminderDialogOptions {
  now?: () => Date;
  title: string;
  reminderAt: string;
  anchor: HTMLElement;
  onSubmit(reminderAt: string): Promise<void> | void;
}

export interface TodoDialogHandle { close(): void }

const styles = `
.sws-v1-create-dialog .sws-calendar-create-line { display:flex; align-items:flex-end; gap:8px }
.sws-calendar-create-line > label { flex:1; min-width:0 }
.sws-v1-create-dialog .sws-calendar-create-line > button {
  display:grid; place-items:center; flex:0 0 34px; height:34px; margin:0 0 2px;
  padding:0; border:0; border-radius:7px; background:transparent; color:var(--text-muted); box-shadow:none;
}
.sws-calendar-create-line > button svg { width:17px; height:17px }
.sws-v1-create-dialog .sws-calendar-create-line > button:is(:hover,[aria-expanded=true]) {
  color:var(--interactive-accent); background:color-mix(in srgb,var(--interactive-accent) 9%,transparent);
}
.sws-v1-create-dialog .sws-reminder-schedule-fields[hidden] { display:none }
.sws-v1-create-dialog .sws-reminder-schedule-fields:not([hidden]) { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(0,1fr); gap:10px }
@media (prefers-reduced-motion:no-preference) {
  .sws-v1-create-dialog .sws-calendar-create-line + .sws-reminder-schedule-fields:not([hidden]) { animation:sws-reminder-open 140ms ease-out }
  @keyframes sws-reminder-open { from {opacity:0; transform:translateY(-5px)} }
}
.sws-v1-create-reminder > summary { display:flex; align-items:center; gap:8px; min-height:32px; padding:4px 8px; border-radius:7px; list-style:none; color:var(--text-muted); cursor:pointer }
.sws-v1-create-reminder > summary::-webkit-details-marker { display:none }
.sws-v1-create-reminder > summary:hover,.sws-v1-create-reminder[open] > summary { background:var(--background-modifier-hover); color:var(--text-normal) }
.sws-v1-create-reminder > summary svg { display:block; width:15px; height:15px }
.sws-v1-create-reminder > summary:focus-visible { outline:2px solid var(--interactive-accent); outline-offset:1px }
.sws-v1-create-reminder > .sws-reminder-schedule-fields { margin-top:10px }
.sws-v1-create-dialog{box-sizing:border-box;width:min(420px,calc(100vw - 32px));margin:auto;padding:0;border:1px solid var(--background-modifier-border,#dedee5);border-radius:13px;background:var(--background-primary,#fff)!important;color:var(--text-normal,#24242a);box-shadow:0 18px 54px rgba(20,20,28,.24);font:inherit;opacity:1!important}
.sws-v1-create-dialog::backdrop{background:rgba(20,22,28,.34)}.sws-v1-create-dialog__body{display:grid;gap:12px;padding:22px 24px 8px;background:inherit!important}.sws-v1-create-dialog h3{margin:0;font-size:16px}.sws-v1-create-dialog label{display:grid;gap:6px;color:var(--text-muted,#686872);font-size:12px}.sws-v1-create-dialog input{box-sizing:border-box;width:100%;height:38px;padding:6px 10px;border:1px solid var(--background-modifier-border,#ddd);border-radius:8px;background:var(--background-primary,#fff)!important;color:var(--text-normal,#222);font:inherit;opacity:1!important}.sws-v1-create-dialog__error{color:var(--text-error,#b42318);font-size:12px}.sws-v1-create-dialog__error:empty{display:none}.sws-v1-create-dialog__actions{display:flex;justify-content:flex-end;gap:8px;padding:10px 24px 20px;background:inherit!important}.sws-v1-create-dialog__actions > button{min-height:34px;padding:6px 13px;border:1px solid var(--background-modifier-border,#ddd);border-radius:8px;background:var(--background-secondary,#f5f5f7)!important;color:var(--text-normal,#24242a);font:inherit;opacity:1!important}.sws-v1-create-dialog__actions > button.mod-cta{border-color:var(--interactive-accent,#7164b3);background:var(--interactive-accent,#7164b3)!important;color:var(--text-on-accent,#fff)}
`;

function mountDialog(anchor: HTMLElement, heading: string) {
  const doc = anchor.ownerDocument;
  if (!doc.querySelector('style[data-sws-v1-create-dialog]')) {
    const style = createDetachedEl(doc, 'style'); style.dataset.swsV1CreateDialog = 'true'; style.textContent = styles; doc.head.append(style);
  }
  const dialog = createDetachedEl(doc, 'dialog'); dialog.className = 'sws-v1-create-dialog';
  const body = createDetachedEl(doc, 'form'); body.className = 'sws-v1-create-dialog__body'; body.method = 'dialog'; body.noValidate = true;
  const title = createDetachedEl(doc, 'h3'); title.textContent = heading; body.append(title);
  const error = createDetachedEl(doc, 'div'); error.className = 'sws-v1-create-dialog__error'; error.setAttribute('role', 'alert');
  const actions = createDetachedEl(doc, 'div'); actions.className = 'sws-v1-create-dialog__actions';
  const cancel = createDetachedEl(doc, 'button'); cancel.type = 'button'; cancel.textContent = t('create.cancel');
  const submit = createDetachedEl(doc, 'button'); submit.type = 'button'; submit.className = 'mod-cta'; submit.textContent = t('create.save');
  actions.append(cancel, submit); dialog.append(body, actions); (anchor.closest('dialog[open]') ?? doc.body).append(dialog);
  let closed = false;
  let busy = false;
  let disposeFields = () => {};
  const close = () => {
    if (closed) return; closed = true;
    disposeFields(); if (dialog.open) dialog.close(); dialog.remove();
    if (anchor.isConnected) anchor.focus({ preventScroll: true });
  };
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (!busy) close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); if (!busy) close(); }
  });
  cancel.addEventListener('click', () => { if (!busy) close(); });
  submit.addEventListener('click', () => body.requestSubmit());
  try { dialog.showModal(); } catch { dialog.setAttribute('open', ''); }
  const commit = async (save: () => Promise<void> | void, focus: HTMLElement) => {
    if (closed || busy) return;
    busy = true; error.textContent = ''; body.setAttribute('aria-busy', 'true');
    const controls = Array.from(dialog.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button'));
    const disabled = controls.map(control => control.disabled);
    controls.forEach(control => { control.disabled = true; });
    try { await save(); close(); }
    catch (reason) {
      if (!closed) {
        controls.forEach((control, index) => { control.disabled = disabled[index]; });
        error.textContent = reason instanceof Error ? reason.message : String(reason); focus.focus();
      }
    } finally { busy = false; body.removeAttribute('aria-busy'); }
  };
  return { doc, dialog, body, error, submit, close, commit, ownFields(dispose: () => void) { disposeFields = dispose; } };
}

function field(doc: Document, body: HTMLElement, labelText: string, type: string, value = ''): HTMLInputElement {
  const label = createDetachedEl(doc, 'label'); label.append(labelText);
  const input = createDetachedEl(doc, 'input'); input.type = type; input.value = value; label.append(input); body.append(label); return input;
}

export function openTodoCreateDialog(options: TodoCreateDialogOptions): TodoDialogHandle {
  const now = options.now ?? (() => new Date());
  const ui = mountDialog(options.anchor, t('create.heading', { date: options.date }));
  const title = field(ui.doc, ui.body, t('create.taskName'), 'text'); title.required = true; title.maxLength = 240;
  const fields = createDetachedEl(ui.doc, 'div');
  fields.className = 'sws-reminder-schedule-fields';
  let reminderEnabled: () => boolean;
  if (options.sharedReminderEditor) {
    const line = createDetachedEl(ui.doc, 'div');
    line.className = 'sws-calendar-create-line';
    const trigger = createDetachedEl(ui.doc, 'button');
    trigger.type = 'button';
    trigger.className = 'sws-p3-reminder-shortcut';
    setIcon(trigger, 'bell');
    line.append(title.parentElement!, trigger);
    ui.body.append(line, fields);
    const showFields = (show: boolean) => {
      const top = ui.dialog.getBoundingClientRect().top;
      fields.hidden = !show;
      trigger.setAttribute('aria-expanded', String(show));
      trigger.title = t(show ? 'create.clearReminder' : 'create.reminder');
      trigger.setAttribute('aria-label', trigger.title);
      // Keep the title still as the two fields unfold, unless the footer would clip.
      ui.dialog.style.marginTop = show ? Math.max(0, Math.min(top,
        ui.doc.documentElement.clientHeight - ui.dialog.offsetHeight - 12)) + 'px' : '';
      ui.error.textContent = '';
    };
    showFields(false);
    trigger.addEventListener('click', () => showFields(fields.hidden));
    reminderEnabled = () => !fields.hidden;
  } else {
    const disclosure = createDetachedEl(ui.doc, 'details');
    disclosure.className = 'sws-v1-create-reminder';
    const reminderRow = createDetachedEl(ui.doc, 'summary');
    reminderRow.addEventListener('click', event => { if (ui.body.hasAttribute('aria-busy')) event.preventDefault(); });
    const bell = createDetachedEl(ui.doc, 'span');
    bell.setAttribute('aria-hidden', 'true');
    setIcon(bell, 'bell');
    reminderRow.append(bell, t('create.setReminder'));
    disclosure.append(reminderRow, fields); ui.body.append(disclosure);
    reminderEnabled = () => disclosure.open;
  }
  const initial = nextWholeHourReminder(now());
  let pickedDate: string | null = initial.date;
  const reminder = mountReminderScheduleFields(fields, { date: () => pickedDate, onDate: value => { pickedDate = value; }, time: initial.time, now });
  ui.ownFields(() => reminder.dispose());
  ui.body.append(ui.error);
  ui.body.addEventListener('submit', event => {
    event.preventDefault();
    const name = title.value.trim(), reminderAt = reminderEnabled()
      ? pickedDate && serializeReminderDraft({ date: pickedDate, time: reminder.time.value }) : '';
    if (!name) { ui.error.textContent = t('create.enterTask'); title.focus(); return; }
    if (reminderAt === null) { ui.error.textContent = t('create.invalidDate'); reminder.date.focus(); return; }
    if (reminderAt && !isFutureTodoReminder(reminderAt, now())) {
      ui.error.textContent = reminder.time.disabled
        ? t('create.futureReminder')
        : t('create.pastReminder');
      (reminder.time.disabled ? reminder.date : reminder.time).focus(); return;
    }
    void ui.commit(() => options.onSubmit({ title: name, reminderAt }), title);
  });
  title.focus({ preventScroll: true });
  return { close: ui.close };
}

export function openTodoReminderDialog(options: TodoReminderDialogOptions): TodoDialogHandle {
  const ui = mountDialog(options.anchor, `提醒 · ${options.title}`);
  const now = options.now ?? (() => new Date());
  const savedReminder = reminderDraftFromValue(options.reminderAt);
  const initial = savedReminder && isFutureTodoReminder(options.reminderAt, now()) ? savedReminder : nextWholeHourReminder(now());
  let pickedDate: string | null = initial.date;
  const fields = createDetachedEl(ui.doc, 'div'); fields.className = 'sws-reminder-schedule-fields'; ui.body.append(fields);
  const reminder = mountReminderScheduleFields(fields, { date: () => pickedDate, onDate: value => { pickedDate = value; }, time: initial.time, now });
  ui.ownFields(() => reminder.dispose());
  const clear = createDetachedEl(ui.doc, 'button'); clear.type = 'button'; clear.textContent = t('create.clearReminder');
  ui.submit.before(clear);
  clear.addEventListener('click', () => { pickedDate = null; ui.body.requestSubmit(); });
  ui.body.append(ui.error);
  ui.body.addEventListener('submit', event => {
    event.preventDefault();
    const reminderAt = pickedDate ? serializeReminderDraft({ date: pickedDate, time: reminder.time.value }) : '';
    if (reminderAt === null) { ui.error.textContent = t('create.invalidDate'); reminder.time.focus(); return; }
    if (reminderAt && !isFutureTodoReminder(reminderAt, now())) {
      ui.error.textContent = reminder.time.disabled
        ? t('create.futureReminder')
        : t('create.pastReminder');
      (reminder.time.disabled ? reminder.date : reminder.time).focus(); return;
    }
    void ui.commit(() => options.onSubmit(reminderAt), reminder.time);
  });
  reminder.time.focus({ preventScroll: true });
  return { close: ui.close };
}
