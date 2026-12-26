import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diary, diaryVault, base, at } from './support/diary.mjs';

const { DiaryFocusJournal, renderFocusJournalEntry, setUiLanguage, previewDiary, journalRule }=diary;
const original='# Quick capture\n\n**08:00** A thought.\n';
const folder='Diary', path=folder+'/2026-12-26.md';
const settings={...base,diaryFolder:folder,flashnoteHeadings:['# Quick capture']};
const session=(id,subject)=>({ id, subject, status:'completed', source:{kind:'free'},
  startedAt:+at, endedAt:+at+150000, note:'First draft', effectiveFocusSeconds:120,
  breakSeconds:10,journal:{startLogged:true,endLogged:true},
  segments:[{kind:'focus',startedAt:+at,endedAt:+at+140000,actualSeconds:120,pauses:[{start:+at+70000,end:+at+90000}]},
    {kind:'short-break',startedAt:+at+140000,endedAt:+at+150000,actualSeconds:10,pauses:[]}],
  interruptions:[{start:+at+72000,end:+at+80000,reason:'disallowed'},{start:+at+81000,end:+at+84000,reason:'unknown'}],
});
async function approve(app,s,language) {
  const rule={...journalRule({}),includeNote:true,includeBreaks:true,includePauses:true,format:'detailed',interruptions:'each'};
  const entry=renderFocusJournalEntry(s,language,rule);
  const preview=await previewDiary(app,settings,'focus',at,{location:'custom',folder},entry);
  s.journal.request=preview.request;
}
test('Focus journal writes the selected UI language, exact duration, and only the approved content on the start day',async()=>{
  const {app,files,vault}=diaryVault({[path]:original});
  const journal=new DiaryFocusJournal(app,settings);
  const first=session('existing','Sketch the route');
  setUiLanguage('zh-CN');
  await assert.rejects(journal.project(first));
  await approve(app,first,'zh-CN');
  await journal.project(first);
  const chinese=files.get(path);
  assert.match(chinese,/Sketch the route · 专注 2 分钟/);
  assert.match(chinese,/暂停 9 秒/);
  assert.match(chinese,/休息 10 秒/);
  assert.match(chinese,/追踪状态未知 3 秒/);
  assert.match(chinese,/2026-12-27 00:/);
  assert.ok(!files.has('Diary/2026-12-27.md'));
  setUiLanguage('en');
  await journal.project(first);
  assert.equal(files.get(path),chinese);
  const second=session('english','Review the route');
  await approve(app,second,'en');
  await journal.project(second);
  const english=files.get(path).slice(chinese.trimEnd().length).trim();
  assert.match(english,/Review the route · Focus 2m/);
  assert.match(english,/Paused 9s/);
  assert.match(english,/Focus interrupted · Outside allowed sites 8s/);
  assert.match(english,/Tracking status unknown 3s/);
  assert.match(english,/Break 10s/);
  assert.match(english,/Reflection: First draft/);
  assert.doesNotMatch(english,/\p{Script=Han}/u);
  assert.equal(renderFocusJournalEntry({...first,journalMode:'off'}),'');
  const retry=session('retry','Retry the diary write');
  await approve(app,retry,'en');
  const process=vault.process;
  vault.process=async()=>{throw Error('Interrupted diary write')};
  await assert.rejects(journal.project(retry),/Interrupted diary write/);
  assert.doesNotMatch(files.get(path),/Retry the diary write/);
  vault.process=process;
  setUiLanguage('zh-CN');
  await journal.project(retry);
  assert.match(files.get(path),/Retry the diary write · Focus/);
  await journal.remove(retry);
  await journal.remove(second);
  assert.equal(files.get(path).trimEnd(),chinese.trimEnd()+'\n\n## Focus');
  files.set(path,files.get(path).replace('Sketch the route','Changed by me'));
  const edited=files.get(path);
  await journal.remove(first);
  assert.equal(files.get(path),edited);
});
test('An explicitly pending legacy projection is recovered byte for byte, once, even after switching settings',async()=>{
  const projected='**09:00** Focus · Old · 2 min';
  const after=original+'\n'+projected+'\n';
  const legacy=session('legacy','Old');
  legacy.journal={startLogged:true,endLogged:false};
  const index='.smart-workspace/focus/journal/legacy.json';
  const {app,files}=diaryVault({[path]:original,[index]:JSON.stringify({schemaVersion:1,end:{
    filePath:path,renderedLine:projected,writtenAt:legacy.startedAt,pending:{before:original,after}
  }})});
  const journal=new DiaryFocusJournal(app,{...settings,diaryFolder:'Other'});
  assert.equal(await journal.hasLegacyProjection('legacy'),true);
  await journal.project(legacy);await journal.project(legacy);
  assert.equal(files.get(path),after);
  assert.equal(files.has('Other/2026-12-26.md'),false);
  await journal.remove(legacy);
  assert.equal(files.get(path).trimEnd(),original.trimEnd());
});
test('A crash after writing but before the receipt cannot duplicate a newly created file',async()=>{
  const {app,files,vault}=diaryVault();
  const journal=new DiaryFocusJournal(app,settings);
  const one=session('once-only','One line only');
  await approve(app,one,'en');
  const write=vault.adapter.write;
  let lost=false;
  vault.adapter.write=async(p,raw)=>{
    if(p.endsWith('once-only.json')&&files.has(path)&&!lost){lost=true;throw Error('lost acknowledgement')}
    await write(p,raw);
  };
  await assert.rejects(journal.project(one),/lost acknowledgement/);
  await new DiaryFocusJournal(app,settings).project(one);
  assert.equal(files.get(path).split('One line only').length,2);
});

test('A missing write receipt stops the operation before the daily note is touched',async()=>{
  const {app,vault,files}=diaryVault({[path]:original});
  const journal=new DiaryFocusJournal(app,settings);
  const item=session('lost-receipt','Confirm saved request first');
  await approve(app,item,'en');
  const write=vault.adapter.write;
  vault.adapter.write=async (file,text)=>{
    if (!file.endsWith('/lost-receipt.json')) await write(file,text);
  };
  await assert.rejects(journal.project(item));
  assert.equal(files.get(path),original);
  vault.adapter.write=write;
  await journal.project(item);
  assert.equal(files.get(path).split(item.subject).length,2);
});

test('Cleanup preserves a user copy when the originally written paragraph has been changed',async()=>{
  const {app,files}=diaryVault({[path]:original});
  const journal=new DiaryFocusJournal(app,settings);
  const item=session('preserve-copy','Keep my own copy');
  await approve(app,item,'en');
  await journal.project(item);
  const entry=item.journal.request.entry;
  const edited=files.get(path).replace(item.subject,'My revised wording')+'\n## My own notes\n\n'+entry+'\n';
  files.set(path,edited);
  await journal.remove(item);
  assert.equal(files.get(path),edited);
});
