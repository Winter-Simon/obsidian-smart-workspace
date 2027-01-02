import { Modal, type App } from 'obsidian';
import { uiLanguage } from '../i18n/language';
import type { TodoChild } from '../todo/model';
import { pathToNode } from '../todo/domain';
import type { Choice, Conflict, Status } from '../portable/async/protocol';
import { EXCHANGE_PATHS, PortableError, type ExchangeLocation } from '../portable/shared';

const tr = (zh: string, en: string) => (uiLanguage() === 'en' ? en : zh);
export const syncName = () => tr('工作台同步与设备', 'Workspace sync and devices');
const labels: Record<string, [string, string]> = {
  schedule: ['安排日期或时间', 'Date or time'],
  title: ['标题', 'Title'],
  description: ['描述', 'Description'],
  result: ['完成情况', 'Completion'],
  important: ['重要程度', 'Importance'],
  reminderAt: ['提醒时间', 'Reminder'],
  'reminder-date': ['提醒日期', 'Reminder date'],
  projectId: ['所属项目', 'Project'],
  children: ['子任务顺序', 'Child order'],
  child: ['子任务', 'Child task'],
  existence: ['删除还是恢复', 'Delete or restore'],
  weight: ['权重', 'Weight'],
  quantity: ['数量', 'Quantity'],
  quantityHidden: ['数量显示', 'Quantity display'],
  estimatedMinutes: ['预计时长', 'Estimated time'],
  smartFocus: ['专注偏好', 'Focus preferences'],
  'delete-edit': ['删除还是保留修改', 'Delete or keep edits'],
  subject: ['专注名称', 'Focus subject'],
  closeSnapshot: ['日结', 'Daily close'],
  projectFolder: ['项目文件夹', 'Project folder'],
  diaryFolder: ['日记文件夹', 'Diary folder'],
  diaryTemplatePath: ['日记模板', 'Diary template'],
  flashnoteFilename: ['闪念文件', 'Quick note file'],
};
export function subject(c: Conflict, task?: TodoChild) {
  // A conflict may originate in a schedule saved before the task was
  // renamed. Read the current name without changing the decision identity.
  if (c.scope.startsWith('todo/')) {
    const [, root, group, part] = c.scope.split('/');
    const removing = c.scope.endsWith('/delete-edit');
    const childField = part === 'title' || part === 'quantityHidden';
    const field = removing ? 'delete-edit' : childField ? part : group;
    const target = childField ? group : part;
    const path = task?.todoId === root ? pathToNode(task, target ?? root) : [];
    const fallback = removing ? c.label : c.label.split(' · ').slice(0, -1).join(' · ');
    const name = path.length ? path.map((item) => item.title).join(' › ') : fallback;
    return name + ' · ' + (Object.hasOwn(labels, field) ? tr(...labels[field]) : field);
  }
  if (c.scope.startsWith('overlap/'))
    return tr('两个时间段重叠，请选择保留的安排', 'Choose which time slot to keep');
  if (c.scope.startsWith('habit/day/')) return c.label + ' · ' + tr('打卡数值', 'Recorded value');
  if (c.scope.startsWith('habit/rule/')) return c.label + ' · ' + tr('习惯规则', 'Habit rule');
  if (c.scope.startsWith('writing/owner/')) return c.label + ' · ' + tr('写作统计归属', 'Writing history owner');
  if (c.scope.startsWith('writing/path/')) return c.label + ' · ' + tr('笔记路径', 'Note path');
  if (c.scope.startsWith('metric/'))
    return (
      c.label.split(' · ')[0] +
      ' · ' +
      (c.scope.includes('/rule/') ? tr('指标规则', 'Metric rule') : tr('指标读数', 'Metric reading'))
    );
  if (c.scope.startsWith('repeat/')) return c.label.split(' · ')[0] + ' · ' + tr('重复规则', 'Repeat rule');
  if (c.scope.startsWith('list/')) return tr('列表顺序', 'List order');
  const field = c.label.split(' · ').at(-1)!;
  const value = Object.hasOwn(labels, field) ? labels[field] : undefined;
  if (!value) return c.label;
  const name = tr(...value);
  return c.scope.startsWith('settings/') ? name : c.label.split(' · ').slice(0, -1).concat(name).join(' · ');
}
export function describeChoice(c: Conflict, value: string) {
  if (c.scope.startsWith('todo/') && c.scope.endsWith('/existence')) {
    if (value === 'delete') return tr('删除待办', 'Delete task');
    if (value === 'restore') return tr('恢复待办', 'Restore task');
  }
  if (/^todo\/[^/]+\/child\/[^/]+$/.test(c.scope)) {
    if (value === 'remove-child') return tr('删除子待办', 'Delete child task');
    if (value === 'restore-child') return tr('恢复子待办', 'Restore child task');
  }
  if (c.scope.endsWith('/delete-edit'))
    return value.startsWith('Delete')
      ? tr('确认删除，保留可恢复记录', 'Delete and retain recovery data')
      : tr('保留修改', 'Keep edits');
  if (c.scope.endsWith('/important')) return value === 'true' ? tr('重要', 'Important') : tr('普通', 'Normal');
  if (value === 'Unscheduled / 未安排') return tr('未安排', 'Unscheduled');
  if (value === '清空 / Clear') return tr('清空', 'Clear');
  if (!value) return tr('空白', 'Empty');
  if (!value.startsWith('{')) return value;
  try {
    const data = JSON.parse(value);
    const parts = (...items: unknown[]) => items.filter((x) => x != null && x !== '').join(' · ');
    if (c.scope.startsWith('todo/') && c.scope.includes('/result/')) {
      const state =
        data.kind === 'quantity'
          ? tr('当前数量 ', 'Current total ') + data.current
          : data.completed
            ? tr('已完成', 'Completed')
            : tr('未完成', 'Incomplete');
      return parts(data.day ?? data.on, state, data.minutes == null ? null : data.minutes + tr(' 分钟', ' min'));
    }
    if (c.scope.startsWith('metric/')) {
      if (c.scope.includes('/rule/'))
        return parts(
          data.name,
          data.unitCode,
          data.target == null ? null : tr('目标 ', 'Target ') + data.target,
          data.validFrom
        );
      if (data.retractsObservationId) return parts(data.periodKey, tr('撤回', 'Retract'));
      if (data.value != null) return parts(data.periodKey, parts(data.value) + ' ' + (data.unitCode ?? '')).trim();
    }
    if (c.scope.startsWith('repeat/')) {
      const last = data.schedule?.revisions?.at(-1),
        rule = last?.rule;
      if (!last) return value;
      if (!rule) return parts(last.effectiveFrom, tr('停止重复', 'Stop repeating'));
      const kinds: Record<string, string> = {
        daily: tr('每天', 'Daily'),
        workdays: tr('工作日', 'Weekdays'),
        'interval-days': tr('每 ' + rule.interval + ' 天', 'Every ' + rule.interval + ' days'),
        weekly: tr('每周', 'Weekly') + ' ' + (rule.weekdays ?? []).join(', '),
      };
      if (Object.hasOwn(kinds, rule.kind)) return parts(last.effectiveFrom, kinds[rule.kind]);
    }
    if (
      c.scope.startsWith('journal/') &&
      c.scope.includes('"closeSnapshot"') &&
      typeof data.total === 'number' &&
      typeof data.completed === 'number'
    )
      return tr('已完成 ', 'Completed ') + data.completed + ' / ' + data.total;
  } catch {
    /* Plain text and older formats remain readable as supplied. */
  }
  return value;
}
export function statusText(s: Status) {
  if (s.suspended) return tr('同步已暂停', 'Sync paused');
  if (s.conflicts.length) return tr('待确认 ' + s.conflicts.length, s.conflicts.length + ' to review');
  if (s.orphaned) return tr('仅保存在本机', 'Saved on this PC');
  if (s.damaged) return tr('有文件待核对', 'Check sync files');
  if (s.missing) return tr('正在等文件', 'Waiting for files');
  if (s.pending) return tr('本机已保存 · 待发送 ' + s.pending, 'Saved · ' + s.pending + ' queued');
  if (!s.peers.length) return tr('等待其他设备接入', 'Waiting for another PC');
  if (!s.peers.every((p) => p.verified)) return tr('等待双向确认', 'Waiting for a reply');
  if (!s.own) return tr('双向传输已验证', 'Two-way transfer verified');
  if (s.own > 0 && s.peers.length && s.peers.every((p) => p.received >= s.own))
    return tr('已知设备已接收', 'Received by known devices');
  return tr('已写入同步目录', 'In sync folder');
}
type Mode = 'fresh' | 'join' | 'start' | 'active' | 'restart' | 'waiting' | 'switch';
export interface SyncActions {
  mode(): Mode;
  status(): Status | undefined;
  showFolder(): boolean;
  setShowFolder(show: boolean): void;
  readTodo?(id: string): TodoChild | undefined;
  create(): Promise<void>;
  start(location: ExchangeLocation): Promise<string>;
  join(code: string, attempt?: { current(): boolean; saving(): void }): Promise<void>;
  check(choice?: Choice): Promise<void>;
  invite(): Promise<string>;
  recover(): Promise<string>;
  repair(): Promise<void>;
  cleanup(key: string): Promise<number>;
  closed(): void;
}
export class WorkspaceSyncModal extends Modal {
  private busy = false;
  private stopped = false;
  private code = '';
  private joining = false;
  private displayed?: Mode;
  private shownStatus = '';
  private reviewing = false;
  private retryJoin?: () => void;
  private consentRevision = 0;
  constructor(
    app: App,
    private actions: SyncActions
  ) {
    super(app);
  }
  onOpen() {
    this.modalEl.classList.add('sws-sync-dialog');
    this.setTitle(syncName());
    this.draw();
  }
  onClose() {
    this.stopped = true;
    this.retryJoin = undefined;
    this.contentEl.replaceChildren();
    this.actions.closed();
  }
  get allowsBackground() {
    return this.displayed === 'active' && !this.busy && !this.reviewing;
  }
  get enteringCode() {
    return (
      this.displayed === 'join' &&
      !!this.contentEl.querySelector<HTMLInputElement>('input[type=text]')?.value.trim()
    );
  }
  refresh(filesChanged = false) {
    if (this.busy || this.stopped || !this.displayed) return;
    const mode = this.actions.mode();
    if (
      this.displayed === 'join' &&
      (mode === 'join' || mode === 'fresh' || (mode === 'waiting' && this.enteringCode))
    ) {
      // Keep the typed code and consent in this dialog only. Never retry a
      // failed join just because a timer fired or the user changed the input.
      if (filesChanged && mode === 'join') this.retryJoin?.();
      return;
    }
    if (this.displayed !== mode) {
      this.draw();
      return;
    }
    if (!this.allowsBackground || this.shownStatus === JSON.stringify(this.actions.status())) return;
    if (this.contentEl.querySelector('details[open], .sws-sync-message[role=status]')) return;
    this.draw();
  }
  private draw(message = '') {
    this.retryJoin = undefined;
    const root = this.contentEl;
    root.replaceChildren();
    const make = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, value = '', name = '') => {
      const el = parent.ownerDocument.createElement(tag);
      if (name) el.className = name;
      el.textContent = value;
      parent.append(el);
      return el;
    };
    const error = make(root, 'div', '', 'sws-sync-error');
    error.setAttribute('role', 'alert');
    const act = (parent: HTMLElement, text: string, job: () => Promise<string | void>, primary = false) => {
      const button = make(parent, 'button', text, primary ? 'mod-cta' : '');
      button.type = 'button';
      button.onclick = async () => {
        if (this.stopped || this.busy) return;
        const revision = this.consentRevision;
        this.busy = true;
        button.disabled = true;
        error.textContent = '';
        error.className = 'sws-sync-error';
        error.setAttribute('role', 'alert');
        try {
          const result = await job();
          if (!this.stopped && revision === this.consentRevision) this.draw(result || '');
        } catch (e) {
          if (this.stopped || revision !== this.consentRevision) return;
          if (this.retryJoin && e instanceof PortableError && e.code === 'incomplete') {
            error.className = 'sws-sync-message';
            error.setAttribute('role', 'status');
            error.textContent = tr(
              '正在等待同步文件。请核对交接码和目录，保持窗口打开，文件到齐后会自动接入。',
              'Waiting for sync files. Check the code and folder. Leave this dialog open to join automatically.'
            );
            button.disabled = false;
            return;
          }
          error.textContent =
            e instanceof PortableError
              ? e.describe(uiLanguage() === 'en')
              : e instanceof Error
                ? e.message
                : tr('操作未完成，原件已保留。', 'Could not complete this operation.');
          button.disabled = false;
        } finally {
          this.busy = false;
        }
      };
      return button;
    };
    const row = (parent = root) => make(parent, 'div', '', 'sws-sync-buttons');
    const current = this.actions.mode();
    const mode = current === 'fresh' && this.joining ? 'join' : current;
    this.displayed = mode;
    if (mode === 'fresh') {
      make(root, 'h3', tr('在这台电脑上开始', 'Get started on this PC'));
      make(
        root,
        'p',
        tr(
          '已在其他电脑使用工作台？选择接入，等原有数据到达。仅在第一次使用时新建。',
          'Already using a workspace on another PC? Join it and wait for your files. Create one only if this is your first workspace.'
        )
      );
      const buttons = row();
      act(
        buttons,
        tr('接入已有工作台', 'Join an existing workspace'),
        async () => {
          this.joining = true;
        },
        true
      );
      act(buttons, tr('新建工作台', 'Create a workspace'), async () => {
        await this.actions.create();
        if (!this.stopped) this.close();
      });
      return;
    }
    if (message) make(root, 'p', message, 'sws-sync-message').setAttribute('role', 'status');
    if (this.code) {
      make(root, 'h3', tr('接入另一台电脑', 'Join on another PC'));
      const codeRow = row();
      make(codeRow, 'code', this.code, 'sws-sync-code');
      const copy = make(codeRow, 'button', tr('复制交接码', 'Copy code'));
      copy.type = 'button';
      copy.onclick = async () => {
        try {
          await root.ownerDocument.defaultView!.navigator.clipboard.writeText(this.code);
          copy.textContent = tr('已复制', 'Copied');
        } catch {
          copy.textContent = tr('请手动选择并复制', 'Select and copy manually');
        }
      };
      make(
        root,
        'p',
        tr(
          '在另一台电脑打开同一库，选择「接入已有工作台」并输入交接码。此码用于核对数据范围。',
          'On the other PC, open this vault, select Join an existing workspace and enter the code to verify the snapshot.'
        )
      );
    }
    if (mode === 'switch') {
      make(root, 'p', new PortableError('switch').describe(uiLanguage() === 'en'));
      return;
    }
    if (mode === 'restart') {
      make(
        root,
        'p',
        tr(
          '请重启 Obsidian。旧版数据已保留，新修改将使用异步模式。',
          'Restart Obsidian before editing. The original data is preserved.'
        )
      );
      return;
    }
    if (mode === 'waiting') {
      make(
        root,
        'p',
        tr(
          '暂时无法更改同步方式。请按工作台的提示检查文件，保留原件。',
          'Sync setup is unavailable. Check the workspace notice and keep the original files.'
        )
      );
      return;
    }
    if (mode === 'join' || mode === 'start') {
      const starting = mode === 'start';
      make(
        root,
        'h3',
        starting
          ? tr('在这台电脑开启异步编辑', 'Start asynchronous editing here')
          : tr('接入已有工作台', 'Join an existing workspace')
      );
      make(
        root,
        'p',
        starting
          ? tr(
              '只在资料最完整的电脑上开启。其他电脑用交接码接入后可离线编辑。此电脑负责发送已启用的提醒邮件。',
              'Start once on the PC with the complete data. Join other PCs with a handoff code to edit offline. Only this PC sends enabled email reminders.'
            )
          : tr(
              '在原电脑打开「工作台同步与设备」，获取 12 位交接码。文件没到齐也可以先输入。若原电脑仍按顺序编辑，等整个 .smart-workspace 传完即可自动打开。',
              'Get a 12-character handoff code from Workspace sync and devices on the original PC. You can enter it before files arrive. For sequential editing, wait for the complete .smart-workspace folder to open automatically.'
            )
      );
      let location: ExchangeLocation = 'hidden';
      if (starting) {
        const label = make(root, 'label', tr('同步目录', 'Sync folder'), 'sws-sync-input');
        const select = make(label, 'select');
        select.className = 'dropdown';
        make(select, 'option', tr('隐藏目录（默认）', 'Hidden folder (default)')).value = 'hidden';
        make(select, 'option', tr('普通目录（Obsidian Sync 等）', 'Standard folder (Obsidian Sync)')).value =
          'visible';
        const path = make(root, 'div', '', 'sws-sync-path');
        path.setAttribute('aria-live', 'polite');
        const updatePath = () => {
          location = select.value === 'visible' ? 'visible' : 'hidden';
          path.textContent = EXCHANGE_PATHS[location] + '/';
        };
        select.onchange = updatePath;
        updatePath();
        make(
          root,
          'p',
          tr(
            '使用 Obsidian Sync 或其他跳过隐藏目录的工具时，请选普通目录。两种目录默认都不在文件列表中显示。开启后请勿移动。',
            'Choose the standard folder for Obsidian Sync or services that skip hidden folders. Both stay out of the file explorer by default. Keep the folder in place after setup.'
          )
        );
      }
      make(
        root,
        'p',
        tr(
          '只用一种双向同步服务。包含同步目录和其中的 JSON 文件，排除本机插件目录。接入后会自动核对双向传输。',
          'Use one two-way service. Include the sync folder and its JSON files. Exclude the local plugin folder. SW checks both directions automatically after joining.'
        )
      );
      let code: HTMLInputElement | undefined;
      if (!starting) {
        const label = make(root, 'label', tr('交接码', 'Handoff code'), 'sws-sync-input');
        code = make(label, 'input');
        code.type = 'text';
        code.autocomplete = 'off';
        code.maxLength = 32;
        code.placeholder = 'xxxx xxxx xxxx';
        code.spellcheck = false;
      }
      const confirm = make(root, 'label', '', 'sws-sync-confirm');
      const check = make(confirm, 'input');
      check.type = 'checkbox';
      make(
        confirm,
        'span',
        tr(
          '已分别备份、停止旧版写入，并确认两端没有遗漏的修改。',
          'I backed up each copy, stopped older writers and checked for unique edits.'
        )
      );
      const entered = () => code?.value.trim().replace(/[\s-]/g, '').toLowerCase() ?? '';
      const buttons = row();
      const button = act(
        buttons,
        starting ? tr('开启异步编辑', 'Start asynchronous editing') : tr('核对并接入', 'Verify and join'),
        async () => {
          if (!check.checked) throw new PortableError('busy');
          if (starting) {
            this.code = await this.actions.start(location);
            return;
          }
          const value = entered();
          if (!/^[0-9a-f]{12}$/.test(value)) throw new PortableError('incomplete');
          this.retryJoin = undefined;
          const revision = this.consentRevision;
          const current = () => !this.stopped && revision === this.consentRevision && check.checked && value === entered();
          try {
            await this.actions.join(value, {
              current,
              saving: () => {
                check.disabled = code!.disabled = true;
                error.className = 'sws-sync-message';
                error.setAttribute('role', 'status');
                error.textContent = tr(
                  '正在保存接入信息。现在关闭窗口也会完成接入。',
                  'Saving device details. Joining will finish even if you close this dialog.'
                );
              },
            });
            // Draw the live status. A pinned message (used for export paths)
            // would prevent the next two-way receipt from refreshing it.
          } catch (e) {
            check.disabled = code!.disabled = false;
            if (current() && e instanceof PortableError && e.code === 'incomplete') {
              this.retryJoin = () => {
                if (current() && !button.disabled) button.click();
              };
            }
            throw e;
          }
        },
        true
      );
      if (current === 'fresh' && !starting)
        act(buttons, tr('返回', 'Back'), async () => {
          this.joining = false;
        });
      const toggle = () => {
        if (code) this.consentRevision++;
        this.retryJoin = undefined;
        error.textContent = '';
        error.className = 'sws-sync-error';
        error.setAttribute('role', 'alert');
        button.disabled = !check.checked || (!!code && !/^[0-9a-f]{12}$/.test(entered()));
      };
      check.onchange = toggle;
      if (code) code.oninput = toggle;
      toggle();
      return;
    }
    const s = this.actions.status();
    if (!s) return;
    this.shownStatus = JSON.stringify(s);
    this.reviewing = !!s.conflicts.length;
    make(root, 'h3', statusText(s));
    make(root, 'div', tr('同步目录  ', 'Sync folder  ') + s.path + '/', 'sws-sync-path');
    if (s.path === EXCHANGE_PATHS.visible && !s.pathConflict && !s.orphaned) {
      const label = make(root, 'label', '', 'sws-sync-confirm');
      const show = make(label, 'input');
      show.type = 'checkbox';
      show.checked = this.actions.showFolder();
      show.onchange = () => this.actions.setShowFolder(show.checked);
      make(
        label,
        'span',
        tr('在本机文件列表中显示同步目录', 'Show the sync folder in the file explorer on this PC')
      );
    }
    make(
      root,
      'p',
      tr(
        '本机 ' +
          s.actor.slice(0, 8) +
          (s.owner ? ' · 邮件发送端' : ' · 不接管邮件') +
          '，已保存 ' +
          s.own +
          ' 条修改。',
        'This PC ' +
          s.actor.slice(0, 8) +
          (s.owner ? ' · Email sender' : ' · No email handoff') +
          ' · ' +
          s.own +
          ' changes saved.'
      )
    );
    if (!this.code && !s.peers.length && !s.suspended && !s.orphaned)
      make(
        root,
        'p',
        tr(
          '生成交接码，在另一台电脑选择「接入已有工作台」。接入后会自动核对双向传输。',
          'Generate a code and choose Join an existing workspace on the other PC. SW checks both directions automatically.'
        )
      );
    if (s.peers.some((p) => !p.verified) && !s.suspended && !s.orphaned)
      make(
        root,
        'p',
        tr(
          '请保持两台电脑上的工作台和双向同步开启。若一直未确认，检查目录和 JSON 文件的同步范围，再试「恢复与补发」。',
          'Keep both workspaces and two-way sync running. If replies do not arrive, check folder and JSON filters, then use Recovery and retransmission.'
        )
      );
    for (const p of s.peers) {
      const name = p.actor.slice(0, 8);
      make(
        root,
        'p',
        tr('设备 ', 'PC ') +
          name +
          (p.verified ? tr(' · 双向已验证', ' · Two-way verified') : tr(' · 等待双向确认', ' · Awaiting reply')) +
          (!s.own
            ? ''
            : !p.received
              ? tr(' · 未确认本机修改', ' · No edits confirmed yet')
              : tr(' · 已收到本机第 ' + p.received + ' 条及之前的修改', ' · Confirmed through edit ' + p.received))
      );
    }
    if (s.pathConflict)
      make(root, 'p', new PortableError('exchangePath').describe(uiLanguage() === 'en'), 'sws-sync-message');
    else if (s.suspended)
      make(
        root,
        'p',
        tr(
          '已停止写入。请分别保留两端的本机插件目录和同步目录，在「恢复与补发」中尝试导出经过核对的本机记录。',
          'Writes have stopped. Back up each PC’s plugin and sync folders separately. Try exporting verified data from Recovery and retransmission.'
        ),
        'sws-sync-message'
      );
    else if (s.missing || s.damaged || s.orphaned)
      make(
        root,
        'p',
        tr(
          '等待补齐 ' +
            s.missing +
            '，异常 ' +
            s.damaged +
            '。请检查目录、文件类型和单文件限制。不要手动删除原件。',
          'Waiting for ' +
            s.missing +
            ', flagged ' +
            s.damaged +
            '. Check paths, file types and size limits. Keep the originals.'
        ),
        'sws-sync-message'
      );
    const actions = row();
    act(actions, tr('重新检查', 'Check again'), () => this.actions.check());
    if (!s.suspended)
      act(actions, tr('生成交接码', 'New handoff code'), async () => {
        this.code = await this.actions.invite();
      });
    for (const problem of s.conflicts) {
      const item = make(root, 'section', '', 'sws-sync-choice');
      const task = problem.scope.startsWith('todo/') ? this.actions.readTodo?.(problem.subjects[0]) : undefined;
      make(item, 'h4', subject(problem, task));
      for (const answer of problem.candidates) {
        const box = make(item, 'div', '', 'sws-sync-answer');
        make(
          box,
          'small',
          answer.source === s.actor ? tr('本机', 'This PC') : tr('设备 ', 'PC ') + answer.source.slice(0, 8)
        );
        const text = describeChoice(problem, answer.value);
        make(box, 'div', text);
        if (text !== answer.value && answer.value.startsWith('{')) {
          const details = make(box, 'details');
          make(details, 'summary', tr('查看完整记录', 'View full record'));
          make(details, 'pre', answer.value);
        }
        if (!s.suspended)
          act(box, tr('采用此项', 'Use this version'), () =>
            this.actions.check({ id: problem.id, selected: answer.id })
          );
      }
    }
    if (s.conflicts.length)
      make(
        root,
        'p',
        tr('也可以稍后选择，双方记录都会保留。', 'You can choose later. Both records are retained.')
      );
    const more = make(root, 'details');
    make(more, 'summary', tr('恢复与补发', 'Recovery and retransmission'));
    make(
      more,
      'p',
      tr(
        '恢复包包含私人工作台数据，不含 Markdown 正文和附件。请复制到同步目录以外单独备份。',
        'Recovery includes personal workspace data. Back up notes and attachments separately outside the sync folder.'
      )
    );
    const tools = row(more);
    act(tools, tr('导出恢复包', 'Export recovery'), () => this.actions.recover());
    if (!s.suspended)
      act(tools, tr('补发缺失或未确认的记录', 'Resend missing or unconfirmed changes'), async () => {
        await this.actions.repair();
        return tr(
          '已检查本机可补发的记录。请在另一端核对接收进度。',
          'Checked local records for retransmission. Verify receipt on the other PC.'
        );
      });
    const plan = s.cleanup;
    if (plan) {
      make(more, 'h4', tr('整理旧文件（可选）', 'Optional cleanup'));
      make(
        more,
        'p',
        tr(
          '有 ' + plan.files + ' 个旧文件已合包，所有已知设备都已核验替代副本。保留它们也能继续同步。',
          'All known PCs have verified replacements for ' +
            plan.files +
            ' files. You can keep these files and continue syncing.'
        )
      );
      const label = make(more, 'label', '', 'sws-sync-confirm');
      const consent = make(label, 'input');
      consent.type = 'checkbox';
      make(
        label,
        'span',
        tr(
          '同意从同步目录移除这批旧文件。网盘可能提示确认删除。',
          'Remove these old files from the sync folder. The sync service may ask for confirmation.'
        )
      );
      const clean = act(more, tr('移除已合包的旧文件', 'Remove replaced files'), async () => {
        if (!consent.checked) throw new PortableError('changed');
        const removed = await this.actions.cleanup(plan.key);
        return tr(
          '已移除 ' + removed + ' 个旧文件，历史记录完整保留。',
          'Removed ' + removed + ' files. History is preserved.'
        );
      });
      clean.disabled = true;
      consent.onchange = () => {
        clean.disabled = !consent.checked;
      };
    }
  }
}
