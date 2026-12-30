import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { TodoStore, TodoQuery, TodoWorkspacePresenter, calendarTaskDate, TodoQueryIndex, newTodo } = await runtime([
  'todo/store',
  'todo/model',
  'todo/query-index',
  'data/calendar-review',
  'render/todo-workspace-presenter',
]);
const yearEnd = '2023-12-31',
  next = '2024-01-01',
  current = '2026-12-31';
const at = date => new Date(date + 'T12:00:00').toISOString();
const ids = rows => rows.map(t => t.todoId);

test('review date matches the full calendar including unscheduled completions, without touching unrelated details', () => {
  const rows = [
    { todoId: 'early', scheduledDate: current, completed: true, completedAt: at(next) },
    { todoId: 'late', scheduledDate: yearEnd, completed: true, completedAt: at(next) },
    { todoId: 'free', scheduledDate: null, completed: true, completedAt: at(next) },
    { todoId: 'open', scheduledDate: next },
    { todoId: 'unknown', scheduledDate: next, completed: true },
    { todoId: 'other', scheduledDate: next, completed: true, completedAt: at(current) },
  ].map(row => newTodo({ ...row, title: 'Same', description: 'long' }));
  const index = TodoQueryIndex.fromSnapshot(rows, new Map());
  const expected = index.read({}).filter(row => calendarTaskDate(row, 'review') === next);
  assert.deepEqual(ids(expected), ['late', 'open', 'early', 'free']);
  Object.defineProperty(rows.at(-1), 'description', {
    get() {
      assert.fail('read an unrelated detail');
    },
  });
  assert.deepEqual(index.read({ reviewDate: next }), expected);
  const reopened = { ...rows[1], completed: false, completedAt: null };
  const changed = index.withChange(rows[1], reopened, []);
  assert.deepEqual(ids(changed.read({ reviewDate: next })), ['open', 'early', 'free']);
  assert.deepEqual(ids(changed.read({ reviewDate: yearEnd })), ['late']);
  assert.deepEqual(ids(index.read({ reviewDate: next })), ids(expected));
  assert.deepEqual(
    ids(changed.withChange(reopened, { ...reopened, deleted: true }, []).read({ reviewDate: yearEnd })),
    []
  );
});

test('pending completion, undo and a move between dates preserve the same per-day projection as the full list', async () => {
  let nonce = 0;
  const lines = [];
  const store = new TodoStore({
    readAll: async () => lines.slice(),
    appendAndRead: async (_, raw) => {
      lines.push(raw);
      return lines.slice();
    },
  });
  const port = {
    query: new TodoQuery(store),
    subscribe: () => () => {},
    revision: id => store.revision(id),
    dateRevision: day => store.dateRevision(day),
    scheduleRevision: day => store.scheduleRevision(day),
    submit: ({ commandId, request, expectedHeads, expectedOrderHeads, expectedScheduleHeads }) =>
      store.execute('A', commandId, request, expectedHeads, expectedOrderHeads, expectedScheduleHeads),
  };
  const ui = new TodoWorkspacePresenter(port, {
    now: () => new Date(at(current)),
    id: () => 'local' + ++nonce,
    retryDelays: [],
  });
  const check = () => {
    const all = ui.tasks();
    for (const date of [current, yearEnd, next]) {
      assert.deepEqual(
        ui.tasks({ reviewDate: date }),
        all.filter(t => calendarTaskDate(t, 'review') === date)
      );
      assert.deepEqual(
        ui.tasks({ date }),
        all.filter(t => t.scheduledDate === date)
      );
    }
  };
  for (const [todoId, scheduledDate] of [
    ['a', yearEnd],
    ['b', next],
    ['c', current],
  ]) {
    await ui.send({ kind: 'create', input: { todoId, title: todoId, scheduledDate } });
  }
  for (const action of [
    () => ui.toggle('a', 'a'),
    () => ui.toggle('b', 'b'),
    () => ui.toggle('a', 'a'),
    () => ui.send({ kind: 'schedule', todoId: 'a', date: next }),
    () => ui.remove('b'),
    () => ui.undo(),
  ]) {
    const pending = action();
    check();
    await pending;
    check();
  }
  ui.dispose();
});
