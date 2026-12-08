import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const dir = await mkdtemp(join(tmpdir(), 'sws-browser-setup-'));
try {
  const file = join(dir, 'browser-setup.cjs');
  const bundle = await build({ entryPoints: ['src/focus/browser-setup.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
  await writeFile(file, bundle.outputFiles[0].contents);
  const { startBrowserSetup } = (await import(pathToFileURL(file))).default;
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  const key = randomBytes(32).toString('hex');
  const busy = startBrowserSetup(key, () => {}, port);
  assert.equal(await busy.ready, false);
  assert.equal(await busy.result, 'busy');
  await new Promise(resolve => reservation.close(resolve));

  let shortCode;
  const session = startBrowserSetup(key, (_app, code) => { shortCode = code; }, port);
  try {
    assert.equal(await session.ready, true);
    const origin = 'chrome-extension://' + 'b'.repeat(32);
    const token = randomBytes(32).toString('hex');
    const request = (secret, from = origin) => fetch(`http://127.0.0.1:${port}/pair/chrome`, {
      method: 'POST', headers: { Origin: from, Authorization: 'Bearer ' + secret }
    });
    assert.equal((await request(token, 'https://example.org')).status, 403);
    const pending = await request(token);
    assert.equal(pending.status, 202);
    assert.equal(await pending.text(), '');
    assert.match(shortCode, /^[0-9A-F]{8}$/);
    session.approve();
    assert.equal((await request(randomBytes(32).toString('hex'))).status, 409);
    assert.equal((await request(token, 'chrome-extension://' + 'c'.repeat(32))).status, 409);
    assert.deepEqual(await (await request(token)).json(), { key });
    assert.equal(await session.result, 'paired');
  } finally { session.cancel(); }
  const retry = startBrowserSetup(key, () => {}, port);
  assert.equal(await retry.ready, true);
  retry.cancel();
  assert.equal(await retry.result, 'cancelled');
  console.log('PASS pairing approval, competing clients, occupied port, cancellation and retry');
} finally {
  await rm(dir, { recursive: true, force: true });
}
