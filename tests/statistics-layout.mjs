import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { createStatisticsReview, trendPaths, trendNodes } = await runtime(['render/statistics-review','render/statistics-trend'], { setIcon() {} });

test('Trend nodes omit consecutive zeros and thin out without losing isolated observations', () => {
  const points = [10,6,10,10,5,8,3,10,null,7,null,10].map((y,x)=>({x,y}));
  const visible = pitch => trendNodes(points,10,pitch,11.4).map(p=>p.x);
  assert.deepEqual(visible(13.4),[0,1,4,5,6,7,9,11]);
  assert.deepEqual(visible(6.7),[1,4,6,9,11]);
  assert.deepEqual(visible(6.6),[9,11]);
  assert.equal(trendNodes(points,10,13.4,14).length,5);
  assert.deepEqual(trendNodes([{x:0,y:10},{x:1,y:10}],10,20,11.4),[]);
  assert.equal(trendPaths([{x:0,y:5},{x:100,y:0}],10).line,'M0,5C22,5 78,0 100,0');
});

test('Trend stroke and tinted area stop at missing observations and keep isolated points', () => {
  const data = [null, 8, 4, null, 6, null, 10, 10, null].map((y,x)=>({x,y}));
  const {line, area, ends} = trendPaths(data, 10);
  assert.equal(line.match(/M/g).length, 3);
  assert.equal(area.match(/Z/g).length, 2);
  assert.match(area, /L2,10H1ZM6,10/);
  assert.match(area, /L7,10H6Z$/);
  assert.deepEqual(ends.map(p=>[p.x,p.isolated]), [[2,false],[4,true],[7,false]]);
  assert.deepEqual(trendPaths([{x:0,y:null}], 10), {line:'',area:'',ends:[]});
});

test('Curve follows all observations, including flat zeros, without overshooting uneven peaks', () => {
  const values = [0,0,1,38,1,0,0,6,5,4,3,2,0,23,0,0];
  const {line} = trendPaths(values.map((y,x)=>({x,y})), 40);
  const segments = line.split('C').slice(1);
  assert.equal(segments.length,values.length-1);
  for (const [i,segment] of segments.entries()) {
    const [x1,y1,x2,y2,x,y] = segment.split(/[, ]/).map(Number);
    assert.deepEqual([x,y],[i+1,values[i+1]]);
    assert.ok(i<x1 && x1<x2 && x2<x);
    const a=values[i], direction=Math.sign(y-a);
    let last=a;
    for(let n=1;n<=100;n++) {
      const t=n/100,s=1-t;
      const v=s**3*a+3*s*s*t*y1+3*s*t*t*y2+t**3*y;
      assert.ok(v>=Math.min(a,y)-1e-8 && v<=Math.max(a,y)+1e-8);
      assert.ok((v-last)*direction>=-1e-8);
      last=v;
    }
  }
});

// Habit and project views hide the shared task host. Statistics can be
// reattached before that host is measurable, even at desktop widths.
function fixture() {
  let width = 0, height = 230, resize;
  const counts = { calendars: 0, figures: 0 };
  const tabs = [], axes = [], probes = [], cells = [];
  let grid, tip, page;
  const doc = { defaultView: {
    matchMedia: () => ({ matches: true }),
    createEl: () => element(),
  } };
  function element(opts) {
    const cls = opts?.cls ?? opts;
    if (cls === 'sws-sr-heat-grid') counts.calendars++;
    if (cls === 'sws-sr-graph') { counts.figures++; axes.length = probes.length = 0; }
    if (cls === 'sws-sr-axis') axes.push(opts.attr);
    const node = {
      get clientWidth() { return width; }, get clientHeight() { return height; }, scrollTop: 0,
      ownerDocument: doc, dataset: {}, style: {removeProperty() {}}, textContent: '',
      classList: Object.assign(new Set(), { toggle() {}, remove(key) { this.delete(key); } }),
      getBoundingClientRect: () => ({ left: 20, top: 40, width: 12, height: 12 }),
      createDiv: element, createSpan: element,
      createEl: (_, opts) => element(opts), createSvg: (_, opts) => element(opts),
      replaceChildren(child) { child.parentElement = this; page = child; },
      setText() {}, setAttribute() {}, removeAttribute() {}, setCssProps(props) { Object.assign(this.style, props); }, empty() {}, appendText() {},
      matches: () => false, addEventListener() {}, removeEventListener() {},
    };
    if (cls === 'sws-sr-tab') tabs.push(node);
    if (cls === 'sws-sr-grids') grid = node;
    if (cls === 'sws-sr-square') cells.push(node);
    if (cls === 'sws-sr-tip') {
      tip = node;
      tip.children = [];
      tip.createSpan = tip.createEl = () => {
        const part = element();
        tip.children.push(part);
        return part;
      };
    }
    if (cls === 'sws-sr-probe') probes.push(node);
    return node;
  }
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  };
  const controller = createStatisticsReview(element(), {
    now: () => new Date(2026, 11, 27), history: () => ({ status: 'ready', sessions: [] }),
    writing: { subscribe: () => () => {}, includePaste: () => false,
      read: () => ({ version: 1, from: '2026-12-27', files: [
        { path: 'Note.md', removed: false, days: { '2026-12-27': [12000, 0] } },
      ] }) },
  });
  function select(metric) {
    tabs.find(b => b.dataset.statsMetric === metric).onclick({ detail: 0 });
    return { left: axes[0].x1, bottom: axes[0].y1, days: probes.map(p => [p.style.left, p.style.width, p.style['--sr-x']]) };
  }
  return { counts, controller, select, get page() { return page; }, get grid() { return grid; }, get tip() { return tip; }, cells, probes,
    size(w, h = 230) { width = w; height = h; resize(); } };
}

test('Heatmap keeps the tooltip mounted and moves one linked day and probe per pointer crossing', t => {
  const original = globalThis.ResizeObserver;
  t.after(() => { if (original) globalThis.ResizeObserver = original; else delete globalThis.ResizeObserver; });
  const f = fixture();
  const { controller, size, cells, probes } = f;
  controller.update([]);
  size(1100);
  const { grid, tip } = f;
  const children = tip.children.slice();
  let hides = 0;
  Object.defineProperty(tip, 'hidden', { set() { hides++; } });
  for (let i = -20; i < 0; i++) {
    const target = cells.at(i);
    grid.onpointerover({ target });
    assert.equal(tip.children[0].textContent, target.dataset.heatmapDate);
    assert.ok(target.classList.has('is-linked') && probes.at(i).classList.has('is-linked'));
    assert.equal(cells.filter(c => c.classList.has('is-linked')).length, 1);
    grid.onpointerout({ target, relatedTarget: i < -1 ? cells.at(i+1) : null });
  }
  assert.equal(hides, 0);
  assert.deepEqual(tip.children, children);
  assert.ok(!cells.at(-1).classList.has('is-linked') && !probes.at(-1).classList.has('is-linked'));
  controller.hide();
});

test('The trend follows height-only resizes without rebuilding the heatmap or changing dates', t => {
  const original = globalThis.ResizeObserver;
  t.after(() => { if (original) globalThis.ResizeObserver = original; else delete globalThis.ResizeObserver; });
  const { controller, counts, size, select } = fixture();
  controller.update([]);
  size(1100);
  const first = select('tasks'), before = counts.figures;
  size(1100, 405);
  assert.equal(counts.figures, before + 1);
  size(1100, 405);
  assert.equal(counts.figures, before + 1);
  const tall = select('tasks');
  assert.deepEqual(tall.days, first.days);
  assert.equal(tall.bottom - first.bottom, 175);
  assert.equal(counts.calendars, 1);
  controller.hide();
});

test('Switching between tasks, focus and notes keeps the same calendar and date positions', t => {
  const original = globalThis.ResizeObserver;
  t.after(() => { if (original) globalThis.ResizeObserver = original; else delete globalThis.ResizeObserver; });
  const { controller, counts, size, select } = fixture();
  controller.update([]);
  for (const width of [1100, 635, 345]) {
    size(width);
    const tasks = select('tasks'), before = counts.calendars;
    assert.equal(tasks.days.length, 30);
    assert.deepEqual(select('focus'), tasks);
    assert.deepEqual(select('notes'), tasks);
    assert.equal(counts.calendars, before);
  }
  controller.hide();
});

test('Statistics waits for the real pane width and reuses an unchanged graph when cycling tabs', t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'ResizeObserver', descriptor);
    else delete globalThis.ResizeObserver;
  });
  const { controller, counts, size } = fixture();
  const todos = [];
  controller.update(todos);
  assert.deepEqual(counts, { calendars: 0, figures: 0 });
  size(980);
  assert.deepEqual(counts, { calendars: 1, figures: 1 });
  controller.hide();
  size(0);
  controller.update(todos);
  size(980);
  assert.deepEqual(counts, { calendars: 1, figures: 1 });
  controller.hide();
  size(0);
  controller.update(todos);
  size(330);
  assert.deepEqual(counts, { calendars: 3, figures: 2 });
  controller.update([{ todoId: 'done', completed: true, completedAt: '2026-12-27T09:00:00', title: 'Done' }]);
  assert.deepEqual(counts, { calendars: 3, figures: 3 });
  controller.hide();
});

test('Statistics uses the measured panel on Tab entry, resize and return without a nested size query per day', t => {
  const original = globalThis.ResizeObserver;
  t.after(() => { if (original) globalThis.ResizeObserver = original; else delete globalThis.ResizeObserver; });
  const f = fixture();
  const tasks = [];
  f.controller.update(tasks);
  for (const [w,h,layout,radius] of [[950,640,'wide',2],[1470,810,'wide',3],[880,550,'wide',1.25],
    [660,550,'stack',1.25],[486,600,'stack',1.25],[485,600,'split',1.25],[465,600,'tight',1.25],
    [465,490,'tight',1.25],[950,720,'wide',2]]) {
    f.size(w,h);
    assert.equal(f.page.dataset.srLayout,layout);
    assert.equal(f.page.style['--sr-width'],w+'px');
    assert.equal(f.page.style['--sr-height'],h+'px');
    assert.equal(f.page.style['--sr-day-radius'],radius+'px');
  }
  assert.equal(f.counts.calendars,4);
  f.controller.hide();
  f.size(0);
  f.controller.update(tasks);
  f.size(400,500);
  assert.equal(f.page.dataset.srLayout,'tight');
  assert.equal(f.page.style['--sr-height'],'500px');
  f.controller.hide();
});
