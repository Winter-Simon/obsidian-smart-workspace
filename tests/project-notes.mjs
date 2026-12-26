import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtime } from './support/runtime.mjs';

class TFile {}
const sw=await runtime(['data/project-create','data/project-storage','dev/standalone-project-create','data/project-context-files',
  'data/daily-todo-fence','data/status','data/project-context-store','i18n/language'],
  {stringifyYaml: JSON.stringify, parseYaml: JSON.parse, normalizePath: path => path, TFile, Plugin: class {}, Modal: class {}, Component: class {}});
const draft={name:'厨房改造',folder:'',type:'未分类',nature:'普通项目',startDate:'',dueDate:'',description:'',
  coverKind:'preset',coverIcon:'folder-kanban',coverTone:'slate',coverPath:''};
const keys=raw=>JSON.parse(raw.split('\n')[1]);
test('A name-only project keeps a stable id, a readable type and one initial status',()=>{
  const raw=sw.projectCreateMarkdown(draft,'project-test');
  assert.deepEqual(keys(raw),{项目ID:'project-test',项目类型:'未分类',状态:'进行中'});
  assert.equal(raw.split('---')[2].trim(),'');
  const custom=sw.projectCreateMarkdown({...draft,type:' 实验 ',dueDate:'2027-01-15',description:'采购清单。\n\n[[材料]]',coverIcon:'beaker',parent:'选题'},'project-p');
  assert.deepEqual(keys(custom),{项目ID:'project-p',项目类型:'实验',状态:'进行中',计划日期:'2027-01-15',项目封面:{kind:'preset',icon:'beaker',tone:'slate'},项目联系:'[[选题]]'});
  assert.match(custom,/^# 项目正文\n\n采购清单。\n\n\[\[材料\]\]$/m);
  assert.deepEqual(keys(sw.projectCreateMarkdown({...draft,coverChosen:true},'project-p')).项目封面,{kind:'preset',icon:'folder-kanban',tone:'slate'});
  assert.deepEqual(keys(sw.projectCreateMarkdown({...draft,coverKind:'image',coverPath:'A/图.png'},'project-p')).项目封面,{kind:'image',path:'A/图.png'});
  assert.equal(sw.normalizeProjectStatus('进行中',true),'已完成');
  assert.equal(sw.normalizeProjectStatus('已完成',false),'已完成');
  assert.equal(sw.normalizeProjectStatus('进行中',undefined),'进行中');
});

test('Uncolored project icons follow the workspace without pinning a tone in Markdown',()=>{
  const auto={...draft,coverTone:undefined};
  assert.equal(keys(sw.projectCreateMarkdown(auto,'project-p')).项目封面,undefined);
  for (const [type,icon] of [['未分类','folder-kanban'],['研究','book-open'],['工作','briefcase-business'],
    ['健身','activity'],['写作','pen-tool']]) assert.deepEqual(sw.defaultProjectCover(type),{kind:'preset',icon});
  const chosen={...auto,coverIcon:'lucide-flag',coverChosen:true};
  assert.deepEqual(keys(sw.projectCreateMarkdown(chosen,'project-p')).项目封面,{kind:'preset',icon:'lucide-flag'});
  for(const tone of ['slate','green','amber']) assert.deepEqual(
    keys(sw.projectCreateMarkdown({...chosen,coverTone:tone},'project-p')).项目封面,{kind:'preset',icon:'lucide-flag',tone});
});

test('Only an explicit additional note uses the current language, avoids collisions and stays in the previewed directory',()=>{
  const main='Projects/P/P.md', used=new Set(['Projects/P/笔记.md','Projects/P/笔记 2.md','Projects/P/Note.md']);
  const exists=path=>used.has(path);
  sw.setUiLanguage('zh-CN');
  assert.equal(sw.suggestProjectNote(main,exists),'笔记 3');
  assert.equal(sw.additionalNotePath(main,'样片.md'),'Projects/P/样片.md');
  for(const invalid of ['','../x','xx/yy','A\\B','P','CON','x:','..','.md'])assert.throws(()=>sw.additionalNotePath(main,invalid));
  sw.setUiLanguage('en');
  assert.equal(sw.suggestProjectNote(main,exists),'Note 2');
  assert.equal(sw.suggestProjectNote('P/Note.md',()=>false),'Note 2');
  sw.setUiLanguage('zh-CN');
});
async function fixture(t) {
  const base=await mkdtemp(join(tmpdir(),'sw-project-files-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const adapter={getBasePath:()=>base,list:async path=>({files:await readdir(join(base,path)),folders:[]})};
  const files=new Map(),folders=new Map();
  const vault={adapter,getAbstractFileByPath:path=>files.get(path)??folders.get(path),getMarkdownFiles:()=>[...files.values()],
    async createFolder(path){await mkdir(join(base,path));const folder={path,children:[]};folders.set(path,folder);return folder;},
    async create(path,raw){
      await writeFile(join(base,path),raw,{flag:'wx'});
      const file=Object.assign(new TFile(),{path,basename:path.split('/').pop().replace(/\.md$/,'')});files.set(path,file);return file;
    },
    read:f=>readFile(join(base,f.path),'utf8')};
  sw.enableLegacyDailyTodoFence(adapter);
  return {app:{vault,metadataCache:{getFileCache:()=>({})}},base};
}
test('Standalone creation publishes a single verified primary note and refuses duplicate publication',async t=>{
  const {app,base}=await fixture(t);
  const results=await Promise.allSettled([1,2].map(()=>sw.createStandaloneProject(app,'Projects',draft)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const file=results.find(r=>r.status==='fulfilled').value;
  assert.equal(file.path,'Projects/厨房改造/厨房改造.md');
  const raw=await app.vault.read(file);
  assert.match(keys(raw).项目ID,/^project-/);
  assert.deepEqual(await readdir(join(base,'Projects/厨房改造')),['厨房改造.md']);
  await assert.rejects(sw.createStandaloneProject(app,'Projects',draft));
  assert.equal(await app.vault.read(file),raw);
  const store = new sw.ProjectContextStore(app);
  assert.equal(store.index.files(keys(raw).项目ID).length,0);
  const id=keys(raw).项目ID, path='Projects/厨房改造/笔记.md';
  await assert.rejects(store.associate(file,id));
  await assert.rejects(store.associate(file,id,undefined,'Projects/别处.md'));
  const add=await Promise.allSettled([1,2].map(()=>store.associate(file,id,undefined,path)));
  assert.equal(add.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(await readFile(join(base,path),'utf8'),sw.contextMarkdown(id));
  assert.equal(store.index.files(id).length,1);
  assert.equal(await app.vault.read(file),raw);
  store.dispose();
});
test('An interrupted creation never leaves an automatic extra note or overwrites a file after failed readback',async t=>{
  const {app,base}=await fixture(t);
  const create=app.vault.create;
  app.vault.create=async()=>{throw Error('write failed');};
  await assert.rejects(sw.createStandaloneProject(app,'Projects',draft),/write failed/);
  assert.deepEqual(await readdir(join(base,'Projects/厨房改造')),[]);
  app.vault.create=create;
  const other={...draft,name:'保留'};
  app.vault.read=async()=>'changed';
  await assert.rejects(sw.createStandaloneProject(app,'Projects',other));
  const path=join(base,'Projects/保留/保留.md');
  const original=await readFile(path,'utf8');
  await assert.rejects(sw.createStandaloneProject(app,'Projects',other));
  assert.equal(await readFile(path,'utf8'),original);
});

test('The same project dialog can retry in its own empty folder, never in an unrelated or changed folder',async t=>{
  const {app,base}=await fixture(t);
  const original=app.vault.create;
  const attempt={};
  app.vault.create=async()=>{throw Error('temporary failure')};
  await assert.rejects(sw.createStandaloneProject(app,'Projects',draft,attempt),/temporary failure/);
  app.vault.create=original;
  await assert.rejects(sw.createStandaloneProject(app,'Projects',draft,{}));
  const file=await sw.createStandaloneProject(app,'Projects',draft,attempt);
  const raw=await app.vault.read(file);
  await assert.rejects(sw.createStandaloneProject(app,'Projects',draft,attempt));
  assert.equal(await app.vault.read(file),raw);
  const other={...draft,name:'新目录'};
  app.vault.create=async()=>{throw Error('temporary failure')};
  await assert.rejects(sw.createStandaloneProject(app,'Projects',other,attempt));
  app.vault.create=original;
  await writeFile(join(base,'Projects/新目录/保留.txt'),'原文');
  await assert.rejects(sw.createStandaloneProject(app,'Projects',other,attempt));
  assert.deepEqual(await readdir(join(base,'Projects/新目录')),['保留.txt']);
});
test('A readback retry accepts only the exact main note written by this dialog',async t=>{
  const {app,base}=await fixture(t);
  const attempt={},read=app.vault.read;
  app.vault.read=async()=>{throw Error('read interrupted')};
  await assert.rejects(sw.createStandaloneProject(app,'Projects',draft,attempt),/read interrupted/);
  const path=join(base,'Projects/厨房改造/厨房改造.md'),raw=await readFile(path,'utf8');
  app.vault.read=read;
  await assert.rejects(sw.createStandaloneProject(app,'Projects',{...draft,description:'改动'},attempt));
  assert.equal((await sw.createStandaloneProject(app,'Projects',draft,attempt)).path,'Projects/厨房改造/厨房改造.md');
  assert.equal(await readFile(path,'utf8'),raw);
});
