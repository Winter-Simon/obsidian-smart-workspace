import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { api, pair, open, transfer } from './support/portable.mjs';

const id = 'reading';
const definition = api.newProjectMetric({
  metricId: id, projectId: 'book', name: 'Reading', preset: 'quantity', unitCode: 'pages',
  validFrom: '2026-01-01', at: '2026-01-01T00:00:00.000Z', workspaceTimeZone: 'Asia/Shanghai',
  sampling: { kind: 'ad-hoc' }, window: { kind: 'all-history' }, aggregate: 'sum',
  minimumCoverage: 0, comparator: 'none', target: null, baseline: null,
  projectPolicy: { version: 1, preset: 'quantity', term: 'independent', bucket: 'day', state: 'active', missing: 'allow',
    statistics: [{ id: 'all', name: 'All', method: 'sum', target: 500, baseline: 0, direction: 'higher' }] },
});
const code = n => 'entry-' + String(n).padStart(4, '0');
const entry = (n, patch = {}) => {
  const at = new Date(Date.UTC(2026, 0, n, 1)).toISOString();
  return {
    observationId: code(n), commandId: code(n), metricId: id, definitionRevision: 1,
    periodKey: at.slice(0, 10), occurredAt: at, recordedAt: at, value: 20 + n % 4, unitCode: 'pages', source: 'manual',
    ...patch,
  };
};
const create = store => store.execute('desktop', 'new', { kind: 'metric-create', definition }, null);
function observe(store, n, patch, heads = store.metricRevision(id)) {
  return store.execute('desktop', code(n), { kind: 'metric-observe', metricId: id, observation: entry(n, patch) }, heads);
}
function history(rows = [], compact = true) {
  const log = { readAll: async () => Object.freeze(rows.slice()), append: async (_id, raw) => { rows.push(raw); } };
  return new api.TodoStore(log, { isDateLocked: () => false, compactProjectObservations: compact });
}

test('new project samples stay small after legacy observations and reconstruct the exact original receipt on retry', async () => {
  const rows = [], previous = history(rows, false);
  await create(previous);
  await observe(previous, 1);
  const legacy = rows.slice();
  assert.equal(JSON.parse(legacy[1]).metric.after.observations.length, 1);
  const store = history(rows);
  await store.refresh();
  const revision = store.metricRevision(id);
  const first = await observe(store, 2);
  for (let n = 3; n <= 48; n++) await observe(store, n);
  assert.deepEqual(rows.slice(0, 2), legacy);
  const lengths = rows.slice(2).map(row => Buffer.byteLength(row));
  assert.ok(Math.max(...lengths) < 1400, 'the new sample copied its entire project history');
  assert.ok(Math.max(...lengths) - Math.min(...lengths) < 100);
  assert.equal(JSON.parse(rows.at(-1)).request.observation.value, 20);
  const target = history(rows.slice().reverse());
  await target.refresh();
  assert.deepEqual(target.metricLookup(id), store.metricLookup(id));
  assert.deepEqual(await observe(target, 2, undefined, revision), first);
  assert.equal(first.observations.length, 2);
  assert.equal(target.metricLookup(id).observations.length, 48);
  assert.equal(rows.length, 49);
});

test('project sample deltas reject missing or substituted parents and invalid corrections before publishing', async () => {
  const rows = [], store = history(rows);
  await create(store);
  await observe(store, 1);
  const checked = history(rows);
  await checked.refresh();
  const previous = checked.metricLookup(id);
  await observe(store, 2);
  const raw = rows[2];
  assert.equal(JSON.parse(raw).metric, undefined);
  await assert.rejects(history([rows[0], raw]).refresh());
  for (const change of [
    cmd => { cmd.observationBase = 'a'.repeat(64); },
    cmd => { cmd.expectedHeads = []; },
    cmd => { cmd.request.observation.correctsObservationId = 'missing'; },
    cmd => { cmd.request.observation.metricId = 'other'; },
    cmd => { cmd.request.observation.definitionRevision = 2; },
    cmd => { cmd.request.observation.unitCode = 'years'; },
    cmd => { cmd.metric = JSON.parse(rows[0]).metric; },
    cmd => { cmd.request.kind = 'metric-revise'; },
  ]) {
    const { sha256, ...cmd } = JSON.parse(raw);
    change(cmd);
    const digest = createHash('sha256').update(api.canonical(cmd)).digest('hex');
    rows[2] = api.canonical({ ...cmd, sha256: digest });
    await assert.rejects(checked.refresh());
    assert.deepEqual(checked.metricLookup(id), previous);
  }
  rows[2] = raw;
  await checked.refresh();
  assert.equal(checked.metricLookup(id).observations.length, 2);
});

test('project corrections, retractions and definition changes survive a portable round trip', {skip: process.platform !== 'win32'}, async t => {
  const {a,b} = await pair(t);
  const one = await open(a, {create:true});
  const rt = one.runtime;
  await rt.createMetric('new', definition);
  await rt.recordMetric(code(1), id, entry(1));
  await rt.recordMetric(code(2), id, entry(2, {periodKey:'2026-01-01', correctsObservationId:code(1),value:28}));
  assert.equal(rt.metricEvaluation(id,{asOf:'2026-01-02'}).value, 28);
  const original = [...await rt.query.store.log.readAll()];
  assert.equal(JSON.parse(original.at(-1)).metric, undefined);
  await transfer(a,b);
  const two = await open(b);
  assert.equal(two.runtime.metricEvaluation(id,{asOf:'2026-01-02'}).value, 28);
  await two.runtime.recordMetric(code(3),id,entry(3,{periodKey:'2026-01-01',retractsObservationId:code(2),value:null}));
  await two.runtime.reviseMetric('new-rule',id,{...definition,ruleRevision:2,ruleRecordedAt:'2026-01-04T00:00:00.000Z',name:'Reading 2'},1);
  await two.runtime.recordMetric(code(5),id,entry(5,{definitionRevision:2,value:31}));
  const expected = two.runtime.query.metric(id);
  await two.close();
  await transfer(b,a);
  a.activate();
  await one.receive(()=>true);
  assert.deepEqual(rt.query.metric(id),expected);
  assert.equal(rt.metricEvaluation(id,{asOf:'2026-01-05'}).value,31);
  await one.close();
  const cold=await open(a);
  assert.deepEqual(cold.runtime.query.metric(id),expected);
  assert.equal(cold.runtime.metricEvaluation(id,{asOf:'2026-01-05'}).value,31);
  assert.deepEqual((await cold.runtime.query.store.log.readAll()).slice(0,3),original);
  await cold.close();
});

test('a compact history withstands concurrent replay, snapshot eviction, later edits and mutable query results', async () => {
  const rows = [], store = history(rows);
  await create(store);
  for (let n = 1; n <= 20; n++) await observe(store, n);
  const original = store.metricLookup(id);
  const edited = store.metricLookup(id);
  edited.observations[0].value = 919;
  edited.definition.projectPolicy.statistics[0].target = 5;
  assert.deepEqual(store.metricLookup(id), original);
  const current = store.metricRevision(id);
  // More than 16 unrelated commands evict the preceding causal snapshot.
  for (let i = 0; i < 22; i++) await store.execute('desktop', 'other-' + i,
    {kind: 'create', input: {todoId:'task'+i,title:'Test',projectId:null,scheduledDate:null}}, null);
  const receipt = await observe(store, 21, undefined, current);
  assert.equal(store.refreshStats().historicalCommands, 0, 'the current project should not replay every prior entry');
  const rows2 = rows.slice(0, 21);
  const peer = history(rows2);
  await peer.refresh();
  await observe(peer, 22);
  rows.push(rows2.at(-1));
  await store.refresh();
  const rebuilt = history(rows.slice().reverse());
  await rebuilt.refresh();
  for (const instance of [store, rebuilt]) {
    const state = instance.metricLookup(id);
    assert.equal(state.observations.length, 22);
    assert.deepEqual(state.observations.slice(0,20), original.observations);
    assert.deepEqual(await observe(instance,21,undefined,current),receipt);
    assert.equal(instance.metricRevision(id).length,2);
  }
  // Multiple causal parents still require the old explicit snapshot.
  await observe(store, 23);
  assert.equal(JSON.parse(rows.at(-1)).metric.after.observations.length, 23);
  await observe(store, 24);
  const all = history(rows.slice().reverse());
  await all.refresh();
  assert.deepEqual(all.metricLookup(id), store.metricLookup(id));
});

test('legacy duplicate openings normalize once and a retry never restores a duplicate', async () => {
  const rows = [], store = history(rows);
  const item = entry(1);
  await store.execute('desktop', 'new', {kind:'metric-create',definition,initialObservations:[item, { ...item }]}, null);
  await observe(store,2);
  assert.equal(store.metricLookup(id).observations.length,2);
  const heads = store.metricRevision(id);
  const receipt = await observe(store,3);
  assert.equal(receipt.observations.length,3);
  receipt.observations[0].value = 999;
  const cold = history(rows);
  await cold.refresh();
  const retry = await observe(cold,3,undefined,heads);
  assert.deepEqual(retry.observations,[entry(1),entry(2),entry(3)]);
  assert.deepEqual(cold.metricLookup(id),store.metricLookup(id));
});

test('a corrected date or invalid observation cannot reuse an earlier validated draft', async () => {
  const rows = [], store = history(rows);
  await create(store);
  await observe(store,1);
  const item = entry(2);
  const original = store.metricLookup(id);
  for (const patch of [
    {periodKey:'2026-02-30'}, {occurredAt:'2026-02-30T01:00:00.000Z'},
    {recordedAt:'2026-02-30T01:00:00.000Z'}, {unitCode:'wrong'}, {commandId:code(1)},
    {observationId:code(1)}, {correctsObservationId:code(1)},
  ]) {
    await assert.rejects(observe(store,2,{...item,...patch}));
    assert.deepEqual(store.metricLookup(id),original);
    assert.equal(rows.length,2);
  }
  await observe(store,2,item);
  assert.equal(store.metricLookup(id).observations.length,2);
});

test('alternating project updates after unrelated tasks use only the matching verified history', async () => {
  const rows = [], live = history(rows);
  const otherId = 'second';
  await create(live);
  await live.execute('desktop', 'other', { kind: 'metric-create', definition: {
    ...definition, metricId: otherId, owner: {kind:'project', projectId:'other-book'},
  } }, null);
  const append = (n) => live.execute('desktop', 'second-'+code(n), { kind:'metric-observe', metricId: otherId,
    observation: entry(n, { metricId:otherId, observationId:'other-'+code(n),commandId:'second-'+code(n) }) },
    live.metricRevision(otherId));
  await observe(live, 1);
  await append(1);
  const oldHeads = live.metricRevision(id);
  const received = rows.slice();
  const incoming = history(received);
  await incoming.refresh();
  for (let i = 0; i < 20; i++) await live.execute('desktop', 'task-'+i,
    {kind:'create', input:{todoId:'other'+i,title:'Other',scheduledDate:null,projectId:null}}, null);
  const before = rows.length;
  await observe(live, 2);
  assert.equal(live.refreshStats().historicalCommands, 0);
  await append(2);
  assert.equal(live.refreshStats().historicalCommands, 0);
  await live.execute('desktop', 'edit', {kind:'metric-revise', metricId:id, expectedRevision:1,
    definition:{...definition,name:'Next',ruleRevision:2,ruleRecordedAt:'2026-01-03T00:00:00.000Z'}}, live.metricRevision(id));
  assert.equal(live.refreshStats().historicalCommands, 0);
  await observe(live, 3, {definitionRevision:2});
  await assert.rejects(observe(live,4,{definitionRevision:2},oldHeads),/Stale/);
  // A valid event ID and digest from a different metric must not substitute for its parent.
  const changed = rows.slice(0,before);
  const {sha256,...wrong} = JSON.parse(rows[before]);
  const other = JSON.parse(rows[3]);
  wrong.parents = wrong.expectedHeads = [other.eventId];
  wrong.observationBase = other.sha256;
  changed.push(api.canonical({...wrong,sha256:createHash('sha256').update(api.canonical(wrong)).digest('hex')}));
  await assert.rejects(history(changed).refresh());
  const cold = history(rows.slice().reverse());
  await cold.refresh();
  assert.equal(incoming.metricLookup(id).observations.length,1);
  await incoming.receivePortable({readAll:async()=>rows},()=>{ received.push(...rows.slice(received.length)); });
  assert.equal(incoming.refreshStats().historicalCommands,0);
  for(const store of [cold,incoming]){
    assert.deepEqual(store.metricLookup(id), live.metricLookup(id));
    assert.deepEqual(store.metricLookup(otherId), live.metricLookup(otherId));
    assert.equal(store.snapshot().length,20);
  }
});

test('checked daily totals validate the next independent sample without regrouping prior days', async t => {
  const rows = [], store = history(rows);
  await create(store);
  for (let n = 1; n <= 30; n++) await observe(store, n, { periodKey: null });
  const formats = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts');
  await observe(store, 31, { periodKey: null });
  const dates = formats.mock.calls.map(call => call.arguments[0].toISOString());
  formats.mock.restore();
  assert.deepEqual([...new Set(dates)], [entry(31).occurredAt]);
  const reader = history(rows.slice().reverse());
  await reader.refresh();
  assert.deepEqual(reader.metricLookup(id), store.metricLookup(id));
});

test('out-of-order daily additions preserve original dates, repeated days and corrected values on cold replay', async () => {
  const rows = [], store = history(rows);
  await create(store);
  const expected = [];
  for (let n = 1; n <= 75; n++) {
    const patch = { periodKey: entry(1 + (n * 17) % 29).periodKey, value: n % 9 - 4 };
    if (n === 34) Object.assign(patch, { correctsObservationId: code(5), value: 12 });
    if (n === 63) Object.assign(patch, { retractsObservationId: code(34), value: null });
    await observe(store, n, patch);
    expected.push(entry(n, patch));
  }
  const replay = history(rows.slice().reverse());
  await replay.refresh();
  assert.deepEqual(replay.metricLookup(id).observations, expected);
  const { runtime } = await import('./support/runtime.mjs');
  const { evaluateMetric } = await runtime(['todo/metric-evaluator']);
  const opts = { asOf: '2026-04-01', timeZone: definition.workspaceTimeZone, trend: true };
  const summary = evaluateMetric(definition, expected, opts);
  assert.equal(summary.value, expected.reduce((sum, item, i) =>
    sum + ([4, 33, 62].includes(i) ? 0 : item.value), 0));
  assert.deepEqual(evaluateMetric(definition, replay.metricLookup(id).observations, opts), summary);
});

test('an independent daily addition cannot admit a duplicate command, a stale correction or a malformed input', async () => {
  const rows = [], store = history(rows);
  await create(store);
  for (let n = 1; n <= 24; n++) await observe(store, n);
  const original = store.metricLookup(id);
  for (const patch of [
    {commandId: code(8)}, {observationId: code(9)}, {unitCode: 'invalid'}, {source: 'invalid'},
    {correctsObservationId: code(2)}, {periodKey: '2026-02-29'}, {value: null},
    {retractsObservationId: code(4), value: null}, {recordedAt:'2026-04-31T02:00:00Z'},
  ]) {
    await assert.rejects(observe(store, 25, patch));
    assert.deepEqual(store.metricLookup(id), original);
    assert.equal(rows.length, 25);
  }
  await observe(store, 25, {value: 0});
  const reader = history(rows);
  await reader.refresh();
  assert.equal(reader.metricLookup(id).observations.at(-1).value, 0);
});

test('a daily total with fractions or large values still checks for numeric overflow', async () => {
  const rows = [], store = history(rows);
  await create(store);
  await observe(store, 1, {value: 0.25});
  await observe(store, 2, {value: Number.MAX_VALUE});
  await assert.rejects(observe(store, 3, {value: Number.MAX_VALUE}), /numeric range/);
  assert.equal(rows.length, 3);
  await observe(store, 3, {value: -1});
  assert.equal(store.metricLookup(id).observations.length, 3);
  const cold = history(rows);
  await cold.refresh();
  assert.deepEqual(cold.metricLookup(id), store.metricLookup(id));
});
