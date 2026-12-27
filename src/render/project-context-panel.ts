import { createDetachedEl } from "../ui/create-detached-el";
import { Component, MarkdownRenderer, Menu, Modal, Notice, SuggestModal, getFrontMatterInfo, setIcon, type App, type TFile } from 'obsidian';
import { checkTarget, contextFilename, primaryNoteRange } from '../data/project-context-files';
import type { ProjectContextStore } from '../data/project-context-store';
import type { ProjectItem } from '../data/projects';
import { ProjectNoteModal } from '../actions/project-note-modal';
import { bindContextTitle } from './project-context-title';
import { bindProjectLinks, openProjectLink } from './project-context-links';
import { bindContextEditor } from './project-context-editor';
import { recoverableContextDrafts, watchContextDrafts, forgetContextDraft } from '../data/project-context-drafts';
import { bindContextWidth } from './project-context-width';
import { t } from '../i18n/messages';

class NotePicker extends SuggestModal<TFile> {
  private candidates:TFile[];
  constructor(app:App,project:TFile,private choose:(file:TFile)=>void) {
    super(app);
    this.modalEl.addClass('sws-note-dialog');
    this.setPlaceholder(t('projectNotes.picker'));
    this.candidates=app.vault.getMarkdownFiles().filter(f=>{
      const fm=app.metadataCache.getFileCache(f)?.frontmatter;
      return f!==project && !fm?.['项目类型'] && !fm?.['项目ID'] && fm?.['sw-project-context']===undefined &&
        !f.path.split('/').some(part=>part.startsWith('.') || part.toLowerCase()==='_tasks');
    });
  }
  getSuggestions(query:string){const q=query.toLocaleLowerCase();return this.candidates.filter(f=>f.path.toLocaleLowerCase().includes(q)).slice(0,80);}
  renderSuggestion(file:TFile,el:HTMLElement){el.setText(file.path);}
  onChooseSuggestion(file:TFile){this.choose(file);}
}

export function mountContextPanel(main:HTMLElement,app:App,store:ProjectContextStore,project:ProjectItem,id:string,writeAccess:boolean|(()=>boolean),
  prefs:{collapsed?:boolean;width:number},persist:()=>void=()=>{}){
  let collapsed = prefs.collapsed ?? false;
  const canWrite=()=>typeof writeAccess==='boolean'?writeAccess:writeAccess();
  const layout=main.createDiv('sws-context-layout');
  const rail=layout.createEl('aside',{cls:'sws-context-rail',attr:{'data-sw063':'context','aria-label':t('projectNotes.region')}});
  const body=rail.createDiv('sws-context-body');
  const head=body.createDiv('sws-context-head');
  const heading=head.createEl('h3',{cls:'sws-context-title'});
  const edit = head.createEl('button', {cls:'sws-context-tool', attr:{
    type:'button', 'data-sw063':'open', 'aria-label':t('projectNotes.open'), title:t('projectNotes.open'),
  }});
  setIcon(edit,'external-link');
  edit.hidden = true;
  const more = head.createEl('button',{cls:'sws-context-tool',attr:{type:'button','data-sw063':'more',
    'aria-label':t('projectNotes.more'),title:t('projectNotes.more'),'aria-haspopup':'menu'}});
  setIcon(more,'ellipsis');
  let renderedFile:TFile | undefined;
  let selected:TFile | undefined;
  let dialog:Modal | undefined, popup:Menu | undefined;
  const bound=()=>{
    const files=store.index.files(id);
    return files.length===1 && files[0]!==project.file ? files[0] : undefined;
  };
  const openNote = async () => {
    const file=renderedFile;
    if (editor && !await editor.flush()) return;
    if (disposed || renderedFile!==file) return;
    if (file && (file===project.file || file===bound()) && app.vault.getAbstractFileByPath(file.path)===file)
      await app.workspace.getLeaf('tab').openFile(file);
  };
  edit.addEventListener('click', () => { void openNote().catch(error => new Notice(String(error))); });
  const toggle=rail.createEl('button',{cls:'sws-context-toggle',attr:{type:'button','data-sw063':'toggle'}});
  const content=body.createDiv('sws-context-content');
  const splitter=rail.createDiv({cls:'sws-context-splitter',attr:{'aria-label':t('projectNotes.resize'),'data-sw063':'splitter'}});
  const workbench=layout.createDiv('sws-context-workbench');
  const cancelResize = bindContextWidth({ splitter, layout, rail, body, toggle, workbench },
    () => prefs.width, width => { prefs.width = width; prefs.collapsed = false; persist(); });
  let disposed = false, active = true, dirty = true, generation = 0, busy = false;
  function noteName(file:TFile) {
    const directory = project.file.path.slice(0, project.file.path.lastIndexOf('/') + 1);
    const legacy = [contextFilename(project.file.basename),contextFilename('上下文')];
    return legacy.some(name=>file.path===directory+name) ? t('projectNotes.additional') : file.basename;
  }
  const title=bindContextTitle(heading,()=>selected && selected===bound()?selected:undefined,
    ()=>!disposed && !busy && canWrite() && store.canRenameNote(),
    (file,path,name)=>store.renameNote(project.file,id,file,path,name,canWrite), () => project.file.basename, noteName);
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
  const followLink = async (target:string, source:string) => {
    const file = renderedFile;
    if (!file || file.path !== source || disposed || collapsed || !active || busy) return;
    if (editor && !await editor.flush()) return;
    if (disposed || collapsed || !active || busy || renderedFile !== file || file.path !== source ||
        (file !== project.file && file !== bound()) || app.vault.getAbstractFileByPath(source) !== file) return;
    await openProjectLink(app, file, target);
  };
  const unbindLinks = bindProjectLinks(content, (target, source) => {
    void followLink(target, source).catch(error => new Notice(error instanceof Error ? error.message : String(error)));
  });
  // The receiving control still gets its native pointer/focus/click sequence.
  workbench.addEventListener('pointerdown',()=>editor?.finish(),true);
  let component: Component | undefined, pending: Component | undefined;
  function markDirty() {
    if(selected && selected!==bound())selected=undefined;
    more.hidden = !canWrite() && !bound() && store.index.files(id).length<2;
    more.disabled = busy || !store.ready;
    title.sync();
    dirty = true; generation++;
    pending?.unload(); pending = undefined;
    if (!collapsed && active && !disposed) void refresh();
  }
  async function save(target?: TFile, path?: string, previous?: TFile) {
    const allowed = () => !disposed && !collapsed && active && canWrite();
    if (!allowed() || busy) throw Error(t('projectNotes.writeAccessChanged'));
    const release = store.hold();
    busy = true;
    more.disabled = true;
    try {
      const file=await store.associate(project.file,id,target,path,allowed,previous);
      if (allowed()) selected=file;
    }
    finally {
      release();
      busy = false;
      if (!disposed) markDirty();
    }
  }
  function show(file?: TFile) {
    if (disposed || busy || (file && bound()!==file)) return;
    editor?.finish();
    selected=file;
    markDirty();
  }
  function choose(previous?: TFile) {
    dialog=new NotePicker(app,project.file,file=>{
      if(disposed)return;
      const link=()=>void save(file,undefined,previous).catch(error=>new Notice(String(error)));
      if(!previous)return link();
      const confirm=dialog=new Modal(app);
      confirm.setTitle(t('projectNotes.replace'));
      const {contentEl}=confirm;
      contentEl.createEl('p',{text:t('projectNotes.replaceHint',{old:noteName(previous),next:file.path})});
      const footer=contentEl.createDiv('modal-button-container');
      footer.createEl('button',{text:t('create.cancel')}).onclick=()=>confirm.close();
      footer.createEl('button',{cls:'mod-cta',text:t('projectNotes.replace')}).onclick=()=>{confirm.close();link();};
      confirm.open();
    });
    dialog.open();
  }
  more.onclick=()=>{
    if(disposed || busy || !store.ready || dialog?.containerEl.isConnected)return;
    popup?.hide();
    const linked=bound(), conflict=store.index.files(id).length>0 && !linked;
    const menu=popup=new Menu();
    if(linked){
      menu.addItem(item=>item.setTitle(t('projectNotes.main')).setIcon('file-text').setChecked(!selected).onClick(()=>show()));
      menu.addItem(item=>item.setTitle(t('projectNotes.additional')).setIcon('notebook').setChecked(!!selected).onClick(()=>show(linked)));
    }
    if(conflict)menu.addItem(item=>item.setTitle(t('projectNotes.conflict')).setDisabled(true));
    else if(canWrite()){
      if(linked)menu.addSeparator();
      menu.addItem(item=>item.setTitle(t(linked?'projectNotes.replace':'projectNotes.link')).setIcon('link').onClick(()=>choose(linked)));
      menu.addItem(item=>item.setTitle(t('projectNotes.create')).setIcon('file-plus').onClick(()=>{
        dialog = new ProjectNoteModal(app,project.file,path=>save(undefined,path,linked),linked && noteName(linked));
        dialog.open();
      }));
    }
    const view=more.ownerDocument.defaultView;
    const dismiss=(event:KeyboardEvent)=>{
      if (event.key!=='Escape' || event.isComposing || disposed || !active || (popup!==menu && event.target!==more)) return;
      event.preventDefault();
      event.stopPropagation();
      if(popup===menu)menu.hide();
      more.focus({preventScroll:true});
    };
    menu.onHide(()=>{
      // Obsidian hides its menu before the same Escape reaches the workbench.
      view?.setTimeout(()=>view.removeEventListener('keydown',dismiss,true),0);
      if(popup===menu){
        popup=undefined;
        more.setAttribute('aria-expanded','false');
      }
    });
    more.setAttribute('aria-expanded','true');
    view?.addEventListener('keydown',dismiss,true);
    const rect=more.getBoundingClientRect();
    menu.showAtPosition({x:rect.right,y:rect.bottom+3,left:true},more.ownerDocument);
  };
  async function refresh() {
    if (editor?.occupied || !dirty || disposed || collapsed || !active) return;
    dirty = false;
    const version = generation;
    const linked=selected && selected===bound() ? selected : undefined;
    const state = linked ? 'bound' : 'primary';
    // Stage a replacement. Do not discard the last successful native render while IO is pending.
    const stage = createDetachedEl(content.ownerDocument, 'div');
    let nextEditor:ReturnType<typeof bindContextEditor>|undefined;
    let scope:Component | undefined;
    const file = linked ?? project.file, path = file.path;
    const stageNote = (primary:boolean) => stage.createDiv({cls:'markdown-rendered sws-context-markdown',
      attr:{'data-sw063':primary?'primary':'markdown','data-source-path':path}});
    const host = stageNote(!linked);
    try {
      await checkTarget(app,path,true);
      const text = await app.vault.cachedRead(file);
      if (version !== generation || file.path !== path || disposed) return;
      if (!active || collapsed) { dirty = true; return; }
      if (editor?.matches(file,path,text)) return;
      const { start, end } = linked ? {start:getFrontMatterInfo(text).contentStart, end:text.length} : primaryNoteRange(text);
      const source = text.slice(start,end);
      scope = pending = new Component();
      scope.load();
      if (source.trim()) await MarkdownRenderer.render(app,source,host,path,scope);
      else if (!linked && project.description?.trim()) stage.createDiv({cls:'sws-context-hint',text:project.description});
      else host.setText(t(linked ? 'projectNotes.empty' : 'projectNotes.writeMain'));
      if (end < text.length && text.slice(end).trim())
        await MarkdownRenderer.render(app,text.slice(end),stageNote(false),path,scope);
      if (version===generation && canWrite() && store.bodyWritable()) {
        nextEditor=bindContextEditor({hold:()=>store.hold(),app,id,host,content,raw:text,start,end,file,path,projectPath:project.file.path,
          allowed:()=> (!linked || linked===bound()) && file.path===path && !disposed && active && !collapsed && canWrite() && store.bodyWritable(),
          save:(s,value)=>linked ? store.saveBody(project.file,id,s,value,canWrite) : store.savePrimaryBody(project.file,id,s,value,canWrite),
          settled:changed=>{if(!disposed && editor===nextEditor){if(changed && !dirty)markDirty();else void refresh();}},
        });
      }
    } catch(error) {
      if (version !== generation) return;
      scope?.unload();scope=pending=undefined;
      host.setText(t('projectNotes.readError',{error:String(error)}));
    }
    if(version!==generation || editor?.occupied){
      nextEditor?.dispose();
      if(version===generation){dirty=true;scope?.unload();pending=undefined;}
      return;
    }
    pending = undefined;
    editor?.dispose();editor=nextEditor;
    component?.unload(); component = scope;
    const nextFile = linked ?? project.file;
    if(renderedFile!==nextFile) content.scrollTop=0;
    renderedFile=nextFile;
    edit.hidden = false;
    rail.dataset.contextState = state;
    content.replaceChildren(stage);
  }
  const apply=()=>{
    layout.classList.toggle('is-context-collapsed',collapsed);
    body.inert=collapsed;
    splitter.hidden=collapsed;
    toggle.empty();
    setIcon(toggle,collapsed?'chevron-right':'chevron-left');
    toggle.title = t(collapsed ? 'projectNotes.expand' : 'projectNotes.collapse');
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-expanded',String(!collapsed));if(!collapsed)void refresh();
  };
  toggle.addEventListener('click',()=>{cancelResize();if(!collapsed)editor?.finish();collapsed=!collapsed;prefs.collapsed=collapsed;apply();persist();});
  const off=store.listen(changed=>{if(changed===id || !changed)markDirty();});
  const activation=app.workspace.on?.('active-leaf-change',leaf=>{
    const next=!!leaf?.view.containerEl.contains(main);
    if(next===active)return;
    active=next;
    if (active) void refresh();
    else { popup?.hide(); cancelResize(); editor?.finish(); }
  });
  more.hidden = !canWrite() && !bound() && store.index.files(id).length<2;
  more.disabled = !store.ready;
  apply();
  return {workbench,flush:async () => editor ? editor.flush() : true,dispose(){
    if(disposed)return;
    popup?.hide(); dialog?.close();
    unbindLinks();cancelResize();disposed=true;title.dispose();editor?.dispose();unwatch();generation++;off();if(activation)app.workspace.offref(activation);
    pending?.unload();component?.unload();
  }};
}
