import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { TodoStore, TodoQuery, TodoWorkspacePresenter } = await runtime(['todo/store', 'render/todo-workspace-presenter']);
const date = '2027-01-12';
function fixture() {
  const events = [], submitted = [];
  let reads = 0, next = 0;
  const log = {
    async readAll() { reads++; return events.slice(); },
    async appendAndRead(id, raw) { events.push(raw); return events.slice(); },
  };
  const store = new TodoStore(log);
  const port = {
    query: new TodoQuery(store), subscribe: () => () => {},
    revision: id => store.revision(id), dateRevision: day => store.dateRevision(day),
    async submit(command) {
      submitted.push(command);
      const { commandId, request, expectedHeads, expectedOrderHeads, expectedScheduleHeads } = command;
      return store.execute('local', commandId, request, expectedHeads, expectedOrderHeads, expectedScheduleHeads);
    },
  };
  const ui = new TodoWorkspacePresenter(port, { id: () => 'test-' + ++next, retryDelays: [] });
  return { log, port, store, ui, submitted, events, reads: () => reads };
}
const titles = rows => rows.filter(t => t.scheduledDate === date).map(t => t.title);
const create = todoId => ({ kind: 'create', input: { todoId, title: todoId, scheduledDate: date, projectId: null } });

test('Calendar captures are immediately visible and keep the same order after save and cold replay', async () => {
  const { ui, log, port } = fixture();
  await ui.createForDate('previous', date);
  ui.captureCalendar('first', date);
  ui.captureCalendar('second', date, '2027-01-12 10:15');
  const expected = ['second', 'first', 'previous'];
  assert.deepEqual(titles(ui.tasks()), expected);
  assert.deepEqual(titles(port.query.read()), ['previous']);
  assert.equal(ui.pendingCount, 2);
  assert.equal(ui.savingDatedTask?.title, 'second');
  await ui.drain();
  assert.equal(ui.savingDatedTask, undefined);
  assert.deepEqual(titles(port.query.read()), expected);
  await ui.createForDate('planner', date);
  const cold = new TodoStore(log);
  await cold.refresh();
  const rows = new TodoQuery(cold).read();
  assert.deepEqual(titles(rows), [...expected, 'planner']);
  assert.equal(rows.find(t => t.title === 'second').reminderAt, '2027-01-12 10:15');
});

test('An unconfirmed calendar write retries the exact command, including its reminder, once', async () => {
  const { ui, port, submitted, events } = fixture();
  const submit = port.submit;
  port.submit = async command => {
    await submit(command);
    throw Error('unknown outcome');
  };
  ui.captureCalendar('kept', date, '2027-01-12 16:30');
  await assert.rejects(ui.drain(), /Unconfirmed/);
  assert.equal(ui.failures.length, 1);
  assert.deepEqual(titles(ui.tasks()), ['kept']);
  assert.equal(ui.savingDatedTask, undefined);
  port.submit = submit;
  await ui.retry(ui.failures[0].command.commandId);
  assert.deepEqual(submitted[1], submitted[0]);
  assert.equal(events.length, 1);
  assert.equal(ui.failures.length, 0);
});

test('Dated creation reads the admission set once under the order lock and rejects stale order guards', async () => {
  const { store, reads, events } = fixture();
  const expected = { ['date:' + date]: [] };
  await store.execute('local', 'c1', create('one'), null, expected);
  assert.equal(reads(), 1);
  await assert.rejects(store.execute('local', 'c2', create('two'), null, expected), /order/i);
  assert.equal(events.length, 1);
  const retry = await store.execute('local', 'c1', create('one'), null, expected);
  assert.equal(retry.eventId, 'local/c1');
  assert.equal(events.length, 1);
});

test('Competing dated captures on two stores cannot both consume the same order revision', async () => {
  const { log, store, events } = fixture();
  const other = new TodoStore(log), expected = { ['date:' + date]: [] };
  const results = await Promise.allSettled([store.execute('a', 'c1', create('a'), null, expected),
    other.execute('b', 'c2', create('b'), null, expected)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(events.length, 1);
  await other.refresh();
  assert.equal(new TodoQuery(other).read().length, 1);
});

const inbox = todoId => ({ kind: 'create', input: { todoId, title: todoId, scheduledDate: null, projectId: null } });

test('Inbox captures take one admission read and honor competing order revisions', async () => {
  const { store, log, events, reads } = fixture();
  const expected = { 'unscheduled:null': [] };
  await store.execute('local', 'first', inbox('first'), null, expected);
  assert.equal(reads(), 1);
  await assert.rejects(store.execute('local', 'second', inbox('second'), null, expected), /order/i);
  await store.execute('local', 'first', inbox('first'), null, expected);
  assert.equal(events.length, 1);
  const other = new TodoStore(log);
  const guard = { 'unscheduled:null': store.unscheduledRevision(null) };
  const writes = await Promise.allSettled([
    store.execute('local', 'second', inbox('second'), null, guard),
    other.execute('peer', 'third', inbox('third'), null, guard),
  ]);
  assert.equal(writes.filter(w => w.status === 'fulfilled').length, 1);
  assert.equal(events.length, 2);
  await other.refresh();
  assert.equal(other.unscheduledOrder(null).length, 2);
});

test('an unscheduled assignment reads once and rechecks both lists when another writer moved the task', async () => {
  const { store, log, events, reads } = fixture();
  const assign = projectId => ({ kind: 'patch', todoId: 'task', patch: { projectId } });
  await store.execute('local', 'create', inbox('task'), null);
  const before = reads();
  await store.execute('local', 'assign', assign('books'), store.revision('task'));
  assert.equal(reads() - before, 1);
  assert.deepEqual(store.unscheduledOrder('books'), ['task']);
  const other = new TodoStore(log), waiting = new TodoStore(log);
  await other.refresh();
  await waiting.refresh();
  const stale = other.revision('task');
  await store.execute('local', 'move', assign('papers'), store.revision('task'));
  await assert.rejects(other.execute('peer', 'stale', assign(null), stale), /stale/i);
  assert.equal(events.length, 3);
  // This store has the old project cached, but the caller supplies the
  // current heads. Its first predicted lock set must be discarded.
  await waiting.execute('peer', 'return', assign(null), store.revision('task'), {
    'unscheduled:null': store.unscheduledRevision(null),
    'unscheduled:"papers"': store.unscheduledRevision('papers'),
  });
  await store.refresh();
  assert.deepEqual(store.unscheduledOrder(null), ['task']);
  for (const id of ['books', 'papers']) {
    assert.deepEqual(store.unscheduledOrder(id), []);
    assert.deepEqual(store.projectOrder(id), []);
  }
});
