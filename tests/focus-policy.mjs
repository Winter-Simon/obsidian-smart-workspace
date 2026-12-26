import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const clock = await runtime(['focus/time-projection','i18n/language']);
test('Elapsed seconds stay visible across minute and hour boundaries',()=>{
  const seconds=[0,60,61,101,162,3600,3601,3661];
  clock.setUiLanguage('zh-CN');
  assert.deepEqual(seconds.map(v=>clock.formatFocusDuration(v)),['0 秒','1 分钟','1 分 1 秒','1 分 41 秒','2 分 42 秒','1 小时','1 小时 1 秒','1 小时 1 分 1 秒']);
  clock.setUiLanguage('en');
  assert.deepEqual(seconds.map(v=>clock.formatFocusDuration(v)),['0s','1m','1m 1s','1m 41s','2m 42s','1h','1h 1s','1h 1m 1s']);
});
const at=new Date(2026,11,26,9,15).getTime();
const session={id:'session-A',status:'completed',startedAt:at,endedAt:at+120000,subject:'准备周末读书会',note:'给自己看的心得',
  effectiveFocusSeconds:101,source:{kind:'todo',todoId:'todo-A'},pausedSeconds:19,
  segments:[{kind:'focus',startedAt:at,endedAt:at+120000,actualSeconds:101,pauses:[{start:at+60000,end:at+79000}]}],
  interruptions:[{start:at+62000,end:at+66000,reason:'disallowed'},{start:at+70000,end:at+76000,reason:'unknown'}]};
test('Interruption inclusion is independent of format, pauses, filtering and settlement',async()=>{
  const {renderFocusJournalEntry,journalRule,automaticJournal}=await runtime(['focus/journal','focus/journal-rule']);
  const defaults=journalRule({});
  assert.equal(defaults.when,'ask');
  assert.equal(journalRule({focusJournalMode:'off'}).when,'never');
  for(const format of ['simple','segmented','detailed']){
    const base={...defaults,format};
    const show=(extra)=>renderFocusJournalEntry(session,'zh-CN',{...base,...extra});
    assert.match(show({}),/1 分 41 秒/);
    assert.doesNotMatch(show({}),/中断|追踪|允许范围|心得|09:16|暂停|休息/);
    assert.equal(show({}).split('\n').length,1);
    assert.equal((show({interruptions:'total'}).match(/中断 10 秒/g)||[]).length,1);
    assert.doesNotMatch(show({interruptions:'total'}),/允许范围|追踪|09:16/);
    const details=show({interruptions:'each'});
    assert.match(details,/4 秒/);assert.match(details,/6 秒/);assert.match(details,/追踪/);
    assert.match(show({includeNote:true,includePauses:true}),/暂停 9 秒/);
    assert.match(show({includeNote:true}),/给自己看的心得/);
    assert.equal(journalRule({focusJournalMode:format}).format,format);
    assert.equal(journalRule({focusJournalMode:format}).when,format==='segmented'?'ask':'auto');
    const explicit=journalRule({focusJournalMode:format,flashnoteHeadings:['## 个人流水账']});
    assert.equal(explicit.heading,'## 个人流水账');
    assert.equal(explicit.interruptions,'omit');
  }
  const auto={...defaults,when:'auto'};
  assert.equal(automaticJournal(session,defaults),false);
  assert.equal(automaticJournal(session,auto),true);
  assert.equal(automaticJournal(session,{...auto,excludeInterrupted:true}),false);
  assert.equal(automaticJournal(session,{...auto,minSeconds:102}),false);
  assert.equal(automaticJournal(session,{...auto,sources:['free']}),false);
  assert.equal(automaticJournal({...session,status:'discarded'},auto),false);
  assert.equal(automaticJournal({...session,effectiveFocusSeconds:59},auto),false);
});
