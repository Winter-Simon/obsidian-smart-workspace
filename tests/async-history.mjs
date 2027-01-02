import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runtime } from './support/runtime.mjs';

const api = await runtime([
  'portable/async/protocol', 'portable/async/derive', 'portable/async/writing-review',
  'portable/async/todos', 'portable/format', 'habits/model',
]);
const a = randomUUID(), b = randomUUID();
const day = '2026-12-28', nextDay = '2026-12-29';
const rule = api.normalizeHabitRule({ kind: 'daily' }, day);
const pages = { kind: 'quantity', unit: 'pages', target: 10 };
const hours = { kind: 'quantity', unit: 'hours', target: 2 };
const original = { from: day, rule, lifecycle: 'active', goal: pages };
const history = (revision, goal, records = [], name = 'Read') => JSON.stringify({
  schemaVersion: 1, revision,
  definitions: [{ habitId: 'read', name, icon: 'book', revisions: [{ ...original, goal }] }],
  records: records.map((date) => ({ habitId: 'read', date, value: 7 })),
});
const initial = history(1, pages);
function workspace() {
  return {
    format: 4, rules: 1, generation: randomUUID(), workspace: randomUUID(), owner: a,
    original: api.hash('original'), manifestHash: api.hash('manifest'), todo: null, files: [[api.HABITS, initial]],
  };
}
function file(seed, actor, prior, before, insert, projection) {
  const entry = api.issue(seed.generation, actor, api.admit([], prior).seen, {
    kind: 'file', path: api.HABITS, previous: api.hash(before), prefix: 0, suffix: 0, insert,
    ...(projection && { projection }),
  });
  api.validateEntry(entry, seed.generation);
  return entry;
}
function derive(seed, rows) {
  const { added, seen, pending, damaged } = api.admit([], rows);
  assert.equal(damaged, 0);
  assert.deepEqual(pending, []);
  return api.derive(seed, added, seen);
}

test('an old title edit verifies against its original bytes but cannot reinterpret an earlier check-in', () => {
  const seed = workspace();
  const changed = file(seed, a, [], initial, history(2, hours));
  const logged = file(seed, b, [], initial, history(2, pages, [day]));
  const prior = [changed, logged];
  const legacy = history(3, hours, [day]);
  const renamed = file(seed, a, prior, legacy, history(4, hours, [day], 'Study'));
  const rows = [...prior, renamed];
  const seen = api.admit([], rows).seen;
  const before = JSON.stringify(rows);
  const upgraded = derive(seed, rows);
  assert.deepEqual(upgraded.conflicts, []);
  const raw = upgraded.state.files.get(api.HABITS);
  const data = JSON.parse(raw);
  assert.equal(data.definitions[0].name, 'Study');
  assert.deepEqual(api.habitRevisionOn(data.definitions[0], day).goal, pages);
  assert.deepEqual(api.habitRevisionOn(data.definitions[0], nextDay).goal, hours);
  assert.equal(data.records[0].value, 7);
  const oldTicket = api.previewResultId(seed, rows, seen);
  assert.equal(oldTicket, api.resultId({
    ...upgraded, state: { ...upgraded.state, files: new Map([[api.HABITS, history(4, hours, [day], 'Study')]]) },
  }));
  assert.notEqual(oldTicket, api.resultId(upgraded));
  assert.equal(JSON.stringify(rows), before);
  // Old caches and unauthorized origins must not be accepted as fresh views.
  const cached = api.cacheView(upgraded);
  const outdated = { ...cached.value, version: 3, files: [[api.HABITS, legacy]] };
  assert.throws(() => api.cachedView(seed, rows, seen, { value: outdated, checksum: api.digest(outdated) }));
  const newSeed = structuredClone(seed);
  api.cachedView(newSeed, rows, seen, cached);
  const next = JSON.stringify({ ...data, revision: 5, records: [...data.records, { habitId: 'read', date: nextDay, value: 1 }] });
  const latest = file(seed, b, rows, raw, next, 2);
  const mixed = [...rows, latest];
  assert.equal(derive(newSeed, mixed).state.files.get(api.HABITS), next);
  assert.equal(derive(structuredClone(seed), mixed.toReversed()).state.files.get(api.HABITS), next);
  assert.throws(() => api.previewResultId(seed, mixed, api.admit([], mixed).seen));
  const wrong = file(seed, b, rows, legacy, next, 2);
  assert.throws(() => derive(seed, [...rows, wrong]), { code: 'invalid' });
  assert.throws(() => file(seed, b, rows, raw, next, 3), { code: 'invalid' });
});

test('legacy scheduling in an open reminder dispute is readable but cannot be submitted again', () => {
  const event = {
    todoId: 'root', request: { kind: 'schedule', date: nextDay },
    before: { scheduledDate: day }, after: { scheduledDate: nextDay },
  };
  const issues = [{ scope: 'todo/root/reminderAt', subjects: ['root'] }];
  assert.doesNotThrow(() => api.checkTodoEdit(event, issues, true));
  assert.throws(() => api.checkTodoEdit(event, issues), { code: 'review' });
  assert.throws(() => api.checkTodoEdit(event, [{ ...issues[0], scope: 'todo/root/schedule' }], true), { code: 'review' });
});

test('same unit and same number with different targets show both completion thresholds', () => {
  const seed = workspace();
  const shorter = { ...pages, target: 5 };
  const a1 = file(seed, a, [], initial, history(2, shorter), 2);
  const a2 = file(seed, a, [a1], history(2, shorter), history(3, shorter, [day]), 2);
  const b1 = file(seed, b, [], initial, history(2, pages, [day]), 2);
  const view = derive(seed, [a1, a2, b1]);
  assert.equal(view.conflicts.length, 1);
  const options = view.conflicts[0].candidates.map((c) => c.value);
  assert.deepEqual(options.sort(), ['7 / 10 pages', '7 / 5 pages']);
});

test('successive protected dates preserve one rule and resume the new one at the next gap', () => {
  const seed = workspace();
  const a1 = file(seed, a, [], initial, history(2, hours), 2);
  const b1 = file(seed, b, [], initial, history(2, pages, [day]), 2);
  const b2 = file(seed, b, [b1], history(2, pages, [day]), history(3, pages, [day, nextDay]), 2);
  const view = derive(seed, [a1, b1, b2]);
  const data = JSON.parse(view.state.files.get(api.HABITS));
  assert.deepEqual(data.definitions[0].revisions.map((r) => [r.from, r.goal]), [[day, pages], ['2026-12-30', hours]]);
  assert.equal(data.records.length, 2);
});

const note = (path, removed, days) => ({ path, removed, days });
const counts = (...files) => JSON.stringify({ version: 1, from: day, files });
const x = 'X.md', y = 'Y.md';
const keys = ['note-a', 'note-b'];
function staged() {
  const before = counts(note(x, false, { [day]: [8, 3] }), note(x, true, { [nextDay]: [1, 5] }));
  const content = counts(note(y, false, { [day]: [8, 3], [nextDay]: [2, 6] }), note(x, true, { [nextDay]: [1, 5] }));
  return { from: api.hash(before), content, review: { before, ids: keys, owners: [x] } };
}

test('moving a staged count to another owner does not copy unchanged dates or replace remote increments', () => {
  const base = counts(note(x, true, { [day]: [8, 3] }), note(x, false, { [nextDay]: [9, 7] }));
  const result = api.rebaseWriting(staged(), base, keys);
  assert.equal(result, counts(note(x, true, { [day]: [8, 3] }), note(y, false, { [nextDay]: [11, 13] })));
});

test('a reused source name or occupied destination cannot silently absorb a pending rename', () => {
  const a = note(x, true, { [day]: [8, 3] }), b = note(x, true, { [nextDay]: [1, 5] });
  for (const name of [x, y]) {
    const base = counts(a, { ...b, removed: name === x }, note(name, false, { [nextDay]: [99, 0] }));
    assert.equal(api.rebaseWriting(staged(), base, [...keys, 'new']), undefined);
  }
});
