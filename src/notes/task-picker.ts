import { Modal, setIcon, type App } from 'obsidian';
import { t } from '../i18n/messages';
import { addDateOnlyDays, todayDateOnly } from '../utils/date';
import { searchClipChoices, type ClipChoice } from './task-choices';

const headings = {
  focus: 'notes.currentFocus', linked: 'notes.related', recent: 'notes.recent',
  today: 'notes.todayTasks', all: 'notes.allTasks',
} as const;
const batch = 40;

/** The input keeps keyboard focus. Headings never count as selectable tasks. */
export class ClipTaskPicker extends Modal {
  private readonly today = todayDateOnly();
  private readonly yesterday = addDateOnlyDays(this.today, -1);
  private readonly tomorrow = addDateOnlyDays(this.today, 1);
  private input!: HTMLInputElement;
  private list!: HTMLElement;
  private results: ClipChoice[] = [];
  private rows: HTMLElement[] = [];
  private current = -1;
  private committed = false;

  constructor(app: App, private choices: ClipChoice[], private choose: (id: string) => void) {
    super(app);
  }
  onOpen(): void {
    this.setTitle(t('notes.clip'));
    this.containerEl.addClass('sws-clip-container');
    this.modalEl.addClass('sws-task-picker');
    const bar = this.contentEl.createDiv({ cls: 'sws-clip-bar' });
    setIcon(bar.createSpan({ attr: { 'aria-hidden': 'true' } }), 'search');
    const id = 'sws-clip-' + crypto.randomUUID();
    const input = this.input = bar.createEl('input', { type: 'text', placeholder: t('notes.select'),
      attr: { role: 'combobox', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('notes.select'),
        'aria-controls': id, 'aria-expanded': 'true', 'aria-autocomplete': 'list' } });
    const list = this.list = this.contentEl.createDiv({ cls: 'sws-clip-list',
      attr: { id, role: 'listbox', 'aria-label': t('notes.clip') } });
    input.oninput = () => this.filter();
    input.onkeydown = event => {
      if (event.isComposing || event.key === 'Process') return;
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submit(this.current);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.highlight(this.current + (event.key === 'ArrowDown' ? 1 : -1), true);
      }
    };
    list.onscroll = () => {
      if (list.scrollHeight - list.clientHeight - list.scrollTop < 160) this.appendBatch();
    };
    this.filter();
    input.focus();
  }
  private filter(): void {
    this.results = searchClipChoices(this.choices, this.input.value);
    this.list.empty();
    this.list.scrollTop = 0;
    this.rows.length = 0;
    this.current = -1;
    this.input.removeAttribute('aria-activedescendant');
    if (!this.results.length) {
      this.list.createDiv({ cls: 'sws-clip-empty', text: t(this.choices.length ? 'notes.noMatch' : 'notes.noTasks'),
        attr: { role: 'status' } });
      return;
    }
    this.appendBatch();
    this.highlight(0, false);
  }
  private appendBatch(): void {
    const grouped = !this.input.value.trim();
    const end = Math.min(this.rows.length + batch, this.results.length);
    for (let i = this.rows.length; i < end; i++) {
      const task = this.results[i];
      if (grouped && this.results[i - 1]?.group !== task.group) {
        this.list.createDiv({ cls: 'sws-clip-heading', text: t(headings[task.group]), attr: { role: 'presentation' } });
      }
      const row = this.list.createDiv({ cls: 'sws-clip-option',
        attr: { role: 'option', id: this.list.id + '-' + i, 'aria-selected': 'false',
          'aria-setsize': this.results.length, 'aria-posinset': i + 1 } });
      this.rows.push(row);
      const icon = row.createSpan({ cls: 'sws-clip-icon', attr: { 'aria-hidden': 'true' } });
      setIcon(icon, task.completed ? 'check-circle' : task.group === 'focus' ? 'timer' : 'circle');
      row.toggleClass('is-done', task.completed);
      const body = row.createDiv({ cls: 'sws-clip-copy' });
      body.createDiv({ cls: 'sws-clip-name', text: task.title });
      const date = task.date === this.today ? t('calendar.today') : task.date === this.yesterday ? t('notes.yesterday')
        : task.date === this.tomorrow ? t('calendar.tomorrow') : task.date;
      const detail = [task.project, task.completed ? t('notes.done') : '', date || (!task.completed ? t('notes.unscheduled') : ''),
        task.time, task.source].filter(Boolean).join(' · ');
      body.createDiv({ cls: 'sws-clip-meta', text: detail });
      row.title = task.title + '\n' + detail;
      row.onmousedown = event => event.preventDefault();
      row.onpointermove = () => this.highlight(i, false);
      row.onclick = () => this.submit(i);
    }
  }
  private highlight(index: number, scroll: boolean): void {
    if (index < 0 || index >= this.results.length || index === this.current) return;
    if (index >= this.rows.length) this.appendBatch();
    this.rows[this.current]?.setAttribute('aria-selected', 'false');
    this.current = index;
    const row = this.rows[index];
    row.setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }
  private submit(index: number): void {
    const task = this.results[index];
    if (this.committed || !task) return;
    this.committed = true;
    this.close();
    this.choose(task.id);
  }
  onClose(): void {
    this.contentEl.empty();
    this.rows.length = 0;
    this.results = [];
  }
}
