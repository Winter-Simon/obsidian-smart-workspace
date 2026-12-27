import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';
const ui = await runtime(['focus/launch-model','focus/duration','render/focus-report','render/todo-actual-time','focus/todo-workspace-adapter','i18n/language',
  'render/focus-time-component'], { setIcon() {} });

test('An empty task keeps its large zero duration without a placeholder or timeline', () => {
  const doc = { defaultView: { createEl: element } };
  function element() {
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, children: [], dataset: {}, classList: { add() {} }, setAttribute() {},
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren() { this.children = []; this.textContent = ''; },
    });
  }
  for (const language of ['zh-CN', 'en']) {
    ui.setUiLanguage(language);
    const host = element(), view = ui.mountInspectorFocusTime(host);
    const find = (node, key) => node.children.find(c => c.className.includes('sws-focus-time-' + key));
    const amount = find(find(view.details, 'main'), 'amount');
    const update = state => view.update(ui.actualTimeProjection({}, state), [], new Date());
    find(host, 'heading').dispatchEvent(new Event('click'));
    for (const status of ['loading', 'error']) {
      update({ status, message: 'Unavailable' });
      assert.ok(!find(amount, 'number') && !find(view.details, 'empty').hidden);
    }
    update({ status: 'ready', seconds: 0, sessionCount: 0 });
    assert.ok(!amount.hidden && find(amount, 'number')?.textContent === '0');
    assert.equal(find(amount, 'unit').textContent.trim(), language === 'en' ? 's' : '秒');
    assert.ok(find(view.details, 'empty').hidden && find(view.details, 'rail').hidden);
    update({ status: 'ready', seconds: 62, sessionCount: 1 });
    assert.equal(amount.children.map(n => n.textContent).join(''), ui.formatFocusDuration(62, language));
  }
});

test('Seconds reach task details and Focus reports without per-session rounding',()=>{
  for(const language of ['zh-CN','en']){
    ui.setUiLanguage(language);
    for(const seconds of [0,59,60,61,101,162,3599,3600,3601,3661]){
      const result=ui.actualTimeProjection({manualActualMinutes:5},{status:'ready',seconds,sessionCount:2});
      if(seconds===0)assert.deepEqual(result,{kind:'manual',minutes:5});
      else assert.deepEqual(result,{kind:'focus',seconds,sessionCount:2});
      assert.equal(ui.focusDuration(seconds),ui.formatFocusDuration(seconds,language));
    }
  }
});

test('Launch modes have a single editable duration, stable enums and independent rest options',()=>{
  for(const lang of ['zh-CN','en']){
    const {modes,fields}=ui.localizedFocusLaunchOptions(lang);
    assert.deepEqual(modes.map(m=>m.value),['classic','pomodoro','stopwatch']);
    assert.deepEqual(modes.map(m=>m.label),lang==='en'?['Countdown','Pomodoro','Stopwatch']:['倒计时','番茄循环','正计时']);
    for(const {value} of modes)assert.deepEqual(fields.filter(f=>f.mode===value&&['classicMinutes','focusMinutes'].includes(f.key)).map(f=>f.key),
      value==='classic'?['classicMinutes']:value==='pomodoro'?['focusMinutes']:[]);
    assert.equal(fields.filter(f=>f.mode==='pomodoro' && f.type==='checkbox').length,2);
  }
});

test('Running and paused task actions reveal the existing window, and rapid launches cannot create competing sessions',async()=>{
  let listener,starts=0,reveals=0,release;
  let current={active:null};
  const focus={
    getSnapshot:()=>current,subscribe:fn=>{listener=fn;return ()=>{listener=null;};},
    startForTodo:async()=>{starts++;await new Promise(resolve=>{release=resolve;});return true;},
    showActive:async()=>{reveals++;},
  };
  const errors=[],states=[];
  const binding=ui.createTodoWorkspaceFocusBindings(focus,id=>({todoId:id,title:'周末',completed:id==='done'}),e=>errors.push(e));
  const off=binding.subscribeTimer(state=>states.push(state));
  binding.onFocus('a');binding.onFocus('a');
  assert.equal(starts,1);
  release();await new Promise(r=>setImmediate(r));
  const update=(id,pausedAt=null,event='state')=>{
    current={active:id?{phase:{kind:'focus',pausedAt},session:{source:{kind:'todo',todoId:id}}}:null};
    listener(event,current);
  };
  update('a');update('a',null,'tick');update('a');
  binding.onFocus('a');update('a',123);binding.onFocus('a');
  assert.deepEqual(states,[null,{todoId:'a',paused:false},{todoId:'a',paused:true}]);
  assert.equal(reveals,2);assert.equal(starts,1);
  update(null,null,'history');
  assert.equal(states.at(-1),null);
  binding.onFocus('done');assert.equal(starts,1);assert.equal(errors.length,1);
  off();assert.equal(listener,null);
});
