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
  function open<T>(title: string, trigger: HTMLElement, build: (fields: HTMLElement) => { focus: HTMLElement; read(): T }, save: (draft: T) => Promise<void>, editing = false) {
    modal.body.replaceChildren();
    const form = modal.body.createEl('form', { cls: 'sws-project-slim-setup' });
    const fields = form.createDiv('sws-rule-fields');
    const editor = build(fields);
    fields.classList.toggle('has-multiple-fields', fields.children.length > 1);
    const error = form.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
    const footer = form.createDiv('sws-project-data-dialog-actions');
    const submit = footer.createEl('button', { cls: 'mod-cta', attr: { type: 'submit', 'aria-label': editing ? t('projectGoals.save') : title === t('projectGoals.newSource') ? t('projectGoals.createSource') : t('projectGoals.createGoal') } });
    setIcon(submit.createSpan({ attr: { 'aria-hidden': 'true' } }), editing ? 'check' : 'plus');
    submit.createSpan({ text: t(editing ? 'projectGoals.save' : 'projectGoals.create') });
    form.addEventListener('keydown', event => {
      if (event.isComposing && event.key === 'Enter') event.stopPropagation();
    });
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

export function buildProjectSourceFields(host: HTMLElement, current?: import('../todo/metric-evaluator').MetricDefinition) {
  host.classList.add('sws-source-composer');
  const name = createProjectProperty(host, t('projectGoals.sourceName')).createEl('input', {
    attr: { type: 'text', 'aria-label': t('projectGoals.sourceName'), maxlength: '80', required: '' },
  });
  name.value = current?.name ?? '';
  const kind = createProjectDataChoice(createProjectProperty(host, t('projectGoals.kind')), t('projectGoals.kind'), [
    ['quantity', t('projectGoals.amount')], ['period', t('projectGoals.reading')], ['focus', t('projectGoals.focus')],
  ]);
  const slot = createProjectProperty(host, t('projectGoals.unit'));
  const choices = ['page','times','items','score'] as const;
  const units = choices.map(key => t(`projectGoals.${key}`));
  const unit = createProjectDataChoice(slot, t('projectGoals.unit'), [
    ...units.map(label => [label, label] as const), ['custom', t('projectGoals.unitCustom')],
  ]);
  const custom = slot.createEl('input', {
    attr: { type: 'text', 'aria-label': t('projectGoals.customUnit'), placeholder: t('projectGoals.unitPrompt'), maxlength: '24' },
  });
  const initial = createProjectProperty(host, t('projectGoals.initial')).createEl('input', {
    attr: { type: 'number', 'aria-label': t('projectGoals.initial'), step: 'any', placeholder: t('projectGoals.optional') },
  });
  const help = host.createEl('small', { cls: 'sws-source-hint' });
  if (current) {
    kind.value = current.projectPolicy!.preset;
    kind.disabled = unit.disabled = custom.disabled = true;
    unit.value = units.includes(current.unitCode ?? '') ? current.unitCode! : 'custom';
    custom.value = current.unitCode ?? '';
  }
  function refresh() {
    const focus = kind.value === 'focus';
    slot.parentElement!.hidden = focus;
    initial.parentElement!.parentElement!.hidden = initial.disabled = focus || !!current;
    custom.hidden = unit.value !== 'custom';
    custom.required = !focus && !custom.hidden && !current;
    help.hidden = !current && !focus;
    help.setText(t(focus ? 'projectGoals.focusUnit' : 'projectGoals.unitLock'));
  }
  unit.addEventListener('change', refresh);
  kind.addEventListener('change', refresh);
  refresh();
  return { focus: name, read() {
    const preset = kind.value as 'focus' | 'period' | 'quantity';
    const value = initial.disabled || initial.value === '' ? null : initial.valueAsNumber;
    const code = preset === 'focus' ? 's' : unit.value === 'custom' ? custom.value.trim() : unit.value;
    if (!name.value.trim()) throw Error(t('projectGoals.nameRequired'));
    if (!current && !code) throw Error(t('projectGoals.unitRequired'));
    if (!initial.disabled && (initial.validity.badInput || (value !== null && !Number.isFinite(value)))) throw Error(t('projectGoals.checkNumber'));
    return { name: name.value.trim(), unit: code, value, preset };
  } };
}

export interface ProjectStatisticSource { name: string; unit: string; scale: number; }

export function buildProjectStatisticFields(host: HTMLElement, source: () => ProjectStatisticSource, existing?: ProjectStatistic) {
  host.classList.add('sws-stat-composer');
  const name = createProjectProperty(host, t('projectGoals.goalName')).createEl('input', {
    attr: { type: 'text', maxlength: '80', 'aria-label': t('projectGoals.goalName'), placeholder: t('projectGoals.nameHint') },
  });
  name.value = existing?.name ?? '';
  const rule = createProjectProperty(host, t('projectGoals.condition'));
  rule.classList.add('sws-rule-sentence');
  const spans = [3, 7, 14, 28, 30];
  const scope = createProjectDataChoice(rule, t('projectGoals.window'), [
    ['all', t('projectGoals.allTime')], ...spans.map(n => [String(n), t('projectGoals.shortDays', { n })] as const),
    ['custom', t('projectGoals.customDays')],
  ]);
  const days = rule.createEl('input', { attr: { type: 'number', min: '1', step: '1', 'aria-label': t('projectGoals.dayCount'), placeholder: t('projectGoals.dayCount') } });
  const method = createProjectDataChoice(rule, t('projectGoals.method'), Object.entries(methodKeys).map(([method, key]) => [method, t(key)]));
  const comparator = createProjectDataChoice(rule, t('projectGoals.compare'), [['>=','≥'], ['<=','≤']], { '>': '>', '<': '<', '=': '=' });
  const goal = rule.createDiv('sws-rule-threshold');
  const target = goal.createEl('input', { attr: { type: 'number', step: 'any', 'aria-label': t('projectGoals.target'), placeholder: t('projectGoals.target') } });
  const unit = goal.createSpan('sws-rule-unit');
  const base = createProjectProperty(host, t('projectGoals.baseline')).createEl('input', {
    attr: { type: 'number', step: 'any', 'aria-label': t('projectGoals.baseline'), placeholder: t('projectGoals.optional'), title: t('projectGoals.scaleHint') },
  });
  const absence = createProjectProperty(host, t('projectGoals.absence'));
  const absenceRow = absence.parentElement!;
  absenceRow.classList.add('is-checkbox');
  const allow = absence.createEl('input', {
    attr: { type: 'checkbox', 'aria-label': t('projectGoals.absence') },
  });
  host.createEl('small', { cls: 'sws-source-hint', text: t('projectGoals.goalHint') });
  const syncScope = () => {
    days.disabled = days.hidden = scope.value !== 'custom';
    absenceRow.hidden = scope.value === 'all';
  };
  scope.addEventListener('change', syncScope);
  const refresh = () => {
    const suffix = method.value === 'daily-average' ? t('projects.dataDesk.perDay') : method.value === 'weekly-average' ? t('projects.dataDesk.perWeek') : '';
    unit.setText(source().unit + suffix);
    for (const field of [target, base]) field.setAttribute('aria-description', unit.textContent ?? '');
  };
  method.addEventListener('change', refresh);
  method.value = existing?.method ?? 'sum';
  scope.value = !existing || existing.windowDays == null ? 'all' : spans.includes(existing.windowDays) ? String(existing.windowDays) : 'custom';
  days.value = String(existing?.windowDays ?? 7);
  comparator.value = existing ? statisticComparator(existing) : '>=';
  target.value = existing?.target == null ? '' : String(existing.target / source().scale);
  base.value = existing?.baseline == null ? '' : String(existing.baseline / source().scale);
  allow.checked = !existing?.windowDays || existing.allowAbsence === true;
  syncScope();
  refresh();
  return { focus: name, refresh, read(id: string): ProjectStatistic {
    const selected = source();
    function readNumber(input: HTMLInputElement, original?: number | null) {
      if (input.validity.badInput) throw Error(t('projectGoals.checkNumber'));
      if (!input.value) return null;
      return original != null && original / selected.scale === input.valueAsNumber ? original : input.valueAsNumber * selected.scale;
    }
    const value = readNumber(target, existing?.target);
    const compare = comparator.value as NonNullable<ProjectStatistic['comparator']>;
    const direction = compare.startsWith('<') ? 'lower' : compare.startsWith('>') ? 'higher' : existing?.direction ?? 'higher';
    const windowDays = scope.value === 'custom' ? days.valueAsNumber : scope.value === 'all' ? undefined : Number(scope.value);
    const type = method.value as ProjectStatistic['method'];
    const label = [windowDays === undefined ? '' : t('projectGoals.shortDays', { n: formatProjectReadingNumber(windowDays) }), projectStatisticMethodName(type)].filter(Boolean).join(' · ');
    const baseline = readNumber(base, existing?.baseline);
    const next: ProjectStatistic = {
      id, name: name.value.trim() || `${selected.name.slice(0, Math.max(1, 77 - label.length))} · ${label}`, method: type,
      comparator: compare, target: value, direction, baseline,
      ...(windowDays === undefined ? {} : { windowDays, allowAbsence: allow.checked }),
    };
    if (!validProjectStatistics([next])) throw Error(t('projectGoals.invalidRule'));
    return next;
  } };
}
