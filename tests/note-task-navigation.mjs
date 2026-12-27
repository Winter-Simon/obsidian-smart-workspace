import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { revealNoteTask } = await runtime(['notes/task-navigation']);
const task = { todoId: 'linked', projectId: 'project', scheduledDate: '2027-12-29', deleted: false };
const open = async (todo, available = true) => {
  const visits = [];
  await revealNoteTask(todo, {
    async project(project, id) {
      visits.push(['project', project, id]);
      await Promise.resolve();
      return available;
    },
    async calendar(date, id) { visits.push(['calendar', date, id]); },
    inbox(id) { visits.push(['inbox', id]); },
  });
  return visits;
};
test('Note links open the exact project task before considering its date', async () => {
  for (const scheduledDate of [task.scheduledDate, null]) {
    assert.deepEqual(await open({ ...task, scheduledDate }), [['project', 'project', 'linked']]);
  }
});
test('A dated task opens its scheduled day even when its project cannot show the row', async () => {
  assert.deepEqual(await open(task, false),
    [['project', 'project', 'linked'], ['calendar', task.scheduledDate, 'linked']]);
  for (const scheduledDate of ['2025-12-29', '2028-02-29']) {
    assert.deepEqual(await open({ ...task, projectId: null, scheduledDate }), [['calendar', scheduledDate, 'linked']]);
  }
});
test('Unscheduled tasks without a visible project go to the task list', async () => {
  const undated = { ...task, scheduledDate: null };
  assert.deepEqual(await open(undated, false), [['project', 'project', 'linked'], ['inbox', 'linked']]);
  assert.deepEqual(await open({ ...undated, projectId: null }), [['inbox', 'linked']]);
});
test('Missing and deleted note targets leave the current route alone', async () => {
  assert.deepEqual(await open(null), []);
  assert.deepEqual(await open({ ...task, deleted: true }), []);
});
