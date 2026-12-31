import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

class TFile {}
const sw = await runtime([
  'data/project-statistics', 'todo/quantity-metric', 'todo/project-metric-phase1',
  'todo/project-progress-plan', 'todo/metric-evaluator', 'render/project-plan-editor',
  'data/project-storage', 'data/project-non-todo', 'data/projects', 'data/daily-todo-fence',
  'data/project-close', 'data/machine-sync-store',
], {
  TFile, TFolder: class {}, Plugin: class {}, Modal: class {}, Component: class {},
  normalizePath: path => path, parseYaml: JSON.parse, stringifyYaml: JSON.stringify, setIcon() {},
});

const projectId = 'reading';
const at = '2026-12-28T06:00:00.000Z';
const today = at.slice(0, 10);
const id = (rule, source = 'pages') => sw.projectStatisticMemberId(source, rule);
const rule = (id, target, options = {}) => ({
  id, name: id, method: 'sum', target, baseline: 0, direction: 'higher', ...options,
});
const goals = [rule('all', 500), rule('week', 140, { windowDays: 7, allowAbsence: true })];
function source(statistics = goals, patch = {}, preset = 'quantity') {
  const definition = sw.newProjectMetric({
    metricId: 'pages', projectId, name: 'Book', preset, unitCode: 'pages',
    validFrom: '2026-12-01', at: '2026-12-01T04:00:00.000Z', workspaceTimeZone: 'Asia/Shanghai',
    sampling: { kind: 'ad-hoc' }, window: { kind: 'all-history' }, aggregate: 'sum',
    minimumCoverage: 0, comparator: 'none', target: null, baseline: null,
    projectPolicy: { version: 1, preset, term: 'independent', bucket: 'day', state: 'active', missing: 'allow', statistics },
  });
  return { definition: { ...definition, ...patch }, observations: [] };
}
function record(state, date, value, patch = {}) {
  const { metricId, unitCode } = state.definition;
  const observationId = 'entry-' + state.observations.length;
  const timestamp = date + 'T01:00:00.000Z';
  state.observations.push({
    observationId, commandId: observationId, metricId, definitionRevision: 1,
    periodKey: date, occurredAt: timestamp, recordedAt: timestamp, value, unitCode, source: 'manual', ...patch,
  });
  return observationId;
}
const member = (metricId, weight = 1, requiredForCompletion = false, includeInProgress = true) =>
  ({ kind: 'metric', metricId, weight, requiredForCompletion, includeInProgress });
const task = (todoId, includeInProgress, requiredForCompletion = false) =>
  ({ kind: 'todo', todoId, weight: 1, requiredForCompletion, includeInProgress });
const query = (metrics, todos = []) => ({ metricsForOwner: () => structuredClone(metrics), read: () => structuredClone(todos) });
const project = (members, version = 2) => ({ stableId: projectId, phaseOnePlan: { version, members } });
const evaluate = (state, members, { todos, version, asOf, knownAt, sessions = [] } = {}) =>
  sw.evaluatePhaseOneProject(query([state], todos), project(members, version), sessions, at, asOf, knownAt);
const original = { comparator: '>=', target: 40, baseline: 0, purpose: 'milestone', window: { kind: 'rolling-days', days: 1 } };
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, actual + ' != ' + expected);

test('Member IDs are stable, lossless across delimiters and distinct from real source IDs', () => {
  assert.equal(id('约:7/%'), id('约:7/%'));
  assert.notEqual(id('约:7/%'), id('约:7/%', 'other'));
  assert.notEqual(id('b:c', 'a'), id('c', 'a:b'));
  assert.doesNotMatch(id('all'), /^[a-zA-Z0-9._-]+$/);
  const first = source([rule('约:7/%', 1)]), second = source([rule('约:7/%', 1)], { metricId: 'other' });
  record(first, today, 1);
  const snapshot = sw.evaluatePhaseOneProject(query([first, second]),
    project([member(id('约:7/%'), 1, true), member(id('约:7/%', 'other'), 1, true)]), [], at);
  assert.deepEqual(snapshot.evaluation.members.map(row => row.satisfied), [true, false]);
});

test('Original and derived targets share corrections but retain different windows, weights and closing requirements', () => {
  const state = source(goals, original);
  state.definition.projectPolicy.originalStatisticName = 'Today';
  record(state, '2026-12-21', 228);
  record(state, '2026-12-22', 100);
  const old = record(state, today, 28);
  const plan = [member('pages', 2), member(id('all'), 3), member(id('week'), 5, true)];
  const before = evaluate(state, plan);
  assert.deepEqual(before.evaluation.members.map(item => item.label), ['Today', 'all', 'week']);
  assert.deepEqual(before.evaluation.members.slice(1).map(item => item.statistic.value), [356, 128]);
  assert.deepEqual(before.blockers, ['week']);
  assert.equal(before.evaluation.knownWeight, 10);
  closeTo(before.evaluation.progress, (2 * 28 / 40 + 3 * 356 / 500 + 5 * 128 / 140) / 10);
  record(state, today, 40, { correctsObservationId: old, recordedAt: at });
  const after = evaluate(state, plan, { knownAt: at });
  assert.deepEqual(after.evaluation.members.slice(1).map(item => item.statistic.value), [368, 140]);
  assert.deepEqual(after.blockers, []);
  assert.equal(after.evaluation.completionEligible, true);
  assert.equal(after.metrics.length, 1);
  assert.equal(after.metrics[0].evaluation.value, 40);
  assert.equal(after.metrics[0].evaluation.dailyHistory, undefined);
  assert.equal(after.metrics[0].evaluation.trend, undefined);
  assert.deepEqual(evaluate(state, plan, { knownAt: '2026-12-28T05:59:59Z' }).evaluation, before.evaluation);
  assert.equal(evaluate(state, plan, { asOf: '2026-12-27' }).evaluation.members[2].statistic.value, 328);
  assert.equal(state.observations.length, 4);
});

test('A source without its own statistic supports strict, upper, equal, zero and incomplete targets', () => {
  const state = source([
    rule('limit', 0, { direction: 'lower', baseline: 10 }),
    rule('strict', 0, { direction: 'lower', baseline: 10, comparator: '<' }),
    rule('exact', 0, { baseline: null, comparator: '=' }),
    rule('partial', 5, { windowDays: 3 }),
    rule('old', 0, { baseline: null, comparator: '>' }),
    rule('watch', null, { baseline: null }),
  ]);
  const members = state.definition.projectPolicy.statistics.map(r => member(id(r.id), 1, r.id !== 'watch'));
  const empty = evaluate(state, members);
  assert.equal(empty.evaluation.progress, null);
  assert.equal(empty.evaluation.knownWeight, 0);
  assert.equal(empty.blockers.length, 5);
  record(state, today, 0);
  const result = evaluate(state, members);
  assert.deepEqual(result.blockers, ['strict', 'partial', 'old']);
  assert.equal(result.evaluation.members[0].progress, 1);
  assert.equal(result.evaluation.members[1].satisfied, false);
  assert.equal(result.evaluation.members[2].progress, null);
  assert.equal(result.evaluation.members[3].statistic.provisional, true);
  assert.equal(result.evaluation.members[3].statistic.achieved, null);
  assert.equal(result.evaluation.members[3].progress, null);
  assert.equal(result.evaluation.members[5].progress, null);
  assert.equal(result.evaluation.members[5].satisfied, false);
  assert.equal(evaluate(state, [member(id('limit'), 0, true)]).evaluation.progress, null);
  assert.deepEqual(evaluate(state, [member(id('strict'), 0, true, false)]).blockers, ['strict']);
  assert.deepEqual(evaluate(state, [member(id('strict'), 3, false)]).blockers, []);
});

test('Only removed rules, original statistics and deleted sources leave the plan. Missing and foreign owners fail closed', () => {
  const state = source();
  const members = [member('pages', 1, true), member(id('week'), 3, true), member(id('all'), 4, true)];
  state.definition.projectPolicy.statistics = [goals[0]];
  const result = evaluate(state, members);
  assert.deepEqual(result.plan.members, [members[2]]);
  assert.deepEqual(result.blockers, ['all']);
  assert.equal(result.evaluation.totalWeight, 4);
  assert.equal(members.length, 3);
  state.definition.projectPolicy.state = 'archived';
  record(state, today, 500);
  assert.deepEqual(evaluate(state, members).blockers, ['all']);
  state.definition.projectPolicy.state = 'deleted';
  assert.deepEqual(evaluate(state, members).blockers, []);
  assert.equal(evaluate(state, members).evaluation.totalWeight, 0);
  assert.throws(() => evaluate(state, [member(id('all', 'unknown'), 1, true)]));
  state.definition.owner.projectId = 'somebody-else';
  assert.throws(() => evaluate(state, members));
  assert.throws(() => evaluate(source(), [member(id('all')), member(id('all'))]));
  assert.throws(() => evaluate(source(), [member(id('all'), 101)]));
});

test('Observed days, Mondays, custom windows, corrections and retractions match the statistic chart', () => {
  const methods = ['sum', 'daily-average', 'weekly-average', 'min', 'max', 'latest'];
  const statistics = methods.map(method => rule(method, 50, { method, windowDays: 11, allowAbsence: true }));
  const state = source(statistics, { ...original, sampling: { kind: 'every-n-days', interval: 1, anchorDate: '2026-12-01' } }, 'period');
  record(state, '2026-12-17', 900);
  record(state, '2026-12-21', 7);
  record(state, '2026-12-21', 4, { occurredAt: '2026-12-21T07:00:00Z' });
  record(state, '2026-12-24', 0);
  record(state, '2026-12-28', 14);
  const removed = record(state, today, 800, { occurredAt: '2026-12-28T03:00:00Z' });
  record(state, today, null, { recordedAt: at, retractsObservationId: removed });
  record(state, '2026-12-29', 800);
  const plan = statistics.map(r => member(id(r.id)));
  const snapshot = evaluate(state, plan);
  const chart = sw.evaluateProjectMetric(state, project(plan), [], today, undefined, true);
  const points = snapshot.evaluation.members.map(item => item.statistic);
  assert.deepEqual(points.map(p => p.value), [18, 6, 9, 0, 14, 14]);
  assert.deepEqual(points, statistics.map(r => sw.projectStatisticSeries(r, chart.evaluation.dailyHistory, [today]).at(-1)));
  assert.equal(evaluate(state, plan, { asOf: '2026-12-27' }).evaluation.members[0].statistic.value, 904);
  record(state, today, 5, { unitCode: 'wrong' });
  assert.throws(() => evaluate(state, plan), /unit/);
});

test('Focus uses verified, distinct seconds for this source, respects knownAt and never invents zero when unavailable', () => {
  const state = source([rule('focus', 180)], {}, 'focus');
  const start = Date.parse('2026-12-28T02:00:00Z');
  const session = (id, seconds, metricId = 'pages') => ({
    id, source: { projectId, metricId }, status: 'completed', startedAt: start, endedAt: start + seconds * 1000,
    effectiveFocusSeconds: seconds, segments: [{ kind: 'focus', startedAt: start, endedAt: start + seconds * 1000, pauses: [] }],
  });
  const sessions = [session('a', 120), session('b', 90), session('elsewhere', 900, 'other')];
  const plan = [member(id('focus'), 4, true)];
  record(state, today, 60, { note: 'manual focus' });
  const read = options => evaluate(state, plan, options).evaluation.members[0];
  assert.equal(read({ sessions: null }).statistic, null);
  assert.equal(read({ sessions: null }).progress, null);
  assert.equal(read({ sessions }).statistic.value, 180);
  assert.equal(read({ sessions }).satisfied, true);
  assert.equal(read({ sessions, knownAt: '2026-12-28T02:01:00Z' }).statistic.value, 60);
  assert.equal(state.observations.length, 1);
  state.observations = [];
  assert.deepEqual(evaluate(state, plan, { sessions: [] }).blockers, ['focus']);
  assert.equal(read({ sessions: [] }).statistic.value, null);
});

test('A ledger projection uses daily changes including the balance before validity, without relaxing source validation', () => {
  const state = source([rule('interval', 35)], {
    valueSemantics: 'quantity-ledger', periodAggregate: 'latest', windowAggregate: 'latest', ruleRevision: 2,
  });
  for (const [date, value] of [['2026-11-30', 100], ['2026-12-04', 120], ['2026-12-06', 135]]) {
    record(state, date, value, { quantityOperation: { kind: 'set-total', value } });
  }
  const { projectPolicy, ...ledger } = state.definition;
  assert.throws(() => sw.validateMetricDefinition({ ...ledger, projectPolicy }), /policy/);
  // Feed a validated ledger evaluation to the projection only. A quantity ledger
  // cannot currently be authored as a phase-one project source.
  const evaluation = sw.evaluateMetric(ledger, state.observations, { asOf: today, timeZone: ledger.workspaceTimeZone, trend: true });
  const result = sw.evaluateProjectProgressPlan({
    projectId, todos: [], plan: project([member(id('interval'), 1, true)]).phaseOnePlan,
    metrics: [{ definition: state.definition, evaluation }],
  });
  assert.equal(result.members[0].statistic.value, 35);
  assert.equal(result.members[0].statistic.observedDays, 2);
  assert.equal(evaluation.value, 135);
});

const todo = (todoId, children = [], completed = false) => ({
  todoId, title: 'same', projectId, weight: 1, completed, children, quantity: null,
});
test('Todo parent weighting, independent child requirements and legacy fallbacks preserve identity', () => {
  const todos = [todo('root', [todo('child'), { ...todo('done', [], true), weight: 3 }])];
  const state = source([rule('a', 10, { name: 'same' }), rule('b', 20, { name: 'same' })]);
  assert.throws(() => evaluate(state, [task('child', true), task('root', true)], { todos }), /descendant/);
  const plan = [task('root', true), task('child', false, true), member(id('a'), 0, true), member(id('b'), 15, true, false)];
  const snapshot = evaluate(state, plan, { todos });
  assert.equal(snapshot.evaluation.progress, 0.75);
  assert.equal(snapshot.evaluation.totalWeight, 1);
  assert.deepEqual(snapshot.blockers, ['same', 'same', 'same']);
  assert.deepEqual(evaluate(state, [], { todos }).blockers, []);
  assert.deepEqual(evaluate(state, [], { todos, version: 1 }).blockers, ['same']);
  const legacy = { kind: 'todo', todoId: 'done', weight: 2, requiredForCompletion: true };
  assert.deepEqual(evaluate(state, [legacy], { todos, version: 1 }).blockers, []);
  assert.equal(evaluate(state, [legacy], { todos, version: 1 }).evaluation.progress, 1);
  assert.deepEqual(evaluate(state, [task('missing', false, true)], { todos }).blockers, ['missing']);
  assert.throws(() => evaluate(state, [], { todos: [...todos, todo('root')] }), /duplicate/);
});


// Minimal host boundary. No disk, metadata index, live Vault or frontmost app.
function memoryProject(fields = {}) {
  const file = Object.assign(new TFile(), { path: 'Projects/Book.md', basename: 'Book', stat: { mtime: 1 } });
  const journey = Object.assign(new TFile(), { path: 'Journey.md', stat: { mtime: 1 } });
  const contents = new Map([[file, '---\n' + JSON.stringify({ 项目ID: projectId, 项目类型: 'Book', 状态: '进行中', ...fields }) +
    '\n---\nbody untouched'], [journey, '# Journey\n']]);
  const settings = { projectFolder: 'Projects', journeyFilePath: journey.path };
  const metadata = () => JSON.parse(contents.get(file).split('\n')[1]);
  function open() {
    const adapter = { exists: async () => false };
    sw.enableLegacyDailyTodoFence(adapter);
    sw.enableSharedMachineJournal(adapter);
    const vault = {
      adapter, getAbstractFileByPath: path => [file, journey].find(item => item.path === path),
      getMarkdownFiles: () => [file], cachedRead: async f => contents.get(f), read: async f => contents.get(f),
      async process(f, change) {
        const next = change(contents.get(f));
        f.stat.mtime++;
        contents.set(f, next);
        return next;
      },
    };
    const fileManager = { async processFrontMatter(f, change) {
      await vault.process(f, text => {
        const fields = metadata();
        change(fields);
        return text.replace(text.split('\n')[1], () => JSON.stringify(fields));
      });
    } };
    return { vault, fileManager, metadataCache: { getFileCache: () => ({}) } };
  }
  const load = async (app = open()) => (await sw.loadProjects(app, settings))[0];
  return { file, open, metadata, settings, load };
}

test('Saving, verified close, reopening and cold reads preserve earlier snapshots, plan IDs and source values', async () => {
  const prior = { version: 1, recordedAt: '2026-12-02T01:00:00Z', asOf: '2026-12-02', metrics: [] };
  const note = memoryProject({ 项目结项评价: [prior] });
  const app = note.open(), item = await note.load(app);
  const state = source(goals, original);
  const plan = project([member(id('all'), 4), member(id('week'), 0, true, false), member('pages', 2)]).phaseOnePlan;
  assert.deepEqual(item.lastEvaluationSnapshot, prior);
  await sw.saveProjectProgressPlan(app, item, plan);
  assert.deepEqual((await note.load()).phaseOnePlan, plan);
  const close = () => sw.closeVerifiedProject(app, note.settings, item, async fresh =>
    sw.evaluatePhaseOneProject(query([state]), fresh, [], at, today, at));
  await assert.rejects(close, /week/);
  assert.deepEqual(note.metadata().项目结项评价, [prior]);
  record(state, today, 140);
  const closed = await close();
  const saved = await note.load();
  assert.deepEqual(saved.lastEvaluationSnapshot, closed.lastEvaluationSnapshot);
  assert.deepEqual(saved.lastEvaluationSnapshot.plan, plan);
  assert.equal(saved.lastEvaluationSnapshot.evaluation.members[1].statistic.value, 140);
  assert.equal(saved.lastEvaluationSnapshot.metrics.length, 1);
  state.definition.projectPolicy.statistics = [];
  record(state, today, 100);
  await sw.reopenPhaseOneProject(app, saved);
  const reopened = await note.load();
  assert.equal(reopened.completed, false);
  assert.deepEqual(reopened.lastEvaluationSnapshot, closed.lastEvaluationSnapshot);
  assert.deepEqual(note.metadata().项目结项评价, [prior, closed.lastEvaluationSnapshot]);
  assert.deepEqual(evaluate(state, reopened.phaseOnePlan.members).plan.members, [member('pages', 2)]);
  assert.ok((await app.vault.read(note.file)).endsWith('body untouched'));
});

test('A rejected plan cannot overwrite valid or unreadable data', async () => {
  const plan = project([member(id('week'), 2, true)]).phaseOnePlan;
  for (const invalid of [member(id('week'), -1), member(id('week'), 101), member('', 1),
    member(id('all'), 1, 'true'), member(id('all'), 0, false, null), { kind: 'custom', weight: 1, includeInProgress: true }]) {
    const note = memoryProject({ 项目评价一期: plan });
    const app = note.open();
    await assert.rejects(sw.saveProjectProgressPlan(app, await note.load(app), project([invalid]).phaseOnePlan));
    assert.deepEqual(note.metadata().项目评价一期, plan);
  }
  const malformed = { version: 2, members: [member('missing', 0, 'true')] };
  const note = memoryProject({ 项目评价一期: malformed });
  const app = note.open(), item = await note.load(app);
  assert.throws(() => sw.evaluatePhaseOneProject(query([]), item, [], at));
  await assert.rejects(sw.saveProjectProgressPlan(app, item, plan));
  assert.deepEqual(note.metadata().项目评价一期, malformed);
});


// Only the element operations the editor needs. All behavior and plan validation
// run through the bundled production listeners.
class Element extends EventTarget {
  children = [];
  classList = { toggle() {} };
  get childElementCount() { return this.children.length; }
  createEl(tag, opts = {}) {
    const child = new Element();
    Object.assign(child, { tag, style: {}, attrs: { ...opts.attr }, value: opts.attr?.value, text: opts.text });
    this.children.push(child);
    return child;
  }
  createSpan(options) { return this.createEl('span', options); }
  createDiv(options) { return this.createEl('div', options); }
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return this.attrs[name]; }
  setText(value) { this.text = value; }
  replaceChildren() { this.children = []; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  input(value) { this.value = value; this.dispatchEvent(new Event('input')); }
}
function editor(item, states, todos = []) {
  const host = new Element();
  const instance = sw.mountProjectPlanEditor(host, item, {}, query(states, todos), () => []);
  const groups = host.children[2].children[1].children;
  const rows = groups.flatMap(group => group.children).filter(row => row.attrs['data-member-id']);
  const control = key => {
    const row = rows.find(row => row.attrs['data-member-id'] === key);
    if (!row) return null;
    const [include, label, controls] = row.children;
    const [weight, required] = controls.children;
    return { row, include, weight, required, title: label.children[0].text };
  };
  const mode = host.children.find(child => child.attrs?.['data-plan-mode']);
  return { ...instance, control, mode, rows:host.children[2].children[1], summary:host.children[0] };
}

test('The editor separates inclusion, weight and completion, permits only eligible actions and never migrates on open', () => {
  const state = source([...goals, rule('condition', 0, { direction: 'lower', baseline: null }),
    rule('watch', null, { baseline: null })], original);
  const legacy = project([{ kind: 'metric', metricId: 'pages', weight: 3, requiredForCompletion: false }], 1);
  const initial = structuredClone(legacy);
  const todos = [todo('root', [todo('child')])];
  const view = editor(legacy, [state], todos);
  view.refresh();
  assert.equal(view.read(), undefined);
  assert.equal(view.control('pages').include.getAttribute('aria-pressed'), 'true');
  assert.equal(view.control(id('condition')).include.disabled, true);
  assert.equal(view.control(id('condition')).weight.disabled, true);
  assert.equal(view.control(id('condition')).required.disabled, false);
  assert.equal(view.control(id('watch')).include.disabled, true);
  assert.equal(view.control(id('watch')).required.disabled, true);
  view.control(id('condition')).required.click();
  const all = view.control(id('all')), week = view.control(id('week'));
  all.include.click();
  all.weight.input('101');
  assert.throws(() => view.read());
  all.weight.input('2.5');
  week.weight.input('0');
  week.required.click();
  const saved = view.read();
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.members, [
    member('pages', 3), member(id('all'), 2.5), member(id('week'), 0, true, false),
    member(id('condition'), 1, true, false), task('root', false, true), task('child', false),
  ]);
  assert.deepEqual(legacy, initial);
  const next = editor({ stableId: projectId, phaseOnePlan: sw.readProgressPlan(JSON.parse(JSON.stringify(saved))) }, [state], todos);
  assert.equal(next.control(id('week')).required.getAttribute('aria-pressed'), 'true');
  assert.equal(next.control(id('week')).include.getAttribute('aria-pressed'), 'false');
  assert.equal(next.control(id('week')).weight.value, '0');
  next.control('root').include.click();
  next.control('child').include.click();
  assert.throws(() => next.read(), /descendant/);
  next.control('child').include.click();
  assert.equal(next.read().members.find(m => m.todoId === 'root').includeInProgress, true);
});

test('Removed choices stay gone, archived choices are releasable and same-name members keep their own IDs', () => {
  const state = source(goals.map(goal => ({ ...goal, name: 'same' })));
  const old = project([member('pages', 1, true), member(id('removed'), 10, true), member(id('week'), 2, true)]);
  const view = editor(old, [state]);
  assert.equal(view.control('pages'), null);
  assert.equal(view.control(id('removed')), null);
  assert.equal(view.control(id('all')).title, view.control(id('week')).title);
  assert.equal(view.control(id('all')).include.getAttribute('aria-pressed'), 'false');
  view.control(id('all')).include.click();
  assert.deepEqual(view.read().members, [member(id('all')), member(id('week'), 2, true)]);
  state.definition.projectPolicy.state = 'archived';
  const archived = editor(old, [state]);
  assert.equal(archived.control(id('all')).required.disabled, true);
  const current = archived.control(id('week'));
  current.include.click();
  assert.equal(current.include.disabled, true);
  assert.deepEqual(archived.read().members, [member(id('week'), 2, true, false)]);
  current.required.click();
  assert.deepEqual(archived.read().members, []);
});

const automatic = (metrics, todos, options = {}) => sw.evaluatePhaseOneProject(query(metrics,todos),
  {stableId:projectId,...options}, [], at);

test('Automatic progress splits by group, then by root or targeted statistic without modifying existing projects', () => {
  const state = source([rule('one',100),rule('two',200),rule('watch',null,{baseline:null})]);
  const todos = [todo('root',[todo('nested',[],true)],true),todo('other'),todo('third')];
  const before = structuredClone({state,todos});
  const pending = automatic([state],todos);
  closeTo(pending.evaluation.progress,1/3);
  assert.deepEqual(pending.blockers,['same','same']);
  assert.deepEqual({state,todos},before);
  record(state,today,50);
  const result = automatic([state],todos);
  closeTo(result.evaluation.progress, (1/3 + (.5+.25)/2)/2);
  const weights = result.evaluation.members.map(({member})=>member.weight);
  assert.equal(weights.length,5);
  assert.deepEqual(weights.sort((a,b)=>a-b),[50/3,50/3,50/3,25,25]);
  assert.equal(result.evaluation.members.some(({member})=>member.todoId==='nested' || member.metricId===id('watch')),false);
  assert.deepEqual(result.blockers,['same','same']);
  const legacy = automatic([state],todos,{phaseOnePlan:{version:1,members:[]}});
  assert.equal(legacy.evaluation.progress,result.evaluation.progress);
  const configured = [task('other',true),member(id('one'),9,true)];
  closeTo(evaluate(state,configured,{todos}).evaluation.progress,.45);
  assert.deepEqual(evaluate(state,configured,{todos}).blockers,['one']);
  assert.equal(evaluate(state,[],{todos}).evaluation.progress,null);
  assert.deepEqual(evaluate(state,[],{todos}).blockers,[]);
});

test('Automatic groups exclude missing samples without diluting the other group and safely handle empty or single groups', () => {
  const state = source([rule('partial',60,{windowDays:3}),rule('measured',100),rule('watch',null,{baseline:null})]);
  assert.equal(automatic([],[]).evaluation?.progress ?? null,null);
  assert.equal(automatic([state],[]).evaluation?.progress ?? null,null);
  record(state,today,40);
  closeTo(automatic([state],[todo('done',[],true)]).evaluation.progress,.7);
  closeTo(automatic([state],[]).evaluation.progress,.4);
  assert.equal(automatic([],[todo('open')]).evaluation.progress,0);
  assert.equal(automatic([source([rule('none',null,{baseline:null})])],[todo('done',[],true)]).evaluation.totalWeight,100);
  const inactive = structuredClone(state);
  inactive.definition.projectPolicy.state='archived';
  assert.equal(automatic([inactive],[todo('done',[],true)]).evaluation.totalWeight,100);
  const noBase = source([rule('limit',50,{baseline:null})]);
  record(noBase,today,25);
  closeTo(automatic([noBase],[]).evaluation.progress,.5);
  assert.equal(evaluate(noBase,[member(id('limit'),1,true)]).evaluation.progress,null);
  const old = source([],original);
  record(old,today,20);
  closeTo(automatic([old],[]).evaluation.progress,.5);
});

test('The plan editor starts simple and keeps automatic weights while changing independent closing flags', async () => {
  const state = source([...goals, rule('watch',null,{baseline:null})]);
  const todos = [todo('open'),todo('complete',[],true)];
  const view = editor({stableId:projectId},[state],todos);
  assert.equal(view.read(),undefined);
  assert.equal(view.mode.getAttribute('aria-pressed'),'true');
  assert.equal(view.control('open').weight.hidden,true);
  assert.equal(view.control('open').row.hidden,false);
  assert.equal(view.control(id('watch')).row.hidden,true);
  assert.equal(view.control(id('all')).include.getAttribute('aria-pressed'),'true');
  assert.equal(view.control(id('week')).weight.value,'25');
  assert.equal(view.control('open').required.getAttribute('aria-pressed'),'true');
  view.control('open').required.click();
  view.control(id('week')).required.click();
  const next = view.read();
  assert.equal(next.automaticWeights,true);
  assert.deepEqual(sw.readProgressPlan(structuredClone(next)),next);
  const note = memoryProject();
  await sw.saveProjectProgressPlan(note.open(),await note.load(),next);
  const saved = await note.load();
  assert.deepEqual(saved.phaseOnePlan,next);
  const again = automatic([state],[...todos,todo('new')],saved);
  assert.deepEqual(again.blockers,['week']);
  assert.equal(again.plan.members.find(m=>m.todoId==='new').weight,50/3);
  assert.equal(again.plan.members.find(m=>m.metricId===id('week')).weight,25);
  view.mode.click();
  assert.equal(view.control('open').weight.hidden,false);
  assert.equal(view.control(id('watch')).row.hidden,false);
  assert.equal(view.control(id('watch')).required.disabled,true);
  view.control('open').weight.input('4.5');
  const manual = view.read();
  assert.equal(manual.automaticWeights,undefined);
  assert.equal(manual.members.find(m=>m.todoId==='open').weight,4.5);
  assert.equal(manual.members.find(m=>m.todoId==='open').requiredForCompletion,false);
  const reloaded = editor({...saved, phaseOnePlan: manual},[state],todos);
  assert.equal(reloaded.mode.getAttribute('aria-pressed'),'false');
  reloaded.mode.click();
  assert.equal(reloaded.read().automaticWeights,true);
  assert.equal(reloaded.control(id('watch')).row.hidden,true);
  assert.equal(reloaded.control(id('week')).row.hidden,false);
  reloaded.mode.click();
  assert.equal(reloaded.control('open').weight.value,'4.5');
});

test('A paused or unmeasured automatic goal does not count as a finished task or stored default', () => {
  const state = source([rule('watch',null,{baseline:null}),rule('exact',10,{baseline:null,comparator:'='}),
    rule('strict',5,{comparator:'>'})]);
  record(state,today,5);
  const result = automatic([state],[]);
  assert.equal(result.evaluation.members.length,2);
  const strict = result.evaluation.members.find(row => row.member.metricId === id('strict'));
  assert.equal(strict.satisfied,false);
  closeTo(strict.progress,.999);
  const fixed = evaluate(state,[member(id('watch'),90),member(id('strict'),10,true)]);
  assert.equal(fixed.evaluation.totalWeight,10);
  assert.equal(fixed.plan.members[0].weight,90);
  assert.deepEqual(fixed.blockers,['strict']);
  const unknown = source([rule('partial',1,{windowDays:7,allowAbsence:false})]);
  record(unknown,today,2);
  assert.equal(automatic([unknown],[]).evaluation.progress,null);
  const absent = {version:2,automaticWeights:true,members:[task('gone',false,true)]};
  assert.deepEqual(automatic([unknown],[],{phaseOnePlan:absent}).blockers,['gone']);
});
