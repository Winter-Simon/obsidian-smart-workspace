import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';
const { FocusController, DEFAULT_FOCUS_PLAN }=await runtime(['focus/controller','focus/types']);
const start=Date.parse('2026-12-26T09:15:00');
const request={version:1,path:'日记/2026-12-26.md',heading:'## 专注',entry:'09:15 示例 · 专注 1 分 41 秒',date:'2026-12-26'};
const copy=structuredClone;
function fixture() {
  let now=start,active=null,count=0;
  const rows=new Map(), writes=[];
  const store={
    active:async()=>copy(active),saveActive:async x=>{active=copy(x)},history:async()=>copy([...rows.values()]),
    readSession:async s=>copy(rows.get(s.id)),archive:async s=>{rows.set(s.id,copy(s))},remove:async s=>rows.delete(s.id)
  };
  const journal={
    project:async s=>{
      const row=rows.get(s.id);
      assert.equal(row.status,'completed');
      assert.deepEqual(row.journal.request,request);
      writes.push(copy(row.journal.request));
      if(journal.fail)throw Error('diary offline');
      return {...s.journal,endLogged:true};
    }, remove:async()=>{}
  };
  const open=async(options)=>{const c=new FocusController(store,journal,()=>now,()=>('session-'+ ++count));await c.initialize(options);return c};
  const finish=async(c,seconds=101,save=true)=>{
    assert.ok(await c.start('示例',{kind:'free'},DEFAULT_FOCUS_PLAN,'segmented'));
    now+=seconds*1000;
    const result=await c.end(save);await c.drain();return result;
  };
  return {rows,writes,open,journal,finish,store};
}
test('Close, skip, reflection and restart never schedule an unrequested write',async()=>{
  const f=fixture(),c=await f.open();
  const ended=await f.finish(c);
  await c.appendReflection(ended.id,'我的心得');
  await c.appendCompletedOutcome(ended.id,'一','二');
  assert.match(f.rows.get(ended.id).note,/我的心得/);
  assert.equal(f.rows.get(ended.id).journal.request,undefined);
  assert.equal(f.rows.get(ended.id).journal.endLogged,true,'an old reader must not replay this session');
  const legacy={...ended,id:'legacy-unsafe',journal:{startLogged:true,endLogged:false}};
  f.rows.set(legacy.id,legacy);
  await (await f.open()).retryJournal();
  assert.equal(f.writes.length,0);
  assert.equal(f.rows.size,2);
});
test('Only a durable, eligible session can enqueue one immutable request, even on duplicate clicks',async()=>{
  const f=fixture(),c=await f.open();
  const short=await f.finish(c,59),discarded=await f.finish(c,90,false);
  for (const s of [short,discarded]) await assert.rejects(c.requestJournal(s,request));
  assert.equal(f.writes.length,0);
  const ended=await f.finish(c);
  await Promise.all([c.requestJournal(ended,request),c.requestJournal(ended,request)]);
  assert.deepEqual(f.writes,[request]);
  assert.equal(f.rows.get(ended.id).journal.written,true);
  assert.equal(f.rows.get(ended.id).journal.request,undefined);
  await c.appendReflection(ended.id,'only history');
  await f.open();
  assert.equal(f.writes.length,1);
});
test('A failed write keeps history and reflection, retries the original target after reopen and never substitutes a new one',async()=>{
  const f=fixture(),c=await f.open(),ended=await f.finish(c);
  await c.appendReflection(ended.id,'保留心得');
  f.journal.fail=true;
  await assert.rejects(c.requestJournal(ended,request),/offline/);
  assert.match(f.rows.get(ended.id).note,/保留心得/);
  assert.deepEqual(f.rows.get(ended.id).journal.request,request);
  assert.equal(f.rows.get(ended.id).journal.endLogged,true);
  f.journal.fail=false;
  const reopened=await f.open();
  await reopened.requestJournal(ended,{...request,path:'别处.md'});
  assert.deepEqual(f.writes,[request,request]);
  assert.equal(f.rows.get(ended.id).journal.written,true);
});
test('Startup may restore the timer before the vault index is ready without touching any diary file',async()=>{
  const f=fixture(),c=await f.open(),ended=await f.finish(c);
  f.journal.fail=true;
  await assert.rejects(c.requestJournal(ended,request),/offline/);
  f.journal.fail=false;
  const reopened=await f.open({deferJournal:true});
  assert.deepEqual(f.writes,[request]);
  assert.deepEqual(f.rows.get(ended.id).journal.request,request);
  await reopened.retryJournal();
  await reopened.retryJournal();
  assert.equal(f.rows.get(ended.id).journal.written,true);
  assert.deepEqual(f.writes,[request,request]);
});
test('A failed history archive or unconfirmed request prevents diary I/O',async()=>{
  const f=fixture(),c=await f.open();
  const ended=await f.finish(c);
  f.store.archive=async()=>{};
  await assert.rejects(c.requestJournal(ended,request));
  f.store.archive=async()=>{throw Error('history offline')};
  await assert.rejects(f.finish(c),/history offline/);
  assert.equal(f.writes.length,0);
});
