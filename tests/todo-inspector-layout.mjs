import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const { todoInspectorLayout, bindTodayTaskCardBehavior, keepRenameTarget } = await runtime([
  'render/todo-inspector-layout', 'render/today-card-elements', 'render/task-title-editor',
]);

test('Card presses and selection share a hit target, preserving embedded actions', () => {
  class Hit extends EventTarget {
    constructor(control = null) {
      super();
      this.control = control;
      this.classList = {
        toggle: (key, on) => { this[key] = on; },
        remove: key => { delete this[key]; },
      };
    }
    closest() { return this.control; }
    contains(other) { return this === other; }
  }
  const body = new Hit(), check = new Hit(), row = new Hit(), project = new Hit();
  const doc = { defaultView: { Element: Hit } };
  row.ownerDocument = doc;
  body.ownerDocument = doc;
  row.parentElement = new Hit();
  const selected = [];
  const view = bindTodayTaskCardBehavior({ row, body, check, title: new Hit(body) }, 'task', {
    onSelect: id => selected.push(id), onToggle: () => assert.fail('Unexpected completion'),
  });
  for (const [control, button, allowed] of [[null, 0, true], [project, 0, false], [body, 0, true], [check, 0, false], [null, 2, false]]) {
    const before = selected.length;
    row.control = control;
    row.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { button }));
    assert.equal(row['is-card-target'], allowed);
    assert.equal(selected.length, before);
    row.dispatchEvent(Object.assign(new Event('click'), { button, detail: 1 }));
    assert.equal(selected.length, before + Number(allowed));
  }
  view.dispose();
  row.dispatchEvent(Object.assign(new Event('click'), { button: 0, detail: 1 }));
  assert.deepEqual(selected, ['task', 'task']);
});

test('Opening the inspector selects on the first click even when the row supports inline rename', () => {
  class Element extends EventTarget {
    classList = { add() {}, remove() {}, toggle() {} };
    getAttribute() { return null; }
    setAttribute() {}
    closest() { return null; }
  }
  const doc = new EventTarget();
  const win = Object.assign(new EventTarget(), { Element, AbortController, setTimeout, clearTimeout });
  doc.defaultView = win;
  const layout = new Element(), row = new Element(), body = new Element();
  row.parentElement = layout;
  layout.ownerDocument = row.ownerDocument = body.ownerDocument = doc;
  const selected = [];
  const view = bindTodayTaskCardBehavior({row, body, check: new Element(), title: new Element()}, 'A', {
    movesList: () => true,
    openingInspector: () => ({ layout, restore: () => assert.fail('No double click') }),
    onSelect: id => selected.push(id),
    onRename: () => assert.fail('Unexpected rename'),
    onToggle: () => assert.fail('Unexpected completion'),
  });
  row.dispatchEvent(Object.assign(new Event('click'), {button: 0, detail: 1, clientX: 450, clientY: 80}));
  view.dispose();
  assert.deepEqual(selected, ['A']);
});

test('A second press keeps the original card through a long hold, then releases the target', () => {
  const doc = new EventTarget(), layout = new EventTarget(), timers = new Set();
  doc.defaultView = Object.assign(new EventTarget(), {
    AbortController,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  layout.ownerDocument = doc;
  layout.setPointerCapture = id => assert.equal(id, 4);
  const point = {button:0, clientX:50, clientY:40, pointerId:4, isPrimary:true};
  const fire = (type,x=50,host=doc) => host.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),
    point, {clientX:x,composedPath:()=>[layout,doc]}));
  const expire = () => { for (const fn of [...timers]) fn(); };
  let edits = 0;
  const start = () => keepRenameTarget(layout, point, () => edits++);
  start();
  assert.equal(fire('pointerdown'),false);
  expire();
  fire('pointerup');
  assert.equal(fire('click',50,layout), false);
  assert.equal(edits,1);
  assert.equal(timers.size,0);
  for (const end of [expire, () => fire('pointermove',60), () => fire('pointercancel'),
    () => fire('keydown'), () => fire('wheel'), () => doc.defaultView.dispatchEvent(new Event('blur'))]) {
    start();
    end();
    assert.equal(fire('pointerdown'),true);
  }
  start();
  fire('pointerdown');
  fire('pointermove',70);
  fire('pointerup');
  assert.equal(fire('click',50,layout),false);
  assert.equal(edits,1);
  assert.equal(timers.size,0);
});

test('A compact task list still fits beside a 300px inspector with both Obsidian docks open', () => {
  for (const width of [624, 640, 704, 727.5, 728]) {
    const { narrow, maxWidth } = todoInspectorLayout(width, false);
    assert.equal(narrow, false);
    assert.equal(maxWidth, 300);
    assert.ok(width - 24 - maxWidth >= 300);
  }
  for (const width of [480, 623.75]) assert.equal(todoInspectorLayout(width, false).narrow, true);
});

test('Wider task surfaces restore the full list and the preferred inspector width', () => {
  const sizes = [1024, 784.5, 704, 480, 704, 784.5, 1024].map(width => todoInspectorLayout(width, false));
  const widths = preferred => sizes.map(size => size.narrow ? null : Math.min(preferred, size.maxWidth));
  assert.deepEqual(widths(400), [400, 356, 300, null, 300, 356, 400]);
  assert.deepEqual(widths(320), [320, 320, 300, null, 300, 320, 320]);
  assert.equal(sizes[0].maxWidth, 530);
});

test('Calendar keeps its own day pane breakpoint and width range', () => {
  for (const [width, maxWidth] of [[255, 300], [324, 300], [480, 456], [553.5, 529], [554, 530]]) {
    assert.deepEqual(todoInspectorLayout(width, true), { narrow: true, maxWidth });
  }
  for (const width of [624, 704, 819.5, 820, 1024]) {
    assert.deepEqual(todoInspectorLayout(width, true), { narrow: width < 820, maxWidth: 530 });
  }
});
