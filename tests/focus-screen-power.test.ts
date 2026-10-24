import assert from "node:assert/strict";
import test from "node:test";
import { bindFocusScreenPowerEvents } from "../src/focus/screen-power.ts";

test("OS screen lock and suspension bind once and remove listeners on plugin unload", () => {
  const handlers = new Map<string, () => void>();
  const removed: string[] = [];
  const monitor = {
    on: (name: string, listener: () => void) => { handlers.set(name, listener); },
    removeListener: (name: string, listener: () => void) => {
      if (handlers.get(name) === listener) handlers.delete(name);
      removed.push(name);
    }
  };
  const seen: string[] = [];
  const dispose = bindFocusScreenPowerEvents(() => seen.push("off"), () => seen.push("on"), monitor);
  assert.deepEqual([...handlers.keys()].sort(), ["lock-screen", "resume", "suspend", "unlock-screen"]);
  handlers.get("lock-screen")?.();
  handlers.get("suspend")?.();
  handlers.get("resume")?.();
  handlers.get("unlock-screen")?.();
  assert.deepEqual(seen, ["off", "off", "on", "on"]);
  dispose();
  assert.equal(handlers.size, 0);
  assert.equal(removed.length, 4);
});

test("screen monitoring fails closed when Electron power events are unavailable", () => {
  const unbind = bindFocusScreenPowerEvents(() => assert.fail("off"), () => assert.fail("on"), null);
  unbind();
});
