import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cacheNotificationImage } from "../src/data/notification-cache.ts";

test("中文和空格路径图片复制到通知缓存", () => {
  const root = mkdtempSync(join(tmpdir(), "smart-workspace-test-"));
  try {
    const sourceDir = join(root, "格物 图片");
    const cacheDir = join(root, "cache");
    mkdirSync(sourceDir);
    const source = join(sourceDir, "印章.png");
    writeFileSync(source, "png-data");

    const result = cacheNotificationImage(source, undefined, cacheDir);

    assert.equal(result.sourcePath, source);
    assert.match(result.uri ?? "", /^file:\/\//);
    assert.equal(readFileSync(result.cachedPath ?? "", "utf8"), "png-data");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("选中图片缺失时回退内置印章", () => {
  const root = mkdtempSync(join(tmpdir(), "smart-workspace-test-"));
  try {
    const fallback = join(root, "fallback.png");
    writeFileSync(fallback, "fallback-data");

    const result = cacheNotificationImage(join(root, "missing.png"), fallback, join(root, "cache"));

    assert.equal(result.sourcePath, fallback);
    assert.equal(readFileSync(result.cachedPath ?? "", "utf8"), "fallback-data");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
