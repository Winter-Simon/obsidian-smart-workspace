import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/focus/desktop-float.ts'],
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { destroyOrphanedFocusWindows, focusOwnerFragment } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const en = 'Smart WorkSpace · Focus', zh = 'Smart WorkSpace · 专注';
function makeWindows() {
  const closed = [];
  const window = (name, title, fragment) => ({
    isDestroyed: () => false,
    getTitle: () => title,
    webContents: { getURL: () => 'data:text/html;charset=utf-8,example' + fragment },
    destroy: () => closed.push(name),
  });
  const windows = [
    window('legacy', zh, ''), window('other', en, '#sws-focus-owner-112'),
    window('other-prefix', zh, '#sws-focus-owner-12'),
    window('user', 'Obsidian', '#sws-focus-owner-1'),
    window('own EN', en, '#sws-focus-owner-1'), window('own ZH', zh, '#sws-focus-owner-1'),
    { ...window('closing', zh, '#sws-focus-owner-1'), isDestroyed: () => true },
    { ...window('not a float', zh, ''), webContents: { getURL: () => 'app://obsidian.md/#sws-focus-owner-1' } },
  ];
  return { closed, BrowserWindow: { getAllWindows: () => windows } };
}

test('Only stale Focus floats of this renderer can be removed on startup', () => {
  const fixture = makeWindows();
  const runtime = { ...fixture, getCurrentWebContents: () => ({ id: 1 }) };
  assert.equal(destroyOrphanedFocusWindows(runtime), 2);
  assert.deepEqual(fixture.closed, ['own EN', 'own ZH']);
  assert.equal(focusOwnerFragment(runtime), '#sws-focus-owner-1');
});

test('A missing or unavailable owner leaves existing windows alone', () => {
  for (const getCurrentWebContents of [undefined, () => ({ id: 0 }), () => { throw new Error('closed'); }]) {
    const fixture = makeWindows();
    const runtime = { ...fixture, getCurrentWebContents };
    assert.equal(destroyOrphanedFocusWindows(runtime), 0);
    assert.deepEqual(fixture.closed, []);
    assert.equal(focusOwnerFragment(runtime), '');
  }
});
