import test from "node:test";
import assert from "node:assert/strict";
import { OptimisticSave } from "../src/utils/optimistic-save.ts";
import { deviceStatePath, writeDeviceSettings, readDeviceSettings } from "../src/data/device-settings.ts";

function deferred<T = void>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("optimistic visibility applies synchronously, serializes and coalesces rapid intents", async () => {
  const writes: boolean[] = [], first = deferred(); let visible = false;
  const owner = new OptimisticSave(false, v => { visible = v; }, async v => { writes.push(v); if (writes.length === 1) await first.promise; }, () => assert.fail());
  const done = owner.request(true);
  assert.equal(visible, true);
  void owner.request(false); void owner.request(true); void owner.request(false);
  assert.equal(visible, false); assert.deepEqual(writes, [true]);
  first.resolve(); await done;
  assert.deepEqual(writes, [true, false]);
});

test("an obsolete failed save cannot roll back a newer successful click", async () => {
  const first = deferred(), writes: boolean[] = [], failures: unknown[] = []; let visible = false;
  const owner = new OptimisticSave(false, v => { visible = v; }, async v => { writes.push(v); if (writes.length === 1) await first.promise; }, e => failures.push(e));
  const done = owner.request(true); void owner.request(false);
  first.reject(Error("IO failed")); await done;
  assert.equal(visible, false); assert.deepEqual(writes, [true, false]); assert.deepEqual(failures, []);
});

test("latest failed intent rolls back to last confirmed value and remains reusable", async () => {
  let fail = false, visible = false; const errors: unknown[] = [];
  const owner = new OptimisticSave(false, v => { visible = v; }, async () => { if (fail) throw Error("disk full"); }, e => errors.push(e));
  await owner.request(true); fail = true; await owner.request(false);
  assert.equal(visible, true); assert.equal(errors.length, 1);
  fail = false; await owner.request(false); assert.equal(visible, false);
});

test("device settings writers snapshot input and never race on the shared temp file", async () => {
  const files = new Map<string, string>(), pause = deferred(); let writes = 0;
  const adapter = {
    exists: async () => true, mkdir: async () => {}, read: async (p: string) => files.get(p),
    write: async (p: string, s: string) => { if (++writes === 1) await pause.promise; files.set(p, s); },
    rename: async (a: string, b: string) => { assert.ok(files.has(a)); files.set(b, files.get(a)!); files.delete(a); },
    remove: async (p: string) => { files.delete(p); }
  } as never;
  const input = { hideCompletedTodos: true, otherSetting: "preserve" };
  const a = writeDeviceSettings(adapter, input); input.hideCompletedTodos = false;
  const b = writeDeviceSettings(adapter, input); pause.resolve(); await Promise.all([a, b]);
  assert.deepEqual(await readDeviceSettings(adapter), input);
  assert.equal(files.has(deviceStatePath() + ".tmp"), false);
});
