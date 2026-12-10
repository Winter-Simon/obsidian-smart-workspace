import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { mountReminderScheduleFields } from './reminder-schedule-fields';
import { openReminderEditorDialog } from './reminder-editor-dialog';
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
  if (options.sharedReminderEditor) {
    const trigger = createDetachedEl(ui.doc, 'button');
    trigger.type = 'button';
    trigger.className = 'sws-p3-reminder-shortcut';
    trigger.setAttribute('aria-label', t('create.reminder'));
    trigger.textContent = t('create.setReminder');
    ui.body.append(trigger, ui.error);
    let reminderAt = '';
    let reminderDialog: ReturnType<typeof openReminderEditorDialog> | null = null;
    const setReminder = (value: string) => {
      reminderAt = value;
      trigger.textContent = value ? value.replace(' ', ' · ') : t('create.setReminder');
      trigger.classList.toggle('has-reminder', Boolean(value));
      ui.error.textContent = '';
    };
    trigger.addEventListener('click', () => {
      if (reminderDialog) return;
      reminderDialog = openReminderEditorDialog(trigger, (content, footer, close) => {
        const section = createDetachedEl(ui.doc, 'div');
        section.className = 'sws-p3-reminder sws-p3-reminder-task';
        const heading = createDetachedEl(ui.doc, 'h3'); heading.textContent = t('create.reminder');
        const body = createDetachedEl(ui.doc, 'div'); body.className = 'sws-p3-reminder-body';
        const grid = createDetachedEl(ui.doc, 'div'); grid.className = 'sws-p3-reminder-schedule-grid';
        const error = createDetachedEl(ui.doc, 'p');
        error.className = 'sws-p3-reminder-error'; error.setAttribute('role', 'alert');
        body.append(grid, error); section.append(heading, body); content.prepend(section);
        const initial = reminderDraftFromValue(reminderAt) ?? nextWholeHourReminder(now());
        let date: string | null = initial.date;
        const schedule = mountReminderScheduleFields(grid, { date: () => date, onDate: value => { date = value; }, time: initial.time, now });
        const action = (label: string, handler: () => void) => {
          const control = createDetachedEl(ui.doc, 'button');
          control.type = 'button'; control.textContent = label; control.addEventListener('click', handler);
          return control;
        };
        if (reminderAt) footer.prepend(action(t('create.clearReminder'), () => { setReminder(''); close(); }));
        const save = action(t('create.saveReminder'), () => {
          const result = date && serializeReminderDraft({ date, time: schedule.time.value });
          if (!result || !isFutureTodoReminder(result, now())) {
            error.textContent = !result ? t('create.invalidReminder') : schedule.time.disabled
              ? t('create.futureReminder') : t('create.pastReminder');
            (!result || schedule.time.disabled ? schedule.date : schedule.time).focus();
            return;
          }
          setReminder(result); close();
        });
        save.className = 'mod-cta'; footer.append(save);
        return () => { schedule.dispose(); reminderDialog = null; };
      });
    });
    ui.ownFields(() => reminderDialog?.close(false));
    ui.body.addEventListener('submit', event => {
      event.preventDefault();
      const name = title.value.trim();
      if (!name) { ui.error.textContent = t('create.enterTask'); title.focus(); return; }
      if (reminderAt && !isFutureTodoReminder(reminderAt, now())) {
        ui.error.textContent = t('create.pastReminder'); trigger.focus(); return;
      }
      void ui.commit(() => options.onSubmit({ title: name, reminderAt }), title);
    });
    title.focus({ preventScroll: true });
    return { close: ui.close };
  }
  const disclosure = createDetachedEl(ui.doc, 'details');
  disclosure.className = 'sws-v1-create-reminder';
  const reminderRow = createDetachedEl(ui.doc, 'summary');
  reminderRow.addEventListener('click', event => { if (ui.body.hasAttribute('aria-busy')) event.preventDefault(); });
  const bell = createDetachedEl(ui.doc, 'span');
  bell.setAttribute('aria-hidden', 'true');
  setIcon(bell, 'bell');
  reminderRow.append(bell, t('create.setReminder'));
  const fields = createDetachedEl(ui.doc, 'div');
  fields.className = 'sws-reminder-schedule-fields';
  disclosure.append(reminderRow, fields); ui.body.append(disclosure);
  const initial = nextWholeHourReminder(now());
  let pickedDate: string | null = initial.date;
  const reminder = mountReminderScheduleFields(fields, { date: () => pickedDate, onDate: value => { pickedDate = value; }, time: initial.time, now });
  ui.ownFields(() => reminder.dispose());
  ui.body.append(ui.error);
  ui.body.addEventListener('submit', event => {
    event.preventDefault();
    const name = title.value.trim(), reminderAt = disclosure.open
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
