import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { FOCUS_FLOAT_HTML } from "../src/focus/desktop-view.ts";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";

function renderer() {
  class Element {
    value = ""; checked = false; hidden = false; textContent = ""; innerHTML = ""; className = ""; disabled = false; title = "";
    style: Record<string,string> = {}; dataset: Record<string,string> = {}; attributes: Record<string,string> = {};
    children: Element[] = []; onchange?: () => void; onclick?: () => void;
    onsubmit?: (event: any) => void;
    append(...children: Element[]) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    setAttribute(key: string, value: string) { this.attributes[key] = value; }
    focus() {}
  }
  const elements = new Map<string, Element>();
  const get = (id: string) => { if (!elements.has(id)) elements.set(id,new Element()); return elements.get(id)!; };
  const actionElements: Element[] = [];
  for (const match of FOCUS_FLOAT_HTML.matchAll(/id="([^"]+)"[^>]*data-action="([^"]+)"/g)) {
    const element = get(match[1]);
    element.dataset.action = match[2];
    actionElements.push(element);
  }
  const events: Record<string, Function> = {};
  const document = { body: new Element(), getElementById: get, createElement: () => new Element(), querySelectorAll: (selector: string) => selector === "[data-action]" ? actionElements : [], addEventListener: (key: string, fn: Function) => events[key] = fn };
  const window: any = {};
  runInNewContext(FOCUS_FLOAT_HTML.match(/<script>([\s\S]*?)<\/script>/)![1], { document, window, structuredClone });
  const state = { active:false, density:"standard", topmost:true, initialize:true, pinIcon:'<svg data-calendar-pin="true" viewBox="0 0 24 24"><path d="M1 1"/></svg>', draft:{subject:"项目甲",source:{kind:"project",projectNameSnapshot:"项目甲"},plan:{...DEFAULT_FOCUS_PLAN,mode:"pomodoro",focusMinutes:47,longBreakEvery:6}} };
  window.render(state);
  return { get, events, window, state, body: document.body, submit: () => get("launch").onsubmit!({preventDefault(){}}) };
}

test("native renderer edits and submits the displayed plan, suppressing duplicate starts during idle paints", () => {
  const r = renderer();
  const duration = r.get("launch-metrics").children[0].children[1].children[0];
  assert.equal(duration.value, "47");
  duration.value = "52"; duration.onchange!();
  r.submit();
  r.window.render({...r.state,initialize:false});
  r.submit();
  const starts = r.window.commands.filter((command:any) => command.action === "start");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].plan.focusMinutes, 52);
  assert.equal(starts[0].plan.longBreakEvery, 6);
  r.window.render({...r.state,initialize:false,error:"请重试"});
  r.submit();
  assert.equal(r.window.commands.filter((command:any) => command.action === "start").length, 2);
});

test("compact hover and keyboard focus expose pause and stop with standard save action", () => {
  const r = renderer();
  const base = {...r.state, initialize:false, active:true, density:"compact",
    subject:"总学习时长", clock:"42:51", phaseMinutes:60, paused:false,
    checkpoint:false, roundCompleted:false, recovery:false, mode:"stopwatch" };
  r.window.render(base);
  assert.equal(r.get("compact").hidden,false);
  assert.equal(r.get("compact-pause").hidden,false);
  assert.equal(r.get("compact-stop").hidden,false);
  assert.equal(r.get("compact-stop").dataset.action,"end");
  assert.match(FOCUS_FLOAT_HTML, /id="compact-stop"[^>]*aria-label="结束专注并保存本次记录"/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-controls\{[^}]*flex:0 0 0px;[^}]*width:0;max-width:0;opacity:0;overflow:hidden;pointer-events:none/);
  assert.match(FOCUS_FLOAT_HTML, /body\.compact-native-hover #compact-controls,#compact-controls:has\(:focus-visible\)\{[^}]*flex-basis:98px;width:98px;max-width:98px;opacity:1;overflow:visible;pointer-events:auto/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-info\{[^}]*max-width:none;flex:1 1 auto/);
  assert.match(FOCUS_FLOAT_HTML, /body\.compact-native-hover #compact-state/);
  assert.match(FOCUS_FLOAT_HTML, /body:not\(\.launching\) #compact\{[^}]*-webkit-app-region:drag;cursor:grab\}/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /id="compact-drag-grip"/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /window\.focusFloatDrag/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-clock\{-webkit-app-region:no-drag\}/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /#compact:hover #compact-controls/);
  assert.match(FOCUS_FLOAT_HTML, /body\.compact-native-hover #compact-controls/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /body\.is-timer-paused #compact-controls/);
  assert.match(FOCUS_FLOAT_HTML, /transition:flex-basis 140ms ease,width 140ms ease,max-width 140ms ease,opacity 130ms ease/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-stop:not\(\[hidden\]\)\{[^}]*width:29px;height:30px/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-pause:not\(\[hidden\]\)\{[^}]*display:grid/);
  r.get("compact-stop").onclick!();
  assert.equal(r.window.commands.at(-1)?.action,"end");
  r.window.render({...base, paused:true, clock:"42:51"});
  assert.equal(r.get("compact-pause").hidden,false);
  assert.equal(r.get("compact-stop").hidden,false);
  r.window.render({...base, mode:"pomodoro", paused:false, clock:"18:21"});
  assert.equal(r.get("compact-stop").hidden,false);
  r.window.render({...base, mode:"classic", paused:false, clock:"18:21"});
  assert.equal(r.get("compact-stop").hidden,false);
  r.window.render({...base, recovery:true});
  assert.equal(r.get("compact-stop").hidden,true,"recovery requires Obsidian confirmation");
  r.window.render({...base, roundCompleted:true, roundFallback:false});
  assert.equal(r.get("compact-stop").hidden,true,"saved rounds do not show redundant stop");
});

test("sidebar pause and stop inherit compact session permissions and hover presentation", () => {
  const r=renderer();
  const base={...r.state,initialize:false,active:true,density:"sidebar",mode:"stopwatch",
    clock:"125:27",phaseMinutes:0,paused:false,checkpoint:false,recovery:false,roundCompleted:false};
  r.window.render(base);
  assert.equal(r.get("sidebar").hidden,false);
  assert.equal(r.get("sidebar-pause").hidden,false);
  assert.equal(r.get("sidebar-stop").hidden,false);
  assert.equal(r.get("sidebar-stop").dataset.action,"end");
  assert.match(FOCUS_FLOAT_HTML, /body\.compact-native-hover #sidebar-controls,#sidebar-controls:has\(:focus-visible\)/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /#sidebar:hover #sidebar-controls/);
  assert.match(FOCUS_FLOAT_HTML, /\.sidebar\{[^}]*-webkit-app-region:drag/);
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-controls\{[^}]*height:0;max-height:0;[^}]*overflow:hidden;opacity:0;visibility:hidden;pointer-events:none/);
  assert.match(FOCUS_FLOAT_HTML, /\.sidebar\{display:flex;flex-direction:column/);
  assert.match(FOCUS_FLOAT_HTML, /\.sidebar #sidebar-clock\{flex:0 0 auto;margin-top:auto\}/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /#sidebar-controls\{position:absolute/);
  (r.get("sidebar-stop") as any).onclick();
  assert.equal(r.window.commands.at(-1).action,"end");
  r.window.render({...base,paused:true});
  assert.match(r.get("sidebar-pause").innerHTML,/svg/);
  assert.equal(r.get("sidebar-pause").attributes["aria-label"],"继续专注计时");
  r.window.render({...base,mode:"classic",paused:false});
  assert.equal(r.get("sidebar-pause").hidden,false);
  r.window.render({...base,recovery:true});
  assert.equal(r.get("sidebar-stop").hidden,true);
});

test("vertical Focus rail stays continuous during stopwatch trace updates", () => {
  const r=renderer();
  const base={...r.state,initialize:false,active:true,density:"sidebar",mode:"stopwatch",
    clock:"22:00",state:"正向",phaseMinutes:0,paused:false,checkpoint:false,recovery:false,roundCompleted:false};
  r.window.render({...base,trace:{slots:[1,0.5,0],completed:1}});
  assert.equal(r.get("sidebar-progress").hidden,false);
  assert.equal(r.get("sidebar-progress").className,"sidebar-progress");
  assert.equal(r.get("sidebar-progress-fill").style.height,"50.00%");
  assert.equal(r.get("compact-progress").className,"compact-progress is-trace");
  r.window.render({...base,trace:{slots:[1,1,0.5],completed:2}});
  assert.equal(r.get("sidebar-progress-fill").style.height,"83.33%");
  r.window.render({...base,trace:{slots:[1,1,1],completed:3},paused:true});
  assert.equal(r.get("sidebar-progress-fill").style.height,"100.00%");
  assert.equal(r.get("sidebar-progress").className,"sidebar-progress is-paused");
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-progress\.sidebar-progress > #sidebar-progress-fill/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /for\(const id of \['progress','compact-progress','sidebar-progress'\]\)\{const el=\$\(id\);el\.innerHTML=cells/);
});

test("Focus dock switch is part of the same default-hidden hover group as pause and stop", () => {
  const compact = FOCUS_FLOAT_HTML.match(/<span id="compact-controls" class="compact-controls">([\s\S]*?)<\/span><div id="compact-progress"/);
  assert.ok(compact, "hover container exists");
  const segment = compact[1];
  assert.ok(segment.indexOf('id="compact-dock-switch"') < segment.indexOf('id="compact-pause"'));
  assert.ok(segment.indexOf('id="compact-pause"') < segment.indexOf('id="compact-stop"'));
  assert.match(FOCUS_FLOAT_HTML, /#compact-controls\{[^}]*opacity:0;overflow:hidden;pointer-events:none/);
  assert.match(FOCUS_FLOAT_HTML, /body\.compact-native-hover #compact-controls,[^}]*flex-basis:98px/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-controls #compact-dock-switch\{[^}]*width:29px;[^}]*height:30px;[^}]*border:0;border-radius:9px;background:var\(--surface-soft-2\)/);
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-controls\{[^}]*opacity:0;visibility:hidden;pointer-events:none/);
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-controls #sidebar-dock-switch \{ display:grid; margin:0; background:transparent; color:var\(--text\)/);
});

test("both Focus dock switches use matching opposing arrows, without changing pause/stop controls", () => {
  const dockMarkup=(id:string) => {
    const html=FOCUS_FLOAT_HTML.match(new RegExp('<button id="'+id+'"[^>]*>([\\s\\S]*?)<\\/button>'));
    assert.ok(html, id+" control exists");
    return html[1];
  };
  const compact=dockMarkup("compact-dock-switch");
  const sidebar=dockMarkup("sidebar-dock-switch");
  assert.equal(compact, sidebar, "the same two-arrow glyph is used in horizontal and vertical windows");
  assert.match(compact, /<svg viewBox="0 0 24 24"/);
  assert.match(compact, /M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4/);
  assert.match(FOCUS_FLOAT_HTML, /id="compact-pause"[^>]*data-action="pause"/);
  assert.match(FOCUS_FLOAT_HTML, /id="sidebar-pause"[^>]*data-action="pause"/);
  assert.match(FOCUS_FLOAT_HTML, /id="compact-stop"[^>]*data-action="end"/);
  assert.match(FOCUS_FLOAT_HTML, /id="sidebar-stop"[^>]*data-action="end"/);
});

test("both compact docks expose a bottom switch and focused Alt+Shift+D shortcut", () => {
  const r=renderer();
  const base={...r.state,initialize:false,active:true,density:"sidebar",mode:"classic",
    clock:"22:00",phaseMinutes:30,paused:false,checkpoint:false,recovery:false,roundCompleted:false};
  r.window.render(base);
  assert.match(FOCUS_FLOAT_HTML, /id="sidebar-dock-switch"[^>]*data-action="toggle-island"/);
  assert.match(FOCUS_FLOAT_HTML, /id="compact-dock-switch"[^>]*data-action="toggle-island"/);
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-dock-switch\{/);
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-controls button:not\(\[hidden\]\)\{[^}]*background:transparent;border:0/);
  r.get("sidebar-dock-switch").onclick!();
  assert.equal(r.window.commands.at(-1)?.action,"toggle-island");
  r.window.render({...base,density:"compact"});
  r.get("compact-dock-switch").onclick!();
  assert.equal(r.window.commands.at(-1)?.action,"toggle-island");
  const before=r.window.commands.length;
  r.events.keydown({altKey:true,shiftKey:true,code:"KeyD",repeat:false,key:"D",isComposing:false,preventDefault(){}});
  assert.equal(r.window.commands.length,before+1);
  assert.equal(r.window.commands.at(-1)?.action,"toggle-island");
});

test("resize grips are isolated from drag and queue begin/end plus keyboard fine adjustment", () => {
  const r=renderer();
  const compact=r.get("compact-resize") as any,sidebar=r.get("sidebar-resize") as any;
  assert.match(FOCUS_FLOAT_HTML,/id="compact-resize" class="focus-island-resize" aria-label="调整横向缩略窗大小"/);
  assert.match(FOCUS_FLOAT_HTML,/id="sidebar-resize" class="focus-island-resize" aria-label="调整侧边缩略窗大小"/);
  assert.match(FOCUS_FLOAT_HTML,/\.focus-island-resize\{[^}]*-webkit-app-region:no-drag/);
  assert.match(FOCUS_FLOAT_HTML,/\.focus-island-resize\{[^}]*width:15px;height:15px;[^}]*background:transparent;opacity:0;cursor:nwse-resize/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML,/\.focus-island-resize::after/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML,/body\.compact-native-hover \.focus-island-resize/);
  let prevented=0;
  compact.onpointerdown({button:0,screenX:350,screenY:60,pointerId:1,preventDefault(){prevented++},stopPropagation(){}});
  assert.equal(prevented,1);
  assert.equal(r.window.commands.at(-1).action,"resize-start");
  assert.equal(r.window.commands.at(-1).x,350);
  r.events.pointerup({screenX:390,screenY:80});
  assert.equal(JSON.stringify(r.window.commands.at(-1)),JSON.stringify({action:"resize-end",id:1,x:390,y:80}));
  assert.equal(r.window.focusResizeState,null);
  sidebar.onkeydown({key:"ArrowDown",shiftKey:false,preventDefault(){prevented++}});
  assert.equal(JSON.stringify(r.window.commands.at(-1)),JSON.stringify({action:"resize-step",dx:0,dy:20}));
  assert.equal(prevented,2);
});

test("pointer capture owns movement and aborts on lost capture, cancelled press and hidden view", () => {
  const r=renderer();const grip=r.get("compact-resize") as any;
  let pointerCaptured=0;grip.setPointerCapture=(id:number)=>{pointerCaptured=id};
  const press=(id:number)=>grip.onpointerdown({button:0,pointerId:id,screenX:350,screenY:60,preventDefault(){},stopPropagation(){}});
  press(7);assert.equal(pointerCaptured,7);
  const session=r.window.focusResizeState;
  assert.equal(session.active,true);
  grip.onpointermove({pointerId:7,buttons:1,screenX:400,screenY:90});
  assert.equal(session.x,400);assert.equal(session.y,90);
  grip.onlostpointercapture({pointerId:7});
  assert.equal(r.window.focusResizeState,null);
  assert.equal(r.window.commands.at(-1).action,"resize-end");
  grip.onpointermove({pointerId:7,buttons:1,screenX:600,screenY:100});
  assert.equal(r.window.focusResizeState,null,"pointer moves after release are not resize instructions");
  press(8);grip.onpointermove({pointerId:8,buttons:0,screenX:480,screenY:90});
  assert.equal(r.window.focusResizeState,null,"released mouse button ends the gesture even if pointerup was lost");
  press(9);r.events.pointercancel({});
  assert.equal(r.window.focusResizeState,null);
  press(10);r.events.visibilitychange?.();
  // visibilitychange only aborts when the document is hidden
  assert.equal(r.window.focusResizeState.active,true);
  grip.onlostpointercapture({pointerId:10});
});

test("dense hover keeps two task-title lines, the stopwatch count and the clock", () => {
  const r = renderer();
  const base = {...r.state,initialize:false,active:true,density:"compact",
    subject:"总学习时长与实验计划",mode:"stopwatch",clock:"23:11",
    trace:{completed:2,partial:0.3,slots:[1,1,0.3,0]}};
  r.window.render(base);
  r.body.className += "compact-native-hover ";
  r.window.render({...base, clock:"23:10"});
  assert.equal(r.get("compact-subject").textContent, "总学习时长与实验计划");
  assert.equal(r.get("compact-subject").title, "总学习时长与实验计划");
  assert.equal(r.get("compact-trace-count").textContent, "✦ 2");
  assert.match(FOCUS_FLOAT_HTML,/-webkit-line-clamp:2;white-space:normal;overflow:hidden/);
  assert.match(FOCUS_FLOAT_HTML,/body\.compact-native-hover #compact-state\{max-height:0;opacity:0\}/);
  assert.match(FOCUS_FLOAT_HTML,/body\.compact-native-hover #compact \.stopwatch-trace-count:not\(\[hidden\]\)\{position:absolute/);
  assert.match(FOCUS_FLOAT_HTML,/body\.compact-native-hover\.stopwatch-active #compact-clock\{font-size:23px\}/);
});

test("native hover is preserved across every timer repaint and cleared on leaving compact views", () => {
  const r = renderer();
  const base = {...r.state, initialize:false, active:true, density:"compact", subject:"无抖动专注", clock:"25:00", phaseMinutes:25};
  r.window.render(base);
  r.body.className += "compact-native-hover "; // Native Electron cursor poll enters the whole card.
  for (const density of ["compact", "compact", "sidebar", "sidebar"]) {
    r.window.render({...base, density, clock:"24:59"});
    assert.equal(r.body.className.split(" ").includes("compact-native-hover"), true, "a ticking renderer must not hide buttons");
  }
  r.body.className = r.body.className.replace("compact-native-hover", ""); // Native 3-second exit grace elapsed.
  r.window.render({...base, density:"sidebar"});
  assert.equal(r.body.className.includes("compact-native-hover"), false, "elapsed native exit remains hidden");
  r.body.className += "compact-native-hover ";
  r.window.render({...base, density:"standard"});
  assert.equal(r.body.className.includes("compact-native-hover"), false, "standard layout must clear compact hover");
  assert.match(FOCUS_FLOAT_HTML, /#compact-controls:has\(:focus-visible\)/);
  assert.match(FOCUS_FLOAT_HTML, /#sidebar-controls:has\(:focus-visible\)/);
});

test("native renderer keeps pin label and aria state synchronized and protects IME Enter", () => {
  const r = renderer();
  assert.equal(r.get("pin").attributes["aria-pressed"],"true");
  assert.equal((r.get("pin") as any).innerHTML.includes("<svg"),true);
  assert.equal((r.get("pin") as any).innerHTML.includes('data-calendar-pin="true"'),true);
  r.window.render({...r.state,initialize:false,active:true,density:"compact",topmost:false});
  assert.equal(r.get("compact").hidden,false);
  assert.equal(r.get("active").hidden,true);
  assert.equal(r.get("compact-pin").attributes["aria-pressed"],"false");
  assert.equal((r.get("compact-pin") as any).innerHTML.includes("<svg"),true);
  let prevented = false;
  r.events.keydown({key:"Enter",isComposing:true,preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(r.window.commands.length,0);
});

test("paused focus uses a restrained pause-status chip instead of bare accent text", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, paused:true, break:false, checkpoint:false, recovery:false, clock:"18:43", state:"已暂停", phaseMinutes:25});
  assert.equal(r.get("state").textContent, "暂停中");
  assert.equal(r.get("state").className, "active-state is-paused");
  assert.match(FOCUS_FLOAT_HTML, /\.active-state\.is-paused\{[^}]*border-radius:6px[^}]*background:color-mix/);
  assert.match(FOCUS_FLOAT_HTML, /\.active-state\.is-paused::before\{[^}]*linear-gradient\(90deg,currentColor/);
});

test("bounded focus and break phases project visible progress", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, paused:false, break:false, checkpoint:false, recovery:false, clock:"18:11", state:"专注中", phaseMinutes:25});
  assert.ok(Math.abs(Number.parseFloat(r.get("progress-fill").style.width) - 27.2667) < 0.01);

  r.window.render({...r.state, initialize:false, active:true, subject:"项目甲", paused:false, break:true, phaseKind:"short-break", checkpoint:false, recovery:false, clock:"休息 · 04:00", state:"短休息", phaseMinutes:5});
  assert.equal(r.get("clock").textContent, "04:00");
  assert.equal(r.get("subjectLabel").textContent, "项目甲");
  r.window.render({...r.state, initialize:false, active:true, density:"compact", subject:"项目甲", paused:false, break:true, phaseKind:"short-break", checkpoint:false, recovery:false, clock:"休息 · 04:00", state:"短休息", phaseMinutes:5});
  assert.equal(r.get("compact-subject").textContent, "项目甲");
  assert.equal(r.get("compact-clock").textContent, "04:00");
  assert.equal(r.get("state").textContent, "休息中");
  assert.ok(Math.abs(Number.parseFloat(r.get("progress-fill").style.width) - 20) < 0.01);
});

test("awaiting after a completed break exposes a restrained waiting state and the real continue action", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, subject:"项目甲", context:"自由专注", paused:false, break:false, awaiting:true, checkpoint:false, recovery:false, clock:"", state:"", phaseMinutes:0});
  assert.equal(r.get("subjectLabel").textContent, "项目甲");
  assert.equal(r.get("clock").textContent, "");
  assert.equal(r.get("state").textContent, "待继续");
  assert.equal(r.get("context").textContent, "自由专注");
  assert.equal(r.get("pause").hidden, true);
  assert.equal(r.get("next").textContent, "继续专注");
  assert.match(r.get("next").className, /primary/);

  r.window.render({...r.state, initialize:false, active:true, density:"compact", subject:"项目甲", paused:false, break:false, awaiting:true, checkpoint:false, recovery:false, clock:"", state:"", phaseMinutes:0});
  assert.equal(r.get("compact-clock").textContent, "继续");
  assert.equal(r.get("compact-clock").dataset.action, "next");
  assert.equal(r.get("compact-clock").attributes["aria-label"], "继续下一轮专注");
  assert.equal(r.get("compact-clock").className, "compact-clock is-text");
  (r.get("compact-clock") as any).onclick();
  assert.equal(r.window.commands.at(-1).action, "next");
  (r.get("compact") as any).ondblclick({ target: {} });
  assert.equal(r.window.commands.at(-1).action, "standard");
  (r.get("compact") as any).oncontextmenu({ preventDefault() {} });
  assert.equal(r.window.commands.at(-1).action, "sidebar-menu");

  r.window.render({...r.state, initialize:false, active:true, density:"sidebar", subject:"项目甲", paused:false, break:false, awaiting:true, checkpoint:false, recovery:false, clock:"", state:"", phaseMinutes:0});
  assert.equal(r.get("sidebar-clock").textContent, "继续");
  assert.equal(r.get("sidebar-clock").dataset.action, "next");
  assert.equal(r.get("sidebar-clock").attributes["aria-label"], "继续下一轮专注");
  assert.equal(r.get("sidebar-clock").className, "sidebar-clock is-text");
  (r.get("sidebar-clock") as any).onclick();
  assert.equal(r.window.commands.at(-1).action, "next");
});

test("round-mode projection stays lightweight and break completion gets one transient emphasis", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, density:"standard", subject:"示例项目Ⅱ", context:"项目 · 示例项目Ⅱ", roundNumber:2, paused:false, break:false, awaiting:true, breakAttention:true, checkpoint:false, recovery:false, clock:"", state:"", phaseMinutes:0});
  assert.equal(r.get("context").textContent, "第2轮 · 项目 · 示例项目Ⅱ");
  assert.equal(r.get("state").textContent, "休息结束");
  assert.equal(r.get("state").className, "active-state is-awaiting");
  assert.match(r.body.className, /break-ended/);

  r.window.render({...r.state, initialize:false, active:true, density:"compact", subject:"示例项目Ⅱ", context:"项目 · 示例项目Ⅱ", roundNumber:2, paused:false, break:false, awaiting:true, breakAttention:false, checkpoint:false, recovery:false, clock:"", state:"", phaseMinutes:0});
  assert.equal(r.get("compact-round").hidden, false);
  assert.equal(r.get("compact-round").textContent, "第2轮");
  assert.equal(r.get("state").textContent, "待继续");

  r.window.render({...r.state, initialize:false, active:true, density:"sidebar", subject:"示例项目Ⅱ", context:"项目 · 示例项目Ⅱ", roundNumber:2, paused:false, break:false, awaiting:true, breakAttention:false, checkpoint:false, recovery:false, clock:"", state:"", phaseMinutes:0});
  assert.equal(r.get("sidebar-round").hidden, false);
  assert.equal(r.get("sidebar-round").textContent, "2轮");

  r.window.render({...r.state, initialize:false, active:true, density:"compact", subject:"自由计时", context:"自由专注", roundNumber:null, paused:false, break:false, awaiting:false, breakAttention:false, checkpoint:false, recovery:false, clock:"03:00", state:"正向", phaseMinutes:0});
  assert.equal(r.get("compact-round").hidden, true);
  assert.match(FOCUS_FLOAT_HTML, /@keyframes focus-break-ended-pulse/);
  assert.match(FOCUS_FLOAT_HTML, /@media \(prefers-reduced-motion:reduce\)[\s\S]*body\.break-ended/);
});

test("compact Focus shows a low-profile in-place progress rail without changing its envelope", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, density:"compact", paused:false, break:false, checkpoint:false, recovery:false, clock:"18:11", state:"专注中", phaseMinutes:25});
  assert.equal(r.get("compact-progress").hidden, false);
  assert.ok(Math.abs(Number.parseFloat(r.get("compact-progress-fill").style.width) - 27.2667) < 0.01);
  assert.match(FOCUS_FLOAT_HTML, /#compact\{position:relative;height:100%/);
  assert.match(FOCUS_FLOAT_HTML, /\.compact-progress\{position:absolute;left:10px;right:10px;bottom:2px;height:2px/);

  r.window.render({...r.state, initialize:false, active:true, density:"compact", paused:true, break:true, phaseKind:"short-break", checkpoint:false, recovery:false, clock:"休息 · 04:00", state:"短休息", phaseMinutes:5});
  assert.equal(r.get("compact-progress").className, "compact-progress is-paused");
  assert.ok(Math.abs(Number.parseFloat(r.get("compact-progress-fill").style.width) - 20) < 0.01);

  r.window.render({...r.state, initialize:false, active:true, density:"compact", paused:false, break:false, checkpoint:false, recovery:false, clock:"00:37", state:"正向", phaseMinutes:0});
  assert.equal(r.get("compact-progress").hidden, true);
});

test("native launcher presents the renamed modes with tactile mode markers", () => {
  const r = renderer();
  const modeButtons = r.get("modes").children;
  assert.deepEqual(modeButtons.map((button) => button.textContent), ["经典", "轮次", "正向"]);
  assert.deepEqual(modeButtons.map((button) => button.dataset.mode), ["classic", "pomodoro", "stopwatch"]);
  assert.match(FOCUS_FLOAT_HTML, /\.mode-tab\[data-mode=classic\]::before\{content:"◷"\}/);
  assert.match(FOCUS_FLOAT_HTML, /\.mode-tab\[data-mode=pomodoro\]::before\{content:"↻"\}/);
  assert.match(FOCUS_FLOAT_HTML, /\.mode-tab\[data-mode=stopwatch\]::before\{content:"▥"\}/);
  assert.match(FOCUS_FLOAT_HTML, /\.mode-tab:active\{transform:translateY\(1px\)/);
});

test("sidebar Focus is the vertical transpose of Compact with no persistent control panel", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, density:"sidebar", dockSide:"left", subject:"深度思考-复盘计划", context:"开发者计划", paused:false, break:false, checkpoint:false, recovery:false, clock:"18:11", state:"专注中", phaseMinutes:25});
  assert.equal(r.get("sidebar").hidden, false);
  assert.equal(r.get("shell").hidden, true);
  assert.equal(r.get("sidebar-subject").textContent, "深度思考-复盘计划");
  assert.equal(r.get("sidebar-clock").textContent, "18:11");
  assert.match(FOCUS_FLOAT_HTML, /id="sidebar-clock"[^>]*data-action="standard"[^>]*aria-label="恢复标准专注窗口"/);
  (r.get("sidebar-clock") as any).onclick();
  assert.equal(r.window.commands.at(-1).action, "standard");
  assert.equal(r.get("sidebar").className, "sidebar is-dock-left");
  assert.ok(Math.abs(Number.parseFloat(r.get("sidebar-progress-fill").style.height) - 27.2667) < 0.01);
  assert.match(FOCUS_FLOAT_HTML, /\.sidebar-subject\{[^}]*writing-mode:vertical-rl[^}]*text-orientation:mixed/);
  assert.match(FOCUS_FLOAT_HTML, /\.sidebar-progress\{position:absolute;top:8px;bottom:8px;width:2px/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /id="sidebar-context"/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /id="sidebar-state"/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /class="sidebar-actions"/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /class="sidebar-dock"/);

  (r.get("sidebar") as any).ondblclick({ target: {} });
  assert.equal(r.window.commands.at(-1).action, "standard");
  (r.get("sidebar") as any).oncontextmenu({ preventDefault() {} });
  assert.equal(r.window.commands.at(-1).action, "sidebar-menu");

  r.window.render({...r.state, initialize:false, active:true, density:"sidebar", dockSide:"left", subject:"深度思考-复盘计划", paused:false, break:true, checkpoint:false, recovery:false, clock:"休息 · 04:00", state:"短休息", phaseMinutes:5});
  assert.equal(r.get("sidebar-clock").textContent, "04:00");
  r.window.render({...r.state, initialize:false, active:true, density:"sidebar", dockSide:"left", subject:"深度思考-复盘计划", paused:false, break:false, checkpoint:false, recovery:true, clock:"需要恢复", state:"请在 Obsidian 确认中断恢复", phaseMinutes:25});
  assert.equal(r.get("sidebar-clock").textContent, "恢复");
  assert.match(r.get("sidebar-clock").title, /点击打开标准窗口/);

  r.window.render({...r.state, initialize:false, active:true, density:"sidebar", dockSide:"right", subject:"深度思考-复盘计划", paused:true, break:false, checkpoint:true, recovery:false, clock:"00:00", state:"计划专注完成", phaseMinutes:25});
  assert.equal(r.get("sidebar").className, "sidebar is-dock-right");
  assert.equal(r.get("sidebar-progress").className, "sidebar-progress is-paused");
});

test("stopwatch shows rolling cells and reminder controls, then restores bounded timer projection", () => {
  const r = renderer();
  const base = { ...r.state, active: true, initialize: false, density: "compact", mode: "stopwatch", paused: false, break: false, clock: "85:00", state: "正向", trace: { completed: 8, partial: 0.5, slots: [1, 1, 1, 0.5] } };
  r.window.render(base);
  assert.match(r.body.className, /stopwatch-active/);
  assert.equal(r.get("compact-trace-count").textContent, "✦ 8");
  assert.equal(r.get("compact-trace-count").hidden, false);
  assert.equal(r.get("compact-pause").hidden, false);
  assert.match(r.get("compact-progress").innerHTML, /width:50%/);
  assert.match(r.get("compact-progress").className, /is-trace/);
  r.window.render({ ...base, reminder: "stand" });
  assert.equal(r.get("focus-reminder").hidden, false);
  assert.equal(r.get("reminder-primary").textContent, "我已起身");
  assert.equal(r.get("reminder-primary").dataset.action, "reminder-done");
  r.window.render({ ...base, reminder: "rest", paused: true });
  assert.equal(r.get("reminder-primary").textContent, "开始休息");
  assert.equal(r.get("reminder-primary").dataset.action, "reminder-break");
  assert.match(r.get("compact-pause").innerHTML, /<svg[^>]+viewBox="0 0 16 16"/);
  assert.match(r.get("compact-pause").innerHTML, /<path[^>]+fill="currentColor"/);
  assert.equal(r.get("compact-pause").attributes["aria-label"], "继续专注计时");
  r.window.render({ ...r.state, active: true, initialize: false, density: "compact", mode: "classic", clock: "19:30", phaseMinutes: 25, state: "专注中", trace: null, reminder: null });
  assert.equal(r.get("compact-trace-count").hidden, true);
  assert.equal(r.get("compact-pause").hidden, false, "bounded modes share the same hover pause control");
  assert.match(r.get("compact-pause").innerHTML, /<rect x="3"/);
  assert.equal(r.get("focus-reminder").hidden, true);
  assert.doesNotMatch(r.get("compact-progress").className, /is-trace/);
  assert.equal(r.get("compact-progress-fill").style.width, "22%");
});

test("Focus Island keeps hover pause control and quiet state consistent across all timer modes", () => {
  const r = renderer();
  assert.match(FOCUS_FLOAT_HTML, /id="compact-controls" class="compact-controls"/);
  assert.match(FOCUS_FLOAT_HTML, /class="compact-divider"/);
  assert.match(FOCUS_FLOAT_HTML, /body\.compact-native-hover #compact-controls,#compact-controls:has\(:focus-visible\)/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /body\.is-timer-paused #compact-controls/);
  assert.match(FOCUS_FLOAT_HTML, /#compact-pause:not\(\[hidden\]\)\{[^}]*border-radius:9px/);
  const focus = { ...r.state, active: true, initialize: false, density: "compact", subject: "群论", clock: "19:50", state: "专注中" };
  for (const mode of ["classic", "pomodoro", "stopwatch"]) {
    r.window.render({ ...focus, mode, phaseMinutes: mode === "classic" ? 25 : mode === "pomodoro" ? 25 : 0, trace: mode === "stopwatch" ? {completed:1,partial:.3,slots:[1,.3,0,0]} : null });
    assert.equal(r.get("compact-pause").hidden, false);
    assert.match(r.get("compact-pause").innerHTML, /<rect x="3"/);
    assert.equal(r.get("compact-state").textContent, mode === "stopwatch" ? "持续积累中" : "专注进行中");
  }
  r.window.render({ ...focus, mode:"pomodoro", paused:true });
  assert.equal(r.get("compact-state").textContent, "已暂停");
  assert.match(r.get("compact-pause").innerHTML, /<path/);
  assert.equal(r.get("compact-pause").attributes["aria-label"], "继续专注计时");
  r.window.render({ ...focus, mode:"classic", recovery:true });
  assert.equal(r.get("compact-pause").hidden, true);
});

test("Focus launcher groups time preview with numeric settings without changing input actions", () => {
  const r = renderer();
  assert.match(FOCUS_FLOAT_HTML, /id="launch-time-card" class="launch-time-card"/);
  assert.match(FOCUS_FLOAT_HTML, /class="launch-time-lead"/);
  assert.match(FOCUS_FLOAT_HTML, /launch-time-card \.launch-preview\{grid-column:1/);
  assert.equal(r.get("launch-time-label").textContent, "每轮专注目标");
  assert.equal(r.get("launch-preview").textContent, "47:00");
  r.get("launch-metrics").children[0].children[1].children[0].value = "32";
  r.get("launch-metrics").children[0].children[1].children[0].onchange!();
  assert.equal(r.get("launch-preview").textContent, "32:00");
  assert.equal(r.get("launch-time-label").textContent, "每轮专注目标");
});

test("Focus launcher has lighter Segoe UI timer and only small-monitor scroll fallback", () => {
  assert.match(FOCUS_FLOAT_HTML, /launch-time-card \.launch-preview\{[^}]*font:440 43px\/1\.1 var\(--focus-font-latin\)/);
  assert.match(FOCUS_FLOAT_HTML, /body\.launching \.shell\{overflow:hidden\}/);
  assert.match(FOCUS_FLOAT_HTML, /body\.launching \.launcher\{height:calc\(100% - 32px\);min-height:0;overflow:visible;gap:4px\}/);
  assert.match(FOCUS_FLOAT_HTML, /@media\(max-height:540px\)\{body\.launching \.shell\{overflow-x:hidden;overflow-y:auto\}/);
});

test("Focus Chinese actions use the configured CJK font while numeric clocks keep the Latin font", () => {
  assert.match(FOCUS_FLOAT_HTML, /\.action-btn\{[^}]*font-family:var\(--focus-font-cjk\)[^}]*font-size:13px/);
  assert.match(FOCUS_FLOAT_HTML, /\.compact-clock\.is-text\{font-family:var\(--focus-font-cjk\);font-size:14px/);
  assert.match(FOCUS_FLOAT_HTML, /#compact\{[^}]*grid-template-columns:30px 26px auto minmax\(0,1fr\) max-content/);
  assert.match(FOCUS_FLOAT_HTML, /\.compact-clock\{justify-self:end;width:max-content/);
  assert.match(FOCUS_FLOAT_HTML, /\.sidebar-clock\.is-text\{font-family:var\(--focus-font-cjk\);font-size:12px/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /\$\('compact-clock'\)\.style\.fontFamily=fontLatin/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /\$\('sidebar-clock'\)\.style\.fontFamily=fontLatin/);
});

test("native end delegates final notes to the detached settlement surface", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true, density:"standard", subject:"第一段专注", paused:false, break:false, checkpoint:false, recovery:false, clock:"00:00", state:"专注中", phaseMinutes:25});
  r.get("end").onclick!();
  assert.equal(r.window.commands.at(-1).action, "end");
  assert.equal(r.window.commands.at(-1).note, "");
  assert.equal(r.get("finish").hidden, true, "the runtime window must not open a competing inline settlement form");
  r.window.render({...r.state, initialize:false, active:false});
  assert.equal(r.get("note").value, "", "session teardown still clears legacy draft fields");
});

test("native launcher omits the redundant subject question but keeps an accessible input name", () => {
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /今天想专注做什么/);
  assert.match(FOCUS_FLOAT_HTML, /id="subject"[^>]*aria-label="本次专注事项"/);
});

test("native control strip removes the visible overflow button but keeps the secondary menu on density context click", () => {
  const r = renderer();
  r.window.render({...r.state, initialize:false, active:true});
  r.get("overflow").hidden = true;
  (r.get("density") as any).oncontextmenu({ preventDefault() {} });
  assert.equal(r.get("overflow").hidden, false);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /id="details"/);
  assert.match(FOCUS_FLOAT_HTML, /id="overflow" role="menu"/);
  assert.match(FOCUS_FLOAT_HTML, /role="menuitem">展开详情/);
});

test("native control strip uses a fixed outline pin and simple chevrons before system controls", () => {
  assert.match(FOCUS_FLOAT_HTML, /id="pin"[^>]*class="icon-btn pin"[\s\S]*id="density"[\s\S]*window-action-divider[\s\S]*id="minimize"[\s\S]*id="hide"/);
  assert.match(FOCUS_FLOAT_HTML, /\.icon-btn\{width:32px;height:32px;[^}]*background:var\(--surface-soft\)[^}]*border-radius:9px/);
  assert.match(FOCUS_FLOAT_HTML, /pin:'<path d="M12 17v5"\/><path d="M5 17h14"\/>/);
  assert.match(FOCUS_FLOAT_HTML, /chevronUp:'<path d="m6 15 6-6 6 6"\/>',chevronDown:'<path d="m6 9 6 6 6-6"\/>/);
  assert.match(FOCUS_FLOAT_HTML, /densityExpanded\?icons\.chevronDown:icons\.chevronUp/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /icons\.density/);
  assert.match(FOCUS_FLOAT_HTML, /\.icon-btn\.pin\[aria-pressed=true\]\{color:var\(--text\);background:color-mix\(in srgb,var\(--surface-soft-2\) 92%,var\(--text\) 3%\)/);
  assert.doesNotMatch(FOCUS_FLOAT_HTML, /\.icon-btn\.pin\[aria-pressed=true\]\{[^}]*accent/);
  assert.match(FOCUS_FLOAT_HTML, /\.icon-btn svg\{[^}]*shape-rendering:geometricPrecision/);
  assert.match(FOCUS_FLOAT_HTML, /\.icon-btn svg \*\{vector-effect:non-scaling-stroke\}/);
  assert.match(FOCUS_FLOAT_HTML, /\.icon-btn\.pin svg\{width:14px;height:14px;stroke-width:1\.5\}/);
  assert.match(FOCUS_FLOAT_HTML, /\.compact-pin svg\{width:14px;height:14px;[^}]*stroke-width:1\.5/);
  assert.match(FOCUS_FLOAT_HTML, /\.shell\{[^}]*-webkit-app-region:drag;user-select:none;-webkit-user-select:none/);
  assert.match(FOCUS_FLOAT_HTML, /button,input,label\{font:inherit;color:inherit;-webkit-app-region:no-drag\}/);
});


test("target reached stays timing; committed round uses one global completion surface", () => {
  const r = renderer();
  const base = { ...r.state, initialize: false, active: true, subject: "长中文主题：继续推导量子力学", context: "项目 · 量子力学", roundFallback: false, clock: "+00:13", glyph: "🍅", phaseMinutes: 25 };
  r.window.render({ ...base, checkpoint: true });
  assert.equal(r.get("state").textContent, "目标已到 · 仍在计时");
  assert.equal(r.get("active-icon").textContent, "🍅");
  assert.equal(r.get("continue").textContent, "继续计时");
  assert.doesNotMatch(r.get("continue").className, /primary/);
  assert.equal(r.get("end").textContent, "结束并保存");
  assert.match(r.get("end").className, /primary/);
  assert.equal(r.get("next").hidden, true);
  r.window.render({ ...base, checkpoint: false, awaiting: true, roundCompleted: true, completedSeconds: 1500, roundNumber: 1 });
  assert.equal(r.get("clock").textContent, "25 min");
  assert.equal(r.get("progress-fill").style.width, "100%");
  for (const id of ["next", "end", "continue", "pause"]) assert.equal(r.get(id).hidden, true, id);
  assert.equal(r.get("checkpoint-open").hidden, false);
  assert.equal(r.get("compact-clock").attributes["aria-label"], "查看本轮记录");
  r.window.render({ ...base, awaiting: true, roundCompleted: true, completedSeconds: 1500, roundFallback: true });
  assert.equal(r.get("next").hidden, false);
  assert.match(r.get("next").className, /primary/);
  assert.doesNotMatch(r.get("continue").className, /primary/);
  assert.doesNotMatch(r.get("end").className, /primary/);
});


test("native fallback cannot restart an already completed auto break", () => {
  const r = renderer();
  r.window.render({ ...r.state, active:true, initialize:false, roundCompleted:true, roundFallback:true, breakAlreadyEnded:true, completedSeconds:1500, awaiting:true });
  assert.equal(r.get("next").disabled, true);
  assert.equal(r.get("next").textContent, "休息已结束");
  assert.equal(r.get("continue").dataset.action, "round-continue");
  assert.equal(r.get("continue").hidden, false);
});
