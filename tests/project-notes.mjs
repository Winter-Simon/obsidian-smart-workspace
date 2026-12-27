import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtime } from './support/runtime.mjs';

class TFile {}
class TFolder {}
const sw=await runtime(['data/project-create','data/project-storage','dev/standalone-project-create','data/project-context-files',
  'data/project-lifecycle','data/project-title','data/project-non-todo',
  'data/daily-todo-fence','data/status','data/project-context-store','i18n/language'],
  {stringifyYaml: JSON.stringify, parseYaml: text => text.trim().startsWith('{') ? JSON.parse(text) :
    Object.fromEntries(text.trim().split(/\r?\n/).filter(Boolean).map(line => {
      const [key,value] = line.split(': ');
      return [key, value?.replace(/^"|"$/g, '')];
    })), normalizePath: path => path, TFile, TFolder, Plugin: class {}, Modal: class {}, Component: class {}});
const draft={name:'厨房改造',folder:'',type:'未分类',nature:'主项目',startDate:'',dueDate:'',description:'',
  coverKind:'preset',coverIcon:'folder-kanban',coverTone:'slate',coverPath:''};
const keys=raw=>JSON.parse(raw.split('\n')[1]);
test('A name-only project keeps a stable id, a readable type and one initial status',()=>{
  const raw=sw.projectCreateMarkdown(draft,'project-test');
  assert.deepEqual(keys(raw),{项目ID:'project-test',项目类型:'未分类',状态:'进行中'});
  assert.equal(raw.split('---')[2].trim(),'');
  const custom=sw.projectCreateMarkdown({...draft,type:' 实验 ',dueDate:'2027-01-15',description:'采购清单。\n\n[[材料]]',coverIcon:'beaker',parent:'选题'},'project-p');
  assert.deepEqual(keys(custom),{项目ID:'project-p',项目类型:'实验',状态:'进行中',计划日期:'2027-01-15',项目封面:{kind:'preset',icon:'beaker',tone:'slate'}});
  assert.equal(custom.split('---\n')[2],'\n采购清单。\n\n[[材料]]\n');
  assert.deepEqual(keys(sw.projectCreateMarkdown({...draft,coverChosen:true},'project-p')).项目封面,{kind:'preset',icon:'folder-kanban',tone:'slate'});
  assert.deepEqual(keys(sw.projectCreateMarkdown({...draft,coverKind:'image',coverPath:'A/图.png'},'project-p')).项目封面,{kind:'image',path:'A/图.png'});
  assert.equal(sw.normalizeProjectStatus('进行中',true),'已完成');
  assert.equal(sw.normalizeProjectStatus('已完成',false),'已完成');
  assert.equal(sw.normalizeProjectStatus('进行中',undefined),'进行中');
});

test('Creating or migrating an empty project does not insert a heading or placeholder',()=>{
  for (const description of ['', '  \n\t']) {
    const note=sw.projectCreateMarkdown({...draft,description},'project-empty');
    assert.equal(note.slice(note.lastIndexOf('---\n')+4),'');
    const migrated=sw.cleanProjectBody('---\n项目ID: project-empty\n---\n\n', 'project-empty');
    assert.equal(migrated.slice(migrated.lastIndexOf('---\n')+4),'');
  }
  const old='---\n项目ID: project-old\n---\n\n# 1 项目正文\n\n作者的原文\n';
  assert.ok(sw.cleanProjectBody(old,'project-old').endsWith('\n# 1 项目正文\n\n作者的原文\n'));
});

test('New project descriptions remain editable without a generated heading',async t=>{
  const {app}=await fixture(t);
  const description='采购清单。\n\n[[材料]]';
  const file=await sw.createStandaloneProject(app,'Projects',{...draft,description});
  const raw=await app.vault.read(file);
  const {start,end}=sw.primaryNoteRange(raw);
  assert.equal(raw.slice(start,end),description);
  assert.equal(raw.slice(raw.lastIndexOf('---\n')+4),'\n'+description+'\n');
  const snapshot=source=>sw.buildProjectMigrationSnapshot(source,file.path,{frontmatter:keys(raw),migrationDate:'2026-12-27'});
  assert.equal(snapshot(raw).sidecar.description,'采购清单。');
  assert.equal(snapshot(raw.replace(description,'# 项目日志\n历史记录。')).sidecar.description,'');
  const store=new sw.ProjectContextStore(app);
  t.after(()=>store.dispose());
  const edited=await store.savePrimaryBody(file,keys(raw).项目ID,{file,path:file.path,projectPath:file.path,raw,from:start,to:end},
    [{from:0,to:description.length,insert:'整理清单。'}],()=>true);
  assert.equal(edited,raw.replace(description,'整理清单。'));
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
    async createFolder(path){
      await mkdir(join(base,path));
      const folder=Object.assign(new TFolder(),{path,children:[]});
      folders.set(path,folder);
      folders.get(path.slice(0,path.lastIndexOf('/')))?.children.push(folder);
      return folder;
    },
    async create(path,raw){
      await writeFile(join(base,path),raw,{flag:'wx'});
      const file=Object.assign(new TFile(),{path,extension:'md',basename:path.split('/').pop().replace(/\.md$/,'')});
      files.set(path,file);
      folders.get(path.slice(0,path.lastIndexOf('/')))?.children.push(file);
      return file;
    },
    read:f=>readFile(join(base,f.path),'utf8'),
    async process(f,fn){const result=fn(await this.read(f));await writeFile(join(base,f.path),result);return result;}};
  sw.enableLegacyDailyTodoFence(adapter);
  adapter.exists=async path=>files.has(path)||folders.has(path);
  const fileManager={
    async processFrontMatter(file,change){
      await vault.process(file,raw=>{
        const fields=keys(raw);
        change(fields);
        return raw.replace(raw.split('\n')[1],()=>JSON.stringify(fields));
      });
    },
    async renameFile(file,target){
      await rename(join(base,file.path),join(base,target));
      files.delete(file.path);
      file.path=target;
      file.basename=target.split('/').pop().slice(0,-3);
      files.set(target,file);
    },
  };
  return {app:{vault,fileManager,metadataCache:{getFileCache:()=>({})}},base};
}
test('Editing a project updates its own stable identity in place and rolls back interrupted renames',async t=>{
  const {app}=await fixture(t), v=app.vault;
  const file=await sw.createStandaloneProject(app,'Projects',draft);
  const id=keys(await v.read(file)).项目ID, source=file.path;
  const opaque={项目性质:'子项目',项目从属:'[[旧项目]]',项目联系:['[[旧项目]]'],自定义:{保留:[1,2]}};
  await app.fileManager.processFrontMatter(file,fields=>Object.assign(fields,opaque));
  const original=await v.process(file,raw=>raw+'\n# 1 项目正文\n\n[[说明]]\n# 项目日志\n历史记录。\n');
  const project={file,id:source,stableId:id,name:file.basename,hasPersistentId:true,type:draft.type,status:'进行中',
    legacyReadOnly:{reason:'missing-sidecar',sourcePath:source},cover:sw.defaultProjectCover(draft.type)};
  const guard={root:'Projects',source,allowed:()=>true,plan:{version:2,members:[
    {kind:'todo',todoId:'one',includeInProgress:true,requiredForCompletion:false,weight:3}]}};
  const value={...draft,name:'厨房二期',type:'改造',coverChosen:true,coverIcon:'book-open',startDate:'2026-12-01'};
  const target=sw.projectEditPath(source,value.name);
  const save=()=>sw.editProjectDetails(app,project,value,target,'2026-12-27',guard);
  const other=await v.create('Projects/同名.md','保留');
  app.metadataCache.getFileCache=()=>({frontmatter:{项目类型:'研究',项目ID:'other'}});
  await assert.rejects(sw.editProjectDetails(app,project,{...value,name:'同名'},sw.projectEditPath(source,'同名'),'2026-12-27',guard));
  const move=app.fileManager.renameFile;
  app.fileManager.renameFile=()=>{throw Error('locked');};
  await assert.rejects(save,/locked/);
  assert.equal(await v.read(file),original);
  app.fileManager.renameFile=move;
  await save();
  assert.equal(file.path,'Projects/厨房改造/厨房二期.md');
  assert.equal(v.getAbstractFileByPath(source),undefined);
  const saved=await v.read(file);
  assert.deepEqual(keys(saved),{...keys(original),项目类型:'改造',起始日期:value.startDate,
    项目封面:{kind:'preset',icon:'book-open',tone:'slate'},项目评价一期:guard.plan});
  assert.equal(saved.split('---')[2],original.split('---')[2]);
  assert.equal(await v.read(other),'保留');
  await assert.rejects(save);
});
test('Primary note writes protect numbered headings, history, unrelated metadata and concurrent changes',async t=>{
  const {app}=await fixture(t), v=app.vault;
  const file=await sw.createStandaloneProject(app,'Projects',draft);
  const id=keys(await v.read(file)).项目ID;
  const raw=await v.process(file,text=>text+'\r\n# 1 项目正文\r\n\r\n正文\r\n\r\n# 2 项目日志\r\n历史记录\r\n');
  const {start,end}=sw.primaryNoteRange(raw);
  assert.equal(raw.slice(start,end),'正文');
  const store=new sw.ProjectContextStore(app);
  t.after(()=>store.dispose());
  const snapshot={file,path:file.path,projectPath:file.path,raw,from:start,to:end};
  const edit=patch=>store.savePrimaryBody(file,id,{...snapshot,...patch},[{from:0,to:2,insert:'新正文'}],()=>true);
  await assert.rejects(edit({from:0}));
  await assert.rejects(edit({to:raw.length}));
  assert.equal(await edit({}),raw.replace('正文\r\n\r\n#','新正文\r\n\r\n#'));
  await assert.rejects(edit({}));
  assert.equal(await v.read(file),raw.replace('正文\r\n\r\n#','新正文\r\n\r\n#'));
  const first=await v.read(file);
  const append=async(text,to,insert)=>store.savePrimaryBody(file,id,{...snapshot,raw:text,to},
    [{from:3,to:3,insert}],()=>true);
  const lines=await append(first,end+1,'\n\n');
  const updated=await append(lines,end+5,'！');
  assert.equal(updated,first.replace('新正文','新正文！\r\n\r\n'));
  await assert.rejects(store.savePrimaryBody(file,id,{...snapshot,raw:updated},[],()=>false));
});
test('Project lifecycle ignores historical links, nested paths and completion changes on peers',()=>{
  const project=(path,nature,target,score)=>({
    file:{path},id:path,stableId:path,name:path,nature,linkTargets:[target],overallProgress:score,
    dueDate:null,metricEvaluations:[],projectTodos:[],frontmatterCompleted:false,
  });
  const a=project('Main.md','主项目','Child',80);
  const b=project('Main/Child.md','子项目','Main',20);
  sw.applyProjectLifecycle([a,b],[],'2026-12-27');
  assert.equal(a.effectiveProgress,80);
  assert.equal(b.effectiveProgress,20);
  b.frontmatterCompleted=true;
  b.overallProgress=100;
  sw.applyProjectLifecycle([b,a],[],'2026-12-27');
  assert.equal(a.effectiveProgress,80);
  assert.equal(a.lifecycleState,'running');
  assert.equal(b.lifecycleState,'completed');
});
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
test('Malformed frontmatter cannot be covered by a second block of properties',()=>{
  for (const head of ['---\r\r\n','--- \n','\uFEFF---\n']) assert.throws(()=>sw.attachContextMarker(head+'alias: name\n---\nBody','id'));
});
test('Explicit note replacement retains both bodies, other properties and the original project',async t=>{
  const {app}=await fixture(t), v=app.vault;
  const primary=await sw.createStandaloneProject(app,'Projects',draft);
  const raw=await v.read(primary), id=keys(raw).项目ID;
  const store=new sw.ProjectContextStore(app);
  const old='---\r\n标签: 历史\r\n---\r\n\r\n旧内容\r\nsw-project-context: 正文\n';
  const next='---\n标题: 资料\n---\n\n新内容\r\n';
  const first=await v.create('old.md',old), second=await v.create('next.md',next);
  await store.associate(primary,id,first);
  await assert.rejects(store.associate(primary,id,second));
  await store.associate(primary,id,second,undefined,()=>true,first);
  assert.deepEqual(store.index.files(id),[second]);
  assert.equal(await v.read(first),old);
  assert.equal(await v.read(second),sw.attachContextMarker(next,id));
  await assert.rejects(store.associate(primary,id,first,undefined,()=>true,first));
  const extra=await store.associate(primary,id,undefined,'Projects/厨房改造/菜谱.md',()=>true,second);
  assert.deepEqual(store.index.files(id),[extra]);
  assert.equal(await v.read(second),next);
  assert.equal(await v.read(primary),raw);
  store.dispose();
});
test('A failed switch retains the previous link and rolls back only the exact new marker',async t=>{
  const {app}=await fixture(t), v=app.vault;
  const primary=await sw.createStandaloneProject(app,'Projects',draft);
  const raw=await v.read(primary), id=keys(raw).项目ID;
  const store=new sw.ProjectContextStore(app);
  const old=await store.associate(primary,id,undefined,'Projects/厨房改造/原稿.md');
  const next=await v.create('next.md','原文\n');
  const process=v.process.bind(v);
  v.process=async(f,fn)=>{if(f===old)throw Error('locked');return process(f,fn);};
  const replace=()=>store.associate(primary,id,next,undefined,()=>true,old);
  await assert.rejects(replace,/locked/);
  assert.deepEqual(store.index.files(id),[old]);
  assert.equal(await v.read(next),'原文\n');
  assert.equal(await v.read(old),sw.contextMarkdown(id));
  await process(old,()=>sw.contextMarkdown('other'));
  await assert.rejects(replace);
  assert.equal(await v.read(next),'原文\n');
  assert.equal(await v.read(old),sw.contextMarkdown('other'));
  assert.equal(await v.read(primary),raw);
  store.dispose();
});
test('A concurrent edit during replacement survives and the verified new marker is rolled back',async t=>{
  const {app}=await fixture(t), v=app.vault;
  const primary=await sw.createStandaloneProject(app,'Projects',draft);
  const main=await v.read(primary), id=keys(main).项目ID;
  const store=new sw.ProjectContextStore(app);
  const old=await store.associate(primary,id,undefined,'Projects/厨房改造/原稿.md');
  const next=await v.create('next.md','新笔记原文\n');
  const process=v.process.bind(v);
  let modified=false;
  v.process=async (file,fn)=>{
    const result=await process(file,fn);
    if(file===next && !modified){
      modified=true;
      store.index.update(next,id);
      await process(old,raw=>raw+'同步编辑\n');
    }
    return result;
  };
  await assert.rejects(store.associate(primary,id,next,undefined,()=>true,old));
  assert.equal(modified,true);
  assert.deepEqual(store.index.files(id),[old]);
  assert.equal(await v.read(next),'新笔记原文\n');
  assert.equal(await v.read(old),sw.contextMarkdown(id)+'同步编辑\n');
  assert.equal(await v.read(primary),main);
  store.dispose();
});
test('Rollback cannot replace newer content in the destination with its pre-link snapshot',async t=>{
  const {app}=await fixture(t), v=app.vault;
  const primary=await sw.createStandaloneProject(app,'Projects',draft);
  const id=keys(await v.read(primary)).项目ID;
  const store=new sw.ProjectContextStore(app);
  const old=await store.associate(primary,id,undefined,'Projects/厨房改造/原稿.md');
  const next=await v.create('next.md','原文\n');
  const process=v.process.bind(v);
  v.process=async (file,fn)=>{
    if(file===old){
      await process(next,raw=>raw+'另一个编辑器的改动\n');
      throw Error('locked');
    }
    return process(file,fn);
  };
  await assert.rejects(store.associate(primary,id,next,undefined,()=>true,old));
  assert.equal(await v.read(old),sw.contextMarkdown(id));
  assert.equal(await v.read(next),sw.attachContextMarker('原文\n',id)+'另一个编辑器的改动\n');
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
