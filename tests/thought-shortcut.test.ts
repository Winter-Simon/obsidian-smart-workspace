import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as obsidian from "obsidian";
import { GlobalFlashnoteShortcutController } from "../src/actions/global-flashnote-shortcut.ts";
import { cloneDefaultSettings, migrateSettingsData } from "../src/settings/model.ts";
import { SETTING_PLACEMENTS } from "../src/settings/presentation.ts";

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent" });
const library = { exports: {} as any }, require = createRequire(import.meta.url);
new Function("require", "module", "exports", bundle.outputFiles[0].text)((name: string) => name === "obsidian" ? obsidian : require(name), library, library.exports);

function pluginFixture() {
  const plugin = Object.create(library.exports.default.prototype) as any;
  const registered = new Map<string, () => void>();
  const api = { register: (key: string, callback: () => void) => { if (registered.has(key)) return false; registered.set(key, callback); return true; }, unregister: (key: string) => { registered.delete(key); }, isRegistered: (key: string) => registered.has(key) };
  let launches = 0, settingsWrites = 0;
  plugin.settings = cloneDefaultSettings();
  plugin.globalThoughtShortcut = new GlobalFlashnoteShortcutController(api);
  plugin.thoughtDesktop = { showLauncher: async () => { launches++; } };
  plugin.saveSettings = async () => { settingsWrites++; };
  return { plugin, registered, api, get launches() { return launches; }, get settingsWrites() { return settingsWrites; } };
}

test("configurable thought shortcut reuses registration / replacement / disable lifecycle without taking Alt+Q or Focus", async () => {
  const f = pluginFixture();
  const capture = new GlobalFlashnoteShortcutController(f.api), focus = new GlobalFlashnoteShortcutController(f.api);
  capture.enable("Alt+Q", () => {}); focus.enable("Alt+L", () => {});
  assert.equal(await f.plugin.setGlobalThoughtShortcutEnabled(true), true);
  assert.equal(f.registered.has("Alt+Shift+W"), true); await f.registered.get("Alt+Shift+W")!();
  assert.equal(f.launches, 1);
  assert.equal(await f.plugin.updateGlobalThoughtShortcut("Alt+Q"), false); assert.equal(f.registered.has("Alt+Shift+W"), true);
  assert.equal(await f.plugin.updateGlobalThoughtShortcut("Ctrl+Alt+T"), true); assert.equal(f.registered.has("Alt+Shift+W"), false);
  await f.registered.get("Ctrl+Alt+T")!(); assert.equal(f.launches, 2);
  await f.plugin.setGlobalThoughtShortcutEnabled(false); assert.equal(f.registered.has("Ctrl+Alt+T"), false);
  assert.equal(f.registered.has("Alt+Q"), true); assert.equal(f.registered.has("Alt+L"), true);
  capture.dispose(); focus.dispose(); f.plugin.globalThoughtShortcut.dispose();
});

test("existing thought entry opens native Launcher before any in-app diary or modal; startup waits for Vault layout readiness", async () => {
  const f = pluginFixture();
  f.plugin.app = { vault: { cachedRead: () => { throw new Error("native entry must not open the diary"); } } };
  await f.plugin.openThoughtTitleModal(); assert.equal(f.launches, 1);
  const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(source, /ready: \(\) => new Promise<void>\(\(resolve\) => this\.app\.workspace\.onLayoutReady\(resolve\)\)/);
  assert.match(source, /this\.globalThoughtShortcut\.dispose\(\)/);
  assert.match(source, /thoughtDesktop\?\.prepareArchive\(date\)/);
  assert.match(source, /finally \{ releaseThoughts\?\.\(\); \}/);
});

test("new shortcut settings have real runtime consumers and preserve explicit existing user choices", () => {
  assert.equal(cloneDefaultSettings().globalThoughtShortcut, "Alt+Shift+W");
  const migrated = migrateSettingsData({ globalThoughtShortcutEnabled: false, globalThoughtShortcut: "Ctrl+Alt+T" });
  assert.equal(migrated.globalThoughtShortcutEnabled, false); assert.equal(migrated.globalThoughtShortcut, "Ctrl+Alt+T");
  assert.equal(SETTING_PLACEMENTS.globalThoughtShortcut.category, "common");
});
