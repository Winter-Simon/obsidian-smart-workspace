import { createDetachedEl } from "../ui/create-detached-el";
import { Component, MarkdownRenderer, Notice, SuggestModal, getFrontMatterInfo, setIcon, type App, type TFile } from 'obsidian';
import { checkTarget, contextFilename } from '../data/project-context-files';
import type { ProjectContextStore } from '../data/project-context-store';
import type { ProjectItem } from '../data/projects';
import { bindContextTitle } from './project-context-title';
import { bindContextEditor } from './project-context-editor';
import { recoverableContextDrafts, watchContextDrafts, forgetContextDraft } from '../data/project-context-drafts';
import { bindContextWidth } from './project-context-width';
import { t } from '../i18n/messages';

class NotePicker extends SuggestModal<TFile> {
  private candidates:TFile[];
  constructor(app:App,project:TFile,private choose:(file:TFile)=>void) {
    super(app);
    this.setPlaceholder(t('projectNotes.picker'));
    this.candidates=app.vault.getMarkdownFiles().filter(f=>{
      const fm=app.metadataCache.getFileCache(f)?.frontmatter;
      return f!==project && !fm?.['项目类型'] && fm?.['sw-project-context']===undefined &&
        !f.path.split('/').some(part=>part.startsWith('.') || part.toLowerCase()==='_tasks');
    });
  }
  getSuggestions(query:string){const q=query.toLocaleLowerCase();return this.candidates.filter(f=>f.path.toLocaleLowerCase().includes(q)).slice(0,80);}
  renderSuggestion(file:TFile,el:HTMLElement){el.setText(file.path);}
  onChooseSuggestion(file:TFile){this.choose(file);}
}

export function mountContextPanel(main:HTMLElement,app:App,store:ProjectContextStore,project:ProjectItem,id:string,writeAccess:boolean|(()=>boolean),
  prefs:{collapsed:boolean;width:number},persist:()=>void=()=>{}){
  const canWrite=()=>typeof writeAccess==='boolean'?writeAccess:writeAccess();
  const layout=main.createDiv('sws-context-layout');
  const rail=layout.createEl('aside',{cls:'sws-context-rail',attr:{'data-sw063':'context','aria-label':t('projectNotes.region')}});
  const body=rail.createDiv('sws-context-body');
  const head=body.createDiv('sws-context-head');
  const heading=head.createEl('h3',{cls:'sws-context-title'});
  const edit = head.createEl('button', {cls:'sws-context-tool', attr:{
    type:'button', 'data-sw063':'open', 'aria-label':t('projectNotes.open'), title:t('projectNotes.edit'),
  }});
  setIcon(edit,'pencil');
  edit.hidden = true;
  let renderedFile:TFile | undefined;
  edit.addEventListener('click',()=>{
    const current = store.index.files(id);
    if (current.length === 1 && current[0] === renderedFile) void app.workspace.getLeaf(true).openFile(current[0]);
  });
  const toggle=rail.createEl('button',{cls:'sws-context-toggle',attr:{type:'button','data-sw063':'toggle'}});
  const content=body.createDiv('sws-context-content');
  const splitter=rail.createDiv({cls:'sws-context-splitter',attr:{'aria-label':t('projectNotes.resize'),'data-sw063':'splitter'}});
  const workbench=layout.createDiv('sws-context-workbench');
  const cancelResize=bindContextWidth(splitter,layout,rail,()=>prefs.width,w=>{prefs.width=w;persist();});
  let disposed = false, active = true, dirty = true, generation = 0, busy = false;
  const title=bindContextTitle(heading,()=>{
    const files=store.index.files(id);
    return files.length===1?files[0]:undefined;
  },()=>!disposed && canWrite() && store.canRenameNote(),
    (file,path,name)=>store.renameNote(project.file,id,file,path,name,canWrite), () => project.file.basename, file => {
      const directory = project.file.path.slice(0, project.file.path.lastIndexOf('/') + 1);
      const defaultNote = directory + contextFilename(project.file.basename);
      const legacyDefault = directory + contextFilename('上下文');
      return file.path === defaultNote || file.path === legacyDefault ? project.file.basename : file.basename;
    });
  const recovery=body.createDiv({cls:'sws-context-recovery'});
  function paintDrafts(){
    recovery.empty();
    for(const d of recoverableContextDrafts(app,id)){
      const details=recovery.createEl('details');
      details.createEl('summary',{text:t('projectNotes.recover'),attr:{'data-sw065':'context-recover'}});
      details.createEl('small',{text:d.path});
      const field=details.createEl('textarea',{attr:{'aria-label':t('projectNotes.unsaved'),'data-sw065':'context-draft'}});
      field.readOnly=true;field.value=d.text;
      const discard=details.createEl('button',{text:t('projectNotes.discard'),attr:{type:'button'}});
      discard.addEventListener('click',()=>forgetContextDraft(app,id,d.token));
    }
  }
  const unwatch=watchContextDrafts(app,changed=>{if(changed===id)paintDrafts();});paintDrafts();
  let editor:ReturnType<typeof bindContextEditor>|undefined;
  // The receiving control still gets its native pointer/focus/click sequence.
  workbench.addEventListener('pointerdown',()=>editor?.finish(),true);
  let component: Component | undefined, pending: Component | undefined;
  function markDirty() {
    title.sync();
    dirty = true; generation++;
    pending?.unload(); pending = undefined;
    if (active && !prefs.collapsed && !disposed) void refresh();
  }
  async function save(target?: TFile) {
    if (disposed || prefs.collapsed || busy || !canWrite()) return;
    busy = true; markDirty();
    try { await store.associate(project.file,id,target); }
    catch(e) { new Notice(String(e)); }
    finally { busy = false; if (!store.index.files(id).length) markDirty(); }
  }
  async function refresh() {
    if (editor?.occupied || !dirty || disposed || prefs.collapsed || !active) return;
    dirty = false;
    const version = generation;
    const files = store.index.files(id);
    const state = files.length > 1 ? 'conflict' : files.length ? 'bound' : store.ready ? 'unbound' : 'indexing';
    // Stage a replacement. Do not discard the last successful native render while IO is pending.
    const stage = createDetachedEl(content.ownerDocument, 'div');
    let nextEditor:ReturnType<typeof bindContextEditor>|undefined;
    let scope:Component | undefined;
    if (state === 'conflict') stage.createDiv({cls:'sws-context-hint',text:t('projectNotes.conflict')});
    else if (!files.length) {
      stage.createDiv({cls:'sws-context-hint', text:t(store.ready ? 'projectNotes.unlinked' : 'projectNotes.searching')});
      if (canWrite() && store.ready) {
        const actions = stage.createDiv('sws-context-actions');
        const action = (key:string,label:string,name:string,icon:string,fn:()=>void) => {
          const el = actions.createEl('button',{cls:'sws-context-action',attr:{type:'button','data-sw063':key,'aria-label':name}});
          setIcon(el.createSpan({attr:{'aria-hidden':'true'}}),icon);
          el.createSpan({text:label}); el.disabled = busy;
          el.addEventListener('click',fn);
        };
        action('link',t('projectNotes.choose'),t('projectNotes.link'),'file-text',()=>new NotePicker(app,project.file,f=>void save(f)).open());
        action('create',t('projectNotes.create'),t('projectNotes.createLabel'),'plus',()=>void save());
      }
    } else {
      const file = files[0], path = file.path;
      const host = stage.createDiv({cls:'markdown-rendered sws-context-markdown',attr:{'data-sw063':'markdown','data-source-path':path}});
      try {
        await checkTarget(app,path,true);
        if(version!==generation)return;
        if (!active || prefs.collapsed) { dirty = true; return; }
        const text = await app.vault.cachedRead(file);
        if (version !== generation || file.path !== path) return;
        if (!active || prefs.collapsed) { dirty = true; return; }
        if(editor?.matches(file,path,text))return;
        scope = pending = new Component(); scope.load();
        const body = text.slice(getFrontMatterInfo(text).contentStart);
        if(body.trim())await MarkdownRenderer.render(app,body,host,path,scope);
        else host.setText(t('projectNotes.empty'));
        if(version===generation && canWrite() && store.bodyWritable()){
          nextEditor=bindContextEditor({hold:()=>store.hold(),app,id,host,content,raw:text,start:text.length-body.length,file,path,projectPath:project.file.path,
            allowed:()=>store.index.files(id).length===1 && store.index.owner(file)===id && file.path===path && !disposed && active && !prefs.collapsed && canWrite() && store.bodyWritable(),
            save:(s,value)=>store.saveBody(project.file,id,s,value,canWrite),
            settled:changed=>{if(!disposed && editor===nextEditor){if(changed && !dirty)markDirty();else void refresh();}},
          });
        }
      } catch(e) {
        if(version!==generation)return;
        scope?.unload();scope=pending=undefined;host.setText(t('projectNotes.readError',{error:String(e)}));
      }
    }
    if(version!==generation || editor?.occupied){
      nextEditor?.dispose();
      if(version===generation){dirty=true;scope?.unload();pending=undefined;}
      return;
    }
    pending = undefined;
    editor?.dispose();editor=nextEditor;
    component?.unload(); component = scope;
    renderedFile = state === 'bound' ? files[0] : undefined;
    edit.hidden = !renderedFile;
    rail.dataset.contextState = state;
    content.replaceChildren(stage);
  }
  const apply=()=>{
    layout.classList.toggle('is-context-collapsed',prefs.collapsed);
    body.inert=prefs.collapsed;
    splitter.hidden=prefs.collapsed;
    toggle.empty();
    setIcon(toggle,prefs.collapsed?'chevron-right':'chevron-left');
    toggle.title = t(prefs.collapsed ? 'projectNotes.expand' : 'projectNotes.collapse');
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-expanded',String(!prefs.collapsed));if(!prefs.collapsed)void refresh();
  };
  toggle.addEventListener('click',()=>{cancelResize();if(!prefs.collapsed)editor?.finish();prefs.collapsed=!prefs.collapsed;apply();persist();});
  const off=store.listen(changed=>{if(changed===id || (!changed && (!editor || !store.index.files(id).length)))markDirty();else if(!changed)title.sync();});
  const activation=app.workspace.on?.('active-leaf-change',leaf=>{
    const next=!!leaf?.view.containerEl.contains(main);
    if(next===active)return;
    active=next;
    if(active)void refresh();else editor?.finish();
  });
  apply();
  return {workbench,dispose(){
    if(disposed)return;
    cancelResize();disposed=true;title.dispose();editor?.dispose();unwatch();generation++;off();if(activation)app.workspace.offref(activation);
    pending?.unload();component?.unload();
  }};
}
