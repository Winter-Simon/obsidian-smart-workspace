import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { runtime } from './support/runtime.mjs';

const sw = await runtime([
  'todo/project-metric-phase1', 'data/project-statistics', 'todo/project-metadata-adapter', 'todo/quantity-metric', 'todo/model',
  'render/project-todo-timeline', 'i18n/messages', 'i18n/language', 'ui/primitives',
  'data/project-create', 'data/project-detail', 'utils/date', 'utils/display', 'render/project-tone', 'settings/model',
], { setIcon() {} });

// Keep host operations, shared controls and the two destination panes at the
// boundary. Execute the real workspace, modal, evaluation and timeline code.
function surface(path) {
  const { code } = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', format: 'cjs' });
  const load = new Function('module', 'require', code);
  return ports => {
    const mod = { exports: {} };
    load(mod, () => ports);
    return mod.exports;
  };
}
const workspace = surface('src/dev/project-workspace.ts');
const modals = surface('src/actions/modals.ts');
const { projectCloseTargets } = workspace(sw);
const at = '2026-12-28T01:00:00.000Z';
const todo = (todoId, options = {}) => sw.newTodo({ projectId: 'p', todoId, title: '同名', ...options });
const required = (todoId, requiredForCompletion = true) =>
  ({ kind: 'todo', todoId, requiredForCompletion, includeInProgress: false, weight: 0 });
const metric = (metricId, requiredForCompletion = true) =>
  ({ kind: 'metric', metricId, requiredForCompletion, includeInProgress: false, weight: 0 });
const source = (metricId, preset = 'quantity') => ({
  definition: sw.newProjectMetric({
    metricId, name: '同名', projectId: 'p', preset, unitCode: '页', comparator: '>=', target: 500, minimumCoverage: 0,
    sampling: { kind: 'ad-hoc' }, window: { kind: 'all-history' }, aggregate: 'sum', workspaceTimeZone: 'Asia/Shanghai', at,
    projectPolicy: { version: 1, preset, term: 'independent', missing: 'allow', bucket: 'day', state: 'active' },
  }), observations: [],
});

test('Legacy projects fall back to all unfinished roots only when the real plan uses that rule', () => {
  const todos = [todo('a'), todo('b'), todo('done', { completed: true })];
  const query = { read: () => todos, metricsForOwner: () => [source('pages')] };
  const read = phaseOnePlan => projectCloseTargets(() =>
    sw.evaluatePhaseOneProject(query, { stableId: 'p', phaseOnePlan }, null, at));
  assert.deepEqual(read().todoIds, ['a', 'b']);
  assert.deepEqual(read({ version: 1, members: [metric('pages')] }).todoIds, ['a', 'b']);
  assert.deepEqual(read({ version: 1, members: [required('b')] }).todoIds, ['b']);
  assert.equal(read({ version: 2, members: [required('a', false), metric('pages', false)] }).blocked, false);
  const missing = read({ version: 2, members: [required('removed')] });
  assert.equal(missing.blocked, true);
  assert.match(missing.reasons[0], /removed/);
});

test('Equal labels, derived IDs, zero weights and unavailable evaluations never change member identity', () => {
  const members = [metric('derived-2'), metric('derived-1'), metric('skip', false), metric('met'), required('child')];
  const view = projectCloseTargets(() => ({
    plan: { version: 2, members }, metrics: [], todoFacts: [], blockers: ['同名', '额外校验失败'],
    evaluation: { members: members.map(member => ({
      member, label: '同名', progress: 0, satisfied: member.metricId === 'met',
    })) },
  }));
  assert.deepEqual(view.metricIds, ['derived-2', 'derived-1']);
  assert.deepEqual(view.todoIds, ['child']);
  assert.deepEqual(view.reasons, ['额外校验失败']);
  assert.equal(view.blocked, true);
  const bad = projectCloseTargets(() => { throw Error('invalid plan'); });
  assert.equal(bad.blocked, true);
  assert.deepEqual(bad.reasons, ['invalid plan']);
});

test('A blocker reveals the exact nested child, a hidden future occurrence and an ended group without touching the usual projection', () => {
  const date = '2026-12-28';
  const occurrence = (id, day, children = []) => todo(id, { scheduledDate: day, children,
    occurrence: { seriesId: 'repeat', originScheduledDate: day, definitionRevision: 'a'.repeat(64), carryover: false, skippedAt: null } });
  const child = (todoId, children = []) => ({ todoId, title: '同名', completed: false, completedAt: null, weight: 1, children, quantity: null });
  const today = occurrence('today', date);
  const future = occurrence('future', '2027-01-09', [child('child', [child('deep')])]);
  const ended = occurrence('past', '2026-12-24');
  const tasks = [today, future, ended, { ...todo('gone'), deleted: true }];
  const targets = sw.projectTodoTargets(tasks, ['gone', 'deep', 'past', 'absent']);
  assert.deepEqual(targets, [{ rootId: 'future', id: 'deep' }, { rootId: 'past', id: 'past' }]);
  const rows = reveal => sw.projectTodoRows(tasks, date, () => null, undefined, reveal);
  assert.deepEqual(rows().map(r => r.todo.todoId), ['today']);
  assert.deepEqual(rows(new Set(targets.map(t => t.rootId))).map(r => [r.todo.todoId, r.group, r.waiting]),
    [['today', 'today', false], ['future', 'upcoming', true], ['past', 'completed', false]]);
  assert.deepEqual(rows().map(r => r.todo.todoId), ['today']);
  const [real] = sw.projectTodoRows([future], date, () => ({ seriesId: 'repeat', nextDate: '2026-12-29' }), undefined, new Set(['future']));
  assert.equal(real.date, future.scheduledDate);
  assert.equal(real.preview, false);
});

function element(doc, tag = 'div', options = {}) {
  const listeners = new Map(), children = [];
  const attrs = { ...options.attr };
  const node = {
    tag, ownerDocument: doc, children, attrs, isConnected: true, dataset: {}, text: options.text ?? '',
    style: { setProperty(name, value) { this[name] = value; } },
    classList: { add() {}, remove() {}, toggle() {} },
    addClass() {}, removeClass() {}, setText(text) { this.text = text; },
    setAttribute(name, value) { attrs[name] = value; }, removeAttribute(name) { delete attrs[name]; },
    setAttr(name, value) { this.setAttribute(name, value); },
    focus() { doc.activeElement = this; }, scrollIntoView() {}, select() {},
    createEl(kind, props) {
      const child = element(doc, kind, props);
      children.push(child);
      return child;
    },
    createSpan(props) { return this.createEl('span', props); },
    createDiv(props) { return this.createEl('div', props); },
    append(...items) { children.push(...items); }, contains(child) { return children.includes(child); },
    replaceChildren(...items) { children.splice(0, children.length, ...items); },
    empty() { children.length = 0; }, remove() {}, closest() { return null; },
    all() { return [this, ...children.flatMap(child => child.all())]; },
    querySelector(selector) { return this.all().find(item => item.tag === selector); },
    querySelectorAll() { return []; },
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
    emit(type, event = {}) { return Promise.all((listeners.get(type) ?? []).map(callback => callback(event))); },
    button(label) { return this.all().find(item => item.tag === 'button' &&
      (item.attrs['aria-label'] === label || item.text === label || item.children.some(child => child.text === label))); },
  };
  return node;
}

function fixture() {
  const project = { stableId: 'p', hasPersistentId: true, file: { path: 'project.md' }, name: '同名', type: '学习',
    cover: { kind: 'preset' }, remainingDays: 3, status: '进行中', completed: false,
    phaseOnePlan: { version: 2, members: [metric('source'), metric('ignored', false), required('b'), required('a')] } };
  const state = { project, todos: [todo('a'), todo('b')], metrics: [source('source', 'focus'), source('ignored')],
    options: [], notices: [], writes: [], verified: 0, evaluations: 0 };
  const doc = { defaultView: { addEventListener() {}, confirm: () => true }, querySelectorAll: () => [] };
  const root = element(doc), context = element(doc);
  root.querySelector = name => name === '.sws-page-context' ? context : null;
  const query = { read: () => state.todos, metricsForOwner: () => { state.evaluations++; return state.metrics; } };
  const presenter = { runtime: { query, verifyProjectClose: close => { state.verified++; return close(); } }, subscribe: () => () => {} };
  const ports = {
    ...sw, applyWorkspaceTypography() {}, setIcon() {}, setTooltip() {}, isRendererRecord: () => false,
    openProjectTone(host, anchor, tone, save) { state.colors = { host, anchor, tone, save }; },
    acquireContexts: () => ({ release() {} }), patchHeaderContext() {}, titleOwnerAvailable: () => true,
    loadProjects: async () => [project], applyProjectLifecycle() {}, markdownCacheFor: () => ({ invalidate() {} }),
    mountContextPanel: workbench => ({ workbench, dispose() {}, flush: async () => true }),
    projectContextCards: () => ({ dispose() {} }), renderProjectWorkspace: () => () => {},
    projectOverviewProjection: () => ({ activeCount: 0, overallProgress: null }),
    createProjectActionMenu(host, label) {
      const trigger = host.createEl('button', { attr: { 'aria-label': label } });
      state.panel = host.createDiv();
      return { trigger, panel: state.panel, close() {} };
    },
    async renderCanonicalProjectDossier(_facade, _host, item, _ui, _data, _focus, options) {
      assert.equal(item, project);
      state.options.push(options);
      options.onExecutionReady?.({ revealTasks(ids) { state.revealed = ids; return true; } });
      return () => {};
    },
    Notice: class { constructor(message) { state.notices.push(message); } },
    ProjectCreateModal: class { constructor(_app, options) { this.open = () => { state.edit = options; }; } },
    ProjectCloseModal: class { constructor(_app, _name, submit) { this.open = () => { state.submit = submit; }; } },
    async closeVerifiedProject(_app, _settings, item, evaluate) {
      const snapshot = await evaluate(item, at);
      if (snapshot.blockers.length) throw Error('blocked at write');
      state.writes.push('close');
      return { ...item, completed: true, lastEvaluationSnapshot: snapshot };
    },
    async reopenPhaseOneProject(_app, item) { item.completed = false; state.writes.push('reopen'); },
    async setProjectRetention(_app, item, next) { item.retention = next; state.writes.push(next); },
  };
  const app = { metadataCache: { on() {}, offref() {} } };
  const settings = structuredClone(sw.DEFAULT_SETTINGS);
  const view = workspace(ports).mountProjectWorkspace(root, app, { projects: [project] }, presenter, settings, null, {
    phaseOneWrites: true, saveOverview: async patch => { Object.assign(settings, patch); view.refreshOverview(); },
  });
  view.root.hidden = false;
  view.openProjectById('p');
  state.menu = () => {
    state.panel.emit('beforetoggle', { newState: 'open' });
    return state.panel;
  };
  return Object.assign(state, { view, context, presenter, ports, doc });
}

test('Project colors follow the same preference in both mastheads even when project data is read-only', async () => {
  const s = fixture();
  const tone = { mode: 'custom', color: '#a13d75' };
  await s.menu().button('项目页配色').emit('click');
  assert.equal(s.colors.anchor, s.context.button('更多项目操作'));
  assert.equal(s.colors.tone.mode, 'default');
  const mounts = s.options.length;
  await s.colors.save(tone);
  assert.equal(s.options.length, mounts);
  await s.context.button('数据').emit('click');
  s.presenter.runtime.metricWritesDisabled = true;
  await s.menu().button('项目页配色').emit('click');
  assert.deepEqual(s.colors.tone, tone);
  assert.deepEqual(s.writes, []);
  s.view.dispose();
});

test('Execution and data share one project editor and keep progress settings out of the data pane', async () => {
  const s = fixture();
  assert.equal(s.evaluations, 0);
  assert.ok(s.context.button('更多项目操作'));
  await s.context.button('编辑项目').emit('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.edit.expandProgress, false);
  const menu = s.menu();
  assert.equal(s.evaluations, 1);
  assert.equal(menu.button('确认结项').disabled, true);
  assert.ok(menu.button('同名 · 专注记录暂不可用'));
  await menu.button('1 项指标未达标').emit('click');
  const options = s.options.at(-1);
  assert.equal(options.metricsOnly, true);
  assert.deepEqual(options.blockedMetricIds, ['source']);
  assert.equal('actionsHost' in options || 'projectTools' in options, false);
  assert.ok(s.context.button('编辑项目'));
  assert.ok(s.context.button('更多项目操作'));
  assert.equal('openProgress' in options, false);
  const executionEditor = s.edit;
  await s.context.button('编辑项目').emit('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(s.edit, executionEditor);
  assert.equal(s.edit.expandProgress, false);
  assert.equal(typeof s.edit.progress, 'function');
  // A closing warning still takes the user to the same editor.
  await s.menu().button('同名 · 专注记录暂不可用').emit('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.edit.expandProgress, true);
  assert.equal(typeof s.edit.progress, 'function');
  await s.menu().button('2 项待办未完成').emit('click');
  assert.equal(s.options.at(-1).showMetrics, false);
  assert.deepEqual(s.revealed, ['b', 'a']);
  const mounts = s.options.length;
  await s.menu().button('2 项待办未完成').emit('click');
  assert.equal(s.options.length, mounts);
  await s.context.button('数据').emit('click');
  assert.equal(s.options.at(-1).blockedMetricIds, undefined);
  assert.deepEqual(s.notices, []);
  s.view.dispose();
});

test('Close refreshes at confirmation and at the write boundary, retains the snapshot and respects read-only mode', async () => {
  const s = fixture();
  s.project.phaseOnePlan = null;
  assert.ok(s.menu().button('确认结项').disabled);
  s.todos = [];
  const ready = s.menu().button('确认结项');
  assert.equal(ready.disabled, false);
  s.todos = [todo('late')];
  await ready.emit('click');
  assert.equal(s.submit, undefined);
  s.todos = [];
  await s.menu().button('确认结项').emit('click');
  s.todos = [todo('late')];
  await assert.rejects(s.submit(), /blocked at write/);
  assert.deepEqual(s.writes, []);
  s.todos = [];
  await s.submit();
  assert.equal(s.verified, 2);
  assert.equal(s.project.lastEvaluationSnapshot.recordedAt, at);
  await s.menu().button('重新打开项目').emit('click');
  assert.deepEqual(s.writes, ['close', 'reopen']);
  assert.equal(s.project.lastEvaluationSnapshot.version, 1);
  const stale = s.menu().button('归档项目');
  s.presenter.runtime.metricWritesDisabled = true;
  await stale.emit('click');
  assert.equal(s.menu().button('归档项目'), undefined);
  assert.equal(s.menu().button('确认结项'), undefined);
  assert.deepEqual(s.writes, ['close', 'reopen']);
  s.view.dispose();
});

test('Archive and delete offer only restoration on retained projects', async () => {
  const s = fixture();
  for (const [label, next] of [['归档项目', 'archived'], ['删除项目', 'deleted']]) {
    await s.menu().button(label).emit('click');
    assert.equal(s.project.retention, next);
    s.view.openProjectById('p');
    assert.equal(s.context.button('编辑项目'), undefined);
    assert.equal(s.menu().button('确认结项'), undefined);
    assert.equal(s.menu().button('删除项目'), undefined);
    await s.menu().button('恢复项目').emit('click');
    s.view.openProjectById('p');
    assert.equal(s.project.retention, 'active');
  }
  assert.deepEqual(s.writes, ['archived', 'active', 'deleted', 'active']);
  s.view.dispose();
});

function form(initial, expandProgress = false) {
  const doc = { querySelectorAll: () => [] };
  const actions = [], choices = [], dates = [], writes = [];
  let mounts = 0, refreshes = 0;
  const { ProjectCreateModal } = modals({
    ...sw, setIcon() {},
    Scope: class { register() {} },
    Modal: class {
      contentEl = element(doc);
      modalEl = element(doc);
      close() { this.closed = true; }
    },
    addModalActions(host, items) {
      actions.push(...items);
      return { settingEl: host.createDiv() };
    },
    createProjectDataChoice(host, label, entries) {
      const root = host.createDiv();
      root.createEl('button');
      const choice = {
        root, addEventListener: (...args) => root.addEventListener(...args),
        async choose(text) {
          choice.value = entries.find(entry => entry[1] === text)[0];
          await root.emit('change');
        },
      };
      choices.push(choice);
      return choice;
    },
    projectDateField(host, label) {
      const input = host.createEl('input', { attr: { type: 'hidden', 'aria-label': label } });
      dates.push(input);
      return input;
    },
  });
  const progress = () => {
    mounts++;
    return { refresh: () => refreshes++, read: () => 'one draft' };
  };
  const modal = new ProjectCreateModal({}, { types: ['学习', '学习', '研究'], folders: ['A'], allowRoot: true,
    expandProgress, progress: initial ? progress : undefined }, (...values) => { writes.push(values); }, initial);
  modal.onOpen();
  const control = id => modal.contentEl.all().find(item => item.attrs['data-sw063'] === id);
  assert.ok(modal.contentEl.all().every(item => !['datalist', 'select'].includes(item.tag) && item.attrs.type !== 'date'));
  return { modal, control, choices, dates, writes, mounts: () => mounts, refreshes: () => refreshes,
    save: actions.at(-1).onClick, cancel: actions[0].onClick };
}

test('Pencil loads progress lazily, direct progress opens once, date changes refresh the draft and invalid ranges cannot save', async () => {
  const initial = { name: 'A', type: '研究', startDate: '2026-12-01', dueDate: '2026-12-15' };
  const pencil = form(initial);
  assert.equal(pencil.mounts(), 0);
  const section = pencil.modal.contentEl.querySelector('details');
  assert.deepEqual(section.querySelector('summary').children.map(child => child.text).filter(Boolean), ['项目进度']);
  section.open = true;
  await section.emit('toggle');
  assert.equal(pencil.mounts(), 1);
  await pencil.choices[0].choose('学习');
  pencil.cancel();
  assert.deepEqual(pencil.writes, []);
  const progress = form(initial, true);
  const details = progress.modal.contentEl.querySelector('details');
  assert.equal(details.open, true);
  await details.emit('toggle');
  assert.equal(progress.mounts(), 1);
  assert.deepEqual(progress.dates.map(input => input.value), [initial.startDate, initial.dueDate]);
  const [start] = progress.dates;
  start.value = '2026-12-17';
  await start.emit('input');
  await start.emit('change');
  assert.equal(progress.refreshes(), 1);
  await progress.save();
  assert.equal(progress.writes.length, 0);
  start.value = '';
  await start.emit('change');
  await progress.save();
  assert.equal(progress.writes[0][0].type, '研究');
  assert.equal(progress.writes[0][0].startDate, '');
  assert.equal(progress.writes[0][1], 'one draft');
  assert.equal(initial.startDate, '2026-12-01');
});

test('Create keeps custom types and folders alongside presets, without leaking option keys into project metadata', async () => {
  const s = form();
  const name = s.control('name');
  name.value = '计划';
  await name.emit('input');
  await s.choices[0].choose('自定义…');
  const type = s.control('type');
  type.value = '  custom  ';
  await type.emit('input');
  await s.choices[1].choose('自定义…');
  const folder = s.control('parent');
  folder.value = 'A/B';
  await folder.emit('input');
  await s.save();
  assert.equal(s.writes[0][0].type, 'custom');
  assert.equal(s.writes[0][0].folder, 'A/B');
  assert.equal(s.writes[0][0].name, '计划');
});
