import { uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { FOCUS_COMPACT_PAUSE_SVG, FOCUS_COMPACT_PLAY_SVG, FOCUS_COMPACT_STOP_SVG, FOCUS_BUDGET_ICON, FOCUS_TITLE_WEIGHT, FOCUS_TITLE_SIZE, FOCUS_TITLE_SMALL_SIZE } from "./compact-control-icons";

/** One continuous outline; the asymmetric tail aims at the orb rather than exposing a rotated square. */
export function orbBubbleOutline(width:number,height:number,side:"above"|"below",anchor:number,size:number):string {
  const l=3.5,r=width-3.5,t=14.5,b=height-14.5,rad=12;
  const s=Math.min(18,Math.max(6,Number.isFinite(size)?size:12));
  const depth=Math.min(12,s*.74),half=s*.7;
  const center=Math.min(r-rad-half,Math.max(l+rad+half,Number.isFinite(anchor)?anchor:width/2));
  const a=center-half,z=center+half;
  const tip=Math.max(a+half*.28,Math.min(z-half*.28,Number.isFinite(anchor)?anchor:center));
  const tail=(y:number,sign:number,reverse:boolean)=>{
    const c1=reverse?z:a,c2=reverse?a:z;
    // Each cubic's x control points are monotone along its edge. Both
    // halves meet at a rounded apex strictly between the two roots.
    return " L"+c1+" "+y+" C"+(c1+(tip-c1)*.7)+" "+y+" "+(c1+(tip-c1)*.7)+" "+(y+sign*depth)+" "+tip+" "+(y+sign*depth)+" C"+(tip+(c2-tip)*.3)+" "+(y+sign*depth)+" "+(tip+(c2-tip)*.3)+" "+y+" "+c2+" "+y;
  };
  return "M"+(l+rad)+" "+t+(side==="below"?tail(t,-1,false):"")+" H"+(r-rad)+" Q"+r+" "+t+" "+r+" "+(t+rad)+" V"+(b-rad)+" Q"+r+" "+b+" "+(r-rad)+" "+b+(side==="above"?tail(b,1,true):"")+" H"+(l+rad)+" Q"+l+" "+b+" "+l+" "+(b-rad)+" V"+(t+rad)+" Q"+l+" "+t+" "+(l+rad)+" "+t+" Z";
}

/** Separate surface so the orb never changes size on hover. */
export const FOCUS_ORB_DETAIL_SIZE = { width: 136, height: 92 } as const;
export const FOCUS_ORB_BUDGET_DETAIL_SIZE = { width: 148, height: 110 } as const;
/** Size only changes on content/feedback boundaries, not each timer tick. */
export function focusOrbDetailSize(subject:string,budget:boolean,status:boolean):{width:number;height:number}{
  const base=budget?FOCUS_ORB_BUDGET_DETAIL_SIZE:FOCUS_ORB_DETAIL_SIZE;
  const units=Array.from(subject||t("focus.noAssociation")).reduce((sum,char)=>sum+(char.charCodeAt(0) <= 127?.55:1),0);
  return {width:base.width,height:base.height+(units>(budget?8.5:7.5)?16:0)+(status?15:0)};
}
export function focusOrbDetailHtml(): string {
  return `<!doctype html><html lang="${uiLanguage()}"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
html,body{margin:0;width:100%;height:100%;overflow:hidden}
body{padding:14px 3px;font:12px var(--focus-font-body,"Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif)}
.panel{position:relative;height:100%;display:grid;grid-auto-rows:max-content;align-content:center;gap:4px;
  padding:3px 8px;border:1px solid transparent;
  border-radius:13px;background:transparent;color:var(--ink);isolation:isolate;
  --surface:#fcfaff;--ink:#292630;--accent:#7448f0;opacity:0;transform:translateY(var(--offset,-4px)) scale(.94);transform-origin:var(--anchor-x,50%) var(--anchor-y,0%);transition:opacity 180ms ease-in,transform 180ms cubic-bezier(.4,0,.7,.3)}
body[data-visible=true] .panel{opacity:1;transform:translateY(0) scale(1);transition:opacity 220ms ease-out,transform 245ms cubic-bezier(.2,.8,.24,1)}
body[data-side=above] .panel{--offset:4px;--anchor-y:100%}
.bubble-outline{position:absolute;inset:-14px -3px;width:calc(100% + 6px);height:calc(100% + 28px);overflow:visible;pointer-events:none;z-index:-1;filter:drop-shadow(0 1px 2px color-mix(in srgb,var(--ink) 15%,transparent))}
.bubble-outline path{fill:var(--surface);stroke:color-mix(in srgb,var(--ink) 16%,var(--surface));stroke-width:1;stroke-linejoin:round}
[hidden]{display:none!important}
#todo-budget{display:flex;align-items:center;justify-content:center;gap:4px;text-align:center;font-size:12px;font-family:var(--budget-font,Calibri,Arial,sans-serif);line-height:15px;color:color-mix(in srgb,var(--ink) 68%,var(--surface));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
#todo-budget[data-overtime=true]{color:var(--danger,#b07753)}
#budget-icon{display:inline-flex;width:12px;height:12px;flex:none;opacity:.78}
#budget-icon svg{width:100%;height:100%}
#subject{align-self:center;font-weight:${FOCUS_TITLE_WEIGHT};font-size:var(--focus-title-size,${FOCUS_TITLE_SIZE}px);letter-spacing:-.01em;text-align:center;line-height:1.21;white-space:normal;overflow-wrap:anywhere;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;max-height:2.42em}
.identity{min-width:0;align-self:center;text-align:center}
#smart-status{margin-top:3px;font-size:10px;line-height:12px;white-space:nowrap;color:var(--smart-color);font-weight:500;overflow:hidden;text-overflow:ellipsis}
#smart-status:not([hidden]){animation:status-in 150ms ease-out both}
@keyframes status-in{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){#smart-status:not([hidden]){animation:none}}
.actions{display:flex;justify-content:center;gap:6px}
.actions button{width:28px;height:28px;display:grid;place-items:center;
  border:0;border-radius:9px;background:color-mix(in srgb,var(--accent) 9%,var(--surface));
  color:color-mix(in srgb,var(--ink) 80%,var(--surface));padding:0;cursor:pointer;transition:background 130ms ease,color 130ms ease}
.actions button svg{display:block;width:16px;height:16px}
.actions button:hover{background:color-mix(in srgb,var(--accent) 12%,var(--surface));color:var(--accent)}
.actions #stop:hover{color:#c84e4e}
.actions button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.actions button:disabled{opacity:.5;cursor:default}
.actions #pause[data-paused=true] .icon-pause,.actions #pause:not([data-paused=true]) .icon-play{display:none}


#subject,#todo-budget,.actions button{opacity:0;transform:translateY(var(--offset,-5px)) scale(.92);transition:opacity 110ms ease,transform 140ms ease}
body[data-visible=true] #subject{animation:detail-rise 170ms 25ms both}
body[data-visible=true] #todo-budget{animation:detail-rise 180ms 40ms both}
body[data-visible=true] .actions button:first-child{animation:button-rise 220ms 65ms both}
body[data-visible=true] .actions button:last-child{animation:button-rise 220ms 100ms both}
@keyframes panel-rise{0%{opacity:0;transform:translateY(var(--offset,-5px)) scale(.91)}70%{opacity:1;transform:translateY(calc(var(--offset,-5px) * -.22)) scale(1.025)}100%{opacity:1;transform:translateY(0) scale(1)}}
@keyframes detail-rise{0%{opacity:0;transform:translateY(calc(var(--offset,-5px) * 1.4)) scale(.94)}75%{opacity:1;transform:translateY(-.5px) scale(1.02)}100%{opacity:1;transform:none}}
@keyframes button-rise{0%{opacity:0;transform:translateY(calc(var(--offset,-5px) * 2)) scale(.72)}64%{opacity:1;transform:translateY(calc(var(--offset,-5px) * -.5)) scale(1.10)}84%{opacity:1;transform:translateY(0) scale(.98)}100%{opacity:1;transform:none}}
body[data-visible=true] .actions button:active{filter:brightness(.92)}
@media(prefers-reduced-motion:reduce){.panel,#subject,#todo-budget,.actions button,body[data-visible=true] :is(.panel,#subject,#todo-budget,.actions button){animation:none;transition:none;transform:none}body[data-visible=true] :is(#subject,#todo-budget,.actions button){opacity:1}}
</style></head><body><section class="panel" aria-label="${t('focus.quickControls')}">
<svg class="bubble-outline" id="bubble-outline" aria-hidden="true"><path id="bubble-path"/></svg>
<div class="identity"><div id="subject">${t('focus.noAssociation')}</div><div id="smart-status" hidden></div></div>
<div id="todo-budget" hidden><span id="budget-icon">${FOCUS_BUDGET_ICON}</span><span id="budget-value"></span></div>
<nav class="actions" aria-label="${t('focus.quickActions')}">
<button id="pause" type="button" data-action="pause" aria-label="${t('focus.pause')}">
<span class="icon-pause" aria-hidden="true">${FOCUS_COMPACT_PAUSE_SVG}</span>
<span class="icon-play" aria-hidden="true">${FOCUS_COMPACT_PLAY_SVG}</span>
</button>
<button id="stop" type="button" data-action="end" aria-label="${t('focus.endFocus')}">${FOCUS_COMPACT_STOP_SVG}</button>
</nav></section><script>
(()=>{
window.commands=[];
const outline = (${orbBubbleOutline.toString()});
let side="below",anchor=65,tail=12;
const drawOutline=()=>{const width=document.documentElement?.clientWidth|| (document.body.dataset.budget==="true"?148:136),height=document.documentElement?.clientHeight||(document.body.dataset.budget==="true"?120:102);document.getElementById("bubble-outline").setAttribute("viewBox","0 0 "+width+" "+height);document.getElementById("bubble-path").setAttribute("d",outline(width,height,side,anchor,tail))};
window.setPanelVisibility=visible=>{document.body.dataset.visible=String(Boolean(visible))};
window.addEventListener?.("resize",drawOutline);
window.setPanelAnchor=(direction,x)=>{side=direction;anchor=x;document.body.dataset.side=side;document.querySelector('.panel').style.setProperty('--anchor-x',x+'px');drawOutline()};
for(const b of document.querySelectorAll('[data-action]'))b.onclick=()=>{if(window.commands.length<12)window.commands.push({action:b.dataset.action})};
window.render=p=>{
  const panel=document.querySelector('.panel'),theme=p.orbTheme||{},fontBody=p.fontBody||'Microsoft YaHei UI,Microsoft YaHei,system-ui,sans-serif';document.body.style.fontFamily=fontBody;document.body.style.setProperty('--focus-font-body',fontBody);
  panel.style.setProperty('--surface',theme.surface||(p.dark?'#29262f':'#fcfaff'));
  panel.style.setProperty('--ink',theme.ink||(p.dark?'#f2f0f5':'#292630'));
  panel.style.setProperty('--accent',theme.accent||(p.dark?'#bb9cf5':'#7448f0'));
  tail=Math.max(6,Math.min(18,Number(p.orbAppearance?.bubbleTailSize)||12));panel.style.setProperty('--budget-font',p.fontNumeric||'Calibri,Arial,sans-serif');
  const subject=document.getElementById('subject');subject.textContent=p.subject||${JSON.stringify(t('focus.noAssociation'))};subject.setAttribute('title',[p.subject,p.smartLabel].filter(Boolean).join(' · '));panel.style.setProperty('--focus-title-size',Array.from(p.subject||'').length>9?'${FOCUS_TITLE_SMALL_SIZE}px':'${FOCUS_TITLE_SIZE}px');
  const status=document.getElementById('smart-status'),statusLabel=p.recovery?${JSON.stringify(t('focus.recovering'))}:
    p.smartLabel||(p.manualPaused?${JSON.stringify(t('focus.isPaused'))}:p.roundCompleted?${JSON.stringify(t('focus.roundSaved'))}:p.awaiting?${JSON.stringify(t('focus.awaiting'))}:'');status.textContent=statusLabel;status.hidden=!statusLabel;status.title=statusLabel;document.body.dataset.smartFeedback=p.smartFeedback||(p.manualPaused?'paused':'');panel.style.setProperty('--smart-color',p.smartFeedback==='interrupted'?(p.dark?'#f08484':'#c84e4e'):p.manualPaused?'var(--ink)':(p.dark?'#e4b18b':'#a96943'));
  const budget=document.getElementById('todo-budget');budget.hidden=!p.todoBudget;const raw=p.todoBudget?.text||'';document.getElementById('budget-value').textContent=p.todoBudget?.compact||'';budget.setAttribute('aria-label',raw);budget.setAttribute('title',raw);budget.dataset.unknown=String(p.todoBudget?.usedSeconds===null);budget.dataset.overtime=String(Boolean(p.todoBudget?.overtime));document.body.dataset.budget=String(Boolean(p.todoBudget));panel.style.setProperty('--danger',p.dark?'#e4b18b':'#a96943');drawOutline();
  const pause=document.getElementById('pause'),stop=document.getElementById('stop');
  const manualPaused=p.manualPaused??p.paused;pause.dataset.paused=String(Boolean(manualPaused));
  const pauseLabel=manualPaused?${JSON.stringify(t('focus.roundContinue'))}:${JSON.stringify(t('focus.pauseTimer'))};
  pause.setAttribute('aria-label',pauseLabel);
  pause.title=pauseLabel;
  stop.title=stop.getAttribute('aria-label');
  pause.disabled=Boolean(p.recovery||p.awaiting||p.roundCompleted||p.ending);
  stop.disabled=Boolean(p.recovery||p.ending);
};
})();
</script></body></html>`;
}
