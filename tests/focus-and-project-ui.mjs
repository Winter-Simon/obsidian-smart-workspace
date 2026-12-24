import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: [
      'focus/desktop-orb-details', 'focus/screen-resume', 'focus/time', 'focus/todo-time-budget',
      'focus/presentation', 'i18n/language', 'render/project-todo-timeline',
    ].map(name => `export * from './src/${name}';`).join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const ui = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

test('Recovery freezes the dial at the heartbeat and the popup follows the selected language', () => {
  const active = {
    recoveryRequired: true, lastHeartbeatAt: 62000,
    phase: { kind: 'focus', startedAt: 1000, pauses: [], pausedAt: null, plannedSeconds: 1500 },
    session: { plan: { mode: 'pomodoro' }, effectiveFocusSeconds: 0 },
  };
  assert.equal(ui.focusTimerDigits(active, 800000), '23:59');
  ui.setUiLanguage('en');
  assert.equal(ui.focusClock(active, 800000), 'Recovery required');
  assert.match(ui.focusOrbDetailHtml(), /Paused/);
  assert.doesNotMatch(ui.focusOrbDetailHtml() + ui.screenResumeHtml(false), /\p{Script=Han}/u);
  const budget = ui.todoTimeBudgetView({
    source: { kind: 'todo', todoId: 'a', estimatedMinutes: 10 },
    todoBudget: { todoId: 'a', estimateSeconds: 600, priorSeconds: 0 },
  }, 65);
  assert.equal(budget.text, '8:55 left');
  assert.equal(budget.compact, '8:55');
  ui.setUiLanguage('zh-CN');
  assert.match(ui.focusOrbDetailHtml(), /已暂停/);
  assert.match(ui.screenResumeHtml(true), /保持暂停/);
});

test('Only an explicit resume decision restarts the timer, including when the prompt is closed', async () => {
  for (const choice of [true, false, 'close']) {
    class Window extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler() {},
        executeJavaScript: () => choice === 'close' ? new Promise(() => {}) : Promise.resolve(choice),
      });
      loadURL() {}
      show() { if (choice === 'close') queueMicrotask(() => this.destroy()); }
      isDestroyed() { return this.closed; }
      destroy() { this.closed = true; this.emit('closed'); }
    }
    const screen = {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 900 } }),
    };
    const prompt = new ui.ScreenResumePrompt();
    assert.equal(await prompt.ask({ screen, BrowserWindow: Window }, false), choice === true);
  }
});

test('Project drag order survives grouping ordinary and recurring tasks on the same future date', () => {
  const today = '2026-12-24', nextDate = '2026-12-28';
  const preview = { todoId: 'repeat', scheduledDate: null, completed: false };
  const normal = { todoId: 'normal', scheduledDate: nextDate, completed: false };
  const other = { todoId: 'later', scheduledDate: '2026-12-29', completed: false };
  const read = list => ui.projectTodoRows(list, today, id => id === 'repeat' ? { seriesId: 's', nextDate } : null);
  const rows = read([other, preview, normal]);
  assert.deepEqual(rows.map(row => row.todo.todoId), ['repeat', 'normal', 'later']);
  assert.equal(rows[0].previewSeriesId, 's');
  assert.equal(rows[0].waiting, true);
  assert.equal(preview.scheduledDate, null);
  assert.deepEqual(read([other, normal, preview]).map(row => row.todo.todoId), ['normal', 'repeat', 'later']);
});

test('a project preview may edit only the unmaterialized original, never the previous execution', () => {
  const source = {todoId:'source',title:'Read',projectId:'p',scheduledDate:null,completed:false};
  const info = () => ({ seriesId: 'repeat', nextDate: '2026-12-26' });
  const first = () => source.todoId;
  const rows = ui.projectTodoRows([source], '2026-12-25', info, first);
  assert.equal(rows[0].preview, true);
  assert.equal(rows[0].historyPreview, false);
  const done = { ...source, completed: true, completedAt: '2026-12-25T00:00:00Z',
    occurrence: { seriesId: 'repeat', originScheduledDate: '2026-12-25', definitionRevision: 'a'.repeat(64),
      carryover: false, skippedAt: null } };
  const [preview] = ui.projectTodoRows([done], '2026-12-25', info, first);
  assert.equal(preview.historyPreview, true);
  assert.equal(preview.previewSeriesId, 'repeat');
  assert.equal(ui.projectTodoRows([source], '2026-12-25', info, () => 'other')[0].historyPreview, true);
  assert.equal(ui.projectTodoRows([source], '2026-12-25', () => null)[0].historyPreview, undefined);
});
