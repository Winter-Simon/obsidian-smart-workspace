import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';
const { desktopStartup } = await runtime(['settings/desktop-startup']);
const load = (raw, files, locale) => desktopStartup(raw, { exists: async path => files.includes(path) }, '.obsidian', 'smart-workspace-desktop', locale);
test('New installs do not take over the workspace or register shortcuts, including after reloading a vault with notes', async () => {
  for (const [host, expected] of [['zh', 'zh-CN'],['zh-Hans','zh-CN'],['zh-CN','zh-CN'],['en','en'],['fr','en']]) {
    const first=await load(null,['父文件夹/读书笔记.md'],host);
    assert.equal(first.fresh,true);
    assert.equal(first.language,expected);
    const {activeWorkspaceAppearance: prefs,focusSettingsFallback:{settings}}=first.data;
    assert.deepEqual([prefs.openOnStartup,prefs.openWhenEmpty,prefs.startupOpenMode,prefs.manualOpenMode],[false,false,'keep','keep']);
    assert.equal(prefs.flashnoteHeadings[0],expected==='en'?'# Quick capture':'# 闪念');
    assert.equal(settings.globalFocusShortcutEnabled,false);
    assert.equal(settings.globalFlashnoteShortcutEnabled,false);
    const second=await load(first.data,['.smart-workspace/todos'],host);
    assert.equal(second.fresh,false);
    assert.deepEqual(second.data,first.data);
    assert.equal(second.language,expected);
  }
});
test('Existing SW state and explicit settings retain their original values', async () => {
  for(const path of ['.smart-workspace/todos','.smart-workspace/focus','.smart-workspace/habits','.smart-workspace/device-state','.smart-workspace/sync','.obsidian/plugins/smart-workspace/data.json','.obsidian/plugins/smart-workspace-desktop/environment.json']) {
    const upgraded=await load(null,[path],'en');
    assert.equal(upgraded.fresh,false,path);
    assert.deepEqual(upgraded.data,{});
  }
  const saved={activeWorkspaceAppearance:{openOnStartup:true,openWhenEmpty:false,uiLanguage:'zh-CN',headerKicker:'父文件夹',manualOpenMode:'replace-current',workspaceRibbonEnabled:false},focusSettingsFallback:{settings:{globalFocusShortcutEnabled:true,globalFocusShortcut:'F7'}},extra:3};
  const before=structuredClone(saved);
  const result=await load(saved,[],'en');
  assert.equal(result.language,'zh-CN');
  assert.deepEqual(result.data,before);
  assert.deepEqual(saved,before);
});

test('Device settings migration keeps explicit diary consent and leaves absent rules distinguishable', async () => {
  const {migrateSettingsData}=await runtime(['settings/model']);
  const first=await load(null,[],'en');
  const source=first.data.focusSettingsFallback.settings;
  assert.deepEqual(migrateSettingsData(source).focusJournalRule,source.focusJournalRule);
  assert.equal(migrateSettingsData({focusJournalMode:'off'}).focusJournalRule,undefined);
});

test('Startup and replace-all count every main tab when the host stops on a truthy return',async()=>{
  const { mainWorkspaceLeaves }=await runtime(['settings/desktop-startup']);
  const tabs=[{ type:'empty' },{ type:'markdown' },{ type:'markdown' }];
  const host={iterateRootLeaves(visitor){for(const tab of tabs)if(visitor(tab))break;}};
  assert.deepEqual(mainWorkspaceLeaves(host),tabs);
  tabs.splice(1);
  assert.deepEqual(mainWorkspaceLeaves(host),[tabs[0]]);
});

test('retired metadata alone does not change first use or enable an old shortcut', async () => {
  const checked = [];
  const result = await desktopStartup(null, { exists: async path => {
    checked.push(path);
    return path.includes('thought');
  } }, '.obsidian', 'smart-workspace-desktop', 'zh-CN');
  assert.equal(result.fresh, true);
  assert.deepEqual(checked.filter(p => p.includes('thought')), []);
  assert.equal('globalThoughtShortcutEnabled' in result.data.focusSettingsFallback.settings, false);
});
