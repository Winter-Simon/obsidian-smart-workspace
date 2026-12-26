import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diary,diaryVault,at,base,config } from './support/diary.mjs';
const host={location:'obsidian',folder:''};
const folder={location:'custom',folder:'手记'};
const root={location:'root',folder:''};
const prepare=(app,settings,choice,kind='focus')=>diary.previewDiary(app,settings,kind,at,choice,'原样保留');
test('An unresolved or ambiguous directory never falls back to the vault root',async()=>{
  const {app,files,writes}=diaryVault();
  for(const choice of [host,{...folder,folder:''},{...folder,folder:'../错'},{...folder,folder:'.obsidian'}])
    await assert.rejects(prepare(app,base,choice));
  files.set(config,JSON.stringify({folder:'',format:'YYYY-MM-DD'}));
  await assert.rejects(prepare(app,base,host));
  const explicit=await prepare(app,base,root);
  assert.equal(explicit.request.path,'2026-12-26.md');
  const custom=await prepare(app,{...base,flashnoteFilename:'随笔 {date}.md'},folder);
  assert.equal(custom.request.path,'手记/随笔 2026-12-26.md');
  assert.deepEqual(writes,[]);
});
test('Host date subdirectories, templates and a shared confirmed location keep distinct headings in either order',async()=>{
  for(const first of ['focus','flashnote']){
    const second=first==='focus'?'flashnote':'focus';
    const {app,files,writes}=diaryVault({[config]:JSON.stringify({folder:'日记',format:'YYYY/MM/YYYY-MM-DD [日记]',template:'模板/日记'}),'模板/日记.md':'# 序言\n\n保留原文\n'});
    const firstView=await prepare(app,base,host,first);
    assert.equal(firstView.request.path,'日记/2026/12/2026-12-26 日记.md');
    assert.equal(firstView.request.templatePath,'模板/日记.md');
    assert.equal(firstView.request.create,true);
    assert.equal(firstView.confirmed,false);
    assert.deepEqual(writes,[]);
    const firstWrite=await diary.prepareDiaryWrite(app,base,firstView.request);
    await diary.applyDiaryWrite(app,firstWrite);
    const saved={...base,...firstView.preferences};
    assert.equal(saved.diaryFolder,'日记');
    assert.equal((await prepare(app,saved,host,first)).confirmed,true);
    const other=await prepare(app,saved,host,second);
    assert.equal(other.confirmed,false);
    assert.equal(other.request.path,firstView.request.path);
    assert.notEqual(other.request.heading,firstView.request.heading);
    await diary.applyDiaryWrite(app,await diary.prepareDiaryWrite(app,saved,other.request));
    const content=files.get(firstView.request.path);
    assert.match(content,/# 序言\n\n保留原文/);
    assert.match(content,/## 专注\n\n原样保留/);
    assert.match(content,/# 闪念\n\n原样保留/);
    assert.equal(files.get('模板/日记.md'),'# 序言\n\n保留原文\n');
    files.set(config,JSON.stringify({folder:'改动后',format:'YYYY-MM-DD'}));
    const changed=await prepare(app,{...saved,...other.preferences},host,first);
    assert.equal(changed.confirmed,false);
  }
});
test('Duplicate headings require selecting the exact section, preserve CRLF, and fail closed on a concurrent edit',async()=>{
  const path='手记/2026-12-26.md';
  const before='# 闪念\r\n\r\n甲\r\n\r\n# 闪念\r\n\r\n乙\r\n';
  const {app,files,writes}=diaryVault({[path]:before});
  const choose=await prepare(app,base,folder,'flashnote');
  assert.equal(choose.request,undefined);
  assert.equal(choose.sections.length,2);
  const selected=await prepare(app,base,{...folder,section:choose.sections[1].line},'flashnote');
  const edit=await diary.prepareDiaryWrite(app,base,selected.request);
  assert.ok(edit.after.indexOf('乙')<edit.after.indexOf('原样保留'));
  assert.doesNotMatch(edit.after,/(?<!\r)\n/);
  files.set(path,before+'人工改动');
  await assert.rejects(diary.applyDiaryWrite(app,edit));
  await assert.rejects(diary.prepareDiaryWrite(app,base,selected.request));
  assert.deepEqual(writes,[]);
});
test('Changing a template after preview stops creation, and a fenced example is not a target',async()=>{
  const {app,files,writes}=diaryVault({'模板.md':'~~~md\n## 专注\n~~~\n'});
  const settings={...base,diaryTemplatePath:'模板.md'};
  const preview=await prepare(app,settings,folder);
  assert.equal(preview.sections.length,0);
  files.set('模板.md','# changed');
  await assert.rejects(diary.prepareDiaryWrite(app,settings,preview.request));
  assert.deepEqual(writes,[]);
});

test('Explicit legacy auto modes require preview approval, while the ambiguous default stays opt-in',async()=>{
  for (const mode of ['simple','segmented','detailed']) {
    const {app,writes}=diaryVault();
    let settings={...base,diaryLocation:'custom',diaryFolder:'日志',focusJournalMode:mode};
    const rule=diary.journalRule(settings);
    const prompt=new diary.DiaryPrompt(app,()=>settings,'focus',at,()=> '这一行',async prefs=>{settings={...settings,...prefs};});
    const first=await prompt.offer(rule.when==='auto');
    assert.equal(first.automatic,false);
    assert.equal(first.needsConfirmation,mode!=='segmented');
    const result=await prompt.preview({...first.choice,reflection:'',revision:1});
    assert.ok(result.token);
    assert.equal((await prompt.confirm(result.token,'')).path,'日志/2026-12-26.md');
    const again=await prompt.offer(rule.when==='auto');
    assert.equal(again.automatic,mode!=='segmented');
    assert.deepEqual(writes,[]);
  }
});

test('A card cannot restore a destination or rule that has been changed since its preview',async()=>{
  for (const change of [
    {diaryFolder:'新目录'}, {diaryLocation:'root'}, {flashnoteFilename:'新-{date}.md'},
    {focusJournalRule:{when:'never'}}, {focusJournalRule:{when:'ask',includeNote:true}},
    {diaryConfirmation:undefined},
  ]) {
    const {app,writes}=diaryVault();
    let settings={...base,diaryFolder:'原目录',diaryLocation:'custom',focusJournalRule:{when:'auto'}};
    const view=await prepare(app,settings,diary.diaryChoice(settings));
    settings={...settings,...view.preferences};
    let remembered=false;
    const prompt=new diary.DiaryPrompt(app,()=>settings,'focus',at,()=> '预览',async()=>{remembered=true;});
    const offer=await prompt.offer(true);
    assert.equal(offer.automatic,true);
    settings={...settings,...change};
    await assert.rejects(prompt.confirm(offer.initial.token,''));
    assert.equal(remembered,false);
    assert.deepEqual(writes,[]);
  }
});

test('A new day keeps approval for an unchanged template but editing the template at the same path revokes it',async()=>{
  const {app,files,writes}=diaryVault({'模板.md':'# 固定标题\n'});
  const settings={...base,diaryTemplatePath:'模板.md'};
  const preview=await prepare(app,settings,folder);
  const saved={...settings,...preview.preferences};
  const next=new Date(2026,11,27,10);
  const check=()=>diary.previewDiary(app,saved,'focus',next,folder,'另一天');
  assert.equal((await check()).confirmed,true);
  files.set('模板.md','# 新的模板内容\n');
  const changed=await check();
  assert.equal(changed.confirmed,false);
  assert.equal(changed.templatePath,'模板.md');
  assert.deepEqual(writes,[]);
});
