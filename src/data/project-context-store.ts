import { t } from '../i18n/messages';
import { isRendererRecord } from "../utils/desktop-runtime";
import { serializeOwnerWrite } from '../utils/serialized-write';
import { parseYaml, type App, TFile } from 'obsidian';
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { preserveLegacyProjectTaskContent } from './project-todo-fence';
import { markdownCacheFor } from './markdown-cache';
import { ProjectContextIndex } from './project-context-index';
import { CONTEXT_KEY, primaryNoteRange, checkTarget, contextExcerpt, additionalNotePath, contextMarkdown, createVerifiedNote, notePrefix, validateNotePath } from './project-context-files';

function parseFields(source: string): Record<string, unknown> {
  const value: unknown = parseYaml(source) ?? {};
  if (!isRendererRecord(value)) throw Error(t('projectNotes.invalidProperties'));
  return value;
}

export function attachContextMarker(raw:string,id:string):string {
  const marker = contextMarkdown(id).split('\n')[1];
  if (!/^---(?:\r?\n|$)/.test(raw)) {
    if (/^\uFEFF?---(?:\s|$)/.test(raw)) throw Error(t('projectNotes.incompleteProperties'));
    return contextMarkdown(id)+raw;
  }
  const header=/^---(\r?\n)([\s\S]*?)(?:^---\s*$)/m.exec(raw);
  if (!header) throw Error(t('projectNotes.incompleteProperties'));
  // Prepending a block key to a flow-style YAML mapping would invalidate it.
  if (/^\s*[{[]/.test(header[2])) throw Error(t('projectNotes.invalidPropertyBlock'));
  const fm = parseFields(header[2]);
  if (CONTEXT_KEY in fm || '项目类型' in fm || '项目ID' in fm)
    throw Error(t('projectNotes.alreadyLinked'));
  const at=3+header[1].length;
  return raw.slice(0,at)+marker+header[1]+raw.slice(at);
}

// Remove only a verified top-level scalar. Keep comments, unrelated properties,
// original line endings and every byte after the frontmatter delimiter.
function detachContextMarker(raw:string,id:string):string {
  const header=/^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(raw);
  if (!header || header.index) throw Error(t('projectNotes.linkChanged'));
  const fields=parseFields(header[1]);
  const line=/^(?:sw-project-context|"sw-project-context"|'sw-project-context')[ \t]*:[ \t]*(?:"[\w.-]+"|'[\w.-]+'|[\w.-]+)[ \t]*(#[^\r\n]*)?(\r?\n)/gm;
  const match=[...header[1].matchAll(line)];
  if (fields[CONTEXT_KEY]!==id || '项目类型' in fields || '项目ID' in fields || match.length!==1)
    throw Error(t('projectNotes.linkChanged'));
  const [marker,comment,eol]=match[0];
  const at=header[0].indexOf('\n')+1+match[0].index;
  return raw.slice(0,at)+(comment ? comment+eol : '')+raw.slice(at+marker.length);
}
export interface ContextSnapshot { file:TFile; path:string; projectPath:string; raw:string; from:number; to:number }
export interface ContextChange { from:number; to:number; insert:string }
function patchBlock(old:string,changes:readonly ContextChange[],fallback:string){
  // CM offsets count CRLF as one character. Copy every unchanged source span
  // verbatim, including mixed line endings. New breaks follow the edited line.
  const offsets=[0];
  for(let i=0;i<old.length;){i+=old.startsWith('\r\n',i)?2:1;offsets.push(i);}
  let pos=0,parts:string[]=[];
  for(const c of changes){
    if(!Number.isInteger(c.from)||!Number.isInteger(c.to)||c.from<pos||c.to<c.from||c.to>=offsets.length)
      throw Error(t('projectNotes.invalidSelection'));
    const from=offsets[c.from];
    const nl=old.indexOf('\n',from);
    const eol=nl<0?(old.match(/\r?\n/g)?.at(-1)??fallback):(old[nl-1]==='\r'?'\r\n':'\n');
    parts.push(old.slice(offsets[pos],from),c.insert.replace(/\r?\n/g,eol));
    pos=c.to;
  }
  return parts.join('')+old.slice(offsets[pos]);
}
type Listener=(id:string)=>void;
export class ProjectContextStore {
  readonly index=new ProjectContextIndex();
  private listeners=new Set<Listener>();
  private locks=new Set<string>();
  private pending=new Set<TFile>();
  private awaitingMetadata=new Set<TFile>();
  private previews=new WeakMap<TFile,Promise<string>>();
  private cleanups:(()=>void)[]=[];
  constructor(private app:App) {
    const {vault,metadataCache:cache}=app;
    const accept=(f:TFile,fm:Record<string,unknown>|undefined)=>{
      this.awaitingMetadata.delete(f);
      const wasWaiting=this.pending.delete(f);
      const changed=this.index.update(f,fm?.[CONTEXT_KEY]);
      changed.forEach(id=>this.notify(id));
      if(wasWaiting && !this.pending.size)this.notify('');
    };
    for(const f of vault.getMarkdownFiles?.() ?? []) {
      const data=cache?.getFileCache?.(f);
      if(data) accept(f,data.frontmatter); else this.pending.add(f);
    }
    if(cache?.on) {
      const ref=cache.on('changed',(file,_raw,data)=>{
        if(vault.getAbstractFileByPath(file.path)===file)accept(file,data.frontmatter);
      });
      this.cleanups.push(()=>cache.offref(ref));
    }
    if(vault.on) {
      const invalidate=(f:TFile)=>{
        this.previews.delete(f);
        const fields = cache?.getFileCache(f)?.frontmatter;
        const primary: unknown = fields?.['项目类型'] ? fields['项目ID'] ?? fields.id : undefined;
        const id = this.index.owner(f) ?? (typeof primary === 'string' ? primary : undefined);
        if(id)this.notify(id);
      };
      const refs=[
        vault.on('modify',f=>{
          // Until metadata has caught up, an ordinary file could have gained a
          // duplicate marker. Don't admit a body write against that stale index.
          if (!(f instanceof TFile)) return;
          if(f.extension==='md')this.awaitingMetadata.add(f);
          invalidate(f);
        }),
        vault.on('rename',f=>{
          if (!(f instanceof TFile)) {
            // A folder rename can change every descendant's Markdown source path.
            for(const note of this.index.markedFiles()) if(note.path.startsWith(f.path+'/'))invalidate(note);
            return;
          }
          if(f.extension.toLowerCase() !== 'md') accept(f,undefined);
          else invalidate(f);
        }),
        vault.on('create',f=>{
          if(!(f instanceof TFile) || f.extension!=='md')return;
          const data=cache.getFileCache(f);
          if(data)accept(f,data.frontmatter);else this.pending.add(f);
        }),
        vault.on('delete',f=>{ if (f instanceof TFile) accept(f,undefined); })
      ];
      this.cleanups.push(()=>refs.forEach(ref=>vault.offref(ref)));
    }
  }
  get ready(){return !this.pending.size;}
  listen(fn:Listener){this.listeners.add(fn);return ()=>{this.listeners.delete(fn);};}
  private notify(id:string){this.listeners.forEach(fn=>fn(id));}
  dispose(){this.closing=true;if(this.operations)return;this.cleanups.forEach(fn=>fn());this.listeners.clear();}
  preview(file:TFile){
    let p=this.previews.get(file);
    if(!p){p=notePrefix(this.app,file).then(contextExcerpt);this.previews.set(file,p);p.catch(()=>{if(this.previews.get(file)===p)this.previews.delete(file);});}
    return p;
  }
  bodyWritable() { return this.ready && legacyDailyTodoFenceEnabled(this.app.vault.adapter) && typeof this.app.vault.process === 'function'; }

  canRenameNote() {
    return this.ready && legacyDailyTodoFenceEnabled(this.app.vault.adapter) &&
      typeof this.app.fileManager?.renameFile === 'function';
  }

  async renameNote(project:TFile,id:string,file:TFile,source:string,title:string,allowed:()=>boolean) {
    const {vault,fileManager}=this.app,projectPath=project.path;
    const name=title.trim();
    if(!name || /[/\\\r\n]/.test(title)) throw Error(t('projectNotes.invalidName'));
    validateNotePath(name);
    const target=source.slice(0,source.lastIndexOf('/')+1)+name+'.'+file.extension;
    const guard=()=>{
      const files=this.index.files(id);
      if(!allowed() || !this.canRenameNote() || this.awaitingMetadata.size>(this.awaitingMetadata.has(file)?1:0) ||
         files.length!==1 || files[0]!==file || project===file || file.extension.toLowerCase()!=='md' ||
         file.path!==source || project.path!==projectPath || vault.getAbstractFileByPath(source)!==file ||
         vault.getAbstractFileByPath(projectPath)!==project) throw Error(t('projectNotes.renameLinkChanged'));
    };
    const release=this.hold();
    try {
      // Queue behind any body edit already saving at the old path. Never
      // recreate the note: FileManager keeps the file identity and native links.
      await serializeOwnerWrite(vault.adapter,'context-body:'+source,async()=>{
        guard();
        if(source===target)return;
        await Promise.all([checkTarget(this.app,source,true),checkTarget(this.app,projectPath,true)]);
        const fields=(raw:string)=>parseFields(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)?.[1] ?? '');
        const [ctx,proj]=await Promise.all([vault.read(file).then(fields),vault.read(project).then(fields)]);
        if(ctx[CONTEXT_KEY]!==id || '项目类型' in ctx || '项目ID' in ctx || !proj['项目类型'] ||
           CONTEXT_KEY in proj || (proj['项目ID'] ?? proj.id)!==id || (proj['项目保留状态'] ?? 'active')!=='active')
          throw Error(t('projectNotes.renameIdentityChanged'));
        await checkTarget(this.app,target);
        guard();
        if(vault.getAbstractFileByPath(target))throw Error(t('projectNotes.pathExists'));
        await fileManager.renameFile(file,target);
        if(file.path!==target || vault.getAbstractFileByPath(target)!==file)throw Error(t('projectNotes.renameNotVerified'));
      });
    } finally { release(); }
  }

  savePrimaryBody(project: TFile, id: string, s: ContextSnapshot, changes: readonly ContextChange[], allowed: () => boolean) {
    const { vault } = this.app;
    const guard = () => {
      if (!allowed() || !this.bodyWritable() || project !== s.file || project.path !== s.path ||
          s.path !== s.projectPath || vault.getAbstractFileByPath(s.path) !== project)
        throw Error(t('projectNotes.writeAccessChanged'));
    };
    const release = this.hold();
    return serializeOwnerWrite(this.app, s.path, async () => {
      guard();
      await checkTarget(this.app, s.path, true);
      const saved = await vault.process(project, raw => {
        guard();
        if (raw !== s.raw) throw Error(t('projectNotes.sourceChanged'));
        const { writableStart, writableEnd } = primaryNoteRange(raw);
        const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)!;
        const fields = parseFields(header[1]);
        if (!fields['项目类型'] || CONTEXT_KEY in fields || (fields['项目ID'] ?? fields.id) !== id ||
            (fields['项目保留状态'] ?? 'active') !== 'active') throw Error(t('projectNotes.projectStateChanged'));
        if (!Number.isInteger(s.from) || !Number.isInteger(s.to) || s.from < writableStart || s.to < s.from || s.to > writableEnd)
          throw Error(t('projectNotes.invalidSelection'));
        const eol = raw.slice(writableStart).match(/\r?\n/)?.[0] ?? (raw.startsWith('---\r\n') ? '\r\n' : '\n');
        let body = patchBlock(raw.slice(s.from, s.to), changes, eol);
        if (body && s.from === writableStart && raw[s.from - 1] !== '\n') body = eol + body;
        if (s.to === writableEnd && s.to < raw.length && !(body || raw.slice(0,s.from)).endsWith('\n')) body += eol;
        const next = raw.slice(0,s.from) + body + raw.slice(s.to);
        return preserveLegacyProjectTaskContent(vault.adapter, raw, next);
      });
      markdownCacheFor(this.app).invalidate(s.path);
      if (await vault.read(project) !== saved) throw Error(t('projectNotes.saveNotVerified'));
      return saved;
    }, vault.adapter).finally(release);
  }

  saveBody(project:TFile,id:string,s:ContextSnapshot,changes:readonly ContextChange[],allowed:()=>boolean) {
    const {vault}=this.app;
    // Keep the event-backed uniqueness index live until read-back, even if the
    // workspace is closed while the native process call is queued.
    const release=this.hold();
    const guard=()=>{
      const files=this.index.files(id);
      if (!allowed() || this.awaitingMetadata.size > (this.awaitingMetadata.has(s.file)?1:0) || !this.bodyWritable() || files.length!==1 || files[0]!==s.file ||
          project===s.file || s.path!==s.file.path || s.projectPath!==project.path ||
          vault.getAbstractFileByPath(s.path)!==s.file || vault.getAbstractFileByPath(s.projectPath)!==project)
        throw Error(t('projectNotes.writeAccessChanged'));
    };
    const header=(raw:string)=>/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
    return serializeOwnerWrite(vault.adapter,'context-body:'+s.path,async()=>{
      guard();
      await Promise.all([checkTarget(this.app,s.path,true),checkTarget(this.app,s.projectPath,true)]);
      const fm=parseFields(header(await vault.read(project))?.[1] ?? '');
      if (!fm['项目类型'] || CONTEXT_KEY in fm || (fm['项目ID'] ?? fm.id)!==id ||
          (fm['项目保留状态'] ?? 'active')!=='active') throw Error(t('projectNotes.projectStateChanged'));
      const saved=await vault.process(s.file,raw=>{
        guard();
        const h=header(raw);
        if(raw!==s.raw || !h || !Number.isInteger(s.from) || !Number.isInteger(s.to) ||
           s.from<h[0].length || s.to<s.from || s.to>raw.length) throw Error(t('projectNotes.sourceChanged'));
        const fields=parseFields(h[1]);
        if(fields?.[CONTEXT_KEY]!==id || '项目类型' in fields || '项目ID' in fields) throw Error(t('projectNotes.linkChanged'));
        const old=raw.slice(s.from,s.to);
        return raw.slice(0,s.from)+patchBlock(old,changes,h[0].match(/\r?\n/)![0])+raw.slice(s.to);
      });
      if(await vault.read(s.file)!==saved) throw Error(t('projectNotes.saveNotVerified'));
      return saved;
    }).finally(release);
  }
  private operations=0;
  private closing=false;
  hold(){
    this.operations++;
    return ()=>{if(!--this.operations && this.closing)this.dispose();};
  }
  async associate(project:TFile,id:string,target?:TFile,proposedPath?:string,allowed:()=>boolean=()=>true,replace?:TFile){
    const {vault}=this.app;
    const previousPath=replace?.path;
    const expected=(incoming?:TFile)=>{
      const files=this.index.files(id).filter(f=>f!==incoming);
      return replace ? files.length===1 && files[0]===replace && replace!==project && replace!==target &&
        previousPath===replace.path && vault.getAbstractFileByPath(previousPath)===replace : !files.length;
    };
    if(!allowed() || !legacyDailyTodoFenceEnabled(vault.adapter) || !this.ready || this.locks.has(id) || !expected())
      throw Error(t('projectNotes.indexNotReady'));
    this.locks.add(id);
    try {
      const projectPath=project.path;
      await checkTarget(this.app,projectPath,true);
      const proj=await vault.read(project);
      const fm=parseFields(/^---\r?\n([\s\S]*?)\r?\n---/.exec(proj)?.[1] ?? '');
      if ((fm['项目ID'] ?? fm.id) !== id || !fm['项目类型'] || CONTEXT_KEY in fm || (fm['项目保留状态'] ?? 'active') !== 'active')
        throw Error(t('projectNotes.projectIdentityChanged'));
      const guard = (incoming?:TFile) => {
        if(!allowed() || (!this.ready && !(incoming && this.pending.size===1 && this.pending.has(incoming))) ||
            !expected(incoming) || project.path !== projectPath ||
            vault.getAbstractFileByPath(projectPath)!==project) throw Error(t('projectNotes.projectLinkChanged'));
      };
      if(replace)await checkTarget(this.app,replace.path,true);
      const before=replace ? await vault.read(replace) : '';
      const after=replace ? detachContextMarker(before,id) : '';
      guard();
      let file:TFile;
      let original='', attached='';
      if(target){
        if(target===project || !/\.md$/i.test(target.path)) throw Error(t('projectNotes.chooseMarkdown'));
        const path=target.path; await checkTarget(this.app,path,true);
        if(target.path!==path || vault.getAbstractFileByPath(path)!==target)throw Error(t('projectNotes.noteChanged'));
        attached=await vault.process(target,raw=>{
          guard();
          if(target.path!==path || vault.getAbstractFileByPath(path)!==target)throw Error(t('projectNotes.noteLinkChanged'));
          original=raw;
          return attachContextMarker(raw,id);
        });
        file=target;
      }else{
        const name = proposedPath?.split('/').pop();
        if (!name || additionalNotePath(projectPath,name) !== proposedPath) throw Error(t('projectNotes.invalidName'));
        attached=contextMarkdown(id);
        file=await createVerifiedNote(this.app,proposedPath,attached,guard);
      }
      const destination=file.path;
      if(replace){
        const unchanged=()=>file.path===destination && vault.getAbstractFileByPath(destination)===file;
        try {
          guard(file);
          if(!unchanged() || await vault.read(file)!==attached || await vault.read(project)!==proj)
            throw Error(t('projectNotes.noteLinkChanged'));
          await vault.process(replace,raw=>{
            guard(file);
            if(!unchanged() || raw!==before) throw Error(t('projectNotes.noteChanged'));
            return after;
          });
        } catch(error) {
          // A process call can fail after writing. Undo our new marker only
          // when we can prove the old association survived and nothing else changed.
          const stillLinked=()=>replace.path===previousPath && vault.getAbstractFileByPath(previousPath)===replace;
          if(!stillLinked() || !unchanged()) throw Error(t('projectNotes.linkNotVerified'));
          // An unrelated body edit is safe to leave untouched. Validate only
          // the old marker here, never restore a stale copy of that file.
          try { detachContextMarker(await vault.read(replace),id); }
          catch { throw Error(t('projectNotes.linkNotVerified')); }
          await vault.process(file,raw=>{
            if(!stillLinked() || !unchanged() || raw!==attached)throw Error(t('projectNotes.linkNotVerified'));
            return original;
          });
          if(await vault.read(file)!==original)throw Error(t('projectNotes.linkNotVerified'));
          this.index.update(file,undefined).forEach(changed=>this.notify(changed));
          throw error;
        }
        if(await vault.read(replace)!==after)throw Error(t('projectNotes.linkNotVerified'));
        this.index.update(replace,undefined);
      }
      if(await vault.read(file)!==attached)throw Error(t('projectNotes.linkNotVerified'));
      const waiting=this.pending.delete(file);
      this.index.update(file,id).forEach(changed=>this.notify(changed));
      if(replace)this.notify(id);
      if(waiting && !this.pending.size)this.notify('');
      return file;
    } finally {this.locks.delete(id);}
  }
}
const stores=new WeakMap<App,{store:ProjectContextStore;refs:number}>();
export function acquireContexts(app:App){
  let entry=stores.get(app);
  if(!entry){entry={store:new ProjectContextStore(app),refs:0};stores.set(app,entry);}
  entry.refs++;
  return {store:entry.store,release(){if(--entry.refs===0){entry.store.dispose();stores.delete(app);}}};
}
