import { Modal, type App } from 'obsidian';
import { uiLanguage } from '../i18n/language';
import { habitRevisionOn } from '../habits/model';
import type { RecoveryHistory } from './recovery-history';

const local = (zh: string, en: string) => uiLanguage() === 'en' ? en : zh;
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export class WorkspaceRecovery extends Modal {
  private generation = 0;
  constructor(app: App, private reason: unknown,
    private read: () => Promise<RecoveryHistory>,
    private retry: () => Promise<unknown | null>) { super(app); }

  onOpen(): void {
    this.setTitle(local('工作台已暂停写入', 'Workspace writes paused'));
    this.render();
  }
  onClose(): void { this.generation++; this.contentEl.empty(); }

  private render(): void {
    const version = ++this.generation;
    const parent = this.contentEl;
    parent.empty();
    parent.createEl('p', { text: local(
      '暂时无法核验待办。待办、项目和后台写入已暂停，重复任务和提醒不会自动运行。',
      'Todos could not be verified. Todos, projects, background writes, recurrence and reminders are paused.') });
    parent.createEl('p', { cls: 'mod-warning', text: message(this.reason) });
    parent.createEl('p', { text: local(
      '请保留原件。等文件收齐后重试。如果仍然失败，请核对同一时点的完整备份。',
      'Keep the original files. Retry after all files arrive. If the problem persists, check a complete backup from the same point in time.') });
    const retry = parent.createEl('button', { cls: 'mod-cta', text: local('重新检查', 'Check again') });
    retry.onclick = async () => {
      retry.disabled = true;
      try {
        const next = await this.retry();
        if (next === null) { this.close(); return; }
        this.reason = next;
      } catch (error) { this.reason = error; }
      if (this.generation === version) this.render();
    };
    const history = parent.createDiv();
    history.createEl('h3', { text: local('独立历史 · 只读', 'Independent history · Read only') });
    const status = history.createEl('p', { text: local('正在读取…', 'Reading…') });
    void this.read().then(({ habits, focus }) => {
      if (this.generation !== version) return;
      status.remove();
      const unavailable = (why: unknown) => history.createEl('p', {text: message(why)});
      history.createEl('h4', { text: local('习惯与打卡', 'Habits and check-ins') });
      if (habits.status === 'rejected') unavailable(habits.reason);
      else if (!habits.value?.definitions.length) unavailable(local('未读取到习惯档案。', 'No habit archive available.'));
      else for (const habit of habits.value.definitions) {
        const group = history.createEl('details');
        const rows = habits.value.records.filter(row => row.habitId === habit.habitId).sort((a,b) => b.date.localeCompare(a.date));
        group.createEl('summary', { text: habit.name + ' · ' + rows.length });
        for (const row of rows) {
          const goal = habitRevisionOn(habit, row.date)?.goal;
          const value = goal?.kind === 'quantity' ? row.value + ' ' + goal.unit :
            row.value ? local('完成', 'Done') : local('未完成', 'Incomplete');
          group.createDiv({ text: row.date + ' · ' + value });
        }
      }
      history.createEl('h4', { text: local('已完成专注', 'Completed focus sessions') });
      if (focus.status === 'rejected') unavailable(focus.reason);
      else if (!focus.value.length) unavailable(local('未读取到专注历史。', 'No focus history available.'));
      else for (const row of focus.value.sort((a,b) => b.startedAt - a.startedAt)) {
        const when = new Date(row.startedAt).toLocaleString(uiLanguage());
        const time = Math.round(row.effectiveFocusSeconds) + local(' 秒', ' s');
        history.createDiv({ text: [when, row.subject, time].filter(Boolean).join(' · ') });
      }
    }).catch(error => { if (this.generation === version) status.setText(message(error)); });
  }
}
