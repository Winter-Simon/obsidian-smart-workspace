import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { ChangeSet, EditorState } from '@codemirror/state';
import { EditorView, placeholder, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Notice, type App, type TFile } from 'obsidian';
import type { ContextChange, ContextSnapshot } from '../data/project-context-store';
import { recordContextDraft, exposeContextDraft, forgetContextDraft } from '../data/project-context-drafts';
import { thoughtLinkAt, thoughtMarkdownExtensions } from '../thoughts/live-markdown';
import { contextBlankHit } from './project-context-blank';
import { editableBlocks, characterMap, pointRange, type SourceBlock } from './project-context-source';

interface Options {
  app:App; id:string; host:HTMLElement; content:HTMLElement; raw:string; start:number; end?:number; file:TFile; path:string; projectPath:string;
  hold:()=>()=>void; allowed:()=>boolean; save:(s:ContextSnapshot,changes:readonly ContextChange[])=>Promise<string>; settled:(changed:boolean)=>void;
}
export function bindContextEditor(o:Options){
  const {host,content,app,id}=o,doc=host.ownerDocument;
  const tail = o.raw.length - (o.end ?? o.raw.length);
  const source = (value:string) => value.slice(0,value.length-tail);
  const blocks=editableBlocks(host,source(o.raw),o.start,app.metadataCache.getFileCache(o.file));
  if(!source(o.raw).slice(o.start).trim()){
    host.empty();
    const el=host.createEl('button',{text:t('projectNotes.startWriting'),attr:{type:'button','data-sw065':'context-empty'}});
    blocks.set(el,{el,from:source(o.raw).length,to:source(o.raw).length,source:''});
  }
  const peers=Array.from(host.children,root=>{
    const el=root as HTMLElement;
    return {root:el,block:blocks.get(el) ?? blocks.get(el.firstElementChild as HTMLElement)};
  });
  const placeholders=new Set<HTMLElement>();
  interface Session {block:SourceBlock;view:EditorView;mount:HTMLElement;edits:ChangeSet;last:string}
  const sessions=new Map<SourceBlock,Session>();
  let active:Session|null=null, raw=o.raw, queue=Promise.resolve(), pending=0;
  let retiring=false,closed=false,changed=false,failed=false,withinGesture=false;
  let blurTimer:number|undefined;
  function idle(){
    if(active || pending || withinGesture)return;
    // Losing focus commits the draft without replacing the visible editor.
    if(!closed){
      retiring=failed;
      const didChange=changed;changed=false;o.settled(didChange);return;
    }
    for(const s of sessions.values()){s.view.destroy();s.mount.remove();s.block.el.hidden=false;}
    sessions.clear();for(const el of placeholders){blocks.delete(el);el.remove();}placeholders.clear();if(!closed)o.settled(false);
  }
  function leave(s:Session){
    if(active!==s)return;
    active=null;
    const text=s.view.state.doc.toString(),b=s.block;
    const changes:ContextChange[]=[];
    s.edits.iterChanges((from,to,_a,_b,insert)=>changes.push({from,to,insert:insert.toString()}));
    s.edits=ChangeSet.empty(s.view.state.doc.length);
    if(text===s.last){idle();return;}
    s.last=text;changed=true;pending++;
    const token=crypto.getRandomValues(new Uint32Array(4)).join('-');
    recordContextDraft(app,id,{token,path:o.path,text});
    // Typing in B need not wait for A. Only the write is queued; B's CAS
    // snapshot advances exclusively from A's confirmed result, never a reread.
    queue=queue.then(async()=>{
      if(failed)throw Error(t('projectNotes.previousNotSaved'));
      const next=await o.save({file:o.file,path:o.path,projectPath:o.projectPath,raw,from:b.from,to:b.to},changes);
      const delta=next.length-raw.length;
      for(const peer of blocks.values())if(peer!==b && peer.from>=b.to){peer.from+=delta;peer.to+=delta;}
      b.to+=delta;raw=next;
      forgetContextDraft(app,id,token);
    }).catch(e=>{failed=true;exposeContextDraft(app,id,token);new Notice(t('projectNotes.saveError',{error:String(e)}));})
      .finally(()=>{pending--;idle();});
  }
  function finish(){
    withinGesture=false;
    const s=active;
    if(!s){idle();return;}
    if(s.view.hasFocus)s.view.contentDOM.blur();
    // CM observes the final composition mutation before its state is captured.
    queueMicrotask(()=>leave(s));
  }
  function openLink(target:string){
    if(/^https?:\/\//i.test(target))doc.defaultView?.open(target,'_blank','noopener');
    else if(!/^[a-z][\w+.-]*:/i.test(target))void app.workspace.openLinkText(target,o.path,true);
  }
  function start(block:SourceBlock,anchor:number,head:number,focus=true){
    if(closed || retiring || (focus && !o.allowed()))return;
    const existing=sessions.get(block);
    if(existing){
      existing.view.dispatch({selection:{anchor,head}});
      existing.view.focus();return;
    }
    withinGesture=true;
    if(active)leave(active);
    withinGesture=false;
    const mount=createDetachedEl(doc, 'div');
    mount.dataset.sw065='context-editor';
    const style=doc.defaultView!.getComputedStyle(block.el);
    mount.style.marginBlock=style.marginBlock;
    block.el.before(mount);block.el.hidden=true;
    const view=new EditorView({parent:mount,state:EditorState.create({doc:block.source.replace(/\r\n/g,'\n'),selection:{anchor,head},
      extensions:[...(focus?[]:[placeholder(t('projectNotes.startWriting'))]),history(),keymap.of([...defaultKeymap,...historyKeymap]),EditorView.lineWrapping,
        EditorView.contentAttributes.of({'aria-label':t('projectNotes.editBody')}),thoughtMarkdownExtensions('line',focus),
        EditorView.updateListener.of(update=>{
          const s=sessions.get(block);
          if(s && update.docChanged)s.edits=s.edits.compose(update.changes);
        }),
        EditorView.domEventHandlers({
          focus:()=>{
            const s=sessions.get(block);
            if(s && active!==s){withinGesture=true;if(active)leave(active);active=s;withinGesture=false;}
            return false;
          },
          blur:()=>{
            host.win.clearTimeout(blurTimer);
            blurTimer=host.win.setTimeout(()=>{if(!withinGesture && active?.view===view && !mount.contains(doc.activeElement))finish();},0);
            return false;
          },
          mousedown:(ev,v)=>{
            const widget=(ev.target as Element).closest<HTMLElement>('.cm-thought-wikilink[data-target]');
            const pos=v.posAtCoords({x:ev.clientX,y:ev.clientY});
            if(ev.ctrlKey || ev.metaKey){
              const target=widget?.dataset.target ?? (pos===null?null:thoughtLinkAt(v.state,pos));
              if(target){ev.preventDefault();openLink(target);return true;}
            }else if(widget){
              // A replacement widget has two CM boundaries. Recover the character
              // within its displayed alias before revealing the source brackets.
              const point=pointRange(doc,ev.clientX,ev.clientY), at=v.posAtDOM(widget);
              if(point && widget.contains(point.startContainer)){
                const raw=v.state.sliceDoc(at,v.state.doc.lineAt(at).to);
                const m=/^\[\[([^\]\n]+)\]\]/.exec(raw);
                if(m){
                  const label=widget.textContent??'', base=m[0].lastIndexOf(label);
                  v.dispatch({selection:{anchor:at+base+point.startOffset}});ev.preventDefault();v.focus();return true;
                }
              }
            }
            return false;
          },
        })]})});
    const session={block,view,mount,edits:ChangeSet.empty(view.state.doc.length),last:view.state.doc.toString()};sessions.set(block,session);if(focus){active=session;view.focus();}
  }
  const maps=new WeakMap<SourceBlock,ReturnType<typeof characterMap>>();
  function locate(ev:MouseEvent){
    const target=ev.target as HTMLElement;
    if(!target.closest || target.closest('[data-sw065=context-editor],.internal-embed'))return;
    const el=target.closest<HTMLElement>('p,h1,h2,h3,h4,h5,h6,ul,ol,[data-sw065=context-empty]');
    for(let n:HTMLElement|null=el;n && n!==host;n=n.parentElement){const block=blocks.get(n);if(block)return block;}
  }
  function coords(b:SourceBlock,ev:MouseEvent,clamp=false) {
    if(!b.source)return {anchor:0,head:0};
    if(!maps.has(b))maps.set(b,characterMap(b));
    const map=maps.get(b);if(!map)return null;
    const sel=doc.getSelection();
    if(!clamp && sel && !sel.isCollapsed){
      if(!sel.anchorNode || !sel.focusNode)return null;
      const anchor=map(sel.anchorNode,sel.anchorOffset),head=map(sel.focusNode,sel.focusOffset);
      return anchor===null || head===null?null:{anchor,head};
    }
    const rect=b.el.getBoundingClientRect();
    const x=clamp?Math.min(rect.right-1,Math.max(rect.left+1,ev.clientX)):ev.clientX;
    const range=pointRange(doc,x,ev.clientY);
    let afterInk=false;
    if(range?.startContainer.nodeType===3 && range.startOffset===range.startContainer.textContent?.length && range.startOffset){
      const ink=range.cloneRange();ink.setStart(range.startContainer,range.startOffset-1);
      afterInk=ev.clientX>ink.getBoundingClientRect().right+1;
    }
    const pos=range && map(range.startContainer,range.startOffset,afterInk);
    return pos===null?null:{anchor:pos,head:pos};
  }
  function isBlank(ev:MouseEvent){
    if(!host.isConnected || !content.contains(host) || ev.button || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey)return false;
    const el=ev.target as HTMLElement;
    return el===content || el===host.parentElement || el===host ||
      (host.contains(el) && peers.some(p=>p.root===el && p.block && el!==p.block.el));
  }
  function enterBlank(ev:MouseEvent){
    const hit=contextBlankHit(peers,b=>sessions.get(b)?.mount ?? b.el,source(raw),o.start,ev.clientY);
    if(!hit)return;
    if('block' in hit){
      const b=hit.block,view=sessions.get(b)?.view;
      const end=view?.state.doc.length ?? b.source.replace(/\r\n/g,'\n').length;
      let pos=hit.edge==='start'?0:end;
      if(hit.edge==='row'){
        if(view){
          const r=view.contentDOM.getBoundingClientRect();
          pos=view.posAtCoords({x:Math.max(r.left+1,Math.min(ev.clientX,r.right-1)),y:ev.clientY}) ?? end;
        }else{
          const p=coords(b,ev,true);if(!p)return;
          pos=p.head;
        }
      }
      start(b,pos,pos);
    }else{
      // A zero-width source slice: clicking allocates only an editor, never a newline.
      const existing=[...placeholders].map(el=>blocks.get(el)!).find(b=>b.from===hit.offset);
      if(existing){const end=sessions.get(existing)?.view.state.doc.length ?? 0;start(existing,end,end);return;}
      const el=createDetachedEl(doc, 'span');el.hidden=true;
      host.insertBefore(el,hit.before ?? null);placeholders.add(el);
      const block={el,from:hit.offset,to:hit.offset,source:''};blocks.set(el,block);start(block,0,0);
    }
  }
  let blankDown:{x:number;y:number}|undefined;
  function click(ev:MouseEvent){
    if(ev.button!==0 || !o.allowed())return;
    const b=locate(ev);
    if(!b){
      if(blankDown && isBlank(ev) && Math.hypot(ev.clientX-blankDown.x,ev.clientY-blankDown.y)<5)enterBlank(ev);
      blankDown=undefined;return;
    }
    const link=(ev.target as HTMLElement).closest('a');
    if(link && (ev.ctrlKey||ev.metaKey)){
      const target=link.getAttribute('data-href')??link.getAttribute('href');
      if(target){ev.preventDefault();ev.stopPropagation();openLink(target);}return;
    }
    const pos=coords(b,ev);
    if(pos){ev.preventDefault();ev.stopPropagation();start(b,pos.anchor,pos.head);}
    else if(link){ev.preventDefault();ev.stopPropagation();}
  }
  function mouseup(ev:MouseEvent){
    if(ev.button || ev.ctrlKey || ev.metaKey || !o.allowed() || doc.getSelection()?.isCollapsed)return;
    const b=locate(ev),pos=b && coords(b,ev);if(b && pos)start(b,pos.anchor,pos.head);
  }
  function down(ev:MouseEvent){
    blankDown=undefined;
    if(o.allowed() && isBlank(ev)){
      blankDown={x:ev.clientX,y:ev.clientY};
      // Keep the existing CM session alive between down and click, without
      // taking over any text drag, link, control, or editor-native selection.
      ev.preventDefault();withinGesture=!!active;
    }else withinGesture=!!active && ev.button===0 && !!locate(ev) && !ev.ctrlKey && !ev.metaKey;
  }
  function releaseGesture(){
    if(!withinGesture)return;
    withinGesture=false;
    host.win.clearTimeout(blurTimer);blurTimer=host.win.setTimeout(()=>{if(active && !active.view.hasFocus)finish();else idle();},0);
  }
  content.addEventListener('mouseleave',releaseGesture);
  content.addEventListener('mousedown',down,true);
  content.addEventListener('click',click,true);content.addEventListener('mouseup',mouseup);
  content.addEventListener('mouseup',releaseGesture); // observe only; never cancel or redirect
  // Ordinary notes share one document, one caret and one undo history.
  // Preserve native postprocessor output for notes with embedded or unsupported blocks.
  if(peers.every(p=>p.block)){
    host.empty();blocks.clear();peers.length=0;
    const el=host.createDiv(),body=source(o.raw).slice(o.start);
    const block={el,from:o.start,to:source(o.raw).length,source:body};
    blocks.set(el,block);peers.push({root:el,block});start(block,0,0,false);
  }
  const release=o.hold();
  return {matches(file:TFile,path:string,text:string){return !failed && file===o.file && path===o.path && text===raw && o.allowed();},get occupied(){return !!active || !!pending || withinGesture;},finish,async flush(){finish();await Promise.resolve();await queue;return !failed;},dispose(){
    if(closed)return;
    closed=true;host.win.clearTimeout(blurTimer);content.removeEventListener('mouseup',releaseGesture);
    content.removeEventListener('mouseleave',releaseGesture);content.removeEventListener('mousedown',down,true);content.removeEventListener('click',click,true);content.removeEventListener('mouseup',mouseup);finish();
    queueMicrotask(()=>{void queue.finally(release);});
  }};
}
