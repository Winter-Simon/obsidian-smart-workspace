import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const sw = await runtime(['render/project-overview', 'render/project-card-title', 'settings/model', 'settings/preference-directory',
  'settings/active-workspace-tab', 'data/project-non-todo', 'data/daily-todo-fence'], {
  SuggestModal: class {}, PluginSettingTab: class {}, Modal: class {}, Component: class {}, Plugin: class {}, Setting: class {},
  TFile: class {}, TFolder: class {}, parseYaml: JSON.parse, normalizePath: path => path,
});
const local = (day, hour = 0) => new Date(2026, 11, day, hour);
const node = (name, day, extra = {}) => ({
  name, file: { path: name + '.md' }, lifecycleState: 'running', status: '进行中', stableId: 'duplicate',
    dueDate: day ? local(day) : null, remainingDays: 200, overallProgress: null, ...extra,
});
const today = local(29, 23);
const collator = new Intl.Collator('en', { numeric: true });
const query = (rows, patch) => sw.selectOverview(rows, { filter: 'active', sort: 'due', search: '', ...patch }, collator);
const names = result => result.visible.map(r => r.project.name);

test('Project colors preserve existing palettes, isolate the saved custom color and reject malformed settings', () => {
  const read = data => ({ ...sw.DEFAULT_SETTINGS, ...sw.normalizeActiveWorkspaceSettings(data) });
  const original = { mode: 'default', color: '#2c7887' };
  assert.deepEqual(read({}).projectTone, original);
  assert.equal(Object.hasOwn(sw.normalizeActiveWorkspaceSettings({}), 'projectTone'), false);
  const legacy = { accentColor: '#0401a7', recordZeroColor: '#ba7832', projectOverviewLayout: 'list' };
  const custom = sw.mergeActiveWorkspaceSettings(legacy, { projectTone: { mode: 'custom', color: '#A13D75' } });
  for (const mode of ['theme', 'default', 'custom']) {
    const stored = sw.mergeActiveWorkspaceSettings(custom, { projectTone: { ...custom.projectTone, mode } });
    const restored = read(JSON.parse(JSON.stringify(stored)));
    assert.deepEqual(restored.projectTone, { mode, color: '#a13d75' });
    for (const key of Object.keys(legacy)) assert.equal(restored[key], legacy[key]);
  }
  for (const value of [null, 'blue', {}, {mode:'custom'}, {mode:'other',color:'#abc123'},
    { mode:'custom', color:'var(--text-normal)' }, {mode:'custom',color:'#ffffff00'}, {mode:'custom',color:['#112233']}])
    assert.deepEqual(read({ projectTone: value }).projectTone, original);
});

test('Local days, overdue visibility, cross-year cutoff, independent projects and duplicate identities', () => {
  const nested = node('day3', 32);
  const rows = sw.overviewRows([node('later', null), node('day4', 33), node('today', 29), nested,
    node('overdue', 28), nested], today);
  assert.deepEqual(names(query(rows)), ['overdue', 'today', 'day3', 'day4', 'later']);
  assert.deepEqual(query(rows).visible.map(r => r.days), [-1, 0, 3, 4, null]);
  assert.deepEqual(names(query(rows, { dueOnly: true })), ['overdue', 'today', 'day3']);
  assert.deepEqual(names(query(rows, { filter: 'overdue' })), ['overdue']);
  assert.equal(rows.filter(r => r.project.name === 'day3').length, 1);
  assert.equal(query(rows, { search: 'absent' }).soon, 3);
  assert.equal(query([]).count, 0);
});

test('Due soon leads with at most two upcoming projects, then scheduled, overdue and undated groups', () => {
  const rows = sw.overviewRows([node('overdue', 28), node('now', 29), node('other', 30),
    node('star A', 32), node('star B', 33), node('undated', null)], today);
  const groups = patch => {
    const { visible } = query(rows, patch);
    const view = sw.overviewGroups(visible);
    const all = Object.values(view).flat();
    assert.equal(all.length, visible.length);
    assert.deepEqual(new Set(all), new Set(visible));
    return Object.fromEntries(Object.entries(view).map(([group, items]) => [group, names({ visible: items })]));
  };
  assert.deepEqual(groups(), { featured: ['now', 'other'], next: ['star A', 'star B'], past: ['overdue'], later: ['undated'] });
  assert.deepEqual(groups({ reverse: true }).featured, ['star A', 'other']);
  assert.deepEqual(groups({ search: 'star' }), { featured: ['star A'], next: ['star B'], past: [], later: [] });
  assert.deepEqual(groups({ dueOnly: true }), { featured: ['now', 'other'], next: ['star A'], past: ['overdue'], later: [] });
  assert.deepEqual(groups({ search: 'missing' }), { featured: [], next: [], past: [], later: [] });
});

test('Custom priorities keep manual order across searches and sorting without promoting due projects', () => {
  const items = [null, 28, 40, 29, 30, null].map((date, i) =>
    node('P' + i, date, { stableId: 'id-' + i, hasPersistentId: true }));
  const rows = sw.overviewRows(items, today);
  const ids = ['id-2', 'id-0', 'id-3', 'id-1'];
  function group(patch, selected = ids) {
    const { visible } = query(rows, patch);
    const groups = sw.overviewGroups(visible, { mode: 'custom', ids: selected });
    const all = Object.values(groups).flat();
    assert.equal(all.length, visible.length);
    assert.deepEqual(new Set(all), new Set(visible));
    return Object.fromEntries(Object.entries(groups).map(([k,v]) => [k, names({ visible:v })]));
  }
  for (let n=1; n<=4; n++)
    assert.deepEqual(group({sort:'name', reverse:true}, ids.slice(0,n)).featured, ['P2','P0','P3','P1'].slice(0,n));
  assert.deepEqual(group(), {featured:['P2','P0','P3','P1'], next:['P4'], past:[], later:['P5']});
  assert.deepEqual(group({search:'P4'}).featured, []);
  assert.deepEqual(group({dueOnly:true}).featured, ['P3','P1']);
  assert.deepEqual(group({filter:'overdue'}).featured, ['P1']);
  assert.deepEqual(sw.overviewGroups(query(rows).visible, {mode:'due',ids}).featured.map(r=>r.project.name), ['P3','P4']);
});

test('Only stable unique active projects can be featured, even after renaming or filtering to one duplicate', () => {
  const pin = (id, extra = {}) => node(id, null, {stableId:id, hasPersistentId:true, ...extra});
  const items = [pin('a'), pin('b'), pin('c'), pin('d')];
  const priorities = {mode:'custom',ids:['a','b','c','d']};
  const results = (search='') => sw.overviewGroups(query(sw.overviewRows(items,today), {filter:'all',search}).visible, priorities)
    .featured.map(row => row.project.name);
  Object.assign(items[0], {name:'renamed', file:{path:'new/path.md'}});
  items[1].completed = true;
  items[2].retention = 'archived';
  items[3].retention = 'deleted';
  assert.deepEqual(results(), ['renamed']);
  items.push(pin('another', {stableId:'a'}));
  assert.deepEqual(results('renamed'), []);
  items.pop();
  items[0].abolished = true;
  assert.deepEqual(results(), []);
  items[0].abolished = false;
  items[0].hasPersistentId = false;
  assert.deepEqual(results(), []);
});

test('Project priority saves atomically, falls back for old settings and resets without touching layout or columns', () => {
  const defaults = sw.desktopPreferenceDefaults('zh-CN');
  const load = patch => ({ ...defaults, ...sw.normalizeActiveWorkspaceSettings(JSON.parse(JSON.stringify(patch))) });
  const legacy = { projectGridDensity: 5, projectOverviewLayout: 'focus' };
  assert.deepEqual(load(legacy).projectPriority, {mode:'due',ids:[]});
  for (const ids of [undefined, {}, null, [null,'',0,'folder/name','💬']])
    assert.deepEqual(load({projectPriority:{mode:'custom',ids}}).projectPriority, defaults.projectPriority);
  const patch = {projectPriority:{mode:'custom',ids:['b','a','b',4,'c','d','f']}};
  const saved = load(sw.mergeActiveWorkspaceSettings(legacy, patch));
  assert.deepEqual(saved.projectPriority, {mode:'custom',ids:['b','a','c','d']});
  const back = load(sw.mergeActiveWorkspaceSettings(saved, {projectPriority:{...saved.projectPriority,mode:'due'}}));
  assert.deepEqual(back.projectPriority.ids, saved.projectPriority.ids);
  assert.equal(back.projectGridDensity, 5);
  const values = sw.preferenceValues(saved);
  const changed = sw.modifiedPreferences(values,sw.preferenceValues(defaults)).filter(row=>row.id==='projectPriority');
  assert.equal(changed.length,1);
  assert.deepEqual(sw.preferenceReset(changed,defaults,saved).workspace, {projectPriority:defaults.projectPriority});
  assert.equal(sw.prerequisite(changed[0], values),undefined);
  for (const layout of ['cards','list'])
    assert.equal(sw.prerequisite(changed[0], {...values,projectOverviewLayout:layout}), 'projectOverviewLayout');
  for (const term of ['自定义项目','临期优先','重点项目','pin','featured projects','custom'])
    assert.ok(sw.searchPreferences(term).some(row=>row.id==='projectPriority'),term);
});

test('Rescheduling and completion release a lead slot without promoting overdue or paused projects', () => {
  const first = node('first', 29), second = node('second', 30), third = node('third', 32);
  const items = [first, second, third, node('hold', 28, { sourceStatus: '暂停' }), node('done', 30, { completed: true })];
  const groups = () => sw.overviewGroups(query(sw.overviewRows(items, today)).visible);
  first.dueDate = local(27);
  assert.deepEqual(names({ visible: groups().featured }), ['second', 'third']);
  assert.deepEqual(names({ visible: groups().past }), ['first']);
  assert.deepEqual(names({ visible: groups().next }), ['hold']);
  second.completed = true;
  assert.deepEqual(names({ visible: groups().featured }), ['third']);
  third.dueDate = null;
  assert.equal(groups().featured.length, 0);
  assert.deepEqual(names({ visible: groups().later }), ['third']);
});

test('Retained, pending, abnormal and paused notes never become imminent, even in All', () => {
  const rows = sw.overviewRows([node('running', 29), node('done', 29, { completed: true }),
    node('dropped', 28, { abolished: true }), node('archived', 1, { retention: 'archived' }),
    node('deleted', 1, { retention: 'deleted' }), node('pending', 1, { lifecycleState: 'pending' }),
    node('hold', 28, { status: '维持中' }),
    ...['未开始', '暂停', '未知'].map(sourceStatus => node(sourceStatus, 28, { sourceStatus }))], today);
  assert.deepEqual(names(query(rows, { filter: 'all', dueOnly: true })), ['running']);
  for (const [filter, name] of Object.entries({ completed: 'done', abolished: 'dropped', archived: 'archived', deleted: 'deleted' })) {
    assert.deepEqual(names(query(rows, { filter })), [name]);
    assert.equal(query(rows, { filter }).soon, 0);
  }
  assert.ok(names(query(rows, { filter: 'overdue' })).includes('暂停'));
});

test('Reprojection at midnight, on date change or completion, without modifying the source', () => {
  const item = node('A', 33);
  assert.equal(query(sw.overviewRows([item], today)).soon, 0);
  assert.equal(query(sw.overviewRows([item], local(30))).soon, 1);
  item.dueDate = local(32);
  assert.equal(query(sw.overviewRows([item], today)).soon, 1);
  item.completed = true;
  assert.equal(query(sw.overviewRows([item], today)).count, 0);
  assert.equal(item.remainingDays, 200);
});

test('Editing note properties updates only the bound overview and respects historic completion', () => {
  const entry = node('A', 33, { hasPersistentId: true, sourceStatus: '进行中' });
  const fields = { 项目ID: entry.stableId, 项目类型: '研究', 状态: '进行中', 计划日期: '2027-01-01' };
  const pick = (patch = {}) => {
    const live = { ...entry, ...sw.noteOverviewChanges(entry, { ...fields, ...patch }) };
    return query(sw.overviewRows([live], today));
  };
  assert.equal(pick().soon, 1);
  assert.equal(pick({ 项目ID: 'another' }).soon, 0);
  assert.equal(pick({ 完成情况: true }).count, 0);
  assert.equal(pick({ 状态: '暂停' }).soon, 0);
  assert.equal(pick({ 项目保留状态: 'archived' }).count, 0);
  assert.equal(pick({ 计划日期: null }).visible[0].days, null);
  assert.equal(entry.dueDate.getTime(), local(33).getTime());
  Object.assign(entry, { sourceStatus: '已完成', completed: true, historicalCompletionDate: '2026-12-29' });
  assert.equal(pick().count, 0);
  assert.equal(pick({ 项目重新打开时间: '2026-12-30' }).soon, 1);
});

test('Both sort directions put missing values last and preserve name, description and type searches', () => {
  const rows = sw.overviewRows([node('P-11', 33, { overallProgress: 0, type: '读书' }), node('P-2', 28,
    { overallProgress: 59, description: 'Star · Light' }), node('B', null)], today);
  const pick = (sort, reverse = false) => names(query(rows, { sort, reverse }));
  assert.deepEqual(pick('progress'), ['P-2', 'P-11', 'B']);
  assert.deepEqual(pick('progress', true), ['P-11', 'P-2', 'B']);
  assert.deepEqual(pick('due', true), ['P-11', 'P-2', 'B']);
  assert.deepEqual(pick('name'), ['B', 'P-2', 'P-11']);
  assert.deepEqual(pick('name', true), ['P-11', 'P-2', 'B']);
  for (const [search, expected] of [['读书', 'P-11'], ['starLight', 'P-2'], ['P11', 'P-11']])
    assert.deepEqual(names(query(rows, { search })), [expected]);
});

test('Only a trailing long ID gets a separate display span, the original remains searchable', () => {
  const title = name => {
    const el = { createSpan({ cls, text }) { assert.equal(cls, 'sws-ov-serial'); this.serial = text; } };
    sw.displayCardTitle(el, name);
    return [el.textContent, el.serial];
  };
  const full = 'SW062-项目验收-1796474451189';
  assert.deepEqual(title(full), ['SW062-项目验收', '1796474451189']);
  for (const name of ['SW-043', '2026-12-27', '实验-123456789', '实验-1234567890-甲', '1796474451189'])
    assert.deepEqual(title(name), [name, undefined]);
  assert.deepEqual(names(query(sw.overviewRows([node(full, 30)], today), { search: '1796474451189' })), [full]);
});

test('Automatic grid capacity follows the pane and leaves five and six column preferences intact', () => {
  assert.deepEqual([0, 396, 397, 603, 604, 836, 837, 1048, 1260, 2000].map(sw.projectAutoColumns),
    [1, 1, 2, 2, 3, 3, 4, 5, 6, 6]);
  for (const count of [5, 6]) assert.deepEqual([1500, 410, 1500].map(w => Math.min(count, sw.projectAutoColumns(w))), [count, 2, count]);
});

test('Both SVG rings round each end, compensate cap length and close exactly at 100%', () => {
  const doc = { createElementNS(ns, type) {
    assert.equal(ns, 'http://www.w3.org/2000/svg');
    return { type, attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, append(el) { this.children.push(el); } };
  } };
  for (const large of [false, true]) for (const percent of [0, 1, 59, 75, 99, 100]) {
    const svg = sw.progressRing(doc, percent, large);
    assert.equal(svg.children.length, percent ? 2 : 1);
    const width = large ? 100 * 5 / 58 : 100 * 3.7 / 22;
    assert.ok(svg.children.every(part => Number(part.attrs['stroke-width']) === width));
    if (!percent) continue;
    const arc = svg.children[1].attrs;
    assert.equal(arc['stroke-linecap'], 'round');
    assert.equal(arc.pathLength, '100');
    if (percent === 100) { assert.equal(arc['stroke-dasharray'], undefined); continue; }
    const length = parseFloat(arc['stroke-dasharray']);
    const ends = 100 * Math.asin(Number(arc['stroke-width']) / (2 * Number(arc.r))) / Math.PI;
    assert.equal(length, Math.max(0.01, percent - ends));
    assert.equal(arc.transform, 'rotate(' + (-90 + 1.8 * (percent - length)) + ' 50 50)');
  }
});

test('Project palette can be found, changed and reset without resetting the workspace accent or zero markers', () => {
  for (const term of ['项目页配色', '跟随主题色', '自定义颜色', 'Project colors', 'chart color']) {
    assert.ok(sw.searchPreferences(term).some(r => r.id === 'projectTone' && r.page === 'projects'), term);
  }
  const defaults = sw.desktopPreferenceDefaults('zh-CN');
  const settings = { ...defaults, accentColor: '#0401a7', recordZeroColor: '#9a6911',
    projectTone: { mode: 'custom', color: '#a13d75' } };
  const changed = sw.modifiedPreferences(sw.preferenceValues(settings), sw.preferenceValues(defaults))
    .filter(r => r.id === 'projectTone');
  assert.equal(changed.length, 1);
  assert.deepEqual(sw.preferenceReset(changed, defaults, settings).workspace, { projectTone: defaults.projectTone });
  const restored = { ...settings, projectTone: { ...settings.projectTone, mode: 'default' } };
  assert.equal(sw.modifiedPreferences(sw.preferenceValues(restored), sw.preferenceValues(defaults))
    .some(r => r.id === 'projectTone'), false, 'remembering a hidden custom color is not an active override');
});

test('Overview preferences survive a cold read, support bilingual lookup and reset independently of saved columns', () => {
  const legacy = { projectGridAutoColumns: false, projectGridDensity: 6 };
  for (const locale of ['en', 'zh-CN']) {
    const defaults = sw.desktopPreferenceDefaults(locale);
    const load = raw => ({ ...defaults, ...sw.normalizeActiveWorkspaceSettings(JSON.parse(JSON.stringify(raw))) });
    assert.equal(load(legacy).projectOverviewLayout, 'focus');
    assert.equal(load({ ...legacy, projectOverviewLayout: 'unknown' }).projectOverviewLayout, 'focus');
    for (const projectOverviewLayout of ['focus', 'cards', 'list']) {
      const state = load(sw.mergeActiveWorkspaceSettings(legacy, { projectOverviewLayout }));
      assert.equal(state.projectOverviewLayout, projectOverviewLayout);
      const values = sw.preferenceValues(state);
      assert.equal(values.projectGridDensity, 6);
      const modified = sw.modifiedPreferences(values, sw.preferenceValues(defaults)).filter(r => r.id === 'projectOverviewLayout');
      assert.equal(modified.length, projectOverviewLayout === 'focus' ? 0 : 1);
      if (modified.length) assert.deepEqual(sw.preferenceReset(modified, defaults, state).workspace, { projectOverviewLayout: 'focus' });
      assert.equal(sw.prerequisite(sw.preferences.get('projectGridDensity'), values),
        projectOverviewLayout === 'cards' ? undefined : 'projectOverviewLayout');
    }
  }
  for (const term of ['项目清单', '临期优先', '卡片式', 'Project overview layout', 'due soon'])
    assert.ok(sw.searchPreferences(term).some(r => r.id === 'projectOverviewLayout'));
});

test('Date-only changes verify owner, prior value, start and retention before updating the existing history', async () => {
  const adapter = { exists: async () => false };
  sw.enableLegacyDailyTodoFence(adapter);
  const p = node('owner', null, { hasPersistentId: true, legacyReadOnly: { reason: 'missing-sidecar', sourcePath: 'owner.md' } });
  let fields = { 项目ID: p.stableId, 状态: '进行中', 起始日期: '2026-12-20', 其他: '保留' };
  const app = { vault: { adapter, read: async () => '---\n' + JSON.stringify(fields) + '\n---\nbody' },
    fileManager: { processFrontMatter: async (_, patch) => { const copy = structuredClone(fields); patch(copy); fields = copy; } } };
  const edit = (old, next) => sw.updateProjectDeadline(app, p, old, next);
  await assert.rejects(edit(null, '2026-12-19'));
  await assert.rejects(edit(null, '2027-02-29'));
  await edit(null, '2027-01-01');
  assert.equal(fields.计划日期, '2027-01-01');
  await assert.rejects(edit(null, '2027-01-02'));
  fields.项目保留状态 = 'archived';
  await assert.rejects(edit('2027-01-01', null));
  delete fields.项目保留状态;
  await edit('2027-01-01', null);
  assert.equal(fields.计划日期, undefined);
  assert.equal(fields.其他, '保留');
  assert.equal(fields.项目事件.length, 2);
  assert.equal(p.dueDate, null);
  adapter.exists = async () => true;
  await assert.rejects(edit(null, '2027-01-02'));
});
