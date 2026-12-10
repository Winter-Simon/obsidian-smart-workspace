import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from "obsidian";
import type { SmartFocusDecision } from "../focus/smart-focus-rules";
import type { SmartFocusResource, SmartFocusResourceRule } from "../focus/smart-focus-catalog";

export const SMART_TAG_STYLE = `
.sws-sf-tags{display:grid;gap:6px;min-width:0;font-size:12px}
.sws-sf-tag-row{display:grid;grid-template-columns:2.5em minmax(0,1fr);align-items:start;gap:6px}
.sws-sf-tag-row{animation:sws-sf-rules-in 180ms cubic-bezier(.2,.75,.25,1) both}
@keyframes sws-sf-rules-in{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:translateY(0)}}
@media(prefers-reduced-motion:reduce){.sws-sf-tag-row{animation:none}}
.sws-sf-mode-icons{display:flex;align-items:center;gap:2px}
.sws-sf-mode-icons button.sws-sf-icon{width:26px;height:26px;padding:4px;background:transparent;box-shadow:none!important;border:0;color:var(--text-muted);border-radius:5px;transition:background-color 160ms ease,color 160ms ease}
.sws-sf-mode-icons button[aria-pressed=true]{background:var(--background-modifier-hover);color:var(--text-normal)}
.sws-sf-mode-icons svg{width:15px;height:15px}
.sws-sf-tag-label{color:var(--text-muted);padding-top:4px;font-size:11px}
.sws-sf-tag-list{display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0}
.sws-sf-tag{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;padding:3px 5px;border-radius:5px;background:var(--background-modifier-hover);line-height:18px}
.sws-sf-tag-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sws-sf-tags svg{width:12px;height:12px}
.sws-sf-resource-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex:none}
.sws-sf-resource-icon img{display:block;width:14px;height:14px;object-fit:contain}
.sws-sf-tags button.sws-sf-icon{display:inline-flex;justify-content:center;align-items:center;background:none;box-shadow:none;border:0;color:var(--text-muted);padding:0;width:19px;height:21px;min-width:19px;border-radius:4px}
.sws-sf-tags button.sws-sf-icon:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
.sws-sf-tags button.sws-sf-exception{color:var(--text-warning,#a96943)}
.sws-sf-picker{border:1px solid var(--background-modifier-border);border-radius:7px;padding:7px;display:grid;gap:5px;min-width:0}
.sws-sf-picker input{width:100%;min-width:0;font-size:12px}
.sws-sf-picker-list{max-height:176px;overflow:auto;display:grid;gap:2px}
.sws-sf-picker-list button{display:flex;align-items:center;gap:7px;width:100%;min-width:0;justify-content:flex-start;background:none;box-shadow:none;border:0;padding:5px;height:auto;text-align:left;font-size:12px}
.sws-sf-picker-list button:hover{background:var(--background-modifier-hover)}
.sws-sf-picker-list button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sws-sf-note{font-size:11px;color:var(--text-muted);overflow-wrap:anywhere}
`;
export function sfEl<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls="", text=""): HTMLElementTagNameMap[K] {
  const el=createDetachedEl(parent.ownerDocument, tag);el.className=cls;if(text)el.textContent=text;parent.append(el);return el;
}
export function sfIcon(parent:HTMLElement, icon:string, label:string, action:()=>void):HTMLButtonElement {
  const b=sfEl(parent,"button","sws-sf-icon");b.type="button";b.title=label;b.setAttribute("aria-label",label);setIcon(b,icon);b.addEventListener("click",action);return b;
}
export function renderFocusResourceIcon(parent:HTMLElement,resource?:SmartFocusResource,kind?: "app"|"site"){
  const slot=sfEl(parent,"span","sws-sf-resource-icon");
  if(resource?.iconPng){const img=sfEl(slot,"img");img.src=resource.iconPng;img.alt="";img.onerror=()=>{slot.replaceChildren();setIcon(slot,resource.kind==="site"?"globe":"app-window")}}
  else setIcon(slot,(resource?.kind??kind)==="app"?"app-window":(resource?.kind??kind)==="site"?"globe":"circle-alert");
}
export function mountResourceTags(host: HTMLElement, options:{
  resources:readonly SmartFocusResource[];rules:readonly SmartFocusResourceRule[];
  defaultDecision?:SmartFocusDecision;
  inherited?:readonly SmartFocusResourceRule[];
  pending?:boolean; change(rules:SmartFocusResourceRule[]):void;
  explanation?(resource:SmartFocusResource,decision:SmartFocusDecision):string|undefined;
  legacy?:readonly {name:string;kind:"app"|"site";decision:SmartFocusDecision;remove():void}[];
}) {
  const root=sfEl(host,"div","sws-sf-tags");
  const index=new Map(options.resources.map(r=>[r.id,r]));
  let picker:HTMLElement|undefined, active:SmartFocusDecision|undefined;
  function close(){picker?.remove();picker=undefined;active=undefined}
  function open(decision:SmartFocusDecision){
    if(active===decision){close();return}close();active=decision;
    picker=sfEl(root,"div","sws-sf-picker");
    const search=sfEl(picker,"input");search.placeholder=t('smartFocus.searchResources');search.setAttribute("aria-label",decision==="allow"?t('smartFocus.searchAllowed'):t('smartFocus.searchBlocked'));
    const list=sfEl(picker,"div","sws-sf-picker-list");
    const paint=()=>{
      list.replaceChildren();
      const q=search.value.trim().toLowerCase();
      const candidates=options.resources.filter(r=>!r.archived&&!options.rules.some(x=>x.resourceId===r.id&&x.decision===decision)&&[r.name,...r.identities].some(v=>v.toLowerCase().includes(q)));
      if(!candidates.length)sfEl(list,"div","sws-sf-note",q?"没有匹配资源":"暂无可选资源，请先在设置中注册");
      for(const r of candidates){
        const b=sfEl(list,"button");b.type="button";renderFocusResourceIcon(b,r);sfEl(b,"span","",r.name);
        b.title=r.identities.join("、");b.onclick=()=>{close();options.change([...options.rules.filter(x=>x.resourceId!==r.id),{resourceId:r.id,decision}])};
      }
    };
    search.oninput=paint;search.onkeydown=e=>{if(e.key==="Escape"){e.stopPropagation();close()}else if(e.key==="Enter")e.preventDefault()};paint();search.focus({preventScroll:true});
  }
  for(const decision of (options.defaultDecision==="allow"?["deny","allow"]:["allow","deny"]) as SmartFocusDecision[]){
    const secondary=options.defaultDecision!==undefined&&decision===options.defaultDecision;
    const inherited=(options.inherited??[]).filter(r=>r.decision===decision&&!options.rules.some(x=>x.resourceId===r.resourceId));
    if(secondary)continue;
    const owner=root;
    const row=sfEl(owner,"div","sws-sf-tag-row");sfEl(row,"span","sws-sf-tag-label",decision==="allow"?t('smartFocus.allow'):t('smartFocus.deny'));
    const tags=sfEl(row,"div","sws-sf-tag-list");
    const tag=(name:string,kind:"app"|"site"|undefined,remove:()=>void,explanation?:string,resource?:SmartFocusResource)=>{
      const el=sfEl(tags,"span","sws-sf-tag");renderFocusResourceIcon(el,resource,kind);
      const n=sfEl(el,"span","sws-sf-tag-name",name);n.title=name;
      if(explanation){const info=sfIcon(el,"info",explanation,()=>{const note=root.querySelector(".sws-sf-explanation");if(note)note.remove();else sfEl(root,"div","sws-sf-note sws-sf-explanation",explanation)});info.classList.add("sws-sf-exception")}
      sfIcon(el,"x","移除 "+name,remove).disabled=!!options.pending;
    };
    for(const r of inherited){
      const resource=index.get(r.resourceId);if(!resource)continue;
      const el=sfEl(tags,"span","sws-sf-tag");renderFocusResourceIcon(el,resource);
      const n=sfEl(el,"span","sws-sf-tag-name",resource.name);n.title="继承规则："+resource.name;
      sfIcon(el,"lock-keyhole","继承规则 · 点击反向覆盖",()=>options.change([...options.rules.filter(x=>x.resourceId!==r.resourceId),{resourceId:r.resourceId,decision:decision==="allow"?"deny":"allow"}])).disabled=!!options.pending;
    }
    for(const r of options.rules.filter(r=>r.decision===decision)){
      const resource=index.get(r.resourceId);
      tag(resource?resource.name+(resource.archived?"（已归档）":""):"缺失资源 "+r.resourceId,resource?.kind,()=>options.change(options.rules.filter(x=>x.resourceId!==r.resourceId)),resource?options.explanation?.(resource,decision):t('smartFocus.fixReference'),resource);
    }
    for(const r of options.legacy??[])if(r.decision===decision)tag(r.name,r.kind,()=>r.remove(),"旧规则，直接按原进程名或域名匹配");
    sfIcon(tags,"plus",decision==="allow"?t('smartFocus.addAllowed'):t('smartFocus.addBlocked'),()=>open(decision)).disabled=!!options.pending;
  }
  return root;
}
