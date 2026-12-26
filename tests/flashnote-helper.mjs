import assert from 'node:assert/strict';
import { test } from 'node:test';
import { win32 } from 'node:path';
import { createHash } from 'node:crypto';
import { runtime } from './support/runtime.mjs';

const { createFocusedFlashnoteHelperStore } = await runtime(['actions/focused-flashnote-capture']);

test('Flashnote prewarm retains the full script identity within the Windows PowerShell path limit', async () => {
  const script = 'Write-Output "闪念"';
  const hash = createHash('sha256').update(script).digest('hex');
  const file = 'capture-helper-' + hash + '.ps1';
  for (const length of [124, 259, 260, 263]) {
    const tempRoot = 'C:\\' + 'a'.repeat(length - 4 - file.length);
    const files = new Map();
    let writes = 0;
    const helper = createFocusedFlashnoteHelperStore({
      tempRoot, createHash, joinPath: win32.join,
      fileSystem: {
        async mkdir(dir) { assert.equal(dir, tempRoot); },
        async access(path) { if (!files.has(path)) throw Error('missing'); },
        async writeFile(path, data) { writes++; files.set(path, data); },
        async rename(from, to) { files.set(to, files.get(from)); files.delete(from); },
      },
    });
    const item = await helper.ensure(script);
    assert.equal(item.hash, hash);
    assert.equal(win32.dirname(item.path), tempRoot);
    assert.ok(item.path.length < 260, 'PowerShell cannot resolve ' + item.path.length + ' characters');
    assert.ok(item.path.endsWith(hash + '.ps1'));
    if (length < 260) assert.equal(win32.basename(item.path), file);
    assert.equal(files.get(item.path), '\ufeff' + script);
    assert.deepEqual(await helper.ensure(script), item);
    assert.equal(writes, 1);
  }
});
