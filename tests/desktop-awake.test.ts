import test from "node:test";
import assert from "node:assert/strict";
import { keepDesktopOwnerAwake } from "../src/utils/desktop-awake.ts";

test("Focus and thoughts share one renderer wake lease and restore its original throttling only on the final release", () => {
  for (const reverse of [false, true]) {
    let throttling = true;
    const changes: boolean[] = [];
    const contents = { id: reverse ? 72002 : 72001, getBackgroundThrottling: () => throttling, setBackgroundThrottling: (value: boolean) => { throttling = value; changes.push(value); }, isDestroyed: () => false };
    const focus = keepDesktopOwnerAwake(contents), thought = keepDesktopOwnerAwake({ ...contents });
    (reverse ? thought : focus)(); assert.equal(throttling, false);
    (reverse ? focus : thought)(); assert.equal(throttling, true);
    focus(); thought(); assert.deepEqual(changes, [false, true]);
  }
});

test("wake leases preserve an already unthrottled owner and never access destroyed contents during cleanup", () => {
  const changes: boolean[] = [];
  const contents = { getBackgroundThrottling: () => false, setBackgroundThrottling: (value: boolean) => changes.push(value), isDestroyed: () => false };
  keepDesktopOwnerAwake(contents)(); assert.deepEqual(changes, [false, false]);
  const dead = { getBackgroundThrottling: () => true, setBackgroundThrottling: () => {}, isDestroyed: () => true };
  assert.doesNotThrow(keepDesktopOwnerAwake(dead));
});
