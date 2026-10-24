import test from "node:test";
import assert from "node:assert/strict";
import { handleSmartWorkspaceProtocol } from "../src/data/protocol-action.ts";

test("浮记协议只打开浮记奏报", () => {
  let flashnote = 0;
  let token = "";
  let homepage = 0;
  const result = handleSmartWorkspaceProtocol({ action: "smart-workspace", target: "flashnote", vault: "示例库" }, {
    openFlashnote: (contextToken) => { flashnote++; token = contextToken; },
    revealHomepage: () => homepage++
  });

  assert.equal(result, "flashnote");
  assert.equal(flashnote, 1);
  assert.equal(homepage, 0);
  assert.equal(token, "");
});

test("浮记 protocol 将对应 context token 原样交给 handler", () => {
  let token = "";
  handleSmartWorkspaceProtocol({ target: "flashnote", context: "notification-ctx-7" }, {
    openFlashnote: (value) => token = value,
    revealHomepage: () => undefined
  });
  assert.equal(token, "notification-ctx-7");
});

test("其他协议动作进入主页", () => {
  let flashnote = 0;
  let homepage = 0;
  const result = handleSmartWorkspaceProtocol({}, {
    openFlashnote: () => flashnote++,
    revealHomepage: () => homepage++
  });

  assert.equal(result, "homepage");
  assert.equal(flashnote, 0);
  assert.equal(homepage, 1);
});

test("保留字段 action 不会被误判为浮记目标", () => {
  let flashnote = 0;
  let homepage = 0;
  handleSmartWorkspaceProtocol({ action: "flashnote" }, {
    openFlashnote: () => flashnote++,
    revealHomepage: () => homepage++
  });

  assert.equal(flashnote, 0);
  assert.equal(homepage, 1);
});
