import { ItemView, Notice, setIcon, TFile, type WorkspaceLeaf } from 'obsidian';
import type IsolatedTodoPlugin from '../dev/todo-plugin';
import { formatDate, formatTime, parseDateOnly, todayDateOnly } from '../utils/date';
import type { ConfirmedFocusHistory } from '../focus/workspace-bridge';
import { t } from '../i18n/messages';
import { ReviewIndex, reviewDay } from './review-data';

const type = 'sws-daily-review';
function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return [hours && t('notes.reviewHours', { hours }), minutes && t('notes.reviewMinutes', { minutes }),
    !hours && !minutes && t('notes.reviewSeconds', { seconds: Math.floor(seconds) })].filter(Boolean).join(' ');
}
function dateOf(host: IsolatedTodoPlugin, file: TFile | null): string | null {
  if (!file || file.extension !== 'md') return null;
  try { return host.diaryPaths().date(file.path); } catch { return null; }
}

class DailyReviewView extends ItemView {
  private date = '';
  private index?: ReviewIndex;
  private frame = 0;
  private history?: ConfirmedFocusHistory;
  private selector!: HTMLInputElement;
  private body!: HTMLElement;
  private closed = false;
  private focusFailed = false;
  constructor(leaf: WorkspaceLeaf, private host: IsolatedTodoPlugin) { super(leaf); }
  getViewType() { return type; }
  getDisplayText() { return t('notes.review'); }
  getIcon() { return 'calendar-check'; }
  async onOpen(): Promise<void> {
    this.closed = false;
    const root = this.contentEl;
    root.empty();
    root.addClass('sws-daily-review');
    const head = root.createDiv({ cls: 'sws-review-head' });
    head.createEl('h3', { text: t('notes.review') });
    this.selector = head.createEl('input', { type: 'date', attr: { 'aria-label': t('notes.reviewDate') } });
    this.selector.onchange = () => {
      if (parseDateOnly(this.selector.value)) this.follow(this.selector.value);
      else this.selector.value = this.date;
    };
    this.body = root.createDiv({ cls: 'sws-review-body' });
    this.index = new ReviewIndex(this.host.runtime.query.store, date => { if (this.date === date) this.request(); });
    this.register(() => this.index?.dispose());
    const workspace = this.app.workspace;
    this.registerEvent(workspace.on('file-open', file => this.follow(dateOf(this.host, file))));
    this.registerEvent(workspace.on('active-leaf-change', () => this.follow(dateOf(this.host, workspace.getActiveFile()))));
    this.register(this.host.subscribeFocusHistory(() => { this.focusFailed = false; this.history = undefined; this.request(); }));
    this.follow(dateOf(this.host, workspace.getActiveFile()) ?? todayDateOnly());
    void this.host.ensureProjectWorkspaceData().then(() => this.request()).catch(() => this.request());
  }
  async onClose(): Promise<void> {
    this.closed = true;
    if (this.frame) this.contentEl.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.history = undefined;
    this.contentEl.empty();
  }
  onResize(): void { this.request(); }
  follow(date: string | null) {
    if (!date || this.date === date || !this.selector) return;
    this.date = date;
    this.selector.value = date;
    this.history = undefined;
    this.body.scrollTop = 0;
    this.request();
  }
  request() {
    if (this.closed || this.frame || !this.date) return;
    this.frame = this.contentEl.ownerDocument.defaultView!.requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.closed && this.contentEl.isShown()) this.renderDay();
    });
  }
  private renderDay() {
    const date = this.date;
    const history = this.history ??= this.host.focusBindings?.confirmedHistory({ start: date, end: date })
      ?? { status: 'error', message: '' };
    const day = reviewDay(this.index?.tasks(date) ?? [], history, date);
    const names = new Map(this.host.projects.map(item => [item.id, item.name]));
    const fragment = this.body.ownerDocument.createDocumentFragment();
    const summary = fragment.createDiv({ cls: 'sws-review-total' });
    summary.createSpan({ text: t('notes.reviewDone', { count: day.completed }) });
    if (day.seconds !== null) summary.createSpan({ text: t('notes.reviewFocus', { time: duration(day.seconds) }) });
    if (this.focusFailed || history.status === 'error') {
      const warning = fragment.createDiv({ cls: 'sws-review-hint', text: t('notes.unavailable') });
      const retry = warning.createEl('button', { text: t('notes.retry') });
      retry.onclick = () => {
        retry.disabled = true;
        void this.host.retryFocusHistory().then(() => { this.focusFailed = false; })
          .catch(() => { this.focusFailed = true; }).finally(() => { this.history = undefined; this.request(); });
      };
    } else if (history.status === 'loading') fragment.createDiv({ cls: 'sws-review-hint', text: t('notes.loading') });
    else if (!day.groups.length) fragment.createDiv({ cls: 'sws-review-hint', text: t('notes.empty') });
    for (const group of day.groups) {
      const block = fragment.createEl('section', { cls: 'sws-review-group' });
      const heading = block.createEl('h4');
      heading.createSpan({ text: group.id ? names.get(group.id) || group.name || t('notes.unknown') : t('notes.other') });
      if (group.seconds) heading.createEl('small', { text: duration(group.seconds) });
      for (const task of group.tasks) {
        const row = block.createEl('button', { cls: 'sws-review-task' });
        row.createSpan({ cls: 'sws-review-dot', attr: { 'aria-hidden': 'true' } });
        row.setAttribute('aria-description', t('tasks.completed'));
        row.createSpan({ text: task.title });
        row.createEl('time', { text: formatTime(new Date(task.at)) });
        row.onclick = () => void this.host.openNoteTask(task.id);
      }
      for (const session of group.focus) {
        const entry = block.createDiv({ cls: 'sws-review-focus' });
        const row = entry.createDiv();
        setIcon(row.createSpan(), 'timer');
        row.createSpan({ text: session.title || t('notes.focus') });
        row.createEl('time', { text: duration(session.seconds), attr: { title: formatDate(new Date(session.at)) + ' ' + formatTime(new Date(session.at)) } });
        if (session.note) entry.createEl('p', { text: session.note });
      }
    }
    this.body.replaceChildren(fragment);
  }
}

export function refreshReviews(host: IsolatedTodoPlugin): void {
  for (const { view } of host.app.workspace.getLeavesOfType(type)) if (view instanceof DailyReviewView) view.request();
}
export function registerReview(host: IsolatedTodoPlugin) {
  const ws = host.app.workspace;
  host.registerView(type, leaf => new DailyReviewView(leaf, host));
  async function reveal(file: TFile | null) {
    await host.refreshDiaryConfig();
    const date = dateOf(host, file);
    let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = ws.getRightLeaf(false);
      if (!leaf) { new Notice(t('notes.sideUnavailable')); return; }
      await leaf.setViewState({ type, active: true });
    }
    await ws.revealLeaf(leaf);
    if (leaf.view instanceof DailyReviewView) { leaf.view.follow(date); leaf.view.request(); }
  }
  const show = (file: TFile | null) => void reveal(file).catch(() => new Notice(t('notes.sideUnavailable')));
  host.addCommand({ id: 'show-daily-review', name: t('notes.openReview'), callback: () => show(ws.getActiveFile()) });
  host.registerEvent(ws.on('file-menu', (menu, file) => {
    if (file instanceof TFile && dateOf(host, file)) {
      menu.addItem(item => item.setTitle(t('notes.openReview')).setIcon('calendar-check').onClick(() => show(file)));
    }
  }));
  host.registerEvent(ws.on('editor-menu', (menu, _editor, info) => {
    const file = info.file;
    if (dateOf(host, file)) menu.addItem(item => item.setTitle(t('notes.openReview')).setIcon('calendar-check').onClick(() => show(file)));
  }));
}
