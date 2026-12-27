import { Notice, type TFile } from 'obsidian';
import { t } from '../i18n/messages';

/** Renaming still edits the actual linked note filename. Keep the rail chrome independent of
 * native body rendering, including when a body save is still in flight. */
export function bindContextTitle(heading:HTMLElement, bound:()=>TFile|undefined, writable:()=>boolean,
  rename:(file:TFile,path:string,name:string)=>Promise<void>, defaultName:()=>string, displayName:(file:TFile)=>string = file => file.basename) {
  const label=heading.createSpan();
  const button=heading.createEl('button',{attr:{type:'button','data-sw065':'context-title'}});
  const field=heading.createEl('input',{attr:{type:'text','aria-label':t('projectNotes.name'),'data-sw065':'context-title-input'}});
  let editing:{file:TFile;path:string;initial:string}|undefined, saving=false, disposed=false;
  function sync(){
    if(disposed)return;
    const file=bound(), enabled=!!file && writable();
    // External rename, deletion, or ambiguity supersedes the draft filename.
    // Clear the session before hiding its field so blur cannot submit it.
    if(editing && (editing.file!==file || editing.path!==file?.path || !enabled))editing=undefined;
    const name=file ? displayName(file) : defaultName();
    label.setText(name); label.title = name; label.hidden=enabled;
    button.setText(name); button.title = name;
    button.setAttribute('aria-label',t('projectNotes.rename',{name}));
    button.hidden=!enabled || !!editing; button.disabled=saving;
    field.hidden=!editing;
  }
  button.addEventListener('click',()=>{
    const file=bound();
    if(disposed || !file || !writable() || saving || editing)return;
    editing={file,path:file.path,initial:displayName(file)};field.value=editing.initial;sync();
    field.focus();field.select();
  });
  async function finish(commit:boolean,returnFocus:boolean){
    const session=editing;
    if(!session || disposed)return;
    const name=field.value;editing=undefined;
    const write=commit && name!==session.initial;
    saving=write;sync();
    try { if(write)await rename(session.file,session.path,name); }
    catch(e){new Notice(String(e));}
    finally{
      saving=false;sync();
      const doc=heading.ownerDocument;
      if(returnFocus && !disposed && !button.hidden && (doc.activeElement===field || doc.activeElement===doc.body))button.focus();
    }
  }
  field.addEventListener('keydown',ev=>{
    if(ev.isComposing || ev.key === 'Process' || (ev.key!=='Enter' && ev.key!=='Escape'))return;
    ev.preventDefault();ev.stopPropagation();void finish(ev.key==='Enter',true);
  });
  field.addEventListener('blur',()=>void finish(true,false));
  sync();
  return {sync,dispose(){disposed=true;editing=undefined;}};
}
