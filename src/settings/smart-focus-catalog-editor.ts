import { Menu, setIcon } from "obsidian";
import { normalizeSmartFocusCatalog, EMPTY_SMART_FOCUS_CATALOG, changedResourceIdentities, type SmartFocusCatalog, type SmartFocusResource, type SmartFocusTemplate } from "../focus/smart-focus-catalog";
import { normalizeForegroundApp, normalizeWebsiteHost } from "../focus/smart-focus-rules";
import { SMART_TAG_STYLE, mountResourceTags, sfEl, sfIcon, renderFocusResourceIcon } from "../render/smart-focus-tags";
import type { SmartHomepageSettings } from "./model";
import type { SmartFocusSettingsHost, SmartFocusProductPatch } from "./smart-focus-settings";
import { discoverWindowsFocusApps, focusAppFromExeFilename, readWindowsFocusAppIcon, readWindowsFocusExeIcon, type AppDiscoverySource, type DiscoveredFocusApp } from "../focus/windows-app-discovery";
import { readSiteIcon, decodeSiteIcon } from "./smart-focus-site-icon";
import { requestBrowserFavicon } from "../focus/smart-focus-browser-icon";

const STYLE=SMART_TAG_STYLE+`
.sws-sf-catalog{display:grid;gap:12px;width:100%;min-width:0;font-size:13px;text-align:left;align-items:stretch;justify-items:stretch}
.sws-sf-catalog-controls{margin:0;padding:0;border:0;min-inline-size:0}
.sws-sf-catalog h4{margin:0;font-size:13px;font-weight:600}
.sws-sf-catalog .sws-sf-line{display:flex;gap:8px;align-items:center;justify-content:flex-start;flex-wrap:wrap;text-align:left}
.sws-sf-catalog .sws-sf-grow{flex:1 1 100px;min-width:0;text-align:left}
.sws-sf-catalog .sws-sf-section{display:grid;gap:8px;min-width:0;padding:12px 0;border-top:1px solid var(--background-modifier-border)}
.sws-active-settings .sws-sf-catalog .sws-sf-section{padding:6px 0;border:0;background:transparent}
.sws-sf-template-fold>summary{display:flex;align-items:center;gap:8px;list-style:none;cursor:pointer;padding:6px 2px;font-weight:600}
.sws-sf-template-fold>summary::-webkit-details-marker{display:none}
.sws-sf-fold-chevron{display:flex;color:var(--text-muted)}
.sws-sf-fold-chevron svg{width:16px;height:16px}
.sws-sf-template-fold[open] .sws-sf-fold-chevron{transform:rotate(90deg)}
.sws-sf-template-list{padding-inline-start:10px;border-inline-start:2px solid var(--background-modifier-border);margin:4px 0}
.sws-sf-template-row,.sws-sf-dialog-actions{display:flex;align-items:center;gap:8px}
.sws-sf-dialog-actions{justify-content:flex-end;margin-top:6px}
.sws-sf-catalog button.sws-sf-template-entry,.sws-sf-catalog button.sws-sf-template-create{background:transparent;box-shadow:none;border:0;padding:5px 7px;height:auto;min-height:28px;text-align:start}
.sws-sf-catalog button.sws-sf-template-entry{flex:1;min-width:0;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.sws-sf-catalog button.sws-sf-template-create{color:var(--text-accent)}
.sws-sf-catalog button.sws-sf-template-entry:hover,.sws-sf-catalog button.sws-sf-template-create:hover{background:var(--background-modifier-hover)}
.sws-sf-resource-list{max-height:12rem;overflow:auto;scrollbar-gutter:stable}
.sws-sf-resource-list .sws-sf-note{margin-inline-start:8px}
.sws-sf-catalog .sws-sf-resource-list .sws-sf-item{padding:2px 0}
.sws-sf-catalog .sws-sf-jump{padding:0 2px;border:0;box-shadow:none;background:transparent;color:var(--text-accent)}
.sws-sf-catalog .sws-sf-resource-dialog{margin:auto;width:min(28rem,90vw);max-height:82vh;overflow:auto;padding:18px;border:1px solid var(--background-modifier-border);border-radius:10px;background:var(--background-primary);color:var(--text-normal)}
.sws-sf-resource-dialog::backdrop{background:#0004}
.sws-sf-catalog .sws-sf-resource-dialog .sws-sf-form{padding:6px 0;border:0}
.sws-sf-catalog .sws-sf-mode-icons button[aria-pressed=true]{color:var(--text-accent);background:var(--background-modifier-hover);font-weight:600}
.sws-sf-catalog .sws-sf-form{display:grid;gap:6px;padding:8px;border:1px solid var(--background-modifier-border);border-radius:7px}
.sws-sf-catalog input,.sws-sf-catalog select{min-width:0;max-width:100%;font-size:12px}
.sws-sf-catalog .sws-sf-item{display:grid;gap:6px;padding:7px 0;border-bottom:1px solid var(--background-modifier-border)}
.sws-sf-catalog .sws-sf-item-name{overflow-wrap:anywhere;font-weight:500}
.sws-sf-catalog button{font-size:12px}
.sws-sf-catalog .sws-sf-resource-actions{display:flex;align-items:center;gap:4px;flex:none}
.sws-sf-catalog .sws-sf-resource-actions button{display:grid;place-items:center;width:30px;height:30px;min-width:30px;padding:0;color:var(--text-muted);background:transparent;box-shadow:none;border:0;border-radius:6px}
.sws-sf-catalog .sws-sf-resource-actions button svg{width:16px;height:16px}
.sws-sf-catalog .sws-sf-resource-actions button:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
.sws-sf-catalog .sws-sf-resource-actions button[data-danger]:hover{color:var(--text-error)}
.sws-sf-catalog .sws-sf-resource-actions button[data-removing] svg{display:none}
.sws-sf-catalog .sws-sf-resource-actions button[data-removing]::after{content:"";width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:sws-sf-removing .75s linear infinite}
@keyframes sws-sf-removing{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.sws-sf-catalog .sws-sf-resource-actions button[data-removing]::after{animation:none}}
.sws-sf-catalog [hidden]{display:none!important}
`;
const legacyKeys=["smartFocusAllowedApps","smartFocusAllowedSites","smartFocusDeniedApps","smartFocusDeniedSites"] as const;
function newCatalogId():string {
  return "sf-"+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
}
export function mountSmartFocusCatalogEditor(parent:HTMLElement,read:()=>Partial<SmartHomepageSettings>,host:SmartFocusSettingsHost,connectBrowser?:()=>void){
  sfEl(parent,"style").textContent=STYLE;
  const root=sfEl(parent,"div","sws-sf-catalog");
  let busy=false, showArchived=false;
  let catalog=normalizeSmartFocusCatalog(read().smartFocusCatalog??EMPTY_SMART_FOCUS_CATALOG);
  const message=sfEl(root,"div","sws-sf-note");message.setAttribute("role","status");message.hidden=true;
  // All actions in this editor are native form controls. Disable them as a
  // group while deleting without making every catalog element inert.
  const content=sfEl(root,"fieldset","sws-sf-catalog sws-sf-catalog-controls");
  function btn(parent:HTMLElement,label:string,action:()=>void){const b=sfEl(parent,"button","",label);b.type="button";b.disabled=busy;b.onclick=action;return b}
  let resourceDialog: HTMLDialogElement | undefined;
  function fail(text:string){
    const status = resourceDialog?.querySelector<HTMLElement>('[role=alert]') ?? message;
    status.textContent=text; status.hidden=false;
  }
  function removeTemplate(template:SmartFocusTemplate){
    if(host.resourceDeletionBlocked?.()){fail("请先结束当前专注，再删除模板。");return}
    const count=host.templateTodoReferences?.(template.id);
    if(count==null){fail("无法核查待办引用，暂不能安全删除。");return}
    if(count>0){fail("此模板仍被 "+count+" 个待办引用，请先切换相关待办策略。");return}
    const dialog=sfEl(root,"dialog");
    dialog.setAttribute("aria-label","删除模板");
    sfEl(dialog,"p","","删除模板 "+template.name+"？模板中的规则将一并删除，历史专注记录不变。");
    const actions=sfEl(dialog,"div","sws-sf-line");
    const cancel=btn(actions,"取消",()=>dialog.close());
    btn(actions,"确认删除",()=>{
      dialog.close();
      if(host.resourceDeletionBlocked?.()||host.templateTodoReferences?.(template.id)!==0){fail("待办引用或专注状态已改变，请重新核查。");return}
      void save({...catalog,templates:catalog.templates.filter(t=>t.id!==template.id)},{});
    });
    dialog.addEventListener("close",()=>dialog.remove(),{once:true});
    dialog.showModal();
    cancel.focus();
  }
  function removeResource(resource:SmartFocusResource,button:HTMLButtonElement){
    if(busy)return;
    if(host.resourceDeletionBlocked?.()){fail("请先结束当前专注，再删除资源。");return}
    // Only the queued runtime sweep can establish which Todo references exist.
    if(!host.deleteResourceReferences){fail("当前工作区不支持安全级联清理，资源未删除。");return}
    let nextCatalog=catalog,removedRules=0;
    const assertAllowed=()=>{
      if(host.resourceDeletionBlocked?.())throw new Error("请先结束当前专注，再删除资源。");
    };
    const persistCatalog=async()=>{
      assertAllowed();
      // Build the catalog patch inside the host's serialized save queue so an earlier queued catalog edit is not overwritten.
      const patch=()=>{
        const current=normalizeSmartFocusCatalog(read().smartFocusCatalog??catalog);
        const defaults=current.defaultRules??[];
        removedRules=(current.defaultRules??[]).filter(rule=>rule.resourceId===resource.id).length+
          current.templates.reduce((sum,t)=>sum+t.rules.filter(rule=>rule.resourceId===resource.id).length,0);
        nextCatalog=normalizeSmartFocusCatalog({
          ...current,
          resources:current.resources.filter(r=>r.id!==resource.id),
          ...(current.defaultRules?{defaultRules:defaults.filter(rule=>rule.resourceId!==resource.id)}:{}),
          templates:current.templates.map(t=>({...t,rules:t.rules.filter(rule=>rule.resourceId!==resource.id)})),
        });
        return {smartFocusCatalog:nextCatalog};
      };
      // The host repeats the Focus guard inside its serialized settings-save queue.
      await host.save(patch,assertAllowed);
    };
    busy=true;button.dataset.removing="";content.disabled=true;content.setAttribute("aria-busy","true");
    fail("正在删除「"+resource.name+"」并清理引用…");
    void (async()=>{
      try{
        const cleaned=await host.deleteResourceReferences!(resource.id,persistCatalog);
        catalog=nextCatalog;
        fail("已删除资源「"+resource.name+"」"+(cleaned?"，清理 "+cleaned+" 条待办/循环系列引用":"")+
          (removedRules?"，移除 "+removedRules+" 条目录规则":"")+"。");
      }catch(error){
        fail(error instanceof Error?error.message:"删除失败，资源仍保留，可重试。");
      }finally{
        busy=false;content.disabled=false;content.removeAttribute("aria-busy");
        paint();
      }
    })();
  }
  async function save(next:SmartFocusCatalog,extra:SmartFocusProductPatch={},after?:()=>void){
    if(busy)return;const previous=catalog,normalized=normalizeSmartFocusCatalog(next);busy=true;message.hidden=true;catalog=normalized;paint();
    let stale=false;
    const readCurrent=()=>normalizeSmartFocusCatalog(read().smartFocusCatalog??EMPTY_SMART_FOCUS_CATALOG);
    try{
      await host.save(()=>{
        // A different settings surface may have deleted a resource while this one was open.
        // Check inside the settings queue so an old full-catalog edit cannot recreate it.
        stale=JSON.stringify(readCurrent())!==JSON.stringify(previous);
        if(stale)throw new Error("资源目录已更新");
        return {...extra,smartFocusCatalog:normalized};
      });
      after?.();
    }catch{
      catalog=readCurrent();
      if(stale)resourceDialog?.close();
      fail(stale?"资源目录已更新，已刷新列表，请重试。":"保存失败，原配置已恢复");
    }finally{busy=false;paint()}
  }
  function heading(parent:HTMLElement,title:string,actionLabel?:string,action?:()=>void){
    const row=sfEl(parent,"div","sws-sf-line");sfEl(row,"h4","sws-sf-grow",title);if(actionLabel&&action)btn(row,actionLabel,action);return row
  }
  function input(parent:HTMLElement,label:string,value=""){const el=sfEl(parent,"input");el.type="text";el.placeholder=label;el.setAttribute("aria-label",label);el.value=value;return el}
  function openCatalogDialog(label:string, render:(dialog:HTMLDialogElement)=>void){
    if(resourceDialog?.open || busy)return;
    resourceDialog?.remove();
    const dialog=sfEl(root,"dialog","sws-sf-resource-dialog");
    resourceDialog=dialog;
    dialog.setAttribute("aria-label",label);
    heading(dialog,label);
    const error=sfEl(dialog,"div","sws-sf-note");
    error.setAttribute("role","alert");error.hidden=true;
    dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault()});
    dialog.addEventListener("close",()=>{dialog.remove();if(resourceDialog===dialog)resourceDialog=undefined},{once:true});
    render(dialog);
    dialog.showModal();
  }
  function openResourceEditor(existing?:SmartFocusResource){
    openCatalogDialog(existing?"编辑资源":"注册资源", dialog=>resourceForm(dialog,existing));
  }
  function resourceForm(parent:HTMLDialogElement,existing?:SmartFocusResource){
    const form=sfEl(parent,"div","sws-sf-form"),row=sfEl(form,"div","sws-sf-line");
    const kind=sfEl(row,"select");kind.setAttribute("aria-label","资源类型");for(const [v,t] of [["app","应用"],["site","网站"]]){const o=sfEl(kind,"option","",t);o.value=v}
    kind.value=existing?.kind??"app";kind.disabled=!!existing;
    const name=input(row,"资源名称",existing?.name);name.classList.add("sws-sf-grow");
    const ids=input(form,"进程名或域名（逗号分隔）",existing?.identities.join("，"));
    const discovery=sfEl(form,"div","sws-sf-form");
    const tools=sfEl(discovery,"div","sws-sf-line");
    const results=sfEl(discovery,"div","sws-sf-picker-list");
    let request=0,iconRequest=0,iconPending=false,iconPng=existing?.iconPng;
    const iconStatus=sfEl(form,"div","sws-sf-note");iconStatus.setAttribute("role","status");
    const preview=sfEl(row,"span");
    const refreshIcon=()=>{preview.replaceChildren();renderFocusResourceIcon(preview,{id:"preview",kind:kind.value==="site"?"site":"app",name:name.value,identities:[],iconPng})};
    refreshIcon();
    async function loadIcon(promise:Promise<string|undefined>,kindAtRequest=kind.value){
      const token=++iconRequest;iconPending=true;iconStatus.textContent="正在获取图标…";
      const next=await promise.catch(()=>undefined);
      if(token!==iconRequest||!form.isConnected||kind.value!==kindAtRequest)return;
      iconPending=false;
      if(next){iconPng=next;refreshIcon();iconStatus.textContent="图标已获取 · 保存资源后生效"}else iconStatus.textContent="图标获取失败 · 保留原图标";
    }
    function choose(app:DiscoveredFocusApp){
      if(!name.value.trim())name.value=app.name;
      const current=ids.value.split(/[,，;；\n]+/).map(s=>s.trim()).filter(Boolean);
      if(!current.some(s=>normalizeForegroundApp(s)===app.identity))ids.value=[...current,app.identity].join("，");
      results.replaceChildren();
    }
    async function scan(source:AppDiscoverySource){
      const token=++request;
      results.replaceChildren();sfEl(results,"div","sws-sf-note","正在读取应用…");
      const found=await discoverWindowsFocusApps(source);
      if(token!==request||!form.isConnected||kind.value!=="app")return;
      results.replaceChildren();
      if(found.status!=="ok"){sfEl(results,"div","sws-sf-note",found.status==="unavailable"?"当前环境不支持 Windows 应用枚举，请选择 EXE 或手动注册":"应用枚举失败，请选择 EXE 或手动注册");return}
      const candidates=found.apps.filter(a=>!catalog.resources.some(r=>r.id!==existing?.id&&r.kind==="app"&&r.identities.includes(a.identity)));
      const search=sfEl(results,"input");search.placeholder="搜索应用";search.setAttribute("aria-label","搜索发现的应用");
      const list=sfEl(results,"div","sws-sf-picker-list");
      const paintList=()=>{
        list.replaceChildren();const q=search.value.trim().toLowerCase(),visible=candidates.filter(a=>a.name.toLowerCase().includes(q)||a.identity.includes(q));
        for(const app of visible){const b=btn(list,app.name,()=>{choose(app);void loadIcon(readWindowsFocusAppIcon(app.identity,source))});b.title=app.identity+".exe";sfEl(b,"span","sws-sf-note",app.identity+".exe")}
        if(!visible.length)sfEl(list,"div","sws-sf-note","暂无未注册的匹配应用");
      };
      search.oninput=paintList;paintList();
    }
    btn(tools,"正在运行",()=>void scan("running"));
    btn(tools,"开始菜单",()=>void scan("installed"));
    const exe=sfEl(discovery,"input");exe.type="file";exe.accept=".exe";exe.hidden=true;
    exe.onchange=()=>{const file=exe.files?.[0];if(file){const app=focusAppFromExeFilename(file.name);if(app){choose(app);void loadIcon(readWindowsFocusExeIcon(file))}else fail("请选择 EXE 文件")}exe.value=""};
    btn(tools,"选择 EXE",()=>exe.click());
    const siteTools=sfEl(form,"div","sws-sf-line");
    btn(siteTools,"获取网站图标",()=>{
      const domain=ids.value.split(/[,，;；\n]+/)[0].trim();
      if(!normalizeWebsiteHost(domain)){fail("请先填写有效域名");return}
      const cancel=new AbortController();
      // Start the site fallback concurrently, but give browser cache a chance
      // even when the extension worker is asleep. First real icon wins.
      const jobs=[Promise.resolve().then(()=>requestBrowserFavicon(read().smartFocusBrowserKey,domain,undefined,8000,undefined,cancel.signal)),readSiteIcon(domain,form.ownerDocument)];
      const icon=new Promise<string|undefined>(resolve=>{
        let remaining=jobs.length,done=false;
        for(const job of jobs)void job.catch(()=>undefined).then(result=>{
          if(done)return;
          if(result||--remaining===0){done=true;cancel.abort();resolve(result)}
        });
      });
      void loadIcon(icon,"site");
    });
    const iconFile=sfEl(siteTools,"input");iconFile.type="file";iconFile.accept="image/png,image/jpeg,image/webp,image/x-icon,.ico";iconFile.hidden=true;
    iconFile.onchange=()=>{const file=iconFile.files?.[0];if(file)void loadIcon(decodeSiteIcon(file,form.ownerDocument),"site");iconFile.value=""};
    btn(siteTools,"选择图标",()=>iconFile.click());
    sfEl(siteTools,"span","sws-sf-note","优先读取网站公开图标路径与主页声明；浏览器缓存作为补充");
    function syncDiscovery(){request++;iconRequest++;iconPending=false;iconStatus.textContent="";results.replaceChildren();discovery.hidden=kind.value!=="app";siteTools.hidden=kind.value!=="site";refreshIcon()}
    kind.onchange=syncDiscovery;syncDiscovery();
    sfEl(form,"div","sws-sf-note","应用填写 EXE 文件名；网站填写域名。主域名与 www 入口可匹配，其他子域仍按明确规则处理。");
    const actions=sfEl(form,"div","sws-sf-line");
    btn(actions,"保存资源",()=>{
      if(iconPending){fail("正在读取图标，请稍后保存");return}
      const k=kind.value==="site"?"site":"app",normalize=k==="app"?normalizeForegroundApp:normalizeWebsiteHost;
      const raw=ids.value.split(/[,，;；\n]+/).map(s=>s.trim()).filter(Boolean),values=raw.map(normalize);
      if(!name.value.trim()||name.value.trim().length>100||!raw.length||raw.length>256||values.some(v=>!v)){fail("请输入有效名称与进程名或域名");return}
      const identities=[...new Set(values as string[])];
      if(catalog.resources.some(r=>r.id!==existing?.id&&r.kind===k&&r.identities.some(v=>identities.includes(v)))){fail("该标识已被其他资源注册，请编辑原资源");return}
      if(!existing&&catalog.resources.length>=256){fail("资源数量已达上限");return}
      const resource:SmartFocusResource={id:existing?.id??newCatalogId(),kind:k,name:name.value.trim(),identities,...(iconPng?{iconPng}:{}),...(existing?.archived?{archived:true as const}:{})};
      void save({...catalog,resources:existing?catalog.resources.map(r=>r.id===existing.id?resource:r):[...catalog.resources,resource]}, {},()=>parent.close());
    });
    btn(actions,"取消",()=>{if(!busy)parent.close()});
  }
  function defaultSelector(parent:HTMLElement,value:"allow"|"deny",change:(v:"allow"|"deny")=>void){
    const row=sfEl(parent,"div","sws-sf-line");sfEl(row,"span","sws-sf-grow sws-sf-note","未指定规则");
    const controls=sfEl(row,"div","sws-sf-mode-icons"); controls.setAttribute("role","group"); controls.setAttribute("aria-label","未匹配规则时");
    for(const v of ["allow","deny"] as const){
      const b=btn(controls,v==="allow"?"宽松":"严格",()=>{
        controls.querySelectorAll("button").forEach(el=>el.setAttribute("aria-pressed",String(el===b)));change(v);
      });b.setAttribute("aria-pressed",String(v===value));b.disabled=busy;
    }
    return controls;
  }
  function openTemplateEditor(existing?:SmartFocusTemplate){
    openCatalogDialog(existing?"编辑模板":"新建模板", dialog=>{
      const form=sfEl(dialog,"div","sws-sf-form");
      const name=input(form,"模板名称",existing?.name);
      let decision=existing?(existing.defaultDecision??"deny"):"allow" as "allow"|"deny";
      let rules=existing?.rules??[];
      defaultSelector(form,decision,value=>{decision=value;paintRules()});
      const ruleList=sfEl(form,"div");
      function paintRules(){
        ruleList.replaceChildren();
        mountResourceTags(ruleList,{resources:catalog.resources,rules,defaultDecision:decision,
          change:next=>{rules=next;paintRules()}});
      }
      paintRules();
      const actions=sfEl(form,"div","sws-sf-dialog-actions");
      btn(actions,"取消",()=>{if(!busy)dialog.close()});
      btn(actions,"保存模板",()=>{
        const title=name.value.trim();
        if(!title||title.length>100){fail("请输入 1 至 100 个字符的模板名称");name.focus();return}
        if(!existing&&catalog.templates.length>=256){fail("模板数量已达上限");return}
        const template:SmartFocusTemplate={...existing,id:existing?.id??newCatalogId(),name:title,rules,defaultDecision:decision};
        const templates=existing?catalog.templates.map(t=>t.id===existing.id?template:t):[...catalog.templates,template];
        void save({...catalog,templates},{},()=>dialog.close());
      }).classList.add("mod-cta");
    });
  }
  let templateOpen = false;
  function paint(){
    content.replaceChildren();
    const resourceSection=sfEl(content,"section","sws-sf-section");
    heading(resourceSection,"进程注册表","注册",()=>openResourceEditor());
    const browserHint=sfEl(resourceSection,"div","sws-sf-line sws-sf-note");
    sfEl(browserHint,"span","","按进程识别应用；按网站识别需启用浏览器扩展。");
    if(connectBrowser)btn(browserHint,"浏览器设置",connectBrowser).classList.add("sws-sf-jump");
    const resourceList=sfEl(resourceSection,"div","sws-sf-resource-list");
    for(const r of catalog.resources.filter(x=>!x.archived||showArchived)){
      const item=sfEl(resourceList,"div","sws-sf-item"),row=sfEl(item,"div","sws-sf-line");
      renderFocusResourceIcon(row,r);
      const text=sfEl(row,"div","sws-sf-grow");sfEl(text,"span","sws-sf-item-name",r.name+(r.archived?"（已归档）":""));sfEl(text,"span","sws-sf-note",r.identities.join("、"));
      const actions=sfEl(row,"div","sws-sf-resource-actions");
      sfIcon(actions,"pencil","编辑",()=>openResourceEditor(r)).disabled=busy;
      sfIcon(actions,r.archived?"archive-restore":"archive",r.archived?"恢复":"归档",()=>void save({...catalog,resources:catalog.resources.map(x=>x.id!==r.id?x:{...x,archived:x.archived?undefined:true})})).disabled=busy;
      const remove:HTMLButtonElement=sfIcon(actions,"trash-2","删除",()=>removeResource(r,remove));remove.disabled=busy;remove.dataset.danger="";
    }
    if(!catalog.resources.some(r=>!r.archived))sfEl(resourceSection,"div","sws-sf-note","暂无已注册资源");
    const defaultsSection=sfEl(content,"div","sws-sf-section");
    heading(defaultsSection,"全局默认规则");
    sfEl(defaultsSection,"div","sws-sf-note","未匹配规则时，宽松继续计时，严格视为离开。");
    defaultSelector(defaultsSection,catalog.defaultDecision??"deny",v=>void save({...catalog,defaultDecision:v}));
    const legacy=legacyKeys.flatMap((key,i)=>(read()[key]??[]).map(name=>({name,kind:(i%2?"site":"app"),decision:(i<2?"allow":"deny"),remove:()=>void save(catalog,{[key]:(read()[key]??[]).filter(x=>x!==name)})} as const)));
    mountResourceTags(defaultsSection,{resources:catalog.resources,rules:catalog.defaultRules??[],legacy,defaultDecision:catalog.defaultDecision??"deny",change:rules=>{
      const changed=changedResourceIdentities(catalog,catalog.defaultRules??[],rules);
      const patch:SmartFocusProductPatch={};
      legacyKeys.forEach((key,i)=>{
        const kind=i%2?"site":"app",normalize=kind==="site"?normalizeWebsiteHost:normalizeForegroundApp;
        const prior=read()[key]??[],next=prior.filter(v=>!changed.some(r=>r.kind===kind&&r.value===normalize(v)));
        if(next.length!==prior.length)patch[key]=next;
      });
      void save({...catalog,defaultRules:rules},patch);
    }});
    const fold=sfEl(content,"details","sws-sf-template-fold");
    fold.open=templateOpen;
    fold.ontoggle=()=>{if(fold.isConnected)templateOpen=fold.open};
    const visibleTemplates=catalog.templates.filter(t=>!t.archived||showArchived);
    const summary=sfEl(fold,"summary");
    sfEl(summary,"span","sws-sf-grow","模板");
    sfEl(summary,"span","sws-sf-note",String(visibleTemplates.length));
    setIcon(sfEl(summary,"span","sws-sf-fold-chevron"),"chevron-right");
    const list=sfEl(fold,"div","sws-sf-template-list");
    for(const t of visibleTemplates){
      const row=sfEl(list,"div","sws-sf-template-row");
      const edit=btn(row,"",()=>openTemplateEditor(t));
      edit.className="sws-sf-template-entry";
      edit.setAttribute("aria-label","编辑模板 "+t.name);
      sfEl(edit,"span","sws-sf-item-name",t.name+(t.archived?"（已归档）":""));
      sfEl(edit,"span","sws-sf-note",(t.defaultDecision==="allow"?"宽松":"严格")+" · "+t.rules.length+" 项规则");
      const actions=sfEl(row,"div","sws-sf-resource-actions");
      const more=sfIcon(actions,"ellipsis","管理模板 "+t.name,()=>{
        const menu=new Menu();
        menu.addItem(i=>i.setTitle(t.archived?"恢复模板":"归档模板").setIcon(t.archived?"archive-restore":"archive").onClick(()=>void save({...catalog,templates:catalog.templates.map(x=>x.id!==t.id?x:{...x,archived:x.archived?undefined:true})})));
        menu.addItem(i=>i.setTitle("删除模板").setIcon("trash-2").onClick(()=>removeTemplate(t)));
        const bounds=more.getBoundingClientRect();
        menu.showAtPosition({x:bounds.right,y:bounds.bottom,left:true},more.ownerDocument);
      });
      more.disabled=busy;
      more.setAttribute("aria-haspopup","menu");
    }
    btn(list,"＋ 新建模板",()=>openTemplateEditor()).className="sws-sf-template-create";
    if(catalog.resources.some(r=>r.archived)||catalog.templates.some(t=>t.archived))btn(content,showArchived?"隐藏已归档":"显示已归档",()=>{showArchived=!showArchived;paint()});
  }
  paint();
}
