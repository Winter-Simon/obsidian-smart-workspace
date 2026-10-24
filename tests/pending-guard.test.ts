import test from "node:test";
import assert from "node:assert/strict";
import { PendingGuard } from "../src/data/pending-guard.ts";

test("连续激活只允许一个浮记窗口，关闭后允许再次打开", () => {
  const guard = new PendingGuard();

  assert.equal(guard.acquire(), true);
  assert.equal(guard.acquire(), false);
  guard.release();
  assert.equal(guard.acquire(), true);
});
