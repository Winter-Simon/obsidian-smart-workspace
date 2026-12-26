import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from "obsidian";
import { matchSmartFocusRule, normalizeForegroundApp, normalizeSmartFocusOverride, normalizeWebsiteHost, smartFocusEnabled,
  type ForegroundRules, type SmartFocusOverride, type SmartFocusRule, type SmartFocusDecision } from "../focus/smart-focus-rules";
import type { SmartHomepageSettings } from "../settings/model";
import { EMPTY_SMART_FOCUS_CATALOG, normalizeSmartFocusStrategy, resolveCatalogDefaults, resolveSmartFocusStrategy, changedResourceIdentities, projectSessionResources, applySessionResourceChange, type SmartFocusResourceRule, type SmartFocusCatalog } from "../focus/smart-focus-catalog";
import { SMART_TAG_STYLE, mountResourceTags, sfIcon } from "./smart-focus-tags";

export type SmartFocusDefaults = Pick<SmartHomepageSettings, "smartFocusEnabled" | "smartFocusAllowedApps" | "smartFocusAllowedSites" | "smartFocusDeniedApps" | "smartFocusDeniedSites"> & Partial<Pick<SmartHomepageSettings,"smartFocusCatalog">>;
export function smartFocusDefaults(settings: Partial<SmartHomepageSettings>): ForegroundRules {
  return resolveCatalogDefaults(settings.smartFocusCatalog??EMPTY_SMART_FOCUS_CATALOG,{ apps: settings.smartFocusAllowedApps ?? [], sites: settings.smartFocusAllowedSites ?? [],
    deniedApps: settings.smartFocusDeniedApps ?? [], deniedSites: settings.smartFocusDeniedSites ?? [] });
}
const STYLE = `
.sws-smart-focus-nested{margin-top:9px;min-width:0;border-top:1px solid var(--background-modifier-border);padding-top:6px}
.sws-smart-focus-nested .sws-smart-focus-toggle{display:flex;align-items:center;gap:7px;width:100%;min-height:28px;border:0;padding:3px 0;background:transparent;box-shadow:none;text-align:left;color:var(--text-muted);font:500 12px/1.4 var(--font-interface);cursor:pointer}
.sws-smart-focus-toggle .sws-smart-focus-summary{margin-left:auto;font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.sws-smart-focus-toggle .sws-smart-focus-chevron{color:var(--text-muted);transition:transform 150ms ease;display:flex}
.sws-smart-focus-toggle .sws-smart-focus-heading-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none}
.sws-smart-focus-toggle .sws-smart-focus-heading-icon svg{width:16px;height:16px;stroke-width:1.8}
.sws-smart-focus-nested[data-expanded=true] .sws-smart-focus-chevron{transform:rotate(90deg);transition-duration:180ms}
.sws-smart-focus-nested .sws-smart-focus-collapse{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows 150ms cubic-bezier(.2,.75,.25,1),opacity 120ms ease}
.sws-smart-focus-nested[data-expanded=true] .sws-smart-focus-collapse{grid-template-rows:1fr;opacity:1;transition-duration:180ms,150ms}
.sws-smart-focus-collapse>.sws-smart-focus-inner{overflow:hidden;min-height:0}
.sws-smart-focus-editor{display:grid;gap:8px;padding:7px 0 5px;min-width:0}
.sws-smart-focus-editor .sws-sf-tags-static .sws-sf-tag-row{animation:none}
.sws-smart-focus-editor .sws-smart-focus-mode{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--text-muted)}
.sws-smart-focus-editor .sws-smart-focus-rules{display:grid;gap:5px}
.sws-smart-focus-editor .sws-smart-focus-rule{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:7px;align-items:center;padding:6px 0;border-bottom:1px solid var(--background-modifier-border)}
.sws-smart-focus-editor .sws-smart-focus-rule svg,.sws-smart-focus-toggle svg{width:14px;height:14px}
.sws-smart-focus-editor .sws-smart-focus-rule-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--text-normal)}
.sws-smart-focus-editor .sws-smart-focus-note{font-size:11px;line-height:1.3;color:var(--text-muted);overflow-wrap:anywhere}
.sws-smart-focus-editor .sws-smart-focus-exception{color:var(--text-warning,#a96943)}
.sws-smart-focus-editor .sws-smart-focus-add{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:4px;align-items:center}
.sws-smart-focus-editor [hidden]{display:none!important}
.sws-smart-focus-editor .sws-smart-focus-add input{min-width:0;width:100%;font-size:12px}
.sws-smart-focus-editor select,.sws-smart-focus-editor button{min-width:0;max-width:100%;font-size:11px;height:28px;padding:0 5px}
.sws-smart-focus-editor select{background:transparent;border:0;box-shadow:none!important;text-align:right;color:var(--text-normal);cursor:pointer}
.sws-smart-focus-editor select:hover{background:var(--background-modifier-hover)}
.sws-smart-focus-editor .sws-smart-focus-error{font-size:11px;color:var(--text-error)}
.sws-smart-focus-mode .sws-sf-mode-icons{display:flex;gap:2px;flex:none}
.sws-smart-focus-mode .sws-sf-mode-icons button{width:26px;height:26px;padding:4px;background:transparent;box-shadow:none!important;border:0;color:var(--text-muted)}
.sws-smart-focus-mode .sws-sf-mode-icons button[aria-pressed=true]{background:var(--background-modifier-hover);color:var(--text-normal)}
.sws-sf-mode-icons svg{width:15px;height:15px}
.sws-smart-focus-editor .sws-sf-strategy-picker{display:inline-flex;min-width:0;max-width:100%;flex:none}
.sws-smart-focus-editor .sws-sf-strategy-trigger{display:inline-flex;align-items:center;justify-content:space-between;gap:7px;width:max-content;max-width:100%;min-width:0;height:28px;padding:0 8px;border:1px solid var(--background-modifier-border);border-radius:8px;background:var(--background-secondary);color:var(--text-normal);font-size:11px;white-space:nowrap;cursor:pointer;box-shadow:none}
.sws-smart-focus-editor .sws-sf-strategy-trigger:hover,.sws-smart-focus-editor .sws-sf-strategy-trigger[aria-expanded=true]{background:var(--background-modifier-hover);border-color:var(--background-modifier-border-hover)}
.sws-smart-focus-editor .sws-sf-strategy-trigger:focus-visible{outline:2px solid var(--interactive-accent);outline-offset:2px}
.sws-sf-strategy-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
.sws-sf-strategy-chevron{width:7px;height:7px;flex:none;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg) translateY(-1px);transition:transform 140ms ease}
.sws-sf-strategy-trigger[aria-expanded=true] .sws-sf-strategy-chevron{transform:rotate(225deg) translate(-1px,-1px)}
.sws-sf-strategy-menu{position:fixed;z-index:10000;display:grid;gap:2px;width:max-content;min-width:0;max-width:min(320px,calc(100vw - 20px));max-height:min(280px,calc(100vh - 20px));overflow:auto;overscroll-behavior:contain;padding:5px;border:1px solid var(--background-modifier-border);border-radius:10px;background:var(--background-primary);box-shadow:0 12px 28px rgba(0,0,0,.16)}
.sws-sf-strategy-menu[hidden]{display:none!important}
.sws-sf-strategy-menu.is-open{animation:sws-sf-strategy-in 140ms cubic-bezier(.2,.75,.25,1) both}
.sws-sf-strategy-menu.is-closing{pointer-events:none;animation:sws-sf-strategy-out 110ms ease-in both}
.sws-sf-strategy-option{display:flex;align-items:center;justify-content:space-between;gap:16px;min-width:0;width:100%;height:30px;padding:0 9px;border:0;border-radius:7px;background:transparent;color:var(--text-normal);font-size:11px;text-align:left;white-space:nowrap;cursor:pointer;box-shadow:none}
.sws-sf-strategy-option[aria-selected=true],.sws-sf-strategy-option:hover,.sws-sf-strategy-option:focus-visible{background:var(--background-modifier-hover);color:var(--text-accent);outline:none}
.sws-sf-strategy-option:disabled{opacity:.55;cursor:default}
@keyframes sws-sf-strategy-in{from{opacity:0;transform:translateY(-4px) scale(.99)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes sws-sf-strategy-out{from{opacity:1;transform:translateY(0) scale(1)}to{opacity:0;transform:translateY(-3px) scale(.99)}}
@media(prefers-reduced-motion:reduce){.sws-sf-strategy-chevron,.sws-sf-strategy-menu{animation:none!important;transition:none!important}}
@media(prefers-reduced-motion:reduce){.sws-smart-focus-nested .sws-smart-focus-collapse,.sws-smart-focus-nested .sws-smart-focus-chevron{transition:none!important}}
/* Keep host button defaults out of the body-mounted menu and mode switch. */
.sws-smart-focus-editor .sws-sf-mode-icons{position:relative;isolation:isolate;gap:2px}
.sws-smart-focus-editor .sws-sf-mode-icons::before{content:"";position:absolute;z-index:-1;inset:0 auto 0 0;width:26px;border-radius:6px;background:var(--background-modifier-hover);transform:translateX(0);transition:transform 160ms cubic-bezier(.2,.75,.25,1)}
.sws-smart-focus-editor .sws-sf-mode-icons[data-decision=deny]::before{transform:translateX(28px)}
.sws-smart-focus-editor .sws-sf-mode-icons button.sws-sf-icon[aria-pressed]{background:transparent!important;box-shadow:none!important}
.sws-smart-focus-editor .sws-sf-strategy-trigger{border:0!important;background:transparent;box-shadow:none!important;padding:0 5px;font:inherit;color:var(--text-normal)}
.sws-smart-focus-editor .sws-sf-strategy-trigger:hover,.sws-smart-focus-editor .sws-sf-strategy-trigger[aria-expanded=true]{background:var(--background-modifier-hover)}
body .sws-sf-strategy-menu{gap:1px;padding:4px;border-radius:9px;box-shadow:0 5px 16px rgba(0,0,0,.09);font-family:var(--sws-v1-ui-font,var(--font-interface));scrollbar-width:none}
body .sws-sf-strategy-menu button.sws-sf-strategy-option{height:27px;padding:0 8px;border:0!important;border-radius:5px;background:transparent!important;box-shadow:none!important;font:inherit;font-size:12px;justify-content:flex-start;gap:8px}
body .sws-sf-strategy-menu button.sws-sf-strategy-option:hover,body .sws-sf-strategy-menu button.sws-sf-strategy-option:focus-visible{background:var(--background-modifier-hover)!important}
body .sws-sf-strategy-menu button.sws-sf-strategy-option[aria-selected=true]{color:var(--text-accent);background:color-mix(in srgb,var(--interactive-accent) 8%,transparent)!important}
.sws-sf-strategy-option::after{content:"";width:12px;flex:none;margin-left:auto}
.sws-sf-strategy-option[aria-selected=true]::after{content:"✓";text-align:right}
@media(prefers-reduced-motion:reduce){.sws-smart-focus-editor .sws-sf-mode-icons::before{transition:none}}
${SMART_TAG_STYLE}
`;
let nextEditorId = 0;
function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const el = createDetachedEl(parent.ownerDocument, tag); el.className = cls; if (text) el.textContent = text; parent.append(el); return el;
}
function select(parent: HTMLElement, entries: readonly (readonly [string,string])[], label: string): HTMLSelectElement {
  const el = element(parent,"select"); el.setAttribute("aria-label",label);
  for (const [value,text] of entries) { const option = element(el,"option","",text); option.value=value; }
  return el;
}
export function inheritedRuleExplanation(rule: SmartFocusRule, defaults: ForegroundRules, scope: "todo" | "session"): { text: string; exception: boolean } {
  const inherited = matchSmartFocusRule(defaults,rule.kind,rule.value);
  const label = inherited.source==="todo" ? "待办" : inherited.source==="global" ? "全局" : "默认";
  if (inherited.source !== "default" && inherited.decision !== rule.decision) return {
    text: (rule.decision==="allow"?"例外允许":"例外禁止") + " · 覆盖" + label + (inherited.decision==="allow"?"白名单":"黑名单"), exception:true
  };
  if (inherited.source==="default") return {text:scope==="todo"?"此待办独有规则":"本次专注独有规则",exception:false};
  return {text:label+(inherited.decision==="allow"?t('smartFocus.allow'):t('smartFocus.deny'))+" · 独立指定",exception:false};
}

/** One editor for durable task rules and ephemeral active-session rules. */
export function mountSmartFocusRuleEditor(host: HTMLElement, options: {
  scope: "todo" | "session"; readDefaults(): { enabled: boolean; rules: ForegroundRules; todo?: SmartFocusOverride };
  readCatalog?(): SmartFocusCatalog;
  save(value: SmartFocusOverride): Promise<void>; onState?(value: SmartFocusOverride): void;
}) {
  const style=element(host,"style");style.textContent=STYLE;
  const root=element(host,"div","sws-smart-focus-editor");
  const modeRow=element(root,"label","sws-smart-focus-mode","智能专注策略");
  const mode=select(modeRow,[["inherit","继承"],["on","启用"],["off",t('focus.off')]],"智能专注策略");
  const rules=element(root,"div","sws-smart-focus-rules");
  const manual=element(root,"details");
  element(manual,"summary","sws-sf-note","手动添加进程名或域名");
  const add=element(manual,"div","sws-smart-focus-add");
  const kind=select(add,[["app","应用"],["site","网站"]],"规则类型");
  const input=element(add,"input");input.type="text";input.placeholder="选择或输入规则";input.setAttribute("aria-label","应用进程或网站域名");
  const suggestions=element(root,"datalist");suggestions.id="sws-smart-focus-suggestions-"+(++nextEditorId);input.setAttribute("list",suggestions.id);
  const addDecision=select(add,[["allow",t('smartFocus.allow')],["deny",t('smartFocus.deny')]],"新规则行为");
  const addButton=element(add,"button","","添加");addButton.type="button";
  const message=element(root,"div","sws-smart-focus-note");
  const error=element(root,"div","sws-smart-focus-error");error.setAttribute("role","status");error.hidden=true;
  let value=normalizeSmartFocusOverride(null), signature="", pending=false, disposed=false;
  const refreshSuggestions=()=>{
    const defaults=options.readDefaults().rules;
    const list=kind.value==="site"?[...defaults.sites,...defaults.deniedSites??[]]:[...defaults.apps,...defaults.deniedApps??[]];
    for(const rule of defaults.todoRules??[])if(rule.kind===kind.value)list.push(rule.value);
    suggestions.replaceChildren();
    for(const entry of [...new Set(list)]){const option=element(suggestions,"option");option.value=entry}
  };
  const paint=()=>{
    const defaults=options.readDefaults();
    mode.value=value.mode;mode.disabled=pending;
    const off=value.mode==="off";
    rules.hidden=off;manual.hidden=off;
    rules.replaceChildren();
    if(!off){
      const catalog=options.readCatalog?.()??EMPTY_SMART_FOCUS_CATALOG;
      const projection=projectSessionResources(catalog,value.rules);
      mountResourceTags(rules,{resources:catalog.resources,rules:projection.grouped,pending,defaultDecision:defaults.rules.defaultDecision??"deny",
        change:next=>{
          try{void persist({...value,rules:applySessionResourceChange(catalog,value.rules,projection.grouped,next)})}
          catch{error.textContent="规则数量已达上限";error.hidden=false}
        },
        explanation:(resource,decision)=>{
          const conflict=resource.identities.map(v=>inheritedRuleExplanation({kind:resource.kind,value:v,decision},defaults.rules,options.scope)).find(e=>e.exception);
          return conflict?.text;
        },
        legacy:projection.legacy.map(rule=>({name:rule.value,kind:rule.kind,decision:rule.decision,remove:()=>void persist({...value,rules:value.rules.filter(r=>r.kind!==rule.kind||r.value!==rule.value)})}))
      });
    }
    kind.disabled=input.disabled=addDecision.disabled=addButton.disabled=pending;
    refreshSuggestions();
    const inheritedEnabled=smartFocusEnabled(defaults.enabled,defaults.todo);
    const inheritedNote=value.mode==="inherit"?"继承"+(defaults.todo?.mode==="on"||defaults.todo?.mode==="off"?"待办":"全局")+"："+(inheritedEnabled?"已开启":"已关闭")+" · ":"";
    message.textContent=inheritedNote+(off?"已关闭追踪，保留独立规则。":options.scope==="todo"?"只影响当前待办的下次专注 · 自动保存":"仅本次会话生效 · 结束后自动失效");
    options.onState?.(value);
  };
  const persist=async(next: SmartFocusOverride)=>{
    if(pending||disposed)return;
    const before=value;value=normalizeSmartFocusOverride(next);pending=true;error.hidden=true;paint();
    try { await options.save(value); }
    catch { value=before; if(!disposed){error.textContent=t('focus.saveFailed');error.hidden=false;} }
    finally { pending=false;if(!disposed)paint(); }
  };
  const addRule=()=>{
    const k=kind.value==="site"?"site":"app";
    const id=k==="site"?normalizeWebsiteHost(input.value):normalizeForegroundApp(input.value);
    if(!id){error.textContent="请输入有效的域名或进程名";error.hidden=false;return}
    if(value.rules.some(r=>r.kind===k&&r.value===id)){error.textContent="规则已存在，可在上方修改";error.hidden=false;return}
    if(value.rules.length>=256){error.textContent="规则数量已达上限";error.hidden=false;return}
    const decision=addDecision.value==="deny"?"deny":"allow";
    input.value="";void persist({...value,rules:[...value.rules,{kind:k,value:id,decision}]});
  };
  mode.addEventListener("change",()=>void persist({...value,mode:mode.value as SmartFocusOverride["mode"]}));
  kind.addEventListener("change",()=>{input.value="";refreshSuggestions()});
  input.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.isComposing){event.preventDefault();event.stopPropagation();addRule()}});
  addButton.addEventListener("click",addRule);
  paint();
  return {
    update(raw: unknown){if(disposed)return;const next=normalizeSmartFocusOverride(raw),d=options.readDefaults();
      const nextSig=JSON.stringify([next,d,options.readCatalog?.()]);if(nextSig===signature)return;signature=nextSig;
      if(!pending){value=next;paint()}
    },
    dispose(){disposed=true;root.remove();style.remove();}
  };
}

function archivedTemplateName(name: string): string {
  return t('smartFocus.archivedTemplate', { name });
}

function mountTodoStrategyEditor(host:HTMLElement,options:{
  readDefaults():SmartFocusDefaults;save(value:SmartFocusOverride):Promise<void>;onSummary(text:string):void;
}){
  const style=element(host,"style");style.textContent=STYLE;
  const root=element(host,"div","sws-smart-focus-editor");
  const modeRow=element(root,"div","sws-smart-focus-mode",t('smartFocus.strategy'));
  const picker=element(modeRow,"div","sws-sf-strategy-picker");
  const trigger=element(picker,"button","sws-sf-strategy-trigger");trigger.type="button";
  trigger.setAttribute("role","combobox");trigger.setAttribute("aria-label",t('smartFocus.strategy'));
  trigger.setAttribute("aria-haspopup","listbox");trigger.setAttribute("aria-expanded","false");
  const triggerLabel=element(trigger,"span","sws-sf-strategy-label");
  element(trigger,"span","sws-sf-strategy-chevron");
  const doc=host.ownerDocument,win=doc.defaultView;
  const menu=element(doc.body,"div","sws-sf-strategy-menu");
  menu.id="sws-smart-focus-strategy-"+(++nextEditorId);
  menu.setAttribute("role","listbox");menu.setAttribute("aria-label",t('smartFocus.chooseStrategy'));
  menu.hidden=true;menu.inert=true;menu.setAttribute("aria-hidden","true");
  trigger.setAttribute("aria-controls",menu.id);
  const tags=element(root,"div");
  const error=element(root,"div","sws-smart-focus-error");error.setAttribute("role","status");error.hidden=true;
  const modeIcons=element(modeRow,"div","sws-sf-mode-icons");
  let value=normalizeSmartFocusOverride(null),signature="",pending=false,disposed=false,strategyMenuOpen=false;
  let queued:SmartFocusOverride|undefined;
  let lastCatalog:SmartFocusCatalog|undefined,catalogSignature="",defaultsSignature="",repaintAfterSave=false;
  const modeButtons=new Map<SmartFocusDecision,HTMLButtonElement>();
  modeIcons.setAttribute("role","group");modeIcons.setAttribute("aria-label",t('smartFocus.defaultBehavior'));
  for(const decision of ["allow","deny"] as const){
    const b=sfIcon(modeIcons,decision==="allow"?"lock-open":"lock",decision==="allow"?t('smartFocus.defaultAllow'):t('smartFocus.defaultDeny'),()=>requestDecision(decision));
    modeButtons.set(decision,b);
  }
  function renderDecision(decision:SmartFocusDecision){
    modeIcons.dataset.decision=decision;
    for(const [key,button] of modeButtons)button.setAttribute("aria-pressed",String(key===decision));
  }
  function requestDecision(decision:SmartFocusDecision){
    if(disposed||strategy().kind==="off")return;
    if(modeIcons.dataset.decision===decision)return;
    const s=strategy();
    void persist({...value,strategy:{...s,[s.kind==="custom"?"customDefaultDecision":"inheritedDefaultDecision"]:decision}});
  }
  function strategy(){
    return value.strategy??normalizeSmartFocusStrategy({kind:value.mode==="off"?"off":"default"});
  }
  function optionButtons(){
    return Array.from(menu.querySelectorAll<HTMLButtonElement>('button[role="option"]:not(:disabled)'));
  }
  function positionMenu(){
    const anchor=trigger.getBoundingClientRect();
    const viewportWidth=win?.innerWidth??doc.documentElement.clientWidth;
    const viewportHeight=win?.innerHeight??doc.documentElement.clientHeight;
    menu.style.minWidth=Math.max(0,Math.min(anchor.width,viewportWidth-20))+"px";
    const bounds=menu.getBoundingClientRect();
    const left=Math.max(10,Math.min(anchor.left,viewportWidth-bounds.width-10));
    const below=viewportHeight-anchor.bottom-10;
    const preferredTop=below>=bounds.height?anchor.bottom+4:anchor.top-bounds.height-4;
    const top=Math.max(10,Math.min(preferredTop,viewportHeight-bounds.height-10));
    menu.style.left=left+"px";menu.style.top=top+"px";
  }
  function openStrategyMenu(focusSelected=true){
    if(pending||disposed||strategyMenuOpen)return;
    strategyMenuOpen=true;menu.hidden=false;menu.inert=false;menu.removeAttribute("aria-hidden");
    menu.classList.remove("is-closing");menu.classList.add("is-open");
    trigger.setAttribute("aria-expanded","true");positionMenu();
    if(focusSelected){
      const selected=menu.querySelector<HTMLButtonElement>('button[role="option"][aria-selected="true"]');
      (selected??optionButtons()[0])?.focus({preventScroll:true});
    }
  }
  function closeStrategyMenu(restoreFocus=false){
    if(!strategyMenuOpen){if(restoreFocus)trigger.focus({preventScroll:true});return;}
    strategyMenuOpen=false;trigger.setAttribute("aria-expanded","false");
    menu.inert=true;menu.setAttribute("aria-hidden","true");
    menu.classList.remove("is-open");menu.classList.add("is-closing");
    const finish=()=>{if(!strategyMenuOpen){menu.hidden=true;menu.classList.remove("is-closing");}};
    const animations=menu.getAnimations(),animation=animations[animations.length-1];
    if(animation)void animation.finished.then(finish,finish);else finish();
    if(restoreFocus)trigger.focus({preventScroll:true});
  }
  function chooseStrategy(choice:string){
    const s=strategy();
    if(choice==="legacy-on"){closeStrategyMenu(true);return}
    const kind=choice.startsWith("template:")?"template":choice as "default"|"custom"|"off";
    const customDefaultDecision=s.customDefaultDecision??(s.kind==="custom"||s.customRules.length?"deny":kind==="custom"?"allow":undefined);
    const {inheritedDefaultDecision:_,...rest}=s;
    closeStrategyMenu(true);
    void persist({...value,mode:"inherit",strategy:{...rest,kind,...(customDefaultDecision?{customDefaultDecision}:{}),...(kind==="template"?{templateId:choice.slice(9)}:{})}});
  }
  const onTriggerClick=()=>strategyMenuOpen?closeStrategyMenu(true):openStrategyMenu();
  const onTriggerKeydown=(event:KeyboardEvent)=>{
    if(event.key==="ArrowDown"||event.key==="ArrowUp"||event.key==="Enter"||event.key===" "){
      event.preventDefault();if(!strategyMenuOpen)openStrategyMenu(false);
      const options=optionButtons(),selected=options.find(option=>option.getAttribute("aria-selected")==="true");
      (event.key==="ArrowUp"?options[options.length-1]:selected??options[0])?.focus({preventScroll:true});
    }else if(event.key==="Escape"&&strategyMenuOpen){event.preventDefault();closeStrategyMenu(true)}
  };
  const onMenuKeydown=(event:KeyboardEvent)=>{
    const options=optionButtons(),index=options.indexOf(doc.activeElement as HTMLButtonElement);
    if(event.key==="ArrowDown"){event.preventDefault();options[Math.min(options.length-1,Math.max(0,index+1))]?.focus({preventScroll:true})}
    else if(event.key==="ArrowUp"){event.preventDefault();options[index<=0?options.length-1:index-1]?.focus({preventScroll:true})}
    else if(event.key==="Home"){event.preventDefault();options[0]?.focus({preventScroll:true})}
    else if(event.key==="End"){event.preventDefault();options[options.length-1]?.focus({preventScroll:true})}
    else if(event.key==="Escape"){event.preventDefault();closeStrategyMenu(true)}
    else if(event.key==="Tab"){
      const focusables=Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'));
      const current=focusables.indexOf(trigger),target=focusables[current+(event.shiftKey?-1:1)]??trigger;
      event.preventDefault();closeStrategyMenu(false);target?.focus();
    }else if(event.key==="Enter"||event.key===" "){
      event.preventDefault();(doc.activeElement as HTMLButtonElement|null)?.click();
    }
  };
  const onOutsidePointer=(event:PointerEvent)=>{
    const target=event.target;
    if(strategyMenuOpen&&target instanceof Node&&!picker.contains(target)&&!menu.contains(target))closeStrategyMenu(false);
  };
  const onFocusIn=(event:FocusEvent)=>{
    const target=event.target;
    if(strategyMenuOpen&&target instanceof Node&&!picker.contains(target)&&!menu.contains(target))closeStrategyMenu(false);
  };
  const onViewportChange=()=>{if(strategyMenuOpen)positionMenu()};
  trigger.addEventListener("click",onTriggerClick);trigger.addEventListener("keydown",onTriggerKeydown);
  menu.addEventListener("keydown",onMenuKeydown);
  doc.addEventListener("pointerdown",onOutsidePointer);doc.addEventListener("focusin",onFocusIn);
  doc.addEventListener("scroll",onViewportChange,true);win?.addEventListener("resize",onViewportChange);
  function paint(animateTags=true){
    tags.classList.toggle("sws-sf-tags-static",!animateTags);
    const d=options.readDefaults(),catalog=d.smartFocusCatalog??EMPTY_SMART_FOCUS_CATALOG,s=strategy();
    const selected=s.kind==="template"?"template:"+s.templateId:s.kind==="default"&&value.mode==="on"?"legacy-on":s.kind;
    const entries:[string,string][]=[["off",t('focus.off')],["default",t('smartFocus.globalDefault')],...catalog.templates.filter(t=>!t.archived||t.id===s.templateId).map(t=>["template:"+t.id,t.archived ? archivedTemplateName(t.name) : t.name] as [string,string]),["custom",t('smartFocus.custom')]];
    if(selected==="legacy-on")entries.push(["legacy-on",t('smartFocus.legacyOn')]);
    if(s.kind==="template"&&!catalog.templates.some(t=>t.id===s.templateId))entries.push([selected,t('smartFocus.missingTemplate')]);
    triggerLabel.textContent=entries.find(entry=>entry[0]===selected)?.[1]??t('smartFocus.globalDefault');
    trigger.disabled=pending;trigger.setAttribute("aria-expanded",String(strategyMenuOpen));
    const focusedValue=(doc.activeElement as HTMLElement|null)?.dataset?.value;
    menu.replaceChildren();
    for(const [key,label] of entries){
      const option=element(menu,"button","sws-sf-strategy-option",label);option.type="button";
      option.dataset.value=key;option.setAttribute("role","option");option.setAttribute("aria-selected",String(key===selected));
      option.addEventListener("click",()=>{if(!pending)chooseStrategy(key)});
    }
    const off=s.kind==="off",custom=s.kind==="custom";
    modeIcons.hidden=off;tags.hidden=off;tags.replaceChildren();
    options.onSummary((entries.find(e=>e[0]===selected)?.[1]??t('smartFocus.globalDefault'))+(selected==="default"&&!d.smartFocusEnabled? ' · ' + t('focus.off') : ''));
    if(strategyMenuOpen){
      positionMenu();
      const target=optionButtons().find(option=>option.dataset.value===(focusedValue??selected))??optionButtons()[0];
      target?.focus({preventScroll:true});
    }
    if(off)return;
    const base=resolveSmartFocusStrategy(catalog,{...s,exceptions:[],customRules:[]},smartFocusDefaults(d),d.smartFocusEnabled);
    const rules=custom?s.customRules:s.exceptions;
    const defaultDecision=base.rules.defaultDecision??"deny";
    renderDecision(defaultDecision);
    const inherited=custom?[]:s.kind==="template"?catalog.templates.find(t=>t.id===s.templateId)?.rules??[]:catalog.defaultRules??[];
    const change=(next:SmartFocusResourceRule[])=>{
      const changed=changedResourceIdentities(catalog,rules,next);
      const legacy=custom?value.rules:value.rules.filter(r=>!changed.some(c=>c.kind===r.kind&&c.value===r.value));
      void persist({...value,rules:legacy,mode:selected==="legacy-on"?"on":"inherit",strategy:{...s,[custom?"customRules":"exceptions"]:next}});
    };
    mountResourceTags(tags,{resources:catalog.resources,rules,change,defaultDecision,inherited,
      explanation:(r,decision)=>{
        if(custom)return;
        const match=r.identities.map(id=>matchSmartFocusRule(base.rules,r.kind,id)).find(m=>m.source!=="default"&&m.decision!==decision);
        return match?"覆盖"+(s.kind==="template"?(catalog.templates.find(t=>t.id===s.templateId)?.name??"模板"):"全局")+(match.decision==="allow"?"白名单":"黑名单"):undefined;
      },
      legacy:custom?[]:value.rules.map(r=>({name:r.value,kind:r.kind,decision:r.decision,remove:()=>void persist({...value,rules:value.rules.filter(x=>x.kind!==r.kind||x.value!==r.value)})}))
    });
    if(base.missingTemplate)element(tags,"div","sws-sf-note",t('smartFocus.chooseAnotherTemplate'));
  }
  async function persist(next:SmartFocusOverride){
    if(disposed)return;
    closeStrategyMenu(false);
    let confirmed=value;
    value=normalizeSmartFocusOverride(next);
    error.hidden=true;
    if(pending){queued=value;paint(false);return}
    pending=true;root.setAttribute("aria-busy","true");paint(false);
    let submitted=value;
    try{
      for(;;){
        await options.save(submitted);
        confirmed=submitted;
        if(!queued)break;
        // Switching Inspectors is not cancellation. The already accepted edit
        // still belongs to the Todo identified by this editor's save closure.
        submitted=queued;queued=undefined;
      }
    }catch{
      // A dependent draft cannot be written over a failed earlier mutation.
      value=confirmed;
      if(!disposed){error.textContent=t('focus.saveFailed');error.hidden=false;repaintAfterSave=true}
    }finally{
      queued=undefined;pending=false;
      if(!disposed){
        root.removeAttribute("aria-busy");trigger.disabled=false;
        if(repaintAfterSave){repaintAfterSave=false;paint(false)}
      }
    }
  }
  paint();
  return {
    update(raw:unknown){
      if(disposed)return;
      const next=normalizeSmartFocusOverride(raw),sig=JSON.stringify(next);
      const {smartFocusCatalog,smartFocusEnabled,smartFocusAllowedApps,smartFocusAllowedSites,
        smartFocusDeniedApps,smartFocusDeniedSites}=options.readDefaults();
      // Runtime settings replace the catalog on edits. Avoid serializing all
      // registered PNG thumbnails on each unrelated Todo projection.
      const nextCatalogSignature=lastCatalog===smartFocusCatalog?catalogSignature:JSON.stringify(smartFocusCatalog)??"";
      const nextDefaultsSignature=JSON.stringify([smartFocusEnabled,smartFocusAllowedApps,smartFocusAllowedSites,smartFocusDeniedApps,smartFocusDeniedSites]);
      const defaultsChanged=nextCatalogSignature!==catalogSignature||nextDefaultsSignature!==defaultsSignature;
      lastCatalog=smartFocusCatalog;catalogSignature=nextCatalogSignature;defaultsSignature=nextDefaultsSignature;
      if(!defaultsChanged&&sig===signature)return;
      signature=sig;
      if(pending){repaintAfterSave||=defaultsChanged;return}
      closeStrategyMenu(false);value=next;paint();
    },
    dispose(retainView = false){
      disposed=true;closeStrategyMenu(false);
      trigger.removeEventListener("click",onTriggerClick);trigger.removeEventListener("keydown",onTriggerKeydown);menu.removeEventListener("keydown",onMenuKeydown);
      doc.removeEventListener("pointerdown",onOutsidePointer);doc.removeEventListener("focusin",onFocusIn);
      doc.removeEventListener("scroll",onViewportChange,true);win?.removeEventListener("resize",onViewportChange);
      menu.remove();
      if (!retainView) { root.remove(); style.remove(); }
    }
  };
}

export function mountInspectorSmartFocus(host: HTMLElement, options: {
  readDefaults(): SmartFocusDefaults; save(value: SmartFocusOverride): Promise<void>;
}) {
  const section=element(host,"section","sws-smart-focus-nested");section.dataset.expanded="false";
  const toggle=element(section,"button","sws-smart-focus-toggle");toggle.type="button";
  setIcon(element(toggle,"span","sws-smart-focus-heading-icon"),"scan-eye");element(toggle,"span","",t('smartFocus.heading'));
  const summary=element(toggle,"span","sws-smart-focus-summary");
  setIcon(element(toggle,"span","sws-smart-focus-chevron"),"chevron-right");
  const reveal=element(section,"div","sws-smart-focus-collapse"),inner=element(reveal,"div","sws-smart-focus-inner");
  reveal.id="sws-smart-focus-panel-"+(++nextEditorId);toggle.setAttribute("aria-controls",reveal.id);
  let expanded=false;
  const sync=()=>{section.dataset.expanded=String(expanded);toggle.setAttribute("aria-expanded",String(expanded));reveal.inert=!expanded;reveal.setAttribute("aria-hidden",String(!expanded))};
  toggle.addEventListener("click",()=>{expanded=!expanded;sync()});sync();
  const editor=mountTodoStrategyEditor(inner,{readDefaults:()=>options.readDefaults(),save:value=>options.save(value),onSummary:text=>{summary.textContent=text}});
  return {
    update: (value: unknown) => editor.update(value),
    dispose(retainView = false) {
      editor.dispose(retainView);
      if (!retainView) section.remove();
    },
  };
}
