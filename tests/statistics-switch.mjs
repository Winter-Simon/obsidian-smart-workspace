import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { statisticsControls } = await runtime(['render/statistics-controls'], { setIcon() {} });

function setup() {
  let now = 0, frame = 0;
  const callbacks = new Map(), nodes = new Map(), changes = [];
  const media = { matches: false };
  const view = {
    matchMedia: () => media, performance: { now: () => now },
    requestAnimationFrame(f) { callbacks.set(++frame,f); return frame; },
    cancelAnimationFrame(id) { callbacks.delete(id); },
  };
  function make(opts) {
    const name = opts?.cls || opts;
    const node = {
      style: {}, dataset: {}, ownerDocument: { defaultView: view },
      classList: { add() {}, remove() {}, toggle() {} },
      createDiv: make, createSpan: make, createEl: (_,opts) => make(opts),
      addEventListener() {}, matches: () => false, setAttribute() {}, focus() {},
      setPointerCapture() {}, getBoundingClientRect: () => ({ width: 80 }),
    };
    if (!nodes.has(name)) nodes.set(name,[]);
    nodes.get(name).push(node);
    return node;
  }
  const controls = statisticsControls(make(),make(), { choose: name => changes.push(name) });
  const [track] = nodes.get('sws-sr-switch sws-sr-tabs');
  const buttons = nodes.get('sws-sr-tab');
  const at = () => parseFloat(nodes.get('sws-sr-thumb')[0].style.transform.split('(')[1]);
  function tick(ms) {
    now += ms;
    const frames = [...callbacks.values()];
    callbacks.clear();
    frames.forEach(f => f(now));
    return at();
  }
  return { controls, track, buttons, at, tick, changes, callbacks, media };
}

test('Statistics thumb retargets in place and settles on the first frame after a long repaint', () => {
  const { buttons, at, tick, callbacks, changes } = setup();
  buttons[2].onclick({ detail: 0 });
  const pos = tick(42);
  assert.ok(pos > 0 && pos < 200);
  buttons[0].onclick({ detail: 0 });
  assert.equal(at(), pos);
  tick(23);
  buttons[1].onclick({ detail: 0 });
  assert.equal(callbacks.size, 1);
  assert.equal(tick(475), 100);
  assert.equal(callbacks.size, 0);
  assert.deepEqual(changes, ['notes','tasks','focus']);
});

test('Statistics drag previews only the thumb, commits on release and honors reduced motion', () => {
  const { track, buttons, at, changes, media, callbacks, controls } = setup();
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 40 };
  buttons[0].onpointerdown(pointer);
  track.onpointermove({ ...pointer, clientX: 180 });
  assert.equal(at(), 175);
  track.onpointermove({ ...pointer, clientX: 120 });
  assert.equal(at(), 100);
  assert.deepEqual(changes, []);
  track.onpointerup({ ...pointer, clientX: 120 });
  buttons[0].onclick({ detail: 1 });
  assert.deepEqual(changes, ['focus']);
  media.matches = true;
  track.onkeydown({ key: 'End', preventDefault() {}, stopPropagation() {} });
  assert.equal(at(), 200);
  assert.equal(callbacks.size, 0);
  controls.close();
});
