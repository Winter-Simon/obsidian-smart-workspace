import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';
const { createInspectorDescriptionDraftSession } = await runtime(['render/today-inspector-drafts']);
class El extends EventTarget {
  value = '';
  setAttribute() {}
}
test('an erased edit skips saving only at the original verified revision', async (t) => {
  const old = globalThis.window;
  globalThis.window = globalThis;
  t.after(() => {
    globalThis.window = old;
  });
  const saved = [];
  let head = 'A/one';
  const editor = createInspectorDescriptionDraftSession({
    confirmed: () => '文',
    revision: () => [head],
    failed: () => null,
    write: async (id, value, heads) => {
      saved.push([value, heads]);
      return { eventId: head };
    },
  });
  const el = new El();
  const binding = editor.bind('a', el, new El(), new El());
  const edit = (v) => {
    el.value = v;
    el.dispatchEvent(new Event('input'));
  };
  edit('文章');
  edit('文');
  await binding.flush();
  assert.deepEqual(saved, []);
  edit('文本');
  head = 'A/two';
  edit('文');
  await binding.flush();
  assert.deepEqual(saved, [['文', ['A/one']]]);
  binding.dispose();
  editor.dispose();
});
