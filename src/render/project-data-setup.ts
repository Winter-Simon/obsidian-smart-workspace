import { t } from '../i18n/messages';
import { setIcon } from 'obsidian';
import { createProjectDataChoice, createProjectDataDialog, createProjectProperty } from './project-data-controls';
import { methodKeys, projectStatisticMethodName } from './project-rule-composer';
import { statisticComparator, validProjectStatistics, type ProjectStatistic } from '../data/project-statistics';
import { formatProjectReadingNumber } from './project-reading-format';

export function createProjectSetupDialog(host: HTMLElement, onClose: () => void) {
  const modal = createProjectDataDialog(host);
  modal.dialog.classList.add('sws-project-quick-editor', 'sws-project-setup-dialog');
  modal.dialog.addEventListener('close', () => { if (host.isConnected && !modal.dialog.open) onClose(); });
  function open<T>(title: string, trigger: HTMLElement, build: (fields: HTMLElement) => { focus: HTMLElement; read(): T }, save: (draft: T) => Promise<void>) {
    modal.body.replaceChildren();
    const form = modal.body.createEl('form', { cls: 'sws-project-slim-setup' });
    const fields = form.createDiv('sws-rule-fields');
    const editor = build(fields);
    fields.classList.toggle('has-multiple-fields', fields.children.length > 1);
    const error = form.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
    const footer = form.createDiv('sws-project-data-dialog-actions');
    const submit = footer.createEl('button', { cls: 'mod-cta', attr: { type: 'submit', 'aria-label': title === '新建数据源' ? '创建数据源' : '创建指标' } });
    setIcon(submit.createSpan({ attr: { 'aria-hidden': 'true' } }), 'plus');
    submit.createSpan({ text: '创建' });
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      error.empty();
      let draft: T;
      try { draft = editor.read(); } catch (err) { error.setText(err instanceof Error ? err.message : String(err)); return; }
      submit.disabled = form.inert = true;
      modal.setBusy(true);
      try { await save(draft); modal.close(); }
      catch (err) { error.setText(err instanceof Error ? err.message : String(err)); }
      finally { submit.disabled = form.inert = false; modal.setBusy(false); }
    };
    modal.open(title, trigger, editor.focus);
  }
  return { ...modal, openSetup: open };
}

export function buildProjectSourceFields(host: HTMLElement) {
  host.classList.add('sws-source-composer');
  const name = createProjectProperty(host, '记录什么').createEl('input', {
    attr: { type: 'text', 'aria-label': '数据源名称', placeholder: '例如：主线书阅读', maxlength: '80', required: '' },
  });
  const initial = createProjectProperty(host, '初始值').createEl('input', {
    attr: { type: 'number', 'aria-label': '初始值', step: 'any', placeholder: '可留空' },
  });
  const unit = createProjectProperty(host, '单位').createEl('input', {
    attr: { type: 'text', 'aria-label': '单位', placeholder: '例如：页', maxlength: '24', required: '' },
  });
  return { focus: name, read() {
    const value = initial.value === '' ? null : initial.valueAsNumber;
    if (!name.value.trim()) throw Error('请填写数据源名称。');
    if (!unit.value.trim()) throw Error('请填写单位。');
    if (initial.validity.badInput || (value !== null && !Number.isFinite(value))) throw Error('初始值必须是有效数字。');
    return { name: name.value.trim(), unit: unit.value.trim(), value };
  } };
}

export interface ProjectStatisticSource { name: string; unit: string; scale: number; }

export function buildProjectStatisticFields(host: HTMLElement, source: () => ProjectStatisticSource, existing?: ProjectStatistic) {
  host.classList.add('sws-stat-composer');
  const rule = createProjectProperty(host, '达标条件');
  rule.classList.add('sws-rule-sentence');
  const scope = createProjectDataChoice(rule, '统计周期', [
    ['all', '全部'], ...[3, 7, 14, 28, 30].map(n => [String(n), `${n} 天`] as const), ['custom', '自定义天数'],
  ]);
  const days = rule.createEl('input', { attr: { type: 'number', min: '1', step: '1', 'aria-label': '周期天数', placeholder: '天数' } });
  const method = createProjectDataChoice(rule, '统计方式', Object.entries(methodKeys).map(([method, key]) => [method, t(key)]));
  const comparator = createProjectDataChoice(rule, '判定', [['>=','≥'], ['<=','≤']], { '>': '>', '<': '<', '=': '=' });
  const goal = rule.createDiv('sws-rule-threshold');
  const target = goal.createEl('input', { attr: { type: 'number', step: 'any', 'aria-label': '目标值', placeholder: '目标值' } });
  const unit = goal.createSpan('sws-rule-unit');
  const syncScope = () => { days.disabled = days.hidden = scope.value !== 'custom'; };
  scope.addEventListener('change', syncScope);
  const refresh = () => { const suffix = method.value === 'daily-average' ? '/日' : method.value === 'weekly-average' ? '/周' : ''; unit.setText(source().unit + suffix); target.setAttribute('aria-description', `单位：${unit.textContent}`); };
  method.addEventListener('change', refresh);
  method.value = existing?.method ?? 'daily-average';
  scope.value = !existing ? '7' : existing.windowDays == null ? 'all' : [3, 7, 14, 28, 30].includes(existing.windowDays) ? String(existing.windowDays) : 'custom';
  days.value = String(existing?.windowDays ?? 7);
  comparator.value = existing ? statisticComparator(existing) : '>=';
  target.value = existing?.target == null ? '' : String(existing.target / source().scale);
  syncScope();
  refresh();
  return { focus: target, refresh, read(id: string, name?: string): ProjectStatistic {
    const selected = source();
    if (target.validity.badInput || (target.value === '' && existing?.target !== null)) throw Error('请填写有效目标值。');
    const value = target.value === '' ? null : target.valueAsNumber * selected.scale;
    const compare = comparator.value as NonNullable<ProjectStatistic['comparator']>;
    const direction = compare.startsWith('<') ? 'lower' : compare.startsWith('>') ? 'higher' : existing?.direction ?? 'higher';
    const windowDays = scope.value === 'custom' ? days.valueAsNumber : scope.value === 'all' ? undefined : Number(scope.value);
    const type = method.value as ProjectStatistic['method'];
    const label = `${windowDays === undefined ? '' : `近 ${formatProjectReadingNumber(windowDays)} 天 · `}${projectStatisticMethodName(type)}`;
    const baseline = existing?.baseline ?? null;
    const rule: ProjectStatistic = {
      id, name: name ?? `${selected.name.slice(0, Math.max(1, 78 - label.length))} · ${label}`, method: type,
      comparator: compare, target: value, direction,
      baseline: baseline !== null && value !== null && (direction === 'higher' ? baseline <= value : baseline >= value) ? baseline : null,
      ...(windowDays === undefined ? {} : { windowDays, allowAbsence: existing?.allowAbsence ?? true }),
    };
    if (!validProjectStatistics([rule])) throw Error('请检查统计周期和目标值。');
    return rule;
  } };
}
