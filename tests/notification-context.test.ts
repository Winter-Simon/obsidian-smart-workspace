import test from "node:test";
import assert from "node:assert/strict";
import { NotificationContextBridge, notificationRestoreAction } from "../src/data/notification-context.ts";

test("窗口恢复策略区分 foreground、minimized 与 background", () => {
  assert.equal(notificationRestoreAction({ wasMinimized: false, wasFocused: true }), "none");
  assert.equal(notificationRestoreAction({ wasMinimized: true, wasFocused: false }), "minimize");
  assert.equal(notificationRestoreAction({ wasMinimized: false, wasFocused: false }), "blur");
  assert.equal(notificationRestoreAction(undefined), "none");
});

test("notification context token 单次消费且不暴露原对象", () => {
  let now = 100;
  const callbacks = new Map<number, () => void>();
  let timer = 0;
  const bridge = new NotificationContextBridge({
    ttlMs: 1000,
    now: () => now,
    token: () => "ctx-1",
    schedule: (callback) => { callbacks.set(++timer, callback); return timer as any; },
    cancel: (handle) => { callbacks.delete(Number(handle)); }
  });
  const original = { wasMinimized: true, wasFocused: false };
  const token = bridge.capture(original);
  original.wasMinimized = false;
  assert.equal(bridge.size, 1);
  assert.deepEqual(bridge.consume(token), { wasMinimized: true, wasFocused: false });
  assert.equal(bridge.consume(token), undefined);
  assert.equal(bridge.size, 0);
});

test("notification context 超时和 clear 都清理 token", () => {
  let now = 0;
  let sequence = 0;
  const callbacks = new Map<number, () => void>();
  let timer = 0;
  const bridge = new NotificationContextBridge({
    ttlMs: 50,
    now: () => now,
    token: () => `ctx-${++sequence}`,
    schedule: (callback) => { callbacks.set(++timer, callback); return timer as any; },
    cancel: (handle) => { callbacks.delete(Number(handle)); }
  });
  const expired = bridge.capture({ wasMinimized: false, wasFocused: false });
  now = 51;
  assert.equal(bridge.consume(expired), undefined);
  bridge.capture({ wasMinimized: false, wasFocused: true });
  bridge.capture({ wasMinimized: true, wasFocused: false });
  assert.equal(bridge.size, 2);
  bridge.clear();
  assert.equal(bridge.size, 0);
  assert.equal(callbacks.size, 0);
});
