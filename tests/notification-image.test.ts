import test from "node:test";
import assert from "node:assert/strict";
import { isNotificationImagePath, resolveNotificationImagePath } from "../src/data/notification-image.ts";

test("通知图片空路径回退到内置印章", () => {
  assert.equal(
    resolveNotificationImagePath("", ".obsidian/plugins/smart workspace/assets/seal.png"),
    ".obsidian/plugins/smart workspace/assets/seal.png"
  );
});

test("有效库内通知图片转换为桌面绝对路径", () => {
  assert.equal(
    resolveNotificationImagePath("附件/奏报.png", ".obsidian/plugins/smart workspace/assets/seal.png", "D:\\Vault"),
    "D:\\Vault\\附件\\奏报.png"
  );
});

test("不支持的通知图片类型回退默认图标", () => {
  assert.equal(isNotificationImagePath("附件/奏报.svg"), false);
  assert.equal(
    resolveNotificationImagePath("附件/奏报.svg", ".obsidian/plugins/smart workspace/assets/seal.png"),
    ".obsidian/plugins/smart workspace/assets/seal.png"
  );
});
