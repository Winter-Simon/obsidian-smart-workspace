import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import moment from 'moment';

const bundle = await build({
  stdin: { contents: ['notes/links', 'notes/index', 'todo/store', 'notes/diary-paths', 'notes/review-data', 'notes/task-choices']
    .map(path => "export * from './src/" + path + "'").join(';'), resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const links = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const capture = (doc, quote) => links.captureSelection('实验/记录.md', doc, doc.indexOf(quote), doc.indexOf(quote) + quote.length);

test('Clip targets favor the running task, the source note, references, recent tasks and today, including completed work', () => {
  const context = {
    path: '实验/记录.md', today: '2026-12-25', active: 'timer',
    related: new Set(['timer', 'ref', 'source']), recent: ['removed', 'source', 'recent'],
    projects: new Map([['physics', '低温输运']]),
  };
  const root = (todoId, extra = {}) => ({ todoId, title: '任务1', completed: false, compatibility: {},
    scheduledDate: null, projectId: null, description: '', deleted: false, ...extra });
  const sameDay = { scheduledDate: context.today };
  const rows = [
    root('idle'), root('tomorrow', { scheduledDate: '2026-12-26' }), root('today', sameDay),
    root('ref'), root('recent', sameDay), root('removed', { deleted: true }),
    root('source', { title: 'Compare curves', projectId: 'physics', completed: true,
      completedAt: new Date(2026, 11, 24, 17, 30).toISOString(),
      compatibility: { noteLinksV1: { source: { path: context.path, quote: 'sample', block: '' } } } }),
    root('timer', sameDay),
  ];
  const choices = links.clipChoices({ visitRoots: visit => rows.forEach(visit) }, context);
  const ids = items => items.map(i => i.id);
  assert.deepEqual(ids(choices), ['timer', 'source', 'ref', 'recent', 'today', 'idle', 'tomorrow']);
  assert.deepEqual(ids(links.searchClipChoices(choices, '  低温  CURVES  ')), ['source']);
  assert.deepEqual(ids(links.searchClipChoices(choices, 'cpr 输运')), ['source']);
  assert.equal(links.searchClipChoices(choices, '任务１').length, 6);
  assert.deepEqual(links.searchClipChoices(choices, '不存在'), []);
  assert.equal(choices[1].date, '2026-12-24');
  assert.equal(choices[1].time, '17:30');
});
test('Creating from a selection does not alter the source by default. A marker is an explicit, reversible edit.', () => {
  const doc = '# 一\n\n第一行\n第二行\n\n另起一句';
  const selected = capture(doc, '第一行');
  const plain = links.planSource(selected, false, 'sw-abc123');
  assert.equal(plain.insertion, null);
  assert.equal(plain.source.marker, false);
  assert.equal(plain.source.quote, '第一行');
  const marked = links.planSource(selected, true, 'sw-abc123');
  assert.deepEqual(marked.insertion, { at: doc.indexOf('\n\n另'), text: ' ^sw-abc123' });
  assert.equal(marked.source.generated, true);
  assert.equal(links.planSource(capture(doc + ' ^mine', '另起'), true, 'sw-new').source.block, 'mine');
  assert.equal(links.planSource(capture(doc + ' ^mine', '另起'), true, 'sw-new').insertion, null);
  assert.equal(links.planSource(capture(doc + ' ^mine', '另起'), true, 'sw-new').source.generated, false);
  assert.equal(links.planSource(capture(doc + ' ^mine', '另起'), false, 'sw-new').source.block, 'mine');
});
test('A source jump must not guess between duplicate passages', () => {
  const doc = '测试\n\n两次重合 ^found';
  const source = links.planSource(capture(doc, '两次重合'), false, '').source;
  const revised = '两次重合\n\n' + doc;
  const at = revised.lastIndexOf(source.quote);
  assert.deepEqual(links.locateSource(revised, source), { from: at, to: at + 4 });
  assert.equal(links.locateSource(revised.replace(' ^found', ''), source), null);
  assert.equal(links.locateSource('修改过的结论 ^found', source), null);
  assert.equal(links.locateSource('修改过的结论 ^found\n\n两次重合', source), null);
});
test('Clip uses an existing anchor then section then file and keeps description text intact', () => {
  const quoted = links.excerpt(capture('## 图三\n\n直线\n重合 ^abc', '直线\n重合'));
  assert.equal(quoted, '> 直线\n> 重合\n> [[实验/记录#^abc|记录]]');
  assert.equal(links.excerpt(capture('## 图三\n\n重合', '重合')), '> 重合\n> [[实验/记录#图三|记录]]');
  assert.equal(links.excerpt(capture('重合', '重合')), '> 重合\n> [[实验/记录|记录]]');
  assert.equal(links.appendExcerpt('记录  \n', quoted), '记录  \n\n' + quoted);
});

test('Verified changes update only linked notes. Recovery, copy and deletion preserve user-owned IDs.', async () => {
  const rows = [];
  const open = () => new links.TodoStore({ readAll: async () => [...rows], append: async (_, raw) => { rows.push(raw); } });
  const store = open(), writer = new links.TodoCommandService(store, 'device');
  const index = new links.NoteIndex(store), changes = [];
  index.subscribe(path => changes.push(path));
  const source = links.planSource(capture('记录', '记录'), true, 'sw-mine').source;
  const compatibility = links.withLinks({ unrelated: true }, { source, references: ['A.pdf', 'A.pdf'] });
  await writer.create('create', { todoId: 't1', title: 'task', compatibility });
  await writer.create('other', { todoId: 't2', title: 'other' });
  assert.deepEqual(changes, [source.path]);
  assert.equal(index.blocks(source.path).get('sw-mine')[0].completed, false);
  assert.equal(index.copy(source.path, '字 ^sw-mine\n字 ^sw-other\n字 ^user'), '字\n字 ^sw-other\n字 ^user');
  assert.equal(index.copy('别的.md', '字 ^sw-mine'), '字 ^sw-mine');
  await writer.patch('finish', 't1', { completed: true, completedAt: '2026-10-03T10:00:00.000Z' });
  assert.equal(index.blocks(source.path).get('sw-mine')[0].completed, true);
  assert.equal(changes.length, 2);
  const reopened = open();
  await reopened.refresh();
  const rebuilt = new links.NoteIndex(reopened);
  assert.equal(rebuilt.blocks(source.path).get('sw-mine')[0].completed, true);
  assert.deepEqual(links.noteLinks(reopened.lookup('t1')).references, ['A.pdf']);
  assert.deepEqual(links.withLinks(compatibility, { source: null, references: [] }), { unrelated: true });
  assert.deepEqual([...rebuilt.affected('A.pdf')], ['t1']);
  const stable = index.blocks(source.path).get(source.block);
  await writer.patch('text', 't1', { description: '[[资料/样品]]' });
  assert.equal(index.blocks(source.path).get(source.block), stable, 'description edits do not invalidate the marker');
  assert.deepEqual([...index.affected('资料', true)], ['t1']);
  await writer.remove('remove', 't1');
  assert.equal(index.blocks(source.path).size, 0);
  assert.equal(index.affected('A.pdf').size, 0);
  await writer.restore('restore', 't1', store.revision('t1'));
  assert.equal(index.blocks(source.path).get(source.block).length, 1);
  const copied = [];
  store.visitRoots(row => { copied.push(row.todoId); row.compatibility.noteLinksV1 = null; });
  assert.equal(copied.length, 2);
  assert.deepEqual(links.noteLinks(store.lookup('t1')).references, ['A.pdf']);
  rebuilt.dispose();
  index.dispose();
});

test('Daily notes and calendar agree on nested, localized, leap-day and legacy paths', () => {
  const paths = new links.DiaryPaths(moment, '日记', 'YYYY/MM/YYYY-MM-DD [日记]');
  const expected = '日记/2024/02/2024-02-29 日记.md';
  assert.equal(paths.path('2024-02-29'), expected);
  assert.equal(paths.date(expected), '2024-02-29');
  assert.equal(paths.date('日记/2024/03/2024-02-29 日记.md'), null);
  assert.equal(paths.date('日记/2023/02/2023-02-29 日记.md'), null);
  assert.equal(paths.date('非日记/2024/02/2024-02-29 日记.md'), null);
  assert.equal(paths.date('日记/2024-02-29.md'), '2024-02-29');
  assert.equal(paths.path('2024-02-29', p => p === '日记/2024-02-29.md'), '日记/2024-02-29.md');
  for (const format of ['[Daily]/YYYY/MM/DD', 'YYYY年M月D日 dddd', 'YYYYMMDD', 'YYYY/MMM/DD', 'DD-MM-YYYY', 'YYYY-DDD']) {
    const custom = new links.DiaryPaths(moment, '', format);
    assert.equal(custom.date(custom.path('2024-02-29')), '2024-02-29', format);
  }
  assert.throws(() => new links.DiaryPaths(moment, '', '[../]YYYY-MM-DD').path('2024-02-29'));
  assert.throws(() => new links.DiaryPaths(moment, '', 'YYYY-MM').path('2024-02-01'));
  assert.throws(() => paths.path('2024-02-31'));
});

test('Key events never reuse an ISO diary that the configured date format assigns to another day', () => {
  const paths = new links.DiaryPaths(moment, '日记', 'YYYY-DD-MM');
  const other = '日记/2026-03-04.md';
  const expected = '日记/2026-04-03.md';
  assert.equal(paths.date(other), '2026-04-03');
  assert.throws(() => paths.path('2026-03-04', p => p === other), /Ambiguous diary date/);
  assert.equal(paths.path('2026-03-04', () => true), expected);
  assert.equal(paths.path('2026-03-04', () => false), expected);
  assert.equal(paths.path('2026-03-18', p => p === '日记/2026-03-18.md'), '日记/2026-03-18.md');
  assert.equal(paths.path('2026-04-04', () => true), '日记/2026-04-04.md');
});
test('A file or directory rename leaves literal text, aliases and fragments intact', () => {
  assert.equal(links.renameWikiLinks('图三 [[实验/图三#^finding|图三]] ![[实验/数据.png]]', '实验', '结果'),
    '图三 [[结果/图三#^finding|图三]] ![[结果/数据.png]]');
  assert.equal(links.renameWikiLinks('[[图三]] [[实验/图三]] [[实验/图三a]]', '实验/图三.md', '实验/图四.md'),
    '[[图三]] [[实验/图四]] [[实验/图三a]]');
});

test('Wiki brackets stay literal inside escaped text, malformed targets and headings', () => {
  const text = '\\[[跳过]] [[断[开]] [[路径#段落|名字]] ![[图.png|200]]';
  const hits = links.descriptionLinks(text);
  assert.deepEqual(hits.map(hit => text.slice(hit.from, hit.to)), ['[[路径#段落|名字]]', '![[图.png|200]]']);
  assert.deepEqual(hits.map(hit => hit.label), ['名字', '图.png']);
  assert.doesNotMatch(links.excerpt(capture('# 数据[组]\n内容', '内容')), /#数据/);
  assert.ok(capture('参考 [[记录|简写]]', '参考').anchor);
  assert.equal(capture('| 参考 | 简写 |', '参考').anchor, null);
});

test('Vault drops and description links distinguish aliases, embeds, code spans and outside vaults', () => {
  assert.deepEqual(links.droppedPaths('obsidian://open?vault=fixture&file=%E9%95%BF%E7%AC%94%E8%AE%B0', 'fixture'), ['长笔记']);
  assert.deepEqual(links.droppedPaths('obsidian://open?vault=other&file=Test', 'fixture'), []);
  assert.deepEqual(links.droppedPaths('[[实验/记录#^id|别名]]\n![[附件/a.png]]', 'fixture'), ['实验/记录', '附件/a.png']);
  assert.deepEqual(links.descriptionLinks('`[[不应预览]]` [[实验/记录#^id|别名]] ![[附件/a.png]]').map(v => [v.link, v.label]),
    [['实验/记录#^id', '别名'], ['附件/a.png', 'a.png']]);
  assert.equal(links.renameWikiLinks('`[[记录]]` 和 [[记录]]', '记录.md', '结果.md'), '`[[记录]]` 和 [[结果]]');
});

test('Daily review uses live completion dates, current projects, deduplicated focus, pauses and local midnight', () => {
  const time = (d,h,m) => new Date(2026, 11, d, h, m).getTime();
  const session = { id:'s', startedAt:time(23,23,50), endedAt:time(24,0,20), status:'completed',
    source:{ kind:'todo', todoId:'t', projectId:'old' }, subject:'实验', note:'曲线可以重合',
    segments:[{ kind:'focus', startedAt:time(23,23,50), endedAt:time(24,0,20), pauses:[{start:time(23,23,55),end:time(24,0,5)}] }] };
  const history = { status:'ready', sessions:[session, session, { ...session, id:'active', status:'active' }] };
  let onChange;
  const row = { todoId:'t', title:'比对', completed:true, completedAt:new Date(time(24,0,21)).toISOString(),
    scheduledDate:'2026-12-23', projectId:'current', description:'无关', children:[{title:'child',completed:true}] };
  const store = {
    visitRoots(visit) { visit(row); visit({...row, todoId:'d', deleted:true}); },
    onVerifiedRoot(visit) { onChange=visit;return () => {onChange=undefined;}; },
  };
  const review = new links.ReviewIndex(store, () => {});
  const day='2026-12-24', previous='2026-12-23';
  const today = links.reviewDay(review.tasks(day), history, day);
  assert.equal(today.completed, 1);
  assert.equal(today.seconds, 900);
  assert.equal(today.groups[0].id, 'current');
  assert.equal(today.groups[0].tasks[0].title, '比对');
  assert.equal(today.groups.length,1);
  assert.equal(today.groups[0].focus.length,0);
  const combined=today.groups[0].tasks[0];
  assert.equal(combined.sessions[0].note,'曲线可以重合');
  assert.equal(combined.sessions[0].title,'实验');
  assert.equal(combined.seconds,900);
  assert.equal(today.groups[0].seconds,900);
  const yesterday = links.reviewDay(review.tasks(previous), history, previous);
  assert.equal(yesterday.completed,0);
  assert.equal(yesterday.seconds,300);
  assert.equal(yesterday.groups[0].focus[0].todoId,'t');
  assert.equal(yesterday.groups[0].focus[0].seconds,300);
  assert.equal(yesterday.seconds+today.seconds,1200);
  onChange({...row,projectId:'other'});
  assert.equal(review.tasks(day)[0].projectId,'other');
  assert.equal(links.reviewDay(review.tasks(day),history,day).groups[0].id,'other');
  onChange({...row,completed:false,completedAt:null});
  assert.deepEqual(review.tasks(day),[]);
  assert.equal(links.reviewDay(review.tasks(day), history, day).groups[0].focus.length,1);
  onChange({...row,deleted:true});
  assert.deepEqual(review.tasks(day),[]);
  assert.equal(links.reviewDay([], {status:'error'}, day).seconds, null);
  review.dispose();
  assert.equal(onChange,undefined);
});

test('A standalone quote ID round-trips with its two line breaks, without hiding a user-owned ID', () => {
  const original = '# 读数\n\n> 已核对。\n\n下一段 ^sw-unrelated';
  const plan = links.planSource(capture(original, '已核对'), true, 'sw-1234');
  const index = new links.NoteIndex({
    visitRoots(fn) { fn({ todoId:'a', title:'核对', description:'', compatibility:links.withLinks({}, {source:plan.source, references:[]}) }); },
    onVerifiedRoot() { return () => {}; },
  });
  const marked = original.slice(0, plan.insertion.at) + plan.insertion.text + original.slice(plan.insertion.at);
  assert.equal(capture(marked, '已核对').block, 'sw-1234');
  assert.equal(index.copy(plan.source.path, marked), original);
  assert.equal(index.copy(plan.source.path, marked.replaceAll('\n','\r\n')), original.replaceAll('\n','\r\n'));
  assert.equal(index.copy(plan.source.path, '保留 ^sw-unrelated'), '保留 ^sw-unrelated');
  index.dispose();
});
test('A safe anchor never edits properties, code, a table or a duplicate block', () => {
  for (const doc of ['---\nkey: 选中\n---','```text\n选中\n```','|选中|a|','选中 ^again\n\n第二段 ^again','$$\n选中\n$$','%%\n选中\n%%']) {
    const selected = capture(doc, '选中');
    assert.equal(selected.anchor, null, doc);
    assert.equal(links.planSource(selected, true, 'sw-any').insertion, null);
  }
});

test('The active editor guards composition, failed receipts and independent pending drafts during clipping', async () => {
  const tools = await build({
    stdin: { contents: "export * from './src/render/today-inspector-drafts'", resolveDir: process.cwd() },
    // The desktop implementation takes timers from its window.
    define: { window: 'globalThis' },
    bundle: true, write: false, platform: 'node', format: 'esm',
  });
  const { createInspectorDescriptionDraftSession } = await import('data:text/javascript;base64,' + Buffer.from(tools.outputFiles[0].contents).toString('base64'));
  const confirmed = new Map([['a','原描述'],['b','另一段']]), written = [];
  let failed = false, rejected = null;
  const port = {
    confirmed: id => confirmed.get(id), revision: () => ['initial'], failed: id => id === 'a' ? rejected : null,
    async write(id, value) {
      written.push(id);
      if (failed) { rejected = { commandId: 'bad', value }; throw Error('disk'); }
      confirmed.set(id, value);
      return {eventId:'saved'};
    },
    async retry(commandId) {
      assert.equal(commandId, rejected.commandId);
      confirmed.set('a', rejected.value);
      rejected = null;
      return {eventId:'retried'};
    },
  };
  const synthetic = () => Object.assign(new EventTarget(), { setAttribute() {} });
  const initial = createInspectorDescriptionDraftSession(port, [], 5000);
  const a = synthetic(), b = synthetic();
  initial.bind('a',a,synthetic(),synthetic());
  initial.bind('b',b,synthetic(),synthetic());
  const type = (node,text) => { node.value += text; node.dispatchEvent(new Event('input')); };
  type(b,'待存');
  a.dispatchEvent(new Event('compositionstart'));
  type(a,'中文');
  await assert.rejects(initial.flush('a'));
  assert.equal(written.length,0);
  a.dispatchEvent(new Event('compositionend'));
  await initial.flush('a');
  assert.deepEqual(written,['a']);
  assert.equal(confirmed.get('a'),'原描述中文');
  const dirty = [];
  initial.visitUnconfirmed((id,text)=>dirty.push([id,text]));
  assert.deepEqual(dirty,[['b','另一段待存']]);
  failed=true;
  type(a,'待重试');
  await assert.rejects(initial.flush('a'));
  assert.equal(a.value, '原描述中文待重试');
  const snapshot = initial.snapshot();
  initial.dispose();
  const next = createInspectorDescriptionDraftSession(port, snapshot, 5000);
  const c=synthetic(), retry=synthetic();
  next.bind('a',c,synthetic(),retry);
  assert.equal(c.value,'原描述中文待重试');
  failed=false;
  retry.dispatchEvent(new Event('click'));
  await next.flush('a');
  assert.equal(confirmed.get('a'), c.value);
  assert.equal(confirmed.get('b'),'另一段');
  await next.flush();
  assert.equal(confirmed.get('b'),'另一段待存');
  next.dispose();
});

test('Clips do not leak a block ID from the section title or assign an ambiguous block', () => {
  const text = '# 实验方案 ^sw-beef\n\n这是一段内容。';
  assert.equal(links.excerpt(capture(text, '这是一段内容。')), '> 这是一段内容。\n> [[实验/记录#实验方案|记录]]');
  assert.equal(capture('## 实验方案 ##\n\n这是一段内容。', '这是一段内容。').heading,'实验方案');
  assert.equal(capture('观测\n\n^my-reference\n\n后续','观测').block,'my-reference');
  assert.equal(capture('## 例\n\n选中\n\n另一个段落','选中\n\n另一个段落').anchor,null);
  for (const raw of ['选中\n---\n\n继续','选中 | B\n-- | --\nA | B','---\na: 选中\n---\n正文','```js\n选中\n```']) {
    assert.equal(capture(raw,'选中').anchor, null,raw);
  }
});
test('An existing ID on its own line is reused even if the selection includes that line', () => {
  for (const text of ['测量数据\n^readings', '测量数据\n\n^readings', '> 测量数据\n\n^readings']) {
    for (const quote of ['测量数据', text]) {
      const selected = capture(text, quote);
      const { source, insertion } = links.planSource(selected, true, 'sw-new');
      assert.equal(insertion, null, text);
      assert.equal(source.block, 'readings');
      assert.equal(source.generated, false);
      assert.equal(source.quote, quote === text ? text.split('\n')[0] : quote);
      assert.deepEqual(links.locateSource(text, source), { from: text.indexOf(quote), to: text.indexOf(quote) + source.quote.length });
    }
  }
});
test('Renaming a note does not rewrite a similarly named directory or inline examples', () => {
  const input = '[[样品]] [[样品/旧名]] `[[样品]]`\n~~~md\n[[样品]]\n~~~\n[[样品#数据|别名]]';
  assert.equal(links.renameWikiLinks(input, '样品.md','编号.md'),
    '[[编号]] [[样品/旧名]] `[[样品]]`\n~~~md\n[[样品]]\n~~~\n[[编号#数据|别名]]');
});

test('Daily review joins completed rows only by exact Todo ID after deduplication and keeps every independent session',()=>{
  const at=new Date(2026,11,26,9,15).getTime(),date='2026-12-26';
  const a={id:'a',title:'准备周末读书会',at:at+600000,projectId:'current'};
  const b={...a,id:'b'};
  const session=(id,seconds,todoId,kind='todo',start=at)=>({
    id,status:'completed',subject:'记录时的名称',note:'心得'+id,startedAt:start,endedAt:start+seconds*1000,
    source:{kind,todoId,projectId:'old',projectNameSnapshot:'旧项目'},
    segments:[{kind:'focus',startedAt:start,endedAt:start+seconds*1000,pauses:[]}]
  });
  const first=session('s1',101,'a'),second=session('s2',61,'a','todo',at+2*60000);
  const history={status:'ready',sessions:[first,second,first]};
  const joined=links.reviewDay([a,b],history,date);
  assert.equal(joined.seconds,162);
  assert.equal(joined.completed,2);
  assert.equal(joined.groups.length,1);
  const group=joined.groups[0];
  assert.deepEqual([group.id,group.name,group.seconds,group.focus.length],['current','',162,0]);
  assert.deepEqual(group.tasks.map(t=>[t.id,t.seconds,t.sessions.map(s=>s.seconds)]),[['a',162,[61,101]],['b',0,[]]]);
  assert.equal(group.tasks[0].sessions[0].title,'记录时的名称');
  assert.equal(group.tasks[0].sessions[0].note,'心得s2');
  assert.deepEqual(Object.keys(a),['id','title','at','projectId']);
  const loose=[session('unfinished',65,'c'),session('deleted',68,'gone'),session('missing',70,undefined),session('free',110,'a','free')];
  const mixed=links.reviewDay([a,b],{status:'ready',sessions:[first,...loose]},date);
  assert.equal(mixed.completed,2);
  assert.equal(mixed.seconds,414);
  const separate=mixed.groups.flatMap(g=>g.focus);
  assert.equal(separate.length,4);
  assert.equal(separate.find(s=>s.id==='free').todoId,undefined);
  assert.equal(separate.find(s=>s.id==='unfinished').todoId,'c');
  for(const status of ['error','loading']){
    const pending=links.reviewDay([a],{status},date);
    assert.equal(pending.seconds,null);
    assert.equal(pending.completed,1);
    assert.equal(pending.groups[0].tasks[0].sessions.length,0);
  }
});

test('Daily review keeps the focused controls across resizes and renders hidden changes on reveal', async () => {
  const { runtime } = await import('./support/runtime.mjs');
  const { registerReview } = await runtime(['notes/review-view'], { ItemView: class {} });
  let view, visible = true, renders = 0;
  const frames = [];
  registerReview({
    app: { workspace: { on() {} } }, addCommand() {}, registerEvent() {},
    registerView(_type, create) { view = create({}); },
  });
  view.contentEl = {
    isShown: () => visible,
    ownerDocument: { defaultView: { requestAnimationFrame(fn) { return frames.push(fn); } } },
  };
  view.date = '2026-12-26';
  view.renderDay = () => { renders++; };
  const flush = () => frames.splice(0).forEach(fn => fn());
  view.request();
  view.request();
  flush();
  assert.equal(renders, 1);
  view.onResize();
  flush();
  assert.equal(renders, 1);
  visible = false;
  view.request();
  flush();
  assert.equal(renders, 1);
  visible = true;
  view.onResize();
  flush();
  assert.equal(renders, 2);
});
