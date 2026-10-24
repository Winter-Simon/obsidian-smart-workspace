import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { Element, elements, obsidian } from "./modal-runtime.mjs";
import { cloneDefaultSettings } from "../src/settings/model.ts";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/settings/tab.ts", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent"
});
const library = { exports: {} as any };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(() => obsidian, library, library.exports);

test("actual shortcut renderer shows thought beside Flashnote and Focus in Common / Shortcuts", () => {
  const tab = Object.create(library.exports.SmartHomepageSettingTab.prototype) as any;
  const common = new Element(), system = new Element();
  for (const pane of [common, system]) {
    pane.querySelectorAll = (selector: string) => selector === ".smart-homepage-settings-section"
      ? elements(pane).filter((element: any) => element.className.split(" ").includes("smart-homepage-settings-section")) : [];
  }
  const settings = cloneDefaultSettings();
  settings.globalThoughtShortcut = "Ctrl+Alt+T";
  settings.globalThoughtShortcutEnabled = false;
  tab.plugin = {
    settings,
    globalFlashnoteShortcutStatus: () => ({ supported: true, registered: true, accelerator: "Alt+Q" }),
    globalThoughtShortcutStatus: () => ({ supported: true, registered: false, accelerator: settings.globalThoughtShortcut }),
    globalFocusShortcutStatus: () => ({ supported: true, registered: true, accelerator: "Alt+L" })
  };
  tab.categoryPanes = new Map([["common", common], ["system", system]]);
  tab.navigationButtons = new Map(); tab.subpageButtons = new Map();
  tab.activeSubpages = new Map([["common", "shortcuts"]]);
  tab.renderedSettingKeys = new Set(); tab.renderingCategory = null; tab.renderingSection = null;
  const shortcutIds = ["global-flashnote-shortcut", "global-thought-shortcut", "global-focus-shortcut"];
  const renderSection = tab.section.bind(tab);
  tab.section = (parent: any, id: string, ...args: any[]) => {
    if (shortcutIds.includes(id)) renderSection(parent, id, ...args);
  };
  // Exercise production controls and section routing, including the shared System renderer parent.
  tab.renderNotifications(system);
  tab.selectCategory("common", false);
  assert.equal(system.hidden, true);
  assert.equal(common.hidden, false);
  assert.deepEqual(common.children.map((section: any) => section.dataset.settingsSection), shortcutIds);
  for (const section of common.children) {
    assert.equal(section.dataset.settingsSubpage, "shortcuts");
    assert.equal(section.hidden, false, section.dataset.settingsSection + " must be visible on the requested page");
  }
  assert.equal(system.children.length, 0);
  const thought = common.children.find((section: any) => section.dataset.settingsSection === "global-thought-shortcut");
  assert.equal(thought.dataset.settingsSectionLabel, "全局思论快捷键");
  const rows = thought.children.filter((element: any) => element.dataset.settingKey);
  assert.deepEqual(rows.map((row: any) => row.dataset.settingKey), ["globalThoughtShortcut", "globalThoughtShortcutEnabled"]);
  assert.equal(rows[0].children.find((element: any) => element.tagName === "input").value, "Ctrl+Alt+T");
  assert.equal(rows[1].children.find((element: any) => element.tagName === "input").checked, false);
  assert(elements(thought).some((element: any) => element.text === "修改"));
  assert(elements(thought).some((element: any) => element.text === "未注册"));
});
