import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { createStatisticsReview } = await runtime(['render/statistics-review'], { setIcon() {} });

// Habit and project views hide the shared task host. Statistics can be
// reattached before that host is measurable, even at desktop widths.
function fixture() {
  let width = 0, resize;
  const counts = { calendars: 0, figures: 0 };
  const tabs = [], axes = [], probes = [];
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
      get clientWidth() { return width; }, clientHeight: 230, scrollTop: 0,
      ownerDocument: doc, dataset: {}, style: {removeProperty() {}}, textContent: '',
      classList: { add() {}, toggle() {}, remove() {} },
      createDiv: element, createSpan: element,
      createEl: (_, opts) => element(opts), createSvg: (_, opts) => element(opts),
      replaceChildren(child) { child.parentElement = this; },
      setText() {}, setAttribute() {}, setCssProps(props) { Object.assign(this.style, props); }, empty() {}, appendText() {},
      matches: () => false, addEventListener() {}, removeEventListener() {},
    };
    if (cls === 'sws-sr-tab') tabs.push(node);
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
  return { counts, controller, select, size(w) { width = w; resize(); } };
}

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
