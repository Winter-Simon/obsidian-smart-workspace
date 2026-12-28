import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const sw = await runtime(['render/project-goal-view', 'render/project-data-controls',
  'render/statistics-controls', 'todo/quantity-metric', 'i18n/language'], { setIcon() {} });
const at = '2026-12-28T03:00:00.000Z';
const source = sw.newProjectMetric({ projectId: 'q', metricId: 'reading', name: 'Reading',
  preset: 'quantity', unitCode: '页', target: null, comparator: 'none', minimumCoverage: 0,
  sampling: { kind: 'ad-hoc' }, window: { kind: 'all-history' }, aggregate: 'sum',
  workspaceTimeZone: 'Asia/Shanghai', validFrom: '2026-11-01', at });
const point = (day, value) => ({ periodKey: '2026-12-' + day, value, observationCount: value == null ? 0 : 1 });
const rule = { id: 'all', name: 'Read', method: 'sum', target: 500, baseline: 0, direction: 'higher' };
const week = { ...rule, id: '7', target: 140, windowDays: 7, allowAbsence: true };
const readings = [point(15,228), point(22,100), point(28,28)];
const goal = (r, days = readings, day = '2026-12-28', d = source) =>
  sw.goalReading(d, r, days, day, () => { throw Error('derived rule requested original evaluation'); }, '');

test('One calendar window drives both readings and trend endpoints, independently of chart span', () => {
  assert.equal(goal(rule).summary, '356 / 500 页');
  const before = goal(week);
  assert.equal(before.summary, '128 / 140 页');
  assert.equal(before.detail, '还差 12 页');
  assert.equal(before.badge, '91%');
  const updated = [point(15,228),point(22,100),point(28,40)];
  assert.equal(goal(rule,updated).summary,'368 / 500 页');
  const next = goal(week,updated);
  for (const span of [7,14,28]) {
    const curve = next.curve(span);
    assert.equal(curve.length,span);
    assert.equal(curve.at(-1).value,140);
    assert.equal(curve.at(-2).value,100);
  }
  assert.equal(next.met,true);
  assert.equal(goal(week,updated,'2026-12-27').met,false);
  assert.equal(week.windowDays,7);
  assert.equal(readings.at(-1).value,28);
});

test('A missing sample, a measured zero and a target-free value have distinct status and no invented progress', () => {
  const upper = { ...rule,direction:'lower',baseline:200,target:100 };
  assert.equal(goal(upper,[point(28,128)]).detail,'超出 28 页');
  assert.equal(goal(upper,[point(28,0)]).met,true);
  assert.equal(goal(upper,[]).percent,null);
  const observe = goal({ ...rule,baseline:null,target:null },[point(28,0)]);
  assert.equal(observe.badge,'未设目标');
  assert.equal(observe.value,'0');
  assert.equal(observe.percent,null);
  assert.equal(observe.reference,null);
  const incomplete = goal({ ...week, allowAbsence:false },[point(28,220)]);
  assert.equal(incomplete.met,false);
  assert.equal(incomplete.percent,null);
  assert.match(incomplete.detail,/1\/7/);
  assert.notEqual(goal({ ...upper,comparator:'<' },[point(28,100)]).percent,100);
  assert.equal(goal({ ...rule,comparator:'=',target:356 }).met,true);
  assert.equal(goal({ ...rule,comparator:'>',target:356 }).met,false);
  const minutes = goal({ ...rule,target:3600 },[point(28,2700)],'2026-12-28',{...source,measurement:'duration',unitCode:'s'});
  assert.equal(minutes.summary,'45 / 60 分钟');
  assert.equal(minutes.curve(7).at(-1).value,45);
});

test('Original statistics ask the evaluator for each date. A condition can have zero weight', () => {
  const dates = [];
  const result = sw.goalReading({ ...source, comparator:'>=', target:10 }, undefined, [], '2026-12-28',
    day => { dates.push(day); return { value:12, satisfied:null, progressPercent:100 }; }, 'Sum');
  assert.equal(result.percent,null);
  assert.equal(result.met,false);
  assert.equal(result.curve(7).length,7);
  assert.equal(new Set(dates).size,7);
  const member = { kind:'metric', metricId:'required', requiredForCompletion:true, weight:0, includeInProgress:false };
  const plan = { totalWeight:10, members:[{member}] };
  assert.deepEqual(sw.goalMembership(plan,member.metricId,false), { required:true, share:null });
  assert.deepEqual(sw.goalMembership(null,member.metricId,false), { required:false, share:null });
});

// Only layout and native popover events are modeled. Both entry points execute
// the real choice, positioning, keyboard and cleanup code.
function surface() {
  let observers = 0;
  const view = {
    AbortController,
    ResizeObserver: class { constructor() { observers++; } observe() {} disconnect() { observers--; } },
    addEventListener() {},
  };
  const doc = { defaultView:view, documentElement:{clientWidth:320,clientHeight:260}, addEventListener() {} };
  function node(parent, tag, props) {
    const buttons = [], listeners = new Map(), attrs = { ...props?.attr };
    const classes = new Set((props?.cls ?? '').split(' '));
    const el = {
      ownerDocument:doc, children:buttons, tag, attrs, isConnected:true, style:{setProperty(){}},
      classList:{ add:v=>classes.add(v), remove:v=>classes.delete(v), contains:v=>classes.has(v) },
      createDiv:p=>node(el,'div',p), createSpan:p=>node(el,'span',p), createEl:(t,p)=>node(el,t,p),
      closest:selector=>selector === '[popover]' ? (attrs.popover ? el : parent?.closest(selector)) : null,
      get ariaPressed() { return attrs['aria-pressed']; }, get ariaLabel() { return attrs['aria-label']; },
      empty(){buttons.length=0;}, setText(v){el.text=v;},
      setAttribute(k,v){attrs[k]=v;}, hasAttribute:k=>Object.hasOwn(attrs,k),
      getBoundingClientRect:()=>!parent ? { left:0,right:320,width:320,top:0,bottom:260,height:260 } : ({left:280,right:312,width:32,top:212,bottom:242,height:30}),
      getClientRects:()=>[{}], scrollHeight:100,offsetHeight:100,clientHeight:100,offsetWidth:170,
      querySelectorAll:()=>buttons.filter(b=>b.tag==='button' && !b.disabled),
      matches:()=>!!el.open,contains:child=>buttons.includes(child),
      addEventListener(k,cb){listeners.set(k,[...listeners.get(k)??[],cb]);},
      emit(k,e){for(const cb of listeners.get(k)??[])cb(e);},
      dispatchEvent(e){el.emit(e.type,e);}, focus(){doc.activeElement=el;},
      hidePopover(){el.toggle(false);},
      toggle(open){el.open=open;el.emit('beforetoggle',{newState:open?'open':'closed'});el.emit('toggle',{});},
    };
    parent?.children.push(el);
    return el;
  }
  return { host:node(null,'div'), doc, observers:()=>observers };
}

for (const page of ['statistics','project']) test(page + ' popover flips at edges and returns focus. IME and disabled rows are respected', () => {
  const { host, doc, observers } = surface();
  let trigger;
  if (page==='statistics') {
    trigger = host.createEl('button');
    sw.statsPopup(host,trigger,false,panel=>{
      for(const label of ['A','B','C']) sw.choice(panel,label,label==='B',()=>{});
    });
  } else {
    const select = sw.createProjectDataChoice(host,'Metric',[['a','A'],['b','B'],['c','C']]);
    select.value='b';
    trigger=select.root.children[0];
  }
  const panel=trigger.popoverTargetElement;
  panel.toggle(true);
  const keys=(key,isComposing=false)=>panel.emit('keydown',{key,isComposing,target:doc.activeElement,preventDefault(){},stopPropagation(){}});
  const [a,b,c]=panel.children;
  assert.equal(doc.activeElement,b);
  assert.ok(parseInt(panel.style.top)+panel.offsetHeight < 212);
  assert.ok(parseInt(panel.style.left)+panel.offsetWidth <= 320);
  keys('Home',true);assert.equal(doc.activeElement,b);
  keys('Home');assert.equal(doc.activeElement,a);
  b.disabled=true;keys('ArrowDown');assert.equal(doc.activeElement,c);
  keys('ArrowDown');assert.equal(doc.activeElement,a);
  keys('End');assert.equal(doc.activeElement,c);
  keys('Escape');assert.equal(doc.activeElement,trigger);
  assert.equal(trigger.attrs['aria-expanded'],'false');
  assert.equal(observers(),0);
});
