import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { formatDate, formatTime } from '../utils/date';

/** Shared date/time controls. The caller owns the draft and its single commit. */
export function mountReminderScheduleFields(parent: HTMLElement, options: {
  date(): string | null; onDate(value: string | null): void; time: string; now(): Date;
}) {
  const doc = parent.ownerDocument;
  const row = (title: string) => {
    const label = createDetachedEl(doc, 'label'); label.className = 'sws-p3-reminder-row';
    const text = createDetachedEl(doc, 'span'); text.textContent = title; label.append(text); parent.append(label); return label;
  };
  const dateRow = row(t('reminder.date')), date = createDetachedEl(doc, 'button');
  date.type = 'button'; date.setAttribute('aria-label', t('reminder.chooseDate'));
  date.textContent = options.date() ?? t('date.chooseDate'); dateRow.append(date);
  const timeRow = row(t('reminder.time')), time = createDetachedEl(doc, 'input');
  time.type = 'time'; time.step = '60'; time.value = options.time; time.setAttribute('aria-label', t('reminder.time')); timeRow.append(time);
  const updateMinimum = () => {
    const now = options.now();
    const earliest = new Date(now.getTime());
    earliest.setSeconds(0, 0);
    earliest.setMinutes(earliest.getMinutes() + 1);
    const selectedDate = options.date();
    if (selectedDate !== formatDate(now)) {
      time.disabled = false;
      time.removeAttribute('min');
      time.removeAttribute('title');
      return;
    }
    if (formatDate(earliest) !== selectedDate) {
      time.disabled = true;
      time.removeAttribute('min');
      time.title = t('create.futureReminder');
      return;
    }
    time.disabled = false;
    time.removeAttribute('title');
    time.min = formatTime(earliest);
  };
  let picker: SharedDatePickerHandle | null = null;
  date.addEventListener('click', () => {
    picker?.dispose();
    picker = openSharedDatePicker({ anchor: date, currentDate: options.date(), minDate: formatDate(options.now()), onConfirm(value) {
      options.onDate(value); date.textContent = value ?? t('date.chooseDate'); updateMinimum();
    } });
  });
  time.addEventListener('focus', updateMinimum);
  time.addEventListener('change', updateMinimum);
  updateMinimum();
  return { dateRow, date, timeRow, time, dispose() { picker?.dispose(); picker = null; } };
}
