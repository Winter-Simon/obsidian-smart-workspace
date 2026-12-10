import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('Focus journal writes the current UI language and preserves previous projections', async () => {
  const bundle = await build({
    stdin: {
      contents: "export * from './src/focus/journal'; export * from './src/i18n/language';",
      resolveDir: process.cwd(),
    },
    external: ['obsidian'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
  });
  class TFile {
    constructor(path) { this.path = path; }
  }
  const runtime = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    id => id === 'obsidian' ? { TFile, normalizePath: path => path } : require(id),
    runtime, runtime.exports,
  );
  const { DiaryFocusJournal, renderFocusJournalEntry, setUiLanguage } = runtime.exports;
  const start = new Date(2026, 11, 10, 9).valueOf();
  const file = new TFile('Diary/2026-12-10.md');
  const original = '# Quick capture\n\n**08:00** A thought.\n';
  const files = new Map([[file.path, original]]);
  const adapter = {
    exists: async path => files.has(path),
    read: async path => files.get(path),
    mkdir: async path => files.set(path, ''),
    write: async (path, value) => files.set(path, value),
  };
  let interruptWrite = false;
  const app = { vault: {
    adapter,
    getAbstractFileByPath: path => path === file.path ? file : null,
    read: async entry => files.get(entry.path),
    process: async (entry, edit) => {
      if (interruptWrite) {
        interruptWrite = false;
        throw new Error('Interrupted diary write');
      }
      files.set(entry.path, edit(files.get(entry.path)));
    },
  }};
  const journal = new DiaryFocusJournal(app, { diaryFolder: 'Diary', flashnoteHeadings: ['# Quick capture'] });
  const on = second => start + second * 1000;
  const session = {
    id: 'existing', source: { kind: 'free' }, startedAt: start, endedAt: on(150), subject: 'Sketch the route',
    note: 'First draft', journalMode: 'detailed', effectiveFocusSeconds: 120,
    journal: { startLogged: true, endLogged: false },
    segments: [
      { kind: 'focus', startedAt: on(0), endedAt: on(140), pauses: [{ start: on(70), end: on(90) }] },
      { kind: 'break', startedAt: on(140), endedAt: on(150), pauses: [] },
    ],
    interruptions: [
      { start: on(72), end: on(80), reason: 'disallowed' },
      { start: on(81), end: on(84), reason: 'unknown' },
    ],
  };

  setUiLanguage('zh-CN');
  await journal.project(session);
  const chinese = files.get(file.path);
  assert.match(chinese, /专注 · Sketch the route/);
  assert.match(chinese, /累计有效专注 · 2 分钟 · 中断 11 秒/);
  setUiLanguage('en');
  await journal.project(session);
  assert.equal(files.get(file.path), chinese);

  const englishSession = { ...session, id: 'english', subject: 'Review the route' };
  await journal.project(englishSession);
  const english = files.get(file.path).slice(chinese.trimEnd().length).trim();
  assert.match(english, /Focus · Review the route · 1 min 10 s/);
  assert.match(english, /Paused · Review the route · 2 s/);
  assert.match(english, /Focus interrupted · Review the route · 8 s · Outside allowed sites/);
  assert.match(english, /Tracking status unknown · Review the route · 3 s/);
  assert.match(english, /Break · Review the route · 10 s/);
  assert.match(english, /Total active focus · 2 min · Interruptions 11 s/);
  assert.match(english, /Note · First draft/);
  assert.doesNotMatch(english, /\p{Script=Han}/u);
  assert.match(renderFocusJournalEntry({ ...session, journalMode: 'simple' }), /Interruptions 11 s/);
  assert.equal(renderFocusJournalEntry({ ...session, journalMode: 'off' }), '');
  assert.doesNotMatch(renderFocusJournalEntry({ ...session, journalMode: 'segmented' }), /Break|\p{Script=Han}/u);
  const budget = {
    ...session,
    source: { kind: 'todo', todoId: 'walk', estimatedMinutes: 2 },
    todoBudget: { todoId: 'walk', priorSeconds: 30, estimateSeconds: 120 },
  };
  assert.match(renderFocusJournalEntry(budget), /Task overtime · 30 s/);
  assert.match(renderFocusJournalEntry({ ...budget, journalMode: 'simple' }), /Task overtime 30 s/);

  const interrupted = { ...session, id: 'retry', subject: 'Retry the diary write' };
  interruptWrite = true;
  await assert.rejects(journal.project(interrupted), /Interrupted diary write/);
  assert.doesNotMatch(files.get(file.path), /Retry the diary write/);
  setUiLanguage('zh-CN');
  await journal.project(interrupted);
  assert.match(files.get(file.path), /Focus · Retry the diary write/);
  assert.doesNotMatch(files.get(file.path), /专注 · Retry the diary write/);
  await journal.remove(interrupted);
  await journal.remove(englishSession);
  assert.equal(files.get(file.path).trimEnd(), chinese.trimEnd());
});
