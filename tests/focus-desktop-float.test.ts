import test from "node:test";
import assert from "node:assert/strict";
import { FocusDesktopFloat, FOCUS_FLOAT_WINDOW_TITLE, bindFocusHostLifecycleCleanup, clampFloatPosition, destroyOrphanedFocusWindows, dockFloatPosition, compactTopPosition, pointInsideFocusWindow, manualFocusIslandBounds } from "../src/focus/desktop-float.ts";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";

test("float restores saved negative-monitor positions and clamps disconnected monitors", () => {
  assert.deepEqual(clampFloatPosition({x:-1800,y:40}, {x:-1920,y:0,width:1920,height:1080},330,76),{x:-1800,y:40});
  assert.deepEqual(clampFloatPosition({x:9000,y:9000},{x:0,y:0,width:1280,height:800},390,294),{x:890,y:506});
});

test("native compact hover hit target includes the complete window, including title and drag space", () => {
  const bounds = { x: -420, y: 32, width: 360, height: 62 };
  for (const point of [
    { x: -419, y: 33 },  // rounded outer surface/icon side
    { x: -370, y: 57 },  // glyph
    { x: -290, y: 61 },  // draggable subject
    { x: -250, y: 91 },  // progress bar / bottom
    { x: -90, y: 57 },   // clock
    { x: -61, y: 50 }    // trailing blank surface
  ]) assert.equal(pointInsideFocusWindow(point, bounds), true, JSON.stringify(point));
  for (const point of [{ x: -421, y: 60 }, { x: -60, y: 61 }, { x: -100, y: 94 }, { x: -100, y: 31 }])
    assert.equal(pointInsideFocusWindow(point, bounds), false, JSON.stringify(point));
});

test("native compact hover stays visible for 3s and waits 3s after actual pointer exit", () => {
  let point = { x: 90, y: 95 };
  let visible = true;
  const scripts: string[] = [];
  const native = {
    isDestroyed: () => false, isVisible: () => visible,
    getBounds: () => ({ x: 50, y: 70, width: 360, height: 62 }),
    webContents: { executeJavaScript: async (code: string) => { scripts.push(code); } },
    destroy: () => {}
  };
  const focus = new FocusDesktopFloat(
    { subscribe: () => () => {}, active: null } as any,
    { preferences: () => ({ enabled: true, topmost: true, rememberPosition: true }), plan: () => DEFAULT_FOCUS_PLAN,
      savePosition: () => {}, fallback: () => {}, end: async () => {}, context: () => {} }
  );
  try {
    (focus as any).window = native;
    (focus as any).density = "compact";
    (focus as any).runtime = { screen: { getCursorScreenPoint: () => point } };
    const tick = (now: number) => (focus as any).syncCompactNativeHover(now);
    tick(10_000);
    assert.equal(scripts.length, 1);
    assert.match(scripts.at(-1)!, /compact-native-hover", true/);
    point = { x: 360, y: 110 };
    tick(10_100);
    assert.equal(scripts.length, 1, "staying anywhere inside must not restart or flicker controls");
    point = { x: 411, y: 110 };
    tick(10_200);
    tick(12_999);
    assert.equal(scripts.length, 1, "display must survive a brief pointer exit");
    point = { x: 90, y: 95 };
    tick(13_000);
    point = { x: 411, y: 110 };
    tick(13_050);
    tick(16_049);
    assert.equal(scripts.length, 1, "reentry restarts the 3-second exit grace");
    tick(16_050);
    assert.equal(scripts.length, 2);
    assert.match(scripts.at(-1)!, /compact-native-hover", false/);

    point = { x: 90, y: 95 };
    tick(20_000);
    point = { x: 411, y: 110 };
    tick(20_001);
    tick(22_999);
    assert.equal(scripts.length, 3, "newly opened controls survive at least 3 seconds");
    tick(23_001);
    assert.equal(scripts.length, 4);
    visible = false;
    point = { x: 90, y: 95 };
    tick(24_000);
    assert.equal(scripts.length, 4, "hidden windows cannot retrigger hover");
    visible = true;
    tick(24_100);
    assert.equal(scripts.length, 5);
    (focus as any).density = "standard";
    tick(24_101);
    assert.equal(scripts.length, 6, "switching to standard clears hover immediately");
    assert.match(scripts.at(-1)!, /compact-native-hover", false/);
  } finally { focus.dispose(); }
});

test("compact and sidebar lock native resize/maximize, standard mode restores them", () => {
  const states: {mode:string;resizable:boolean;maximizable:boolean;width:number;height:number}[] = [];
  const win:any = {
    position:{x:140,y:60},
    getPosition(){return [this.position.x,this.position.y]},
    setPosition(x:number,y:number){this.position={x,y}},
    setMinimumSize(){},
    setResizable(value:boolean){this.resizable=value},
    setMaximizable(value:boolean){this.maximizable=value},
    setContentSize(width:number,height:number){this.width=width;this.height=height},
    getContentBounds(){return {x:this.position.x,y:this.position.y,width:this.width,height:this.height}},
    isMaximized(){return false}
  };
  const controller:any={subscribe:()=>()=>{},active:{phase:null}};
  const focus=new FocusDesktopFloat(controller,{
    preferences:()=>({enabled:true,topmost:true,rememberPosition:true}),
    plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}
  });
  try {
    (focus as any).window=win;
    (focus as any).runtime={screen:{getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:1280,height:900}})}};
    for(const [mode,width,height,allowed] of [["compact",300,62,false],["sidebar",62,300,false],["standard",560,224,true]] as const) {
      (focus as any).density=mode;
      (focus as any).resize();
      assert.deepEqual({resizable:win.resizable,maximizable:win.maximizable,width:win.width,height:win.height},{resizable:allowed,maximizable:allowed,width,height});
      states.push({mode,resizable:win.resizable,maximizable:win.maximizable,width,height});
    }
    assert.equal(states.length,3);
  } finally {focus.dispose();}
});

test("corner-only resizing respects minimums, monitor limits and right-side anchoring", () => {
  const area={x:0,y:0,width:1280,height:800};
  const horizontal={x:150,y:50,width:360,height:62};
  assert.deepEqual(manualFocusIslandBounds("compact","left",horizontal,{x:510,y:112},{x:650,y:158},area),
    {x:150,y:50,width:500,height:108});
  assert.deepEqual(manualFocusIslandBounds("compact","left",horizontal,{x:510,y:112},{x:100,y:50},area),
    {x:150,y:50,width:300,height:62});
  const left={x:0,y:80,width:62,height:360};
  assert.deepEqual(manualFocusIslandBounds("sidebar","left",left,{x:62,y:440},{x:120,y:470},area),
    {x:0,y:80,width:120,height:390});
  const right={x:1218,y:80,width:62,height:360};
  assert.deepEqual(manualFocusIslandBounds("sidebar","right",right,{x:1218,y:440},{x:1100,y:470},area),
    {x:1100,y:80,width:180,height:390});
  assert.deepEqual(manualFocusIslandBounds("sidebar","right",right,{x:1218,y:440},{x:1280,y:0},area),
    {x:1218,y:80,width:62,height:300});
});

test("grip resizes only while the captured renderer pointer is active", async () => {
  const state:any={x:1218,y:80,width:62,height:360};
  let captured:any={id:5,active:true,x:1218,y:430};
  const native:any={isDestroyed:()=>false,isMaximized:()=>false,getBounds:()=>({...state}),getContentBounds:()=>({...state}),getPosition:()=>[state.x,state.y],setPosition:(x:number,y:number)=>Object.assign(state,{x,y}),setBounds:(b:any)=>Object.assign(state,b),setContentSize:(width:number,height:number)=>Object.assign(state,{width,height}),setMinimumSize:()=>{},setResizable:()=>{},setMaximizable:()=>{},webContents:{executeJavaScript:async()=>captured}};
  const controller:any={active:{phase:null},subscribe:()=>()=>{}};
  const float=new FocusDesktopFloat(controller,{
    preferences:()=>({enabled:true,topmost:true,rememberPosition:true}),
    plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}
  });
  try {
    (float as any).window=native;
    (float as any).density="sidebar";
    (float as any).dockSide="right";
    (float as any).runtime={screen:{
      getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:1280,height:800}})
    }};
    (float as any).beginManualResize({id:5,x:1218,y:430});
    await (float as any).pollManualResize();
    captured={id:5,active:true,x:1140,y:500};
    await (float as any).pollManualResize();
    assert.deepEqual(state,{x:1140,y:80,width:140,height:430});
    (float as any).endManualResize({id:5,x:1100,y:510});
    assert.deepEqual(state,{x:1100,y:80,width:180,height:440});
    assert.equal((float as any).resizeTimer,null,"ending the captured gesture stops resize polling");
    captured={id:5,active:true,x:900,y:640};
    await (float as any).pollManualResize();
    assert.deepEqual(state,{x:1100,y:80,width:180,height:440},"the pointer moving after release cannot move the window");
    (float as any).resize();
    assert.equal(state.width,180,"another shape/layout refresh must retain chosen island width");
    assert.equal(state.height,440,"another shape/layout refresh must retain chosen island height");
  } finally {float.dispose()}
});

test("lost pointer capture, stale IDs and a delayed reply never restart a finished resize", async () => {
  const geometry:any={x:100,y:30,width:360,height:62};
  let captured:any={id:8,active:true,x:460,y:92};
  const native:any={isDestroyed:()=>false,getBounds:()=>({...geometry}),getPosition:()=>[geometry.x,geometry.y],
    setBounds:(b:any)=>Object.assign(geometry,b),webContents:{executeJavaScript:async()=>captured}};
  const controller:any={active:{phase:null},subscribe:()=>()=>{}};
  const focus=new FocusDesktopFloat(controller,{preferences:()=>({enabled:true,topmost:true,rememberPosition:false}),plan:()=>DEFAULT_FOCUS_PLAN,
    savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}});
  try{
    (focus as any).window=native;(focus as any).density="compact";
    (focus as any).runtime={screen:{getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:1280,height:800}})}};
    (focus as any).beginManualResize({id:8,x:460,y:92});
    await (focus as any).pollManualResize();
    captured={id:8,active:true,x:530,y:110};
    await (focus as any).pollManualResize();
    assert.equal(geometry.width,430);
    captured=null; // pointerup outside or lostpointercapture
    await (focus as any).pollManualResize();
    assert.equal((focus as any).resizeGesture,null);
    captured={id:8,active:true,x:690,y:150};
    await (focus as any).pollManualResize();
    assert.equal(geometry.width,430,"lost capture must freeze the native bounds");
    captured={id:9,active:true,x:530,y:110};
    (focus as any).beginManualResize({id:9,x:530,y:110});
    await (focus as any).pollManualResize();
    (focus as any).endManualResize({id:8,x:900,y:150});
    assert.equal((focus as any).resizeGesture.id,9,"late release from a previous gesture cannot cancel the current one");
    (focus as any).endManualResize({id:9});
    assert.equal((focus as any).resizeTimer,null);
  }finally{focus.dispose()}
});

test("a delayed renderer reply cannot resume resizing after the pointer is released", async () => {
  const geometry:any={x:100,y:50,width:360,height:62};
  let reply!: (value:any)=>void;
  const pending=new Promise(resolve=>{reply=resolve});
  const native:any={isDestroyed:()=>false,getBounds:()=>({...geometry}),
    getPosition:()=>[geometry.x,geometry.y],setBounds:(next:any)=>Object.assign(geometry,next),
    webContents:{executeJavaScript:()=>pending}};
  const focus=new FocusDesktopFloat({active:{phase:null},subscribe:()=>()=>{}} as any,
    {preferences:()=>({enabled:true,rememberPosition:false,topmost:true}),
      plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}});
  try {
    (focus as any).window=native;(focus as any).density="compact";
    (focus as any).runtime={screen:{getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:1280,height:900}})}};
    (focus as any).beginManualResize({id:3,x:460,y:112});
    (focus as any).endManualResize({id:3});
    reply({id:3,active:true,x:900,y:300});
    await pending;await Promise.resolve();await Promise.resolve();
    assert.deepEqual(geometry,{x:100,y:50,width:360,height:62});
    assert.equal((focus as any).resizeGesture,null);
    assert.equal((focus as any).resizeTimer,null);
  }finally{focus.dispose()}
});

test("vertical island receives the same delayed-hide behavior, even at the narrow edge", () => {
  const calls:string[]=[];
  let cursor={x:56,y:242};
  const native={isDestroyed:()=>false,isVisible:()=>true,getBounds:()=>({x:50,y:100,width:62,height:360}),
    webContents:{executeJavaScript:(c:string)=>{calls.push(c);return Promise.resolve()}},destroy:()=>{}};
  const focus=new FocusDesktopFloat(
    {subscribe:()=>()=>{},active:null} as any,
    {preferences:()=>({enabled:true,topmost:true,rememberPosition:true}),plan:()=>DEFAULT_FOCUS_PLAN,
      savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}}
  );
  try{
    (focus as any).window=native;
    (focus as any).density="sidebar";
    (focus as any).runtime={screen:{getCursorScreenPoint:()=>cursor}};
    const tick=(now:number)=>(focus as any).syncCompactNativeHover(now);
    tick(40_000);
    assert.match(calls[0]||"",/compact-native-hover", true/);
    cursor={x:113,y:243};
    tick(40_050);
    tick(43_049);
    assert.equal(calls.length,1);
    tick(43_050);
    assert.equal(calls.length,2);
    assert.match(calls.at(-1)||"",/compact-native-hover", false/);
    cursor={x:50,y:101};
    tick(44_000);
    assert.match(calls.at(-1)||"",/compact-native-hover", true/);
    cursor={x:49,y:101};
    tick(44_100);
    cursor={x:50,y:101};
    tick(44_200);
    assert.equal(calls.length,3,"boundary jitter must not trigger opacity toggles");
  }finally{focus.dispose()}
});

test("sidebar geometry pins a narrow Focus window to either work-area edge without losing vertical position", () => {
  const area = { x: -1920, y: 0, width: 1920, height: 1080 };
  assert.deepEqual(dockFloatPosition(area, 62, 360, "left", 72), { x: -1920, y: 72 });
  assert.deepEqual(dockFloatPosition(area, 62, 360, "right", 900), { x: -62, y: 720 });
});

test("sidebar uses the same screen-boundary clamp as other Focus window shapes", () => {
  const area = { x: 0, y: 0, width: 1280, height: 800 };
  assert.deepEqual(clampFloatPosition({ x: -40, y: 90 }, area, 62, 360), { x: 0, y: 90 });
  assert.deepEqual(clampFloatPosition({ x: 1250, y: 500 }, area, 62, 360), { x: 1218, y: 440 });
  assert.deepEqual(clampFloatPosition({ x: 500, y: 90 }, area, 62, 360), { x: 500, y: 90 });
});

test("new compact session snaps to the monitor work-area top and preserves horizontal position", () => {
  assert.deepEqual(compactTopPosition({ x: -1920, y: 50, width: 1920, height: 1000 }, 360, -1000), { x: -1000, y: 50 });
  assert.deepEqual(compactTopPosition({ x: 0, y: 42, width: 900, height: 600 }, 360, 1000), { x: 540, y: 42 });
});

test("startup cleanup destroys stale native Focus windows but leaves other Obsidian windows alone", () => {
  let focusDestroyed = 0, otherDestroyed = 0;
  const focus = { isDestroyed: () => false, getTitle: () => FOCUS_FLOAT_WINDOW_TITLE, destroy: () => { focusDestroyed++; } };
  const other = { isDestroyed: () => false, getTitle: () => "Obsidian", destroy: () => { otherDestroyed++; } };
  const destroyed = destroyOrphanedFocusWindows({ BrowserWindow: { getAllWindows: () => [focus, other] } });
  assert.equal(destroyed, 1);
  assert.equal(focusDestroyed, 1);
  assert.equal(otherDestroyed, 0);
});

test("host renderer lifecycle cleanup survives duplicate/cancelled unload attempts and is removable", () => {
  const listeners = new Map<string, () => void>();
  const removed: string[] = [];
  const target = {
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: (type: string, listener: () => void) => { if (listeners.get(type) === listener) listeners.delete(type); removed.push(type); }
  };
  let cleanupCalls = 0;
  const unbind = bindFocusHostLifecycleCleanup(() => cleanupCalls++, target);
  assert.deepEqual([...listeners.keys()].sort(), ["beforeunload", "pagehide"]);
  listeners.get("beforeunload")?.();
  listeners.get("pagehide")?.();
  assert.equal(cleanupCalls, 2, "each real lifecycle signal must be able to clean a newly recreated native window");
  unbind();
  assert.equal(listeners.size, 0);
  assert.deepEqual(removed.sort(), ["beforeunload", "pagehide"]);
});

test("desktop projection: native topmost, ticks never activate, hide preserves session, restore reuses window", async () => {
  let listener: () => void = ()=>{};
  let active: any = null;
  let instances = 0;
  const commands: any[] = [];
  class Window {
    handlers = new Map<string,Function>(); visible=false; activations=0; top=true; destroyed=false; minimized=false; maximized=false; width=0; height=0; minWidth=0; minHeight=0; topCalls=0; pos={x:10,y:10};
    webContents = { on:()=>{},setWindowOpenHandler:()=>{},executeJavaScript:async(code:string)=>code.includes("commands.splice")?commands.splice(0):undefined };
    constructor(options:any){instances++;assert.equal(options.skipTaskbar,false);assert.equal(options.webPreferences.nodeIntegration,false);this.top=options.alwaysOnTop;}
    on(event:string,callback:Function){this.handlers.set(event,callback)}
    async loadURL(){} show(){this.visible=true;this.activations++} showInactive(){this.visible=true} focus(){this.activations++}
    hide(){this.visible=false} destroy(){this.destroyed=true} isDestroyed(){return this.destroyed}
    setMinimumSize(w:number,h:number){this.minWidth=w;this.minHeight=h} setSize(w:number,h:number){assert.ok(w>=this.minWidth&&h>=this.minHeight,"window minimum must not block shape changes");this.width=w;this.height=h} getPosition(){return [this.pos.x,this.pos.y]} setPosition(x:number,y:number){this.pos={x,y}} isAlwaysOnTop(){return this.top} setAlwaysOnTop(value:boolean){this.top=value;this.topCalls++}
    minimize(){this.minimized=true;this.handlers.get("minimize")?.()} isMinimized(){return this.minimized} restore(){this.minimized=false;this.handlers.get("restore")?.()} isMaximized(){return this.maximized} unmaximize(){this.maximized=false}
  }
  const launcherArea = {x:0,y:0,width:1280,height:800};
  const runtime = {BrowserWindow:Window,screen:{getCursorScreenPoint:()=>({x:0,y:0}),getDisplayNearestPoint:()=>({workArea:launcherArea})}};
  const oldWindow=(globalThis as any).window, oldDocument=(globalThis as any).document;
  (globalThis as any).window={require:()=>({remote:runtime})};
  (globalThis as any).document={body:{classList:{contains:()=>false}}};
  const controller:any={subscribe:(fn:()=>void)=>{listener=fn;return ()=>{}},get active(){return active},clock:"24:59"};
  const float=new FocusDesktopFloat(controller,{preferences:()=>({enabled:true,topmost:true,rememberPosition:true,density:"sidebar"}),plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>assert.fail("unexpected fallback"),end:async()=>{},context:()=>{}});
  try {
    await float.show(); const win=(float as any).window as Window;
    assert.equal(win.handlers.has("move"), true);
    assert.equal(win.handlers.has("moved"), true);
    assert.deepEqual([win.width,win.height],[650,565]);
    assert.deepEqual([win.minWidth,win.minHeight],[610,560]);
    launcherArea.width=400;launcherArea.height=520;await float.show();
    assert.deepEqual([win.width,win.height],[376,496],"Launcher stays inside a small monitor work area");
    assert.deepEqual([win.minWidth,win.minHeight],[376,496]);
    launcherArea.width=1280;launcherArea.height=800;await float.show();
    assert.deepEqual([win.width,win.height],[650,565]);
    commands.push({action:"draft",subject:"test",plan:{...DEFAULT_FOCUS_PLAN,mode:"stopwatch"}});await (float as any).poll();assert.deepEqual([win.width,win.height],[650,565]);
    commands.push({action:"draft",subject:"test",plan:{...DEFAULT_FOCUS_PLAN,mode:"pomodoro"}});await (float as any).poll();assert.deepEqual([win.width,win.height],[650,565]);
    win.maximized=true; // A user may maximize the launcher before starting a session.
    active={session:{id:"one",subject:"test",source:{kind:"free"},segments:[],plan:DEFAULT_FOCUS_PLAN},phase:{kind:"focus",pausedAt:null,notified:false},recoveryRequired:false};
    await (float as any).update(); const before=win.activations;
    assert.deepEqual([win.width,win.height],[300,62],"new sessions use minimum compact size regardless of saved standard layout");
    assert.deepEqual([win.minWidth,win.minHeight],[300,62]);
    assert.equal(win.pos.y,launcherArea.y,"new compact sessions dock to the screen's top edge");
    assert.equal(win.maximized,false,"starting Focus restores a maximized launcher before shrinking");
    await (float as any).update(); await (float as any).update(); assert.equal(win.activations,before);
    let prevented=false;win.handlers.get("close")!({preventDefault(){prevented=true}});
    assert.equal(prevented,true);assert.equal(win.visible,false);assert.equal(active.session.id,"one");
    await (float as any).update();assert.equal(win.visible,false);
    await float.show();assert.equal(win.visible,true);assert.equal(instances,1);
    commands.push({action:"pin"});await (float as any).poll();assert.equal(win.top,false);assert.equal(active.session.id,"one");
    win.handlers.get("show")!();assert.equal(win.top,false,"show must preserve explicit unpin");
    commands.push({action:"density"});await (float as any).poll();assert.deepEqual([win.width,win.height],[560,224]);
    commands.push({action:"sidebar"});await (float as any).poll();assert.deepEqual([win.width,win.height],[62,300]);
    // Only a new Focus session resets sizes: switching views keeps a manual adjustment.
    (float as any).islandSizes.sidebar={width:115,height:375};
    (float as any).resize();
    assert.deepEqual([win.width,win.height],[115,375]);
    commands.push({action:"standard"});await (float as any).poll();assert.deepEqual([win.width,win.height],[560,224],"sidebar must always have a direct path back to the standard window");
    commands.push({action:"sidebar"});await (float as any).poll();assert.deepEqual([win.width,win.height],[115,375],"manual sidebar size remains after switching away and back");
    commands.push({action:"compact"});await (float as any).poll();assert.deepEqual([win.width,win.height],[300,62]);
    (float as any).islandSizes.compact={width:405,height:80};
    (float as any).resize();
    assert.deepEqual([win.width,win.height],[405,80]);
    commands.push({action:"standard"});await (float as any).poll();assert.deepEqual([win.width,win.height],[560,224]);
    commands.push({action:"compact"});await (float as any).poll();assert.deepEqual([win.width,win.height],[405,80],"manual horizontal size survives normal mode changes");
    active={session:{id:"two",subject:"second",source:{kind:"free"},segments:[],plan:DEFAULT_FOCUS_PLAN},phase:{kind:"focus",pausedAt:null,notified:false},recoveryRequired:false};
    await (float as any).update();
    assert.deepEqual([win.width,win.height],[300,62],"new sessions restore the minimum horizontal default");
    commands.push({action:"sidebar"});await (float as any).poll();assert.deepEqual([win.width,win.height],[62,300],"new session also resets the vertical default");
    commands.push({action:"compact"});await (float as any).poll();assert.deepEqual([win.width,win.height],[300,62]);
    assert.equal(win.pos.y,launcherArea.y);
    active.phase={kind:"focus",startedAt:1,pausedAt:null,notified:true};await (float as any).update();assert.deepEqual([win.width,win.height],[520,190],"checkpoint uses its own content envelope");
    commands.push({action:"end-form"});await (float as any).poll();assert.deepEqual([win.width,win.height],[500,220],"finish form keeps its own content envelope");
    commands.push({action:"standard"});await (float as any).poll();assert.deepEqual([win.width,win.height],[520,190]);
    commands.push({action:"minimize"});await (float as any).poll();assert.equal(win.minimized,true);
    const topCalls=win.topCalls;await (float as any).update();await (float as any).update();assert.equal(win.topCalls,topCalls);
    assert.equal(win.minimized,true);await float.show();assert.equal(win.minimized,false);assert.equal(win.top,false);
  } finally {float.dispose();(globalThis as any).window=oldWindow;(globalThis as any).document=oldDocument;}
});

test("break-complete pulse is used only when the native float is actually visible", () => {
  const controller:any={active:null,subscribe:()=>()=>{}};
  const float=new FocusDesktopFloat(controller,{preferences:()=>({enabled:true,topmost:true,rememberPosition:true}),plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}});
  const adapter=float as any;
  let paints=0;
  adapter.paint=async()=>{paints++};
  adapter.window={isDestroyed:()=>false,isVisible:()=>true};
  adapter.hidden=false;
  adapter.minimized=false;
  try {
    assert.equal(float.notifyBreakComplete(),true);
    assert.equal(paints,1);
    adapter.hidden=true;
    assert.equal(float.notifyBreakComplete(),false);
    adapter.hidden=false;
    adapter.minimized=true;
    assert.equal(float.notifyBreakComplete(),false);
    adapter.minimized=false;
    adapter.window.isVisible=()=>false;
    assert.equal(float.notifyBreakComplete(),false);
  } finally { float.dispose(); }
});

test("native launch command submits edited plan with original weekly identity", async () => {
  const source = {kind:"weekly-focus",projectId:"project-one",projectNameSnapshot:"项目甲",weekStart:"2026-09-14"};
  const commands:any[]=[];let submitted:any;
  const controller:any={active:null,subscribe:()=>()=>{},start:async(...args:any[])=>{submitted=args;return true}};
  const float=new FocusDesktopFloat(controller,{preferences:()=>({enabled:true,topmost:true,rememberPosition:true}),plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}});
  const adapter=float as any;
  adapter.draft={source,subject:"周成果",plan:{...DEFAULT_FOCUS_PLAN,mode:"pomodoro",focusMinutes:47,longBreakEvery:6}};
  adapter.window={webContents:{executeJavaScript:async()=>commands.splice(0)},destroy:()=>{}};
  adapter.paint=async()=>{};
  commands.push({action:"start",subject:"修改后的成果",plan:adapter.draft.plan});
  try{await adapter.poll();assert.equal(submitted[0],"修改后的成果");assert.deepEqual(submitted[1],source);assert.equal(submitted[2].focusMinutes,47);assert.equal(submitted[2].longBreakEvery,6);}finally{float.dispose();}
});

test("sidebar context menu exposes controls without putting them on the narrow surface", async () => {
  const scripts: string[] = [];
  let template: any[] = [];
  let popupWindow: any = null;
  const controller:any={active:{phase:{kind:"focus",startedAt:1,notified:false}},lifecycle:"running",subscribe:()=>()=>{}};
  const float=new FocusDesktopFloat(controller,{preferences:()=>({enabled:true,topmost:true,rememberPosition:true,dockSide:"right"}),plan:()=>DEFAULT_FOCUS_PLAN,savePosition:()=>{},fallback:()=>{},end:async()=>{},context:()=>{}});
  const adapter=float as any;
  adapter.runtime={Menu:{buildFromTemplate:(items:any[])=>{template=items;return{popup:({window}:any)=>{popupWindow=window;}}}}};
  adapter.window={isDestroyed:()=>false,webContents:{executeJavaScript:async(code:string)=>{scripts.push(code)}}};
  try {
    adapter.openSidebarContextMenu();
    assert.equal(popupWindow,adapter.window);
    assert.deepEqual(template.filter((item)=>item.label).map((item)=>item.label),["标准窗口","横向缩略窗","暂停","休息","结束专注","停靠左侧","停靠右侧"]);
    template.find((item)=>item.label==="标准窗口").click();
    template.find((item)=>item.label==="横向缩略窗").click();
    template.find((item)=>item.label==="停靠左侧").click();
    assert.match(scripts[0],/action:"standard"/);
    assert.match(scripts[1],/action:"compact"/);
    assert.match(scripts[2],/action:"dock-left"/);
    controller.active.phase = null;
    controller.lifecycle = "awaiting";
    adapter.openSidebarContextMenu();
    assert.deepEqual(template.filter((item)=>item.label).map((item)=>item.label),["标准窗口","横向缩略窗","继续专注","结束专注","停靠左侧","停靠右侧"]);
    template.find((item)=>item.label==="继续专注").click();
    assert.match(scripts.at(-1),/action:"next"/);
  } finally { float.dispose(); }
});
