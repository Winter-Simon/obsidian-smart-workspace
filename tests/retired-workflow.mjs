import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { runtime } from './support/runtime.mjs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { obsidianExternals } from '../scripts/obsidian-externals.mjs';

class TFile {
  constructor(path) {
    this.path = path;
    this.basename = path.split('/').pop().replace(/\.md$/, '');
    this.stat = { ctime: 1 };
  }
}
const api = await runtime([
  'integrations/cyberboss-bridge', 'data/temporary-drafts', 'data/closeout-materials',
  'data/daily-sidecar', 'data/daily-sidecar-migration', 'settings/model',
], { TFile, normalizePath: path => path, Modal: class {}, Notice: class {} });

test('removed request types cannot create a document, while quick capture and to-dos remain available', async () => {
  const request = { version: 1, createdAt: '2026-10-09T12:00:00Z', requestId: 'aabbccdd',
    payload: { date: '2026-10-09', title: 'entry', text: 'entry' }, operation: 'thought.create' };
  assert.throws(() => api.validateBridgeRequest(request), /operation/);
  await assert.rejects(api.createBridgeExecutor({}, () => ({}))(request), /operation/);
  for (const operation of ['flashnote.create', 'todo.create']) {
    assert.equal(api.validateBridgeRequest({ ...request, operation }).operation, operation);
  }
});

test('closing the day reads and archives only its record draft and preserves other diary sections', async () => {
  const date = '2026-10-09';
  const record = new TFile(api.recordDraftPath(date));
  const other = new TFile('Daily/临时稿/' + date + ' 思论-旧稿.md');
  const original = new TFile('Daily/思论库/' + date + ' 思论-原件.md');
  const reads = [], moves = [];
  const app = { vault: {
    getMarkdownFiles: () => [record, other, original],
    getAbstractFileByPath: path => path === record.path ? record
      : path === api.TEMP_DRAFT_ARCHIVE_FOLDER ? {} : null,
    cachedRead: async file => { reads.push(file.path); return '完成今天的任务'; },
    rename: async file => { moves.push(file.path); },
  } };
  const drafts = await api.loadTemporaryDrafts(app, date);
  assert.deepEqual(reads, [record.path]);
  assert.equal(drafts.length, 1);
  const untouched = '# 4 思论\n\n## 原文\n保留全部段落\n<!-- sws-temp-merge:thought:OLD -->\n';
  const diary = '# 1 实录\n\n' + untouched;
  assert.equal(api.cleanupLegacyDailyMachineState(diary, true), diary);
  assert.equal(api.cleanupLegacyDailyMachineState(diary + '<!-- sws-temp-merge:record:REC -->\n', true), diary);
  const merged = api.mergeTemporaryDraftsIntoDiary(diary, drafts, ['# 1 实录']);
  assert.ok(merged.content.endsWith(untouched));
  assert.match(merged.content, /完成今天的任务/);
  await api.archiveTemporaryDrafts(app, merged.merged);
  assert.deepEqual(moves, [record.path]);
  assert.deepEqual(await api.loadTemporaryDrafts(app, '2026-10-10'), []);
  assert.deepEqual(reads, [record.path]);
});

test('a legacy diary does not contribute retired entries to closeout or new merge ledgers', () => {
  const groups = api.buildCloseoutMaterials('2026-10-09', '# 4 思论\n## 标题\n内容',
    { flashnotes: ['12:30 已完成'], thoughts: [{ title: '旧稿', content: ['内容'], subtitles: [] }] },
    { todos: [], projectActions: [] }, ['# 闪念'], ['# 4 思论']);
  assert.deepEqual(groups.map(group => group.kind), ['flashnote', 'todo', 'project', 'focus']);
  assert.equal(groups[0].items[0].title, '已完成');
  const fresh = api.createDailySidecar('2026-10-09', 'Daily/2026-10-09.md');
  assert.deepEqual(fresh.mergeLedger, { recordHashes: [] });
  const ledger = { recordHashes: ['r'], thoughtHashes: ['old'] };
  const legacy = api.normalizeDailySidecar({ ...fresh, mergeLedger: ledger });
  assert.deepEqual(legacy.mergeLedger, ledger);
  api.addMergeLedgerHashes(legacy, [{ kind: 'record', hash: 'r2' }]);
  assert.deepEqual(legacy.mergeLedger, { recordHashes: ['r', 'r2'], thoughtHashes: ['old'] });
});

test('no shipped screen, default, command, help or editor label exposes the retired workflow', async () => {
  assert.deepEqual(Object.keys(api.DEFAULT_SETTINGS).filter(key => /thought/i.test(key)), []);
  const hits = [];
  const files = (await readdir('src', { recursive: true })).filter(file => /\.(ts|css)$/.test(file)).map(file => 'src/' + file);
  for (const file of [...files, 'README.zh-CN.md', 'README.en.md']) {
    const text = await readFile(file, 'utf8');
    if (/思论|open-thought-desktop|thought\.create|globalThoughtShortcut|cm-thought-|sws-[\w-]*thought/i.test(text)) hits.push(file);
  }
  assert.deepEqual(hits, []);
});

async function projectEditor() {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: [
      "export { EditorState } from '@codemirror/state';",
      "export { syntaxTree, ensureSyntaxTree } from '@codemirror/language';",
      "export * from './src/render/project-markdown/live-markdown';",
      "export * from './src/render/project-markdown/blocks';",
      "export { setUiLanguage } from './src/i18n/language';",
    ].join('\n') },
    external: obsidianExternals, bundle: true, platform: 'node', format: 'cjs', write: false,
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return module.exports;
}

function parsed(editor, state) {
  // Test the completed parse independently of how many scheduling slices
  // the host gave this worker. The production editor stays incremental.
  const tree = editor.ensureSyntaxTree(state, state.doc.length, Number.POSITIVE_INFINITY);
  assert.equal(tree?.length, state.doc.length);
  return state.update({}).state;
}

test('project Markdown leaves the unparsed tail plain until code blocks are known', async () => {
  const editor = await projectEditor();
  const prefix = ('前文'.repeat(60) + '\n\n').repeat(40);
  const doc = prefix + '~~~\n- [x] [[代码]] ==示例==\n~~~\n\n- [ ] [[原文]]';
  const first = editor.EditorState.create({ doc, extensions: editor.projectMarkdownExtensions('line', false) });
  assert.ok(editor.syntaxTree(first).length < prefix.length);
  function tailWidgets(state) {
    const widgets = [];
    editor.projectSyntaxDecorations(state, 'line', false).between(prefix.length, doc.length, (from, _, value) => {
      if (value.spec.widget || value.spec.class === 'cm-project-note-highlight') widgets.push(from);
    });
    return widgets;
  }
  assert.deepEqual(tailWidgets(first), []);
  assert.deepEqual(tailWidgets(parsed(editor, first)), [doc.indexOf('[ ]'), doc.indexOf('[[原文]]')]);
});

test('project Markdown keeps lists, aliases and working checkboxes in both languages', async () => {
  const editor = await projectEditor();
  const doc = '# 标题\n\n- [ ] 阅读 [[项目原文|第三章]]\n- 第二项\n\n' + '\x60\x60\x60\n- [x] [[代码]]\n\x60\x60\x60';
  const blocks = editor.projectMarkdownBlocks(doc);
  assert.equal(blocks.length, 3);
  for (const block of blocks) assert.equal(doc.slice(block.from, block.to), block.source);
  const ownerDocument = { defaultView: { createEl: () => ({
    dataset: {}, attributes: {}, handlers: {},
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(name, callback) { this.handlers[name] = callback; },
  }) } };
  for (const [lang, label] of [['zh-CN', '切换项目笔记中的待办完成状态'], ['en', 'Toggle task in project note']]) {
    editor.setUiLanguage(lang);
    const view = {
      dom: { ownerDocument },
      state: parsed(editor, editor.EditorState.create({ doc, extensions: editor.projectMarkdownExtensions('line', false) })),
      dispatch(tr) { this.state = this.state.update(tr).state; },
    };
    const widgets = [];
    editor.projectSyntaxDecorations(view.state, 'line', false).between(0, doc.length, (_, __, value) => {
      if (value.spec.widget) widgets.push(value.spec.widget.toDOM(view));
    });
    const links = widgets.filter(el => el.dataset.target);
    assert.deepEqual(links.map(link => [link.dataset.target, link.textContent]), [['项目原文', '第三章']]);
    const boxes = widgets.filter(el => el.type === 'checkbox');
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].attributes['aria-label'], label);
    boxes[0].checked = true;
    boxes[0].handlers.change();
    assert.equal(view.state.doc.toString(), doc.replace('[ ]', '[x]'));
    boxes[0].checked = false;
    boxes[0].handlers.change();
    assert.equal(view.state.doc.toString(), doc);
  }
});
