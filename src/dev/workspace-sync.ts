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
  projectId: ['所属项目', 'Project'],
  children: ['子任务顺序', 'Child order'],
  child: ['子任务', 'Child task'],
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
  if (s.own > 0 && s.peers.length && s.peers.every((p) => p.received >= s.own))
    return tr('已知设备已接收', 'Received by known devices');
  return tr('已写入同步目录', 'In sync folder');
}
export interface SyncActions {
  mode(): 'join' | 'start' | 'active' | 'restart' | 'waiting' | 'switch';
  status(): Status | undefined;
  showFolder(): boolean;
  setShowFolder(show: boolean): void;
  readTodo?(id: string): TodoChild | undefined;
  start(location: ExchangeLocation): Promise<string>;
  join(code: string): Promise<void>;
  check(choice?: Choice): Promise<void>;
  invite(): Promise<string>;
  recover(): Promise<string>;
  repair(): Promise<void>;
  closed(): void;
}
export class WorkspaceSyncModal extends Modal {
  private busy = false;
  private stopped = false;
  private code = '';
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
    this.contentEl.replaceChildren();
    this.actions.closed();
  }
  private draw(message = '') {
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
        this.busy = true;
        button.disabled = true;
        error.textContent = '';
        try {
          const result = await job();
          if (!this.stopped) this.draw(result || '');
        } catch (e) {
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
    const mode = this.actions.mode();
    if (message) make(root, 'p', message, 'sws-sync-message').setAttribute('role', 'status');
    if (this.code) {
      make(root, 'h3', tr('接入另一台电脑', 'Join on another PC'));
      make(root, 'code', this.code, 'sws-sync-code');
      make(
        root,
        'p',
        tr(
          '在另一台电脑上打开同一库，运行「工作台同步与设备」并输入交接码。交接码只标识本次数据范围，不是密码。',
          'On the other PC, open this vault, run Workspace sync and devices and enter this code. It identifies a snapshot, not a password.'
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
          '已有工作台请等同步目录到达后再接入。仅全新工作台需要先保存第一条待办。若有恢复提示，请先核对原件。',
          'Wait for an existing sync folder before joining. Only brand new workspaces need a first task. Check recovery warnings first.'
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
              '当前按顺序编辑。只在资料最完整的一台电脑上开启一次。以后可在已接入的电脑上离线编辑。此电脑负责已开启的提醒邮件。',
              'Sequential mode is active. Start once on the PC with the complete data. Joined PCs can work offline. Only this PC will send enabled reminder emails.'
            )
          : tr(
              '从已接入的电脑获取新的交接码。收齐对应数据后才能使用。两边已有独立修改时，请先分开保留并核对。',
              'Get a fresh handoff code from an enrolled PC. Keep separate backups if the old copies have diverged.'
            )
      );
      let location: ExchangeLocation = 'hidden';
      if (starting) {
        const label = make(root, 'label', tr('同步目录', 'Sync folder'), 'sws-sync-input');
        const select = make(label, 'select');
        select.className = 'dropdown';
        make(select, 'option', tr('隐藏目录（默认）', 'Hidden folder (default)')).value = 'hidden';
        make(select, 'option', tr('普通目录（Obsidian Sync 等）', 'Standard folder (Obsidian Sync)')).value = 'visible';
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
          '只用一种双向同步服务。包含同步目录和其中的 JSON 文件，排除本机插件目录。接入后请检查双向传输。',
          'Use one two-way service. Include the sync folder and its JSON files. Exclude the local plugin folder. Check both directions after joining.'
        )
      );
      let code: HTMLInputElement | undefined;
      if (!starting) {
        const label = make(root, 'label', tr('交接码', 'Handoff code'), 'sws-sync-input');
        code = make(label, 'input');
        code.type = 'text';
        code.autocomplete = 'off';
        code.maxLength = 12;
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
      const button = act(
        row(),
        starting ? tr('开启异步编辑', 'Start asynchronous editing') : tr('核对并接入', 'Verify and join'),
        async () => {
          if (!check.checked) throw new PortableError('busy');
          if (starting) this.code = await this.actions.start(location);
          else await this.actions.join(code!.value.trim());
        },
        true
      );
      const toggle = () =>
        (button.disabled = !check.checked || (!!code && !/^[0-9a-f]{12}$/i.test(code.value.trim())));
      check.onchange = toggle;
      if (code) code.oninput = toggle;
      toggle();
      return;
    }
    const s = this.actions.status();
    if (!s) return;
    make(root, 'h3', statusText(s));
    make(root, 'div', tr('同步目录  ', 'Sync folder  ') + s.path + '/', 'sws-sync-path');
    if (s.path === EXCHANGE_PATHS.visible && !s.pathConflict && !s.orphaned) {
      const label = make(root, 'label', '', 'sws-sync-confirm');
      const show = make(label, 'input');
      show.type = 'checkbox';
      show.checked = this.actions.showFolder();
      show.onchange = () => this.actions.setShowFolder(show.checked);
      make(label, 'span', tr('在本机文件列表中显示同步目录', 'Show the sync folder in the file explorer on this PC'));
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
    if (!s.peers.length) make(root, 'p', tr('尚未收到其他设备的确认。', 'No device receipts yet.'));
    for (const p of s.peers) {
      const name = p.actor.slice(0, 8);
      make(
        root,
        'p',
        !s.own
          ? tr('已知设备 ' + name, 'Known PC ' + name)
          : !p.received
            ? tr('设备 ' + name + ' 尚未确认本机修改。', 'PC ' + name + ' has not confirmed local changes yet.')
            : tr(
                '设备 ' + name + ' 已接收本机修改至第 ' + p.received + ' 条。',
                'PC ' + name + ' confirmed local changes through ' + p.received + '.'
              )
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
  }
}
