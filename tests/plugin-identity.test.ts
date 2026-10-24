import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_SETTINGS } from "../src/settings/model";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { id: string; name: string; version: string };
const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
const packageLock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")) as { version: string; packages: Record<string, { version?: string }> };
const versions = JSON.parse(readFileSync(new URL("../versions.json", import.meta.url), "utf8")) as Record<string, string>;
const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

test("插件身份、启用清单和启动设置保持一致", () => {
  assert.equal(manifest.id, "smart-workspace");
  assert.equal(manifest.name, "Smart WorkSpace");
  assert.equal(manifest.version, packageJson.version);
  assert.equal(packageLock.version, manifest.version);
  assert.equal(packageLock.packages[""]?.version, manifest.version);
  assert.equal(versions[manifest.version], manifest.minAppVersion);
  assert.equal(DEFAULT_SETTINGS.openOnStartup, true);
  assert.match(source, /const SMART_WORKSPACE_VIEW = "smart-workspace-view"/);
  assert.match(source, /const LEGACY_SMART_HOMEPAGE_VIEW = "smart-homepage-view"/);
  assert.match(source, /this\.registerView\(SMART_WORKSPACE_VIEW/);
  assert.match(source, /this\.registerView\(LEGACY_SMART_HOMEPAGE_VIEW/);
  assert.match(source, /void this\.runStartupMigration\(\)/);
  assert.match(source, /private async runStartupMigration\(\)/);
  assert.match(source, /startup migration failed/);
  assert.match(source, /existing\.view\.getViewType\(\) === LEGACY_SMART_HOMEPAGE_VIEW/);
  assert.match(source, /existing\.setViewState\(\{ type: SMART_WORKSPACE_VIEW/);
  assert.match(source, /workspace render failed/);
  assert.match(source, /Smart WorkSpace 加载失败/);
  assert.match(source, /text: "重试"/);
});
