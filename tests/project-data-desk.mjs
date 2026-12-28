import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const sw = await runtime(['render/project-data-desk-chart', 'data/project-record-calendar', 'data/project-metric-chart', 'render/project-goal-view', 'render/project-data-controls',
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
    const classes = new Set((typeof props === 'string' ? props : props?.cls ?? '').split(' '));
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

test('Project dialogs use the SW modal surface and controls while keeping Escape and focus local', () => {
  const { host, doc } = surface();
  const trigger = host.createEl('button');
  const editor = sw.createProjectDataDialog(host);
  const input = editor.body.createEl('input');
  assert.ok(editor.dialog.classList.contains('sws-modal-surface'));
  assert.ok(editor.body.classList.contains('smart-workspace-modal'));
  editor.dialog.showModal = () => { editor.dialog.open = true; };
  editor.dialog.close = () => { editor.dialog.open = false; editor.dialog.emit('close'); };
  editor.dialog.querySelector = () => null;
  const escape = () => editor.dialog.emit('keydown', { key: 'Escape', stopPropagation() {}, preventDefault() {} });
  editor.open('New source', trigger, input);
  assert.equal(doc.activeElement, input);
  editor.setBusy(true);
  escape();
  assert.equal(editor.dialog.open, true);
  editor.setBusy(false);
  escape();
  assert.equal(editor.dialog.open, false);
  assert.equal(doc.activeElement, trigger);
});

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

test('Trend scale fits nearby targets without compressing measured variation below two thirds', () => {
  for (const [start, end] of [[20,25],[0,2],[-4,-1],[1.013,1.016]]) {
    const delta = end - start;
    for (const [target, direction] of [[null,null], [start,null], [end,null], [end + .49*delta,null],
      [start - .45*delta,null], [end + .51*delta,'above'], [start - .6*delta,'below'], [end + 100*delta,'above']]) {
      const scale = sw.computeDeskTrendScale([start,NaN,end], target);
      assert.equal(scale.targetDirection,direction,JSON.stringify({start,end,target,scale}));
      assert.equal(scale.targetOnScale,target !== null && !direction);
      assert.ok(scale.min <= start && scale.max >= end);
      if (scale.targetOnScale) assert.ok(scale.min <= target && target <= scale.max);
      assert.ok(delta/(scale.max-scale.min) >= 2/3 - 1e-10);
      assert.ok(scale.ticks.length >= 2 && scale.ticks.every(t => t >= scale.min && t <= scale.max));
    }
  }
  for (const values of [[0], [23,23], [-1], [], [NaN]]) {
    const axis = sw.computeDeskTrendScale(values, 50);
    assert.ok(Number.isFinite(axis.max - axis.min) && axis.max > axis.min);
    if (values.some(Number.isFinite)) assert.equal(axis.targetDirection,'above');
  }
});

test('Statistic headline separates calculation, value and axis unit, including duration and target-free rules', () => {
  const daily = goal({ ...week,method:'daily-average',target:50 });
  assert.equal(daily.calculation,'近 7 天日均');
  assert.equal(daily.unit,'页/日');
  assert.equal(goal({ ...week,method:'daily-average',target:50 },[20,22,21,25,20,21,23].map((v,i)=>point(22+i,v))).value,'21.7');
  assert.ok(!daily.value.includes('页') && !daily.value.includes('/'));
  const free = goal({ ...rule,target:null,baseline:null,method:'max' });
  assert.equal(free.calculation,'全部记录 · 最大值');
  assert.equal(free.percent,null);
  assert.equal(goal({ ...week,method:'weekly-average' },readings,'2026-12-28',
    { ...source,measurement:'duration',unitCode:'s' }).unit,'分钟/周');
});

// Exercise the actual SVG renderer. The fake document only supplies the Obsidian element factories.
function trend(values, target, width = 540, records) {
  const doc = { defaultView:{ getComputedStyle:() => ({fontSize:'14px'}) }, addEventListener() {} };
  const node = (tag, { attr = {} } = {}) => ({
    tag, attr, ownerDocument:doc, clientWidth:width, clientHeight:300, children:[], classList:{toggle(){}},
    append(child) { this.children.push(child); }, replaceChildren() { this.children = []; },
    createSvg(name, opts) { const child = node(name,opts); this.append(child); return child; },
    createDiv() { return this.createSvg('div'); }, createSpan() { return this.createSvg('span'); },
    setAttribute(name,v) { attr[name] = v; },
  });
  const chart = sw.drawDeskChart(node('div'),values.map((v,i)=>point(22+i,v)),'2026-12-28',7,records ? '页' : '页/日',target,records);
  const svg = chart.plot.children[0];
  chart.dispose();
  return svg.children;
}
test('Real SVG marks distant targets outside the scale and preserves gaps, real zero, and isolated points', () => {
  for (const [target,side] of [[50,'above'],[0,'below'],[23,null],[27,null],[null,null]]) {
    const children = trend([20,25,null,21,22,null,23],target,298);
    const by = cls => children.filter(n => n.attr.class?.split(' ').includes(cls));
    const points = by('day-point');
    assert.equal(points.length,5);
    assert.equal(by('trend').length,2);
    assert.deepEqual(by('axis-unit').map(n=>n.textContent),['页/日']);
    assert.equal(by('goal').length,target === null ? 0 : 1);
    assert.equal(by('goal-label')[0]?.textContent,target === null ? undefined : '目标 '+target);
    assert.equal(by('axis-break').length,side ? 1 : 0);
    const ys = points.map(n=>Number(n.attr.cy));
    const top = Math.min(...ys), bottom = Math.max(...ys);
    assert.ok(bottom - top > 140);
    const y = Number(by('goal')[0]?.attr.y1);
    if (side === 'above') assert.ok(y < top);
    if (side === 'below') assert.ok(y > bottom);
    if (target === 23) closeEnough(y, bottom-(bottom-top)*.6);
    function closeEnough(a,b) { assert.ok(Math.abs(a-b)<1e-6); }
  }
  const empty = trend([null,NaN],50);
  assert.ok(empty.some(n=>n.attr.class==='empty-label'));
  assert.equal(empty.filter(n=>n.tag==='path').length,0);
  assert.ok(trend([0],50).some(n=>n.attr.class?.includes('day-point')));
});

test('Month rows move by day horizontally and clamp vertical movement to the adjacent month', () => {
  assert.equal(sw.recordCalendarNeighbor('2026-12-05','ArrowLeft'),'2026-12-04');
  assert.equal(sw.recordCalendarNeighbor('2026-11-30','ArrowRight'),'2026-12-01');
  assert.equal(sw.recordCalendarNeighbor('2026-03-31','ArrowUp'),'2026-02-28');
  assert.equal(sw.recordCalendarNeighbor('2024-01-30','ArrowDown'),'2024-02-29');
  assert.equal(sw.recordCalendarNeighbor('2026-12-05','Escape'),null);
});

test('Bars leave a separate line for the axis unit even when the highest tick sits at the plot edge', () => {
  const children = trend([20,22,21,25,20,21,23],null,916,{anchorDate:'2026-12-28'});
  const unitY = Number(children.find(n=>n.attr.class==='axis-unit').attr.y);
  const topTickY = Math.min(...children.filter(n=>n.tag==='text' && /^\d+$/.test(n.textContent)).map(n=>Number(n.attr.y)));
  assert.ok(topTickY-unitY >= 1.3*14);
  assert.equal(children.filter(n=>n.textContent==='页').length,1);
});
