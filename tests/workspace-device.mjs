import {test} from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
import { pair } from './support/portable.mjs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
const api=await runtime(['data/flashnote-pending','todo/recurrence-clock']);

test('a suppressed background day is still eligible on first active foreground use',async t=>{
  let count=0;
  const clock=api.startTodoRecurrenceClock({
    async runToday(){ return ++count>1; },onError:error=>assert.fail(error),
    checkOnStart:false, schedule:()=>()=>{},
  });
  t.after(()=>clock.dispose());
  await clock.wake();
  await clock.wake();
  await clock.wake();
  assert.equal(count,2);
});

test('flashnote drafts stay in this plug-in profile, recover valid old JSON and ignore temporary files',
  {skip:process.platform!=='win32'},async t=>{
    const {a}=await pair(t);
    const folder=join(a.plugin,'local','device','pending');
    const legacy=join(a.plugin,'legacy');
    await fs.mkdir(legacy);
    const old={token:'a1',value:'old',target:'flashnote',createdAt:new Date().toISOString(),source:'modal'};
    await fs.writeFile(join(legacy,'a1.json'),JSON.stringify(old));
    await fs.writeFile(join(legacy,'a2.json.tmp'),JSON.stringify({...old,token:'a2'}));
    await fs.writeFile(join(legacy,'mismatch.json'),JSON.stringify({...old,token:'wrong'}));
    const store=new api.FlashnotePendingStore({fs,directory:folder,legacy});
    await store.persist('b1','local','modal');
    const reload=()=>new api.FlashnotePendingStore({fs,directory:folder,legacy});
    assert.deepEqual((await reload().list()).map(d=>d.token).sort(),['a1','b1']);
    assert.deepEqual(await fs.readdir(folder),['b1.json']);
    const read=reload();await read.list();
    await read.persist('a1','edited','recovery');
    assert.equal((await reload().list()).find(d=>d.token==='a1').value,'edited');
    await read.remove('a1');
    assert.deepEqual((await reload().list()).map(d=>d.token),['b1']);
    assert.equal(await fs.readFile(join(legacy,'a1.json'),'utf8'),JSON.stringify(old));
  });
