import { Modal, type App } from 'obsidian';
import { uiLanguage } from '../i18n/language';
import { habitRevisionOn } from '../habits/model';
import type { RecoveryHistory } from './recovery-history';
import { PortableError } from '../portable/format';

const local = (zh: string, en: string) => (uiLanguage() === 'en' ? en : zh);
const message = (reason: unknown) =>
  reason instanceof PortableError
    ? reason.describe(uiLanguage() === 'en')
    : reason instanceof Error
      ? reason.message
      : String(reason);

/** Compare the two short identifiers after each handoff. A verified revision
 * is never a claim about the sync service or another computer's current state. */
export class WorkspaceVerification extends Modal {
  constructor(
    app: App,
    private id: string,
    private revision: string,
    private missing: string[] | null,
    private pending: boolean,
    private standby: () => Promise<void>
  ) {
    super(app);
  }
  onOpen(): void {
    const el = this.contentEl;
    this.setTitle(local('本机同步文件', 'Local sync files'));
    el.createEl('p', { text: local('.smart-workspace/portable 已通过本机校验。', '.smart-workspace/portable passed local verification.') });
    el.createEl('p', {
      text:
        local('工作台 ', 'Workspace ') +
        this.id.slice(0, 8) +
        local(' · 版本 ', ' · Revision ') +
        this.revision.slice(0, 12),
    });
    if (this.pending)
      el.createEl('p', {
        cls: 'mod-warning',
        text: local(
          '还有未保存的修改或计时。请先核对并保存，再换机。',
          'You have pending changes or a running timer. Check and save them before switching computers.'
        ),
      });
    if (!this.missing)
      el.createEl('p', {
        cls: 'mod-warning',
        text: local(
          '暂时无法检查关联原文，请在文件收齐后重试。',
          'Could not check linked files. Retry after transfer.'
        ),
      });
    else if (this.missing.length) {
      el.createEl('h3', { text: local('暂未找到的项目、笔记或附件', 'Unresolved projects, notes or attachments') });
      el.createEl('p', {
        text: local(
          '已保留关联。请核对项目目录、原文和附件。',
          'References are intact. Check your project folder, notes and attachments.'
        ),
      });
      const list = el.createEl('ul');
      for (const path of this.missing) list.createEl('li', { text: path });
    }
    el.createEl('p', {
      text: local(
        '两端的工作台和版本应一致。换机前请停止编辑，确认同步工具已传完目录、笔记和附件。本机无法判断云端是否还有更新。',
        'Compare the workspace and revision on both devices. Stop editing and let your sync tool finish transferring the folder, notes and attachments. Local checks cannot see newer cloud copies.'
      ),
    });
    el.createEl('p', {
      text: local(
        '在 Obsidian 内同步时，可以让本机停在等待页。收到完整的新版本后，重新打开工作台即可继续。',
        'For in-app sync, leave this computer in standby. Open the workspace after the complete next revision arrives.'
      ),
    });
    const controls = el.createDiv({ cls: 'modal-button-container' });
    const park = controls.createEl('button', { text: local('暂停写入，等待同步', 'Pause writes for sync') });
    park.disabled = this.pending;
    park.onclick = async () => {
      park.disabled = true;
      try {
        await this.standby();
        this.close();
      } catch (error) {
        park.disabled = false;
        if (el.isConnected) el.createEl('p', { text: message(error), cls: 'mod-warning' });
      }
    };
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

export class WorkspaceRecovery extends Modal {
  private generation = 0;
  constructor(
    app: App,
    private reason: unknown,
    private read: () => Promise<RecoveryHistory>,
    private retry: (create: boolean) => Promise<unknown | null>,
    private backup?: () => string
  ) {
    super(app);
  }

  onOpen(): void {
    this.render();
  }
  onClose(): void {
    this.generation++;
    this.contentEl.empty();
  }

  private render(): void {
    const version = ++this.generation;
    const parent = this.contentEl;
    parent.empty();
    const fresh = this.reason instanceof PortableError && this.reason.code === 'waiting';
    const standby = this.reason instanceof PortableError && this.reason.code === 'standby';
    this.setTitle(
      fresh
        ? local('打开工作台', 'Open workspace')
        : standby
          ? local('等待同步', 'Waiting for transfer')
          : local('工作台已暂停写入', 'Workspace writes paused')
    );
    if (fresh)
      parent.createEl('p', {
        text: local(
          '换机时，请先在原机升级并停止编辑。等 .smart-workspace/portable、笔记和附件完整到达后，点击“重新检查”。',
          'Switching computers? Upgrade and stop editing on the other device. When .smart-workspace/portable, notes and attachments have arrived, choose Check again.'
        ),
      });
    else if (!standby)
      parent.createEl('p', {
        text: local(
          '暂时无法核验工作台。待办、项目和后台写入已暂停，重复任务和提醒不会自动运行。',
          'The workspace could not be verified. Todos, projects, background writes, recurrence and reminders are paused.'
        ),
      });
    if (!fresh) parent.createEl('p', { cls: standby ? '' : 'mod-warning', text: message(this.reason) });
    if (!fresh && !standby)
      parent.createEl('p', {
        text: local(
          '请保留原件。等文件收齐后重试。如果仍然失败，请核对同一时点的完整备份。',
          'Keep the original files. Retry after all files arrive. If the problem persists, check a complete backup from the same point in time.'
        ),
      });
    const controls = parent.createDiv({ cls: 'modal-button-container' });
    const retry = controls.createEl('button', { cls: 'mod-cta', text: local('重新检查', 'Check again') });
    const create = fresh
      ? controls.createEl('button', { text: local('首次使用，创建新工作台', 'Create a new workspace') })
      : undefined;
    const run = async (isNew: boolean) => {
      retry.disabled = true;
      if (create) create.disabled = true;
      try {
        const next = await this.retry(isNew);
        if (next === null) {
          this.close();
          return;
        }
        this.reason = next;
      } catch (error) {
        this.reason = error;
      }
      if (this.generation === version) this.render();
    };
    retry.onclick = () => run(false);
    if (create) {
      create.onclick = () => run(true);
      return;
    }
    if (this.backup) {
      const copy = controls.createEl('button', { text: local('另存本机已验证副本', 'Save verified local copy') });
      copy.onclick = () => {
        try {
          const path = this.backup!();
          parent.createEl('p', { text: local('已另存到 ', 'Saved to ') + path });
          copy.disabled = true;
        } catch (error) {
          parent.createEl('p', { text: message(error) });
        }
      };
    }
    const history = parent.createDiv();
    history.createEl('h3', { text: local('独立历史 · 只读', 'Independent history · Read only') });
    const status = history.createEl('p', { text: local('正在读取…', 'Reading…') });
    void this.read()
      .then(({ habits, focus }) => {
        if (this.generation !== version) return;
        status.remove();
        const unavailable = (why: unknown) => history.createEl('p', { text: message(why) });
        history.createEl('h4', { text: local('习惯与打卡', 'Habits and check-ins') });
        if (habits.status === 'rejected') unavailable(habits.reason);
        else if (!habits.value?.definitions.length)
          unavailable(local('未读取到习惯档案。', 'No habit archive available.'));
        else
          for (const habit of habits.value.definitions) {
            const group = history.createEl('details');
            const rows = habits.value.records
              .filter((row) => row.habitId === habit.habitId)
              .sort((a, b) => b.date.localeCompare(a.date));
            group.createEl('summary', { text: habit.name + ' · ' + rows.length });
            for (const row of rows) {
              const goal = habitRevisionOn(habit, row.date)?.goal;
              const value =
                goal?.kind === 'quantity'
                  ? row.value + ' ' + goal.unit
                  : row.value
                    ? local('完成', 'Done')
                    : local('未完成', 'Incomplete');
              group.createDiv({ text: row.date + ' · ' + value });
            }
          }
        history.createEl('h4', { text: local('已完成专注', 'Completed focus sessions') });
        if (focus.status === 'rejected') unavailable(focus.reason);
        else if (!focus.value.length) unavailable(local('未读取到专注历史。', 'No focus history available.'));
        else
          for (const row of focus.value.sort((a, b) => b.startedAt - a.startedAt)) {
            const when = new Date(row.startedAt).toLocaleString(uiLanguage());
            const time = Math.round(row.effectiveFocusSeconds) + local(' 秒', ' s');
            history.createDiv({ text: [when, row.subject, time].filter(Boolean).join(' · ') });
          }
      })
      .catch((error) => {
        if (this.generation === version) status.setText(message(error));
      });
  }
}
