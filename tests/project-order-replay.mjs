import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { desktopAPI, desktopVault, provisionLoose, scratchVault } from './support/desktop-vault.mjs';

const api = await desktopAPI();
const projectId = 'P';
// Generated with TodoStore at efab8be. Freeze the actual v4 effects and checksums.
const old = (await readFile(new URL('./support/project-order-212.jsonl', import.meta.url), 'utf8')).trim().split(/\r?\n/);

for (const layout of ['loose', 'journal-v1']) {
  test(layout + ' · prior v4 bytes survive cold recovery, continued writes and reopen', { skip: process.platform !== 'win32' }, async t => {
    const v = await desktopVault(await scratchVault(t));
    if (layout === 'loose') await provisionLoose(api, v);
    const original = (await v.open(api)).runtime;
    // Use the physical writer directly to model an older version's durable log.
    for (const raw of old) await original.query.store.log.append(JSON.parse(raw).eventId,raw);
    await original.close();
    for (let i = 0; i < 2; i++) {
      const reopened = (await v.open(api)).runtime;
      try {
        assert.deepEqual(reopened.read({kind:'project',projectId}).map(t=>t.todoId),i ? ['B','A','C'] : ['B','A']);
        const log = await reopened.query.store.log.readAll();
        assert.ok(old.every(raw => log.includes(raw)));
        if (!i) await reopened.submit({commandId:'more',expectedHeads:null,request:{kind:'create',
          input:{todoId:'C',title:'More',scheduledDate:null,projectId}}});
      } finally { await reopened.close(); }
    }
  });
}
const storeFor = rows => new api.TodoStore({
  readAll: async () => rows.slice(), append: async (_id, raw) => rows.push(raw),
});
function editEnvelope(raw, fn) {
  const {sha256, ...body} = JSON.parse(raw);
  fn(body);
  return api.canonical({ ...body, sha256: createHash('sha256').update(api.canonical(body)).digest('hex') });
}

for (const layout of ['loose', 'journal-v1']) for (const drag of [false, true]) {
  test(layout + ' · assignment order survives refresh and two cold opens, drag=' + drag, { skip:process.platform !== 'win32' }, async t => {
    const v = await desktopVault(await scratchVault(t));
    if (layout === 'loose') await provisionLoose(api, v);
    const { runtime } = await v.open(api);
    const ids = ['b1','b2','join2','join1','drag'];
    const id = () => ids.shift();
    const presenter = new api.TodoWorkspacePresenter(runtime, { id, retryDelays:[] });
    const order = rt => rt.read({kind:'project',projectId}).map(todo=>todo.todoId);
    const expected = drag ? ['B','A'] : ['A','B'];
    try {
      for (const todoId of ['A','B']) await presenter.send({kind:'create', insertAtFront:true,
        input:{todoId,title:todoId,scheduledDate:'2026-12-29',projectId:null}});
      for (const todoId of ['A','B']) await presenter.send({kind:'patch',todoId,patch:{projectId}});
      assert.deepEqual(order(runtime),['A','B']);
      if (drag) {
        const port = runtime.projectPort();
        await new api.ProjectWorkspaceActions(port).reorder(id(),projectId,await port.readOrder(projectId),expected);
      }
      await runtime.refresh();
      assert.deepEqual(order(runtime),expected);
    } finally { presenter.dispose(); await runtime.close(); }
    for (let pass=0;pass<2;pass++) {
      const reopened = (await v.open(api)).runtime;
      try {
        assert.deepEqual(order(reopened),expected);
        assert.equal(reopened.status,'verified');
        assert.deepEqual(reopened.uncertainProjectOrders(),[]);
      } finally { await reopened.close(); }
    }
  });
}

test('v4 signed drag resolves independent joins without rewriting the old evidence', async () => {
  for (const rows of [old.slice(),old.toReversed(),[old[3],old[1],old[2],old[4],old[0]]]) {
    const before = [...rows];
    const s = storeFor(rows);
    await s.refresh();
    assert.deepEqual(s.projectOrder('P'),['B','A']);
    assert.deepEqual(rows,before);
    assert.deepEqual(s.uncertainProjectOrders(),[]);
    await s.execute('other','move',{kind:'patch',todoId:'B',patch:{projectId:'Q'}},s.revision('B'));
    const next = storeFor(rows.toReversed());
    await next.refresh();
    assert.deepEqual(next.projectOrder('P'),['A']);
    assert.deepEqual(next.projectOrder('Q'),['B']);
  }
});

test('unprovable legacy join order is flagged until an explicit decision arrives', async () => {
  const rows = old.slice(0,4);
  const s = storeFor(rows);
  await s.refresh();
  assert.deepEqual(s.uncertainProjectOrders(),['P']);
  assert.deepEqual(s.projectOrder('P').sort(),['A','B']);
  assert.deepEqual(rows,old.slice(0,4));
  rows.push(old[4]);
  await s.refresh();
  assert.deepEqual(s.projectOrder('P'),['B','A']);
  assert.deepEqual(s.uncertainProjectOrders(),[]);
});

test('old order recovery does not authorize fabricated membership, divergent effects or competing reorders', async () => {
  for (const fn of [
    b=>b.orders[0].before.push('X'),
    b=>b.orders[0].after.reverse(),
    b=>b.parents.pop(),
    b=>b.request.expectedRevision.pop(),
    b=>b.orders[0].before.fill('B'),
  ]) await assert.rejects(storeFor([...old.slice(0,4),editEnvelope(old[4],fn)]).refresh());
  const bad = old.slice();
  bad[2] = bad[2].replace('join2','join3');
  await assert.rejects(storeFor(bad).refresh(),/checksum/);
  const rows = [];
  const s = storeFor(rows);
  for (const todoId of ['A','B','C']) await s.execute('x',todoId,{kind:'create',
    input:{todoId,title:todoId,scheduledDate:null,projectId}},null);
  const branch = rows.slice();
  const other = storeFor(branch);
  await other.refresh();
  for (const [state,device,ids] of [[s,'y',['B','C','A']],[other,'z',['C','B','A']]])
    await state.execute(device,'drag',{kind:'project-reorder',projectId,ids,expectedRevision:state.projectRevision(projectId)},null);
  await assert.rejects(storeFor([...rows,branch.at(-1)]).refresh(),/conflict/i);
});

test('ordinary creates, exits, transfers and restores depend on the current project heads', async () => {
  const rows = [];
  const s = storeFor(rows);
  for (const [todoId,date] of [['A','2026-12-28'],['B','2026-12-29'],['C',null]]) {
    const parents=s.projectRevision('P');
    await s.execute('x','z'+(3-rows.length),{kind:'create',input:{todoId,title:todoId,scheduledDate:date,projectId}},null);
    assert.ok(parents.every(id=>JSON.parse(rows.at(-1)).parents.includes(id)));
  }
  const write = async (command,kind,todoId,extra={}) => {
    const heads=s.projectRevision('P');
    await s.execute('x',command,{kind,todoId,...extra},s.revision(todoId));
    const event=JSON.parse(rows.at(-1));
    assert.equal(event.version,13);
    assert.ok(heads.every(id=>event.parents.includes(id)));
  };
  await write('d','delete','B');
  await write('c','restore','B');
  await write('b','patch','A',{patch:{projectId:'Q'}});
  await write('a','patch','A',{patch:{projectId:'P'}});
  const fresh=storeFor(rows.toReversed());
  await fresh.refresh();
  assert.deepEqual(fresh.projectOrder('P'),['C','B','A']);
  assert.deepEqual(fresh.projectOrder('Q'),[]);
  assert.deepEqual(fresh.uncertainProjectOrders(),[]);
});

test('daily project occurrence, skip, and reversed log keep a single series slot', async () => {
  const rows = [];
  const s = storeFor(rows);
  const commands = new api.TodoCommandService(s,'origin');
  const query = new api.TodoQuery(s);
  const {TodoRecurrence} = await import('./support/runtime.mjs').then(m=>m.runtime(['todo/workspace-recurrence']));
  let day = '2026-12-28';
  const recurrence = new TodoRecurrence(query,commands,()=>day);
  await s.execute('origin','z',{kind:'create',input:{todoId:'task',title:'Daily',projectId,scheduledDate:day}},null);
  await recurrence.setRule('task',{kind:'daily'},[]);
  day = '2026-12-29';
  const [occurrence] = await recurrence.materializeToday();
  assert.deepEqual(s.projectOrder(projectId),['task',occurrence.todoId]);
  assert.deepEqual(await recurrence.materializeToday(),[]);
  await commands.skipOccurrence('skip',occurrence.todoId,day,s.revision(occurrence.todoId));
  assert.deepEqual(s.projectOrder(projectId),['task']);
  const fresh = storeFor(rows.toReversed());
  await fresh.refresh();
  assert.deepEqual(fresh.projectOrder(projectId),['task']);
  assert.deepEqual(await new TodoRecurrence(new api.TodoQuery(fresh),new api.TodoCommandService(fresh,'next'),()=>day).materializeToday(),[]);
});
