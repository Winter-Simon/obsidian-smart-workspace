import { formatFocusDuration } from "./duration";
import type { DiaryInput, DiaryOffer, DiaryPrompt } from "../notes/diary-prompt";
import { mountDiaryPicker } from "../notes/diary-picker";
import { uiLanguage, type UiLanguage } from "../i18n/language";
import type { BrowserWindow } from "electron";
import { rendererCommands, isRendererRecord, resolveDesktopRuntime, type DesktopRuntime } from "../utils/desktop-runtime";
import type { FocusSource } from "./types";

export interface NativeCheckpointView {
  /** Stable presentation identity; updates with the same key preserve drafts. */
  key: string;
  kind: "target" | "round" | "ended";
  round: number;
  subject: string;
  context: string;
  source?: FocusSource;
  seconds: number;
  today: number;
  week: number;
  mainline: number | null;
  breakMinutes: number;
  autoBreak: boolean;
  loading?: boolean;
  totalsUnavailable?: boolean;
  todayRounds?: number;
  note?: string;
  journalPending?: boolean;
  diary?: DiaryOffer;
  /** Read-only derived Focus contribution; no duplicate metric record written. */
  metricReceipt?: string;
  persistenceFeedback?: string;
  overtime?: string;
  fontBody?: string;
  fontNumeric?: string;
  todoCanComplete?: boolean;
  nextStepSessionOnly?: boolean;
}

export interface NativeCheckpointSettlement {
  diaryToken?: string;
  done: string;
  nextStep: string;
  completeTodo: boolean;
}

export function settlementPersistenceFeedback(source: FocusSource | undefined, settlement: NativeCheckpointSettlement, nextStepSessionOnly = false): string {
  const parts = [settlement.done.trim() ? "本次做到已记入实录" : "本次专注已记入实录"];
  if (settlement.nextStep.trim()) {
    if (nextStepSessionOnly) parts.push("下一步已随本次专注保存");
    else if (source?.kind === "project" && source.projectNameSnapshot) parts.push(`下一步已加入「${source.projectNameSnapshot}」`);
    else if (source?.projectId) parts.push("下一步已加入项目待办");
    else parts.push("下一步已随本次专注保存");
  }
  if (settlement.completeTodo) parts.push("当前待办已完成");
  return parts.join(" · ");
}

export type NativeCheckpointAction = (
  action: "break" | "continue" | "end",
  note: string,
  settlement?: NativeCheckpointSettlement
) => Promise<void>;

const WINDOW_TITLE = "Smart WorkSpace · 完成";

function clampPosition(position: { x: number; y: number } | undefined, area: { x: number; y: number; width: number; height: number }, width: number, height: number): { x: number; y: number } {
  return {
    x: Math.round(Math.max(area.x, Math.min(position?.x ?? area.x + (area.width - width) / 2, area.x + Math.max(0, area.width - width)))),
    y: Math.round(Math.max(area.y, Math.min(position?.y ?? area.y + (area.height - height) / 3, area.y + Math.max(0, area.height - height))))
  };
}

export function focusCheckpointHtml(language: UiLanguage = "zh-CN"): string {
  const label = (zh: string, en: string) => language === "en" ? en : zh;
  const scriptLabel = (zh: string, en: string) => JSON.stringify(label(zh, en));
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'"><style>
:root{--bg:#fbfafc;--surface:#fff;--soft:#f4f1f7;--text:#1d1a21;--muted:#756d7d;--line:#e5e0ea;--accent:#7448f0;--accent-soft:#f0ebff;--success:#2d9760;--danger:#c84e4e;--fast:100ms;--base:140ms}body.dark{--bg:#1d1e21;--surface:#202124;--soft:#2a2730;--text:#f0edf6;--muted:#b0a8ba;--line:#45414e;--accent:#a98af5;--accent-soft:#3b3152;--success:#62c986;--danger:#e57979}*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0}body{overflow:hidden;background:var(--surface);color:var(--text);font:13px/1.45 var(--focus-font-cjk,"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif)}button,input,textarea{font:inherit;color:inherit;-webkit-app-region:no-drag}button{cursor:pointer}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 28%,transparent);outline-offset:2px}[hidden]{display:none!important}.shell{height:100%;padding:16px 20px;display:flex;flex-direction:column;background:var(--surface);-webkit-app-region:drag}.content{flex:1;min-height:0;overflow:auto;scrollbar-width:none;-ms-overflow-style:none;-webkit-app-region:no-drag}.content::-webkit-scrollbar{display:none;width:0;height:0}.footer{flex:none;padding-top:12px;background:var(--surface)}.top{display:flex;align-items:center;justify-content:space-between;gap:12px}.eyebrow{color:var(--muted);font-size:11px;letter-spacing:.04em}.close{width:28px;height:28px;border:1px solid var(--line);border-radius:8px;background:var(--soft);font-size:17px;line-height:1}.hero{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center;margin-top:14px}.glyph{width:42px;height:42px;display:grid;place-items:center;border-radius:12px;background:var(--accent-soft);color:var(--accent);font-size:24px}.hero h1{margin:0;font-family:var(--focus-font-display,var(--focus-font-cjk));font-size:18px;font-weight:650;line-height:1.35}.subject{margin-top:5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.duration{margin-top:4px;font:600 34px/1.15 var(--focus-font-latin,"Segoe UI Variable","Segoe UI",sans-serif);font-variant-numeric:tabular-nums}.duration-label{color:var(--muted);font-size:11px}.numeric-row{margin-top:16px;display:flex;align-items:baseline;gap:16px}.overtime{font-variant-numeric:tabular-nums;color:var(--muted);font-size:13px}.kind-target .numeric-row{align-items:center;margin-top:16px}.kind-target .numeric-row>div:first-child{display:flex;align-items:baseline;gap:10px}.kind-target .duration{font-size:24px;margin:0}.kind-target .track{display:none}.kind-target .glyph{width:32px;height:32px;border-radius:8px}.kind-target .hero{margin-top:12px}.kind-target .hero h1{font-size:17px}.kind-target .persist{font-size:11px}.kind-target .identity{margin-top:12px}.receipt-summary{color:var(--muted);font-size:12px;margin-top:10px}.receipt-note{white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.is-settling #settlement{animation:fact-reveal 140ms ease-out both}.is-settling .hero{margin-top:8px}.is-settling .duration{font-size:28px}.track{height:3px;margin-top:12px;background:var(--line);overflow:hidden}.track span{display:block;width:100%;height:100%;background:var(--accent);transform-origin:left}.identity{display:flex;align-items:center;gap:7px;margin-top:13px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.identity-icon{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:5px;background:var(--accent-soft);color:var(--accent);font-size:11px}.facts{display:flex;gap:12px 18px;flex-wrap:wrap;margin-top:14px;padding:12px 0;border-block:1px solid var(--line)}.fact{display:grid;gap:2px;min-width:72px}.fact span{color:var(--muted);font-size:11px}.fact strong{font:600 17px var(--focus-font-latin,"Segoe UI Variable","Segoe UI",sans-serif);font-variant-numeric:tabular-nums}.persist{margin-top:11px;color:var(--muted);font-size:12px}.metric-receipt{margin-top:7px;padding:7px 9px;border-radius:7px;background:var(--surface-soft);color:var(--muted);font-size:11px;line-height:1.4}.field{display:grid;gap:5px;margin-top:14px}.field label{font-family:var(--focus-font-display,var(--focus-font-cjk));font-weight:620}.field textarea{width:100%;min-height:44px;max-height:132px;resize:none;overflow-y:hidden;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--soft);outline:0;line-height:1.5}.field input[type=checkbox]{accent-color:var(--accent)}.todo-option{display:flex;align-items:center;gap:7px;margin-top:10px;color:var(--muted);font-size:12px}.actions{display:flex;align-items:center;justify-content:flex-end;gap:7px;flex-wrap:wrap}.actions button{min-height:34px;padding:0 13px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text)}.actions .primary{border-color:var(--accent);background:var(--accent);color:#fff;font-family:var(--focus-font-display,var(--focus-font-cjk));font-weight:650}.actions .quiet{border-color:transparent;background:transparent;color:var(--muted)}.error:empty{display:none}.error{margin-top:7px;color:var(--danger);font-size:11px}.settlement{display:grid;gap:1px;margin-top:7px}.settlement .title{font-weight:650}.settlement .helper{color:var(--muted);font-size:11px}.status:empty{display:none}.status{margin-top:10px;color:var(--muted);font-size:11px}.glyph svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.identity-icon svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}.is-entering.kind-target .glyph{animation:target-pulse 140ms ease-out both}.is-entering.kind-round .glyph,.is-entering.kind-ended .glyph{animation:completion-pop 180ms ease-out both}.is-entering.kind-round .completion-ring,.is-entering.kind-ended .completion-ring{animation:ring-pulse 180ms ease-out both}.is-entering.kind-round .check-path,.is-entering.kind-ended .check-path{stroke-dasharray:24;stroke-dashoffset:24;animation:check-draw 180ms 35ms ease-out forwards}.is-entering.kind-round .track span,.is-entering.kind-ended .track span{animation:completion-sweep 180ms 35ms ease-out both}.is-entering .identity{animation:fact-reveal 160ms 70ms ease-out both}.is-entering .persist{animation:fact-reveal 160ms 90ms ease-out both}.is-entering .fact{animation:fact-reveal 160ms calc(105ms + var(--fact-index,0)*25ms) ease-out both}.is-entering #round-fields,.is-entering #settlement,.is-entering #target-actions{animation:fact-reveal 160ms 145ms ease-out both}@keyframes target-pulse{from{opacity:.6;transform:scale(.94)}to{opacity:1;transform:scale(1)}}@keyframes completion-pop{0%{opacity:.3;transform:scale(.88)}100%{opacity:1;transform:scale(1)}}@keyframes ring-pulse{0%{opacity:.45;stroke-width:3}100%{opacity:1;stroke-width:2}}@keyframes check-draw{to{stroke-dashoffset:0}}@keyframes completion-sweep{from{opacity:.45;transform:scaleX(.82)}to{opacity:1;transform:scaleX(1)}}@keyframes fact-reveal{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.is-entering .check-path{stroke-dashoffset:0}.is-entering .glyph,.is-entering .completion-ring,.is-entering .check-path,.is-entering .track span,.is-entering .identity,.is-entering .persist,.is-entering .fact,.is-entering #round-fields,.is-entering #settlement,.is-entering #target-actions,.is-settling #settlement{animation:none!important}}
:root{--surface-soft:var(--soft)}
.shell{padding:17px 21px 16px;background:linear-gradient(180deg,var(--surface) 0%,var(--bg) 100%)}
.hero{margin-top:10px;padding:12px 13px;border:1px solid var(--line);border-radius:13px;background:linear-gradient(135deg,var(--surface),var(--soft))}
.glyph{width:38px;height:38px;border-radius:11px}
.hero h1{font-size:17px}
.numeric-row{margin-top:12px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--soft)}
.duration{font-size:36px}
.track{margin-top:10px;background:color-mix(in srgb,var(--line) 68%,var(--surface))}
.facts{margin-top:12px;padding:10px 0;border:0;border-block:1px solid var(--line)}
.fact{min-width:80px}
.fact strong{font-size:16px}
.persist{margin-top:10px;padding:8px 10px;border-radius:9px;background:var(--soft)}
.metric-receipt{border:1px solid color-mix(in srgb,var(--accent) 10%,var(--line));background:var(--accent-soft)}
.field{gap:5px;margin-top:11px}
.field label{color:var(--muted);font-size:12px;font-weight:650}
.field textarea{min-height:42px;padding:8px 10px;border-color:transparent;border-radius:10px;background:var(--soft);transition:border-color 100ms ease,background 100ms ease}
.field textarea:focus{border-color:color-mix(in srgb,var(--accent) 35%,var(--line));background:var(--surface)}
.settlement{gap:2px;margin-top:10px;padding-top:11px;border-top:1px solid var(--line)}
.settlement .title{font-size:13px}
.settlement .helper{font-size:11px}
.footer{padding-top:12px;border-top:1px solid var(--line)}
.actions{gap:8px}
.actions button{min-height:36px;border-radius:10px}
.actions .primary{box-shadow:0 2px 8px color-mix(in srgb,var(--accent) 17%,transparent)}
.actions .quiet{color:var(--muted)}
</style><style>
/* Share the space above the fixed actions. Wrapped text uses the spare gaps first. */
body:is(.kind-target,.kind-round) .content{display:flex;flex-direction:column;justify-content:space-evenly;gap:4px;padding-block:4px;scrollbar-width:thin}
body:is(.kind-target,.kind-round) .content>*{flex:none;margin-top:0}
body:is(.kind-target,.kind-round) :is(.hero,.numeric-row){padding-block:8px}
body:is(.kind-target,.kind-round) .identity-icon{flex:none}
body:is(.kind-target,.kind-round) #context{overflow:hidden;text-overflow:ellipsis}
body.kind-target .numeric-row{flex-wrap:wrap;row-gap:0}
body.kind-round .numeric-row>div:first-child{display:flex;align-items:baseline;gap:0 10px;flex-wrap:wrap}
body.kind-round .duration{margin-top:0}
body.kind-round .facts{padding-block:6px;gap:8px;flex-wrap:nowrap;align-items:flex-start}
body.kind-round .fact{min-width:0;flex:auto}
/* Let the editor grow within the remaining space, then scroll inside it even before autoGrow's cap. */
body.kind-round #round-fields{flex-shrink:1;min-height:68px}
body.kind-round .field{margin-top:0;display:flex;flex-direction:column;height:100%}
/* scrollHeight excludes borders. Keep the focus indicator inside the measured height. */
body.kind-round #round-note{border:0;overflow-y:auto!important;scrollbar-width:thin}
body.kind-round #round-note:focus{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 35%,var(--line))}
@media(max-height:485px){
  body.kind-round .shell{padding:10px 14px}
  body.kind-round :is(.hero,.numeric-row,.persist){padding-block:5px}
}
@media(max-width:440px),(max-height:315px){
  body.kind-target .shell{padding:10px 14px}
  body.kind-target .hero,body.kind-target .numeric-row,body.kind-target .persist{padding-block:5px}
  body.kind-target .numeric-row{column-gap:8px}
  body.kind-target .footer{padding-top:8px}
}
body.kind-ended .top{position:absolute;top:9px;right:12px;z-index:1;-webkit-app-region:no-drag}
body.kind-ended .top .eyebrow{display:none}
body.kind-ended .hero{padding-right:32px!important;-webkit-app-region:drag}
body.kind-ended .shell{padding:15px 20px 13px}
body.kind-ended .content{overflow:auto;-webkit-app-region:no-drag}body.kind-ended .field textarea{-webkit-app-region:no-drag;cursor:text}
body.kind-ended .hero{display:block;margin:0;padding:0;border:0;background:transparent}
body.kind-ended .hero h1{margin:0 0 3px;font-size:18px}
body.kind-ended .glyph,body.kind-ended .track,body.kind-ended .identity,body.kind-ended .persist,
body.kind-ended .metric-receipt,body.kind-ended .receipt-summary,body.kind-ended #round-fields,
body.kind-ended #target-actions,body.kind-ended #round-actions,body.kind-ended #status{display:none!important}
body.kind-ended .subject{margin-top:4px;white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
body.kind-ended .numeric-row{margin-top:12px;padding:9px 12px}
body.kind-ended .duration-label{font-size:11px}
body.kind-ended .duration{margin-top:2px;font-size:32px;line-height:1.15}
body.kind-ended .facts{display:block;margin-top:9px;padding:8px 12px;border:1px solid var(--line);border-radius:10px}
body.kind-ended .fact{display:flex;align-items:baseline;justify-content:space-between;min-width:0}
body.kind-ended .fact strong{font-size:18px}
body.kind-ended .field{margin-top:10px;gap:4px}
body.kind-ended .field textarea{min-height:64px;max-height:64px;overflow-y:auto}
body.kind-ended .settlement{margin:0;padding:0;border:0}
body.kind-ended .footer{padding-top:9px}
body.kind-ended #settlement-actions .actions{justify-content:flex-end}
body.kind-ended #settlement-actions .actions button{min-width:92px}
body.kind-ended .error{margin-top:4px}
.sws-diary-picker {-webkit-app-region:no-drag;margin-top:12px;font-size:13px;line-height:1.45}
.sws-diary-picker label,.sws-diary-picker>div>div:first-child {display:inline-flex;align-items:center;gap:8px}
.sws-diary-picker label {cursor:pointer;font-weight:600}
.sws-diary-picker input[type=checkbox]{accent-color:var(--accent);width:15px;height:15px;margin:0}
.sws-diary-picker small{display:block;color:var(--muted);padding-top:4px}
.sws-diary-picker>div>div:first-child{display:flex;margin-top:8px}
.sws-diary-picker select,.sws-diary-picker input[type=text] {min-width:0;max-width:100%;font:inherit;color:var(--text);background:var(--soft);border:1px solid var(--line);border-radius:7px;padding:6px;flex:1}
.sws-diary-picker>div>select{margin:6px 0 0;width:100%}
.sws-diary-picker button {background:none;color:var(--accent);border:none;font-size:12px;cursor:pointer}
.sws-diary-picker>button{float:right}
.sws-diary-preview {margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 11px;border-radius:9px;background:var(--soft);max-height:155px;overflow:auto;font-size:12px;line-height:1.6;user-select:text}
body.kind-ended .content {scrollbar-width:thin}
body.kind-ended .content::-webkit-scrollbar {display:block;width:4px}
</style></head><body><main class="shell">
<div class="top"><span class="eyebrow">Smart WorkSpace · Focus</span><button class="close" data-action="hide" aria-label="${label("隐藏完成窗口", "Hide completion window")}">×</button></div>
<div class="content">
  <section class="hero"><div class="glyph" id="glyph" aria-hidden="true"></div><div><h1 id="title"></h1><div class="subject" id="subject"></div></div></section>
  <div class="numeric-row"><div><div class="duration-label" id="duration-label"></div><div class="duration" id="duration"></div></div><span class="overtime" id="target-status"></span></div>
  <div class="track"><span></span></div>
  <div class="identity"><span class="identity-icon" id="identity-icon"></span><span id="context"></span></div>
  <div class="persist" id="persist"></div><div id="metric-receipt" class="metric-receipt" hidden></div><div class="facts" id="facts"></div>
  <div class="receipt-summary" id="receipt-summary" hidden><span id="round-summary"></span><div class="receipt-note" id="receipt-note"></div></div>
  <section id="round-fields" hidden><div class="field"><label for="round-note">${label("本轮产出（可选）", "Round notes (optional)")}</label><textarea id="round-note" rows="2" maxlength="500" placeholder="${label("这一轮留下了什么？", "What did you accomplish this round?")}"></textarea></div></section>
  <section id="settlement" hidden><div class="field"><label for="reflection">${label("心得", "Reflection")}</label><textarea id="reflection" rows="2" maxlength="500" placeholder="${label("记录一点心得…", "Write a short reflection…")}"></textarea></div></section>
  <div id="diary-picker" hidden></div>
  <div class="status" id="status"></div>
</div>
<footer class="footer">
  <section id="target-actions" hidden><div class="actions"><button data-action="continue">${label("继续计时", "Keep timing")}</button><button class="primary" data-action="target-end">${label("结束专注", "End focus")}</button></div></section>
  <section id="round-actions" hidden><div class="actions"><button class="quiet" data-action="round-end">${label("结束", "End")}</button><button data-action="continue">${label("继续专注", "Resume focus")}</button><button class="primary" data-action="break">${label("开始休息", "Start break")}</button></div></section>
  <section id="receipt-actions" hidden></section>
  <section id="settlement-actions" hidden><div class="actions"><button id="submit-end" class="primary" data-action="submit-end">${label("保存心得", "Save reflection")}</button></div></section>
  <div class="error" id="error" role="status"></div>
</footer></main><script>window.commands=[];let view=null,settling=false,lastMotionKey='',lastViewKey='',settlementSaving=false;const $=id=>document.getElementById(id);const svg=body=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+body+'</svg>';const icons={complete:svg('<circle class="completion-ring" cx="12" cy="12" r="9"/><path class="check-path" d="m8 12 2.5 2.5L16.5 9"/>'),timer:svg('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>'),project:svg('<path d="M3 6h5l2 2h11v10H3z"/><path d="M3 9h18"/>'),todo:svg('<path d="m4 7 2 2 3-3M11 7h9M4 16l2 2 3-3M11 16h9"/>'),weekly:svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/>'),free:svg('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>')};const sourceIcon=source=>icons[source?.kind==='project'?'project':source?.kind==='todo'?'todo':source?.kind==='weekly-focus'?'weekly':'free'];const autoGrow=el=>{if(!el)return;el.style.height='auto';const max=132,scroll=Number(el.scrollHeight)||44,next=Math.min(max,Math.max(44,scroll));el.style.height=next+'px';el.style.overflowY=scroll>max?'auto':'hidden'};const replayMotion=key=>{if(key===lastMotionKey)return;lastMotionKey=key;document.body.classList.remove('is-entering');void document.body.offsetWidth;document.body.classList.add('is-entering');window.setTimeout(()=>document.body.classList.remove('is-entering'),420)};const send=(action,extra={})=>{if(window.commands.length<20)window.commands.push({action,...extra})};const fmt=s=>typeof s==='number'?(${formatFocusDuration.toString()})(s,${JSON.stringify(language)}):s;
let diary=null,expanded=false;
const labelSubmit=()=>{
  $('submit-end').textContent=diary?.enabled()?${scriptLabel("确认并写入", "Confirm and write")}:
    $('reflection').value.trim()?${scriptLabel("保存心得","Save reflection")}:${scriptLabel("确定","Done")};
  $('submit-end').disabled=settlementSaving||Boolean(diary&&!diary.ready());
};
const showDiary=payload=>{
  diary?.dispose();diary=null;expanded=false;
  const root=$('diary-picker');root.replaceChildren();root.hidden=!payload.diary;
  if(root.hidden)return;
  const mount=${mountDiaryPicker.toString()};
  diary=mount(root,payload.diary,()=>$('reflection').value.trim(),
    input=>send('diary-preview',{key:payload.key,input}),
    (ready,open)=>{
      if(open!==expanded){expanded=open;send('layout',{settling:open})}
      queueMicrotask(labelSubmit);
    },
    // This window runs outside Obsidian and has no createEl helpers.
    (parent,tag,text='')=>{
      const node=document.createElement(tag);
      node.textContent=text;
      parent.append(node);
      return node;
    });
};
window.applyDiary=(key,result)=>{if(view?.key===key)diary?.paint(result)};
const paint=()=>{if(!view)return;const fontBody=view.fontBody||'Microsoft YaHei UI,Microsoft YaHei,PingFang SC,sans-serif',fontNumeric=view.fontNumeric||'Calibri,Carlito,Arial,sans-serif';document.body.style.fontFamily=fontBody;document.body.style.setProperty('--focus-font-display',fontBody);document.body.style.setProperty('--focus-font-cjk',fontBody);document.body.style.setProperty('--focus-font-latin',fontNumeric);document.body.style.setProperty('--sws-font-numeric',fontNumeric);document.body.className=(view.dark?'dark ':'')+'kind-'+view.kind+(settling?' is-settling':'');$('title').textContent=view.kind==='target'?${scriptLabel("目标已到 · 仍在计时", "Goal reached · timer still running")}:view.kind==='ended'?${scriptLabel("专注完成", "Focus complete")}:${scriptLabel("第 ", "Round ")}+view.round+${scriptLabel(" 轮完成", " complete")};$('glyph').innerHTML=view.kind==='target'?icons.timer:icons.complete;$('subject').textContent=view.subject;$('subject').title=view.subject;$('duration-label').textContent=view.kind==='target'?${scriptLabel("目标时长", "Target duration")}:view.kind==='ended'?${scriptLabel("本次专注时长", "Session duration")}:${scriptLabel("本轮有效专注", "Focus time this round")};$('duration').textContent=fmt(view.seconds);$('identity-icon').innerHTML=sourceIcon(view.source);$('context').textContent=view.context;$('context').title=view.context;const metricReceipt=$('metric-receipt');metricReceipt.hidden=!(view.kind==='ended'&&view.metricReceipt);metricReceipt.textContent=view.kind==='ended'?(view.metricReceipt||''):'';$('persist').hidden=view.kind==='ended';$('persist').textContent=view.persistenceFeedback||(view.kind==='target'?${scriptLabel("计时仍在继续 · 不会强制截断当前心流", "The timer is still running.")}:view.kind==='ended'?(view.journalPending?${scriptLabel("专注记录已保存 · 实录同步待重试", "Session saved · journal sync pending")}:${scriptLabel("专注历史已保存", "Focus history saved")}):${scriptLabel("已保存本轮记录。结束专注后可选择写入日记。", "Round saved. Choose whether to add it to a daily note when the session ends.")});$('facts').replaceChildren();(view.kind==='ended'?[[${scriptLabel("今日专注总时长", "Total focus today")},view.loading||view.totalsUnavailable?'—':view.today]]:[[${scriptLabel("今日累计", "Today")},view.today],[${scriptLabel("本周累计", "This week")},view.week]].concat(view.mainline===null?[]:[[${scriptLabel("主线今日", "Main project today")},view.mainline]])).forEach(([label,value],index)=>{const el=document.createElement('div');el.className='fact';el.style.setProperty('--fact-index',String(index));const s=document.createElement('span');s.textContent=label;const b=document.createElement('strong');b.textContent=fmt(value);el.append(s,b);$('facts').append(el)});if(view.kind!=='ended'&&view.todayRounds){const milestone=document.createElement('div');milestone.className='fact';milestone.style.setProperty('--fact-index',String($('facts').children.length));const s=document.createElement('span');s.textContent=${scriptLabel("轮次", "Rounds")};const b=document.createElement('strong');b.textContent=view.todayRounds+${scriptLabel(" 轮", " rounds")};milestone.append(s,b);$('facts').append(milestone)}$('target-actions').hidden=view.kind!=='target';$('target-status').textContent=view.kind==='target'&&view.overtime?${scriptLabel("已继续 ", "Overtime ")}+view.overtime:'';$('facts').hidden=view.kind==='target';if(view.loading&&view.kind!=='ended')$('facts').textContent=${scriptLabel("正在读取今日与本周累计…", "Loading focus totals…")};if(view.totalsUnavailable&&view.kind!=='ended')$('facts').textContent=${scriptLabel("累计暂不可用 · 本次记录已保存", "Totals unavailable · session saved")};$('round-fields').hidden=view.kind!=='round'||settling;$('settlement').hidden=view.kind!=='ended';$('round-actions').hidden=view.kind!=='round';$('receipt-actions').hidden=true;$('settlement-actions').hidden=view.kind!=='ended';$('receipt-summary').hidden=true;$('round-summary').textContent=view.round?${scriptLabel("完成 ", "Completed ")}+view.round+${scriptLabel(" 轮", " rounds")}:'';$('receipt-note').textContent=view.note||'';$('receipt-note').title=view.note||'';const breakButton=document.querySelector('[data-action=break]');if(breakButton){breakButton.textContent=${scriptLabel("开始休息 ", "Start break ")}+view.breakMinutes+' min';breakButton.disabled=Boolean(view.autoBreak);if(view.autoBreak)breakButton.textContent=${scriptLabel("休息已开始", "Break started")}}$('status').textContent=view.autoBreak?${scriptLabel("已按方案自动开始休息。", "The break started automatically.")}:'';if(view.error)settlementSaving=false;labelSubmit();$('error').textContent=view.error||'';replayMotion([view.key,view.kind,view.round,view.seconds,settling?'settling':'base'].join(':'))};const readSettlement=()=>({diaryToken:diary?.token(),done:$('reflection').value.trim(),nextStep:'',completeTodo:false});['round-note','reflection'].forEach(id=>$(id).addEventListener('input',()=>{autoGrow($(id));if(id==='reflection'){diary?.reflect();labelSubmit()}}));document.querySelectorAll('[data-action]').forEach(button=>button.addEventListener('click',()=>{const action=button.dataset.action;if(action==='hide'){window.dismissDiary();return}if(action==='round-end'){send('end',{note:$('round-note').value});return}if(action==='submit-end'){submitReflection();return}if(action==='target-end'){send('end',{note:''});return}if(action==='break'||action==='continue'){send(action,{note:view?.kind==='round'?$('round-note').value:''});return}}));const submitReflection=()=>{if(view?.kind!=='ended'||settlementSaving||(diary&&!diary.ready()))return;settlementSaving=true;$('submit-end').disabled=true;send('end',{note:'',settlement:readSettlement()})};$('reflection').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){event.preventDefault();submitReflection()}});window.dismissDiary=()=>{
  if(view?.kind==='ended'&&view.diary?.automatic&&diary?.enabled()&&diary.token()===view.diary.initial?.token)submitReflection();
  else send('hide');
};
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.isComposing){event.preventDefault();window.dismissDiary()}});window.render=payload=>{const nextKey=String(payload.key||'');const first=nextKey!==lastViewKey;if(first){lastViewKey=nextKey;settling=payload.kind==='ended';$('round-note').value='';$('reflection').value='';settlementSaving=false}if(payload.error)settlementSaving=false;view=payload;if(first)showDiary(payload);paint();['round-note','reflection'].forEach(id=>autoGrow($(id)));if(payload.kind==='ended'&&first)requestAnimationFrame(()=>$('reflection').focus({preventScroll:true}))};</script></body></html>`;
}

export const CHECKPOINT_HTML = focusCheckpointHtml();

export class FocusCheckpointWindow {
  private runtime: DesktopRuntime | null = null;
  private window: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  private pollTimer: number | null = null;
  private view: (NativeCheckpointView & { dark?: boolean; todoCanComplete?: boolean; error?: string }) | null = null;
  private onAction: NativeCheckpointAction | null = null;
  private hidden = true;
  private disposed = false;
  private settlementLayout = false;
  private diaryPrompt?: DiaryPrompt;
  private polling = false;
  private readonly pageClosed = () => this.dispose();

  async open(view: NativeCheckpointView, onAction: NativeCheckpointAction, diaryPrompt?: DiaryPrompt): Promise<boolean> {
    if (this.disposed) return false;
    if (this.view?.key !== view.key) this.settlementLayout = !!view.diary?.automatic;
    this.diaryPrompt = diaryPrompt;
    this.view = structuredClone(view);
    this.onAction = onAction;
    try {
      await this.ensureWindow();
      await this.paint();
      this.resize(this.settlementLayout);
      this.reapplyTopmost();
      if (!this.window || this.window.isDestroyed()) return false;
      if (this.window.isMinimized?.()) this.window.restore();
      this.window.show();
      this.reapplyTopmost();
      this.window.focus();
      this.hidden = false;
      return true;
    } catch {
      this.view = null;
      this.onAction = null;
      return false;
    }
  }

  async update(view: NativeCheckpointView & { todoCanComplete?: boolean }): Promise<void> {
    // Ignore late projection reads after a different session opened or this surface cleared.
    if (!this.view || this.view.key !== view.key) return;
    this.view = { ...this.view, ...structuredClone(view) };
    if (this.window && !this.window.isDestroyed?.()) { await this.paint(); this.resize(this.settlementLayout); }
  }

  async markSettlementSaved(feedback: string, note?: string): Promise<void> {
    if (!this.view || this.view.kind !== "ended") return;
    this.settlementLayout = false;
    this.view = { ...this.view, persistenceFeedback: feedback, note: note ?? this.view.note, loading: false, error: undefined };
    if (this.window && !this.window.isDestroyed?.()) { await this.paint(); this.resize(false); }
  }

  hasPending(): boolean { return Boolean(this.view && this.onAction); }
  isVisible(): boolean { return Boolean(this.window && !this.window.isDestroyed?.() && !this.hidden && this.window.isVisible?.()); }

  async refreshTargetOvertime(sessionId: string, overtime: string): Promise<void> {
    if (!this.view || this.view.kind !== "target" || this.view.key !== `target:${sessionId}` || this.view.overtime === overtime) return;
    this.view = { ...this.view, overtime };
    if (this.window && !this.window.isDestroyed?.()) await this.paint();
  }

  async reveal(): Promise<boolean> {
    if (!this.view || !this.onAction) return false;
    return this.open(this.view, this.onAction, this.diaryPrompt);
  }

  hide(): void {
    this.hidden = true;
    try { this.window?.hide?.(); } catch { /* best effort */ }
  }

  clear(): void {
    this.diaryPrompt = undefined;
    this.view = null;
    this.onAction = null;
    this.hide();
    this.settlementLayout = false;
  }

  dispose(): void {
    this.disposed = true;
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.pageClosed);
    if (this.pollTimer) window.clearInterval(this.pollTimer);
    this.pollTimer = null;
    const win = this.window;
    this.window = null;
    this.ready = null;
    try { if (win && !win.isDestroyed?.()) win.destroy(); } catch { /* renderer teardown */ }
  }

  private async ensureWindow(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.runtime = resolveDesktopRuntime();
      if (!this.runtime?.BrowserWindow) throw new Error("Native checkpoint unavailable");
      const area = this.runtime.screen.getDisplayNearestPoint(this.runtime.screen.getCursorScreenPoint()).workArea;
      const win = new this.runtime.BrowserWindow({ ...clampPosition(undefined, area, 520, 500), title: WINDOW_TITLE, width: 520, height: 500, show: false, frame: false, resizable: false, skipTaskbar: false, alwaysOnTop: true, backgroundColor: "#fbfafc", webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
      this.window = win;
      window.addEventListener('pagehide', this.pageClosed, { once: true });
      win.on("close", (event) => {
        if (this.disposed) return;
        event.preventDefault();
        if (this.view?.kind === "ended") void win.webContents.executeJavaScript("window.dismissDiary()").catch(() => this.hide());
        else this.hide();
      });
      win.on("show", () => this.reapplyTopmost());
      win.on("blur", () => this.reapplyTopmost());
      win.on("closed", () => { if (this.window === win) { this.window = null; this.ready = null; } });
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler?.(() => ({ action: "deny" }));
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(focusCheckpointHtml(uiLanguage()))}`);
      this.reapplyTopmost();
      this.pollTimer = window.setInterval(() => void this.poll(), 160);
    })().catch(error => { this.window?.destroy?.(); this.window = null; this.ready = null; throw error; });
    return this.ready;
  }

  private reapplyTopmost(): void {
    if (!this.window || this.window.isDestroyed?.()) return;
    try {
      this.window.setAlwaysOnTop?.(true, typeof process !== "undefined" && process.platform === "win32" ? "pop-up-menu" : "normal");
    } catch {
      try { this.window.setAlwaysOnTop?.(true); } catch { /* best effort */ }
    }
  }

  private resize(settlement = false): void {
    if (!this.window || this.window.isDestroyed?.()) return;
    if (!this.runtime) return;
    const desiredWidth = this.view?.kind === "target" ? 460 : 520;
    const desiredHeight = this.view?.kind === "target" ? 320 : this.view?.kind === "ended" ? (settlement ? 630 : this.view.diary ? 430 : 400) : settlement ? 630 : 500;
    const position = this.window.getPosition?.() ?? [0, 0];
    const display = this.runtime.screen.getDisplayNearestPoint({ x: position[0], y: position[1] }).workArea;
    const width = Math.min(desiredWidth, display.width);
    const height = Math.min(desiredHeight, display.height);
    this.window.setContentSize?.(width, height);
    const [x, y] = this.window.getPosition?.() ?? [0, 0];
    const area = this.runtime.screen.getDisplayNearestPoint({ x, y }).workArea;
    const next = clampPosition({ x, y }, area, width, height);
    this.window.setPosition?.(next.x, next.y);
  }

  private async paint(): Promise<void> {
    if (!this.window || this.window.isDestroyed?.() || !this.view) return;
    const payload = { ...this.view, dark: typeof activeDocument !== "undefined" && activeDocument.body.classList.contains("theme-dark") };
    await this.window.webContents.executeJavaScript(`window.render(${JSON.stringify(payload)})`);
  }

  private async poll(): Promise<void> {
    if (!this.window || this.disposed || !this.onAction || this.polling) return;
    this.polling = true;
    const owner = this.view?.key;
    try {
      const commands = rendererCommands(await this.window.webContents.executeJavaScript("window.commands.splice(0,10)"));
      for (const command of commands) {
        if (!this.onAction || this.view?.key !== owner) break;
        if (command.action === "diary-preview" && command.key === owner && this.diaryPrompt && isRendererRecord(command.input)) {
          const raw = command.input;
          if (typeof raw.folder !== 'string' || typeof raw.reflection !== 'string' || typeof raw.revision !== 'number' ||
              (raw.location !== 'obsidian' && raw.location !== 'custom' && raw.location !== 'root')) continue;
          const input: DiaryInput = { revision: raw.revision, folder: raw.folder, reflection: raw.reflection,
            location: raw.location, section: typeof raw.section === 'number' ? raw.section : undefined };
          const result = await this.diaryPrompt.preview(input);
          if (this.view?.key === owner)
            await this.window.webContents.executeJavaScript(`window.applyDiary(${JSON.stringify(owner)},${JSON.stringify(result)})`);
          continue;
        }
        if (command.action === "layout") { this.settlementLayout = command.settling === true; this.resize(this.settlementLayout); continue; }
        if (command.action === "hide") { this.hide(); continue; }
        if (command.action === "break" || command.action === "continue") {
          await this.onAction(command.action, typeof command.note === "string" ? command.note : "");
          continue;
        }
        if (command.action === "end") {
          await this.onAction("end", typeof command.note === "string" ? command.note : "", isRendererRecord(command.settlement) ? {
            diaryToken: typeof command.settlement.diaryToken === "string" ? command.settlement.diaryToken : undefined,
            done: typeof command.settlement.done === "string" ? command.settlement.done : "",
            nextStep: typeof command.settlement.nextStep === "string" ? command.settlement.nextStep : "",
            completeTodo: command.settlement?.completeTodo === true
          } : undefined);
        }
      }
    } catch (error) {
      if (this.view && this.view.key === owner) { this.view.error = error instanceof Error ? error.message : String(error); await this.paint().catch(() => {}); }
    } finally { this.polling = false; }
  }
}
