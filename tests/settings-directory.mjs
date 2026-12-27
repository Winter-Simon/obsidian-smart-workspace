import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const lib = await runtime(['settings/preference-directory','settings/desktop-startup','i18n/language']);
const find = id => lib.directory.find(item => item.id === id);
test('Ribbon and quantity pickers retain their order and use the same labels in search and modified settings', async () => {
  const ui=await runtime(['settings/preference-surface','i18n/language']);
  for(const lang of ['zh-CN','en']) {
    ui.setUiLanguage(lang);
    for(const [id,expected] of Object.entries({
      workspaceRibbonMode:['single','all','custom','hidden'],
      quantityTodoIcon:['growth','ruler','gauge'],
    })) {
      const choices=ui.choiceLabels(id);
      assert.deepEqual(Object.keys(choices),expected);
      assert.equal(new Set(Object.values(choices)).size,expected.length);
      for(const [value,label] of Object.entries(choices)) {
        assert.ok(label.trim());
        assert.equal(ui.displayValue(id,{[id]:value}),label);
      }
    }
  }
});

test('Language and mail settings display localized choices without changing saved identifiers', async () => {
  const ui=await runtime(['settings/preference-surface','i18n/language']);
  for(const lang of ['zh-CN','en']) {
    ui.setUiLanguage(lang);
    const labels=ui.choiceLabels('mail.smtp.provider');
    assert.deepEqual(Object.keys(labels),['qq','netease163','netease126','custom']);
    assert.equal(labels.netease163,lang==='en'?'NetEase 163 Mail':'网易 163 邮箱');
    const settings=lib.desktopPreferenceDefaults(lang);
    for(const [provider,label] of Object.entries(labels)) {
      const smtp={provider,host:'smtp.example.org',from:'sample@example.org',security:'starttls',port:587};
      const values=lib.preferenceValues(settings,{enabled:true,smtp});
      assert.equal(ui.displayValue('mail.smtp.provider',values),label);
      assert.equal(ui.displayValue('mail.smtp.security',values),'STARTTLS');
      assert.equal(values['mail.smtp.security'],'starttls');
      assert.equal(values['mail.smtp.provider'],provider);
      assert.equal(values['mail.smtp.host'],true);
      assert.equal(values['mail.smtp.from'],true);
    }
    assert.notEqual(ui.displayValue('mail.smtp.provider',lib.preferenceValues(settings)),labels.custom);
    for (const [value,label] of Object.entries(ui.UI_LANGUAGES))
      assert.equal(ui.displayValue('uiLanguage',{uiLanguage:value}),label);
    const reset=lib.preferenceReset([find('uiLanguage')],settings);
    assert.deepEqual(reset.workspace,{uiLanguage:lang});
    assert.deepEqual(reset.mail,{});
  }
});

test('Statistics appearance defaults and geometry are shared with the chart and sanitized on reload', async () => {
  const { chartAppearance, nodeGeometry, normalizeActiveWorkspaceSettings, mergeActiveWorkspaceSettings } =
    await runtime(['settings/statistics-appearance','settings/active-workspace-tab'], {
      PluginSettingTab:class {}, Modal:class {}, SuggestModal:class {}, AbstractInputSuggest:class {},
    });
  const appearance = chartAppearance();
  assert.deepEqual(appearance,{statisticsLineWidth:2.5,statisticsNodeDiameter:11.4,statisticsRingWidth:2.6});
  assert.deepEqual(nodeGeometry(appearance),{radius:4.4,innerDiameter:6.2});
  const old = normalizeActiveWorkspaceSettings({showScrollbars:true,statisticsRingWidth:NaN,statisticsLineWidth:'3'});
  assert.equal('statisticsRingWidth' in old,false);
  assert.deepEqual(chartAppearance(old),appearance);
  const patch = {statisticsLineWidth:9,statisticsNodeDiameter:1,statisticsRingWidth:3.1};
  const loaded = normalizeActiveWorkspaceSettings(JSON.parse(JSON.stringify(mergeActiveWorkspaceSettings(old,patch))));
  assert.deepEqual(chartAppearance(loaded),{statisticsLineWidth:4,statisticsNodeDiameter:6,statisticsRingWidth:3});
  assert.equal(nodeGeometry(loaded).innerDiameter,0);
  assert.equal(loaded.showScrollbars,true);
  assert.deepEqual(chartAppearance({statisticsLineWidth:.2,statisticsNodeDiameter:90,statisticsRingWidth:-1}),
    {statisticsLineWidth:1,statisticsNodeDiameter:14,statisticsRingWidth:.6});
  assert.equal(chartAppearance({statisticsLineWidth:2.36}).statisticsLineWidth,2.4);
});

test('Statistics search and the advanced fold reset only address the three chart preferences', async () => {
  const { displayValue } = await runtime(['settings/preference-surface']);
  const base=lib.desktopPreferenceDefaults('zh-CN');
  const state={...base,accentColor:'#329876',showScrollbars:true,statisticsLineWidth:3,statisticsNodeDiameter:10.1,statisticsRingWidth:1.3};
  const values=lib.preferenceValues(state);
  const changed=lib.modifiedPreferences(values,lib.preferenceValues(base));
  const chart=changed.filter(r=>r.page==='appearance' && r.group==='prefs.advanced' && r.fold==='prefs.chartAppearance');
  assert.deepEqual(chart.map(r=>r.id),['statisticsLineWidth','statisticsNodeDiameter','statisticsRingWidth']);
  for (const [term,id] of [['统计图表外观','statisticsLineWidth'],['圆点外径','statisticsNodeDiameter'],
    ['ring thickness','statisticsRingWidth'],['line width','statisticsLineWidth']])
    assert.ok(lib.searchPreferences(term).some(r=>r.id===id),term);
  assert.equal(displayValue('statisticsLineWidth',values),'3.0 px');
  const plan=lib.preferenceReset(chart,base,state);
  assert.deepEqual(plan.workspace,{statisticsLineWidth:2.5,statisticsNodeDiameter:11.4,statisticsRingWidth:2.6});
  assert.deepEqual(plan.mail,{});
  assert.deepEqual(plan.focus,{});
  const remaining=lib.modifiedPreferences(lib.preferenceValues({...state,...plan.workspace}),lib.preferenceValues(base));
  assert.deepEqual(remaining.map(r=>r.id).sort(),['accentColor','showScrollbars']);
});
test('Workspace scrollbars default to hidden, survive reload and reset independently', async () => {
  const { mergeActiveWorkspaceSettings, normalizeActiveWorkspaceSettings } = await runtime(
    ['settings/active-workspace-tab'], {PluginSettingTab:class {}, Modal:class {}, SuggestModal:class {}, AbstractInputSuggest:class {}});
  const base = lib.desktopPreferenceDefaults('zh-CN');
  assert.equal(base.showScrollbars, false);
  assert.equal(find('showScrollbars').page, 'appearance');
  for (const term of ['滚动条','滑动条','scrollbar','scroll bar'])
    assert.ok(lib.searchPreferences(term).some(r => r.id === 'showScrollbars'), term);
  for (const invalid of [undefined, null, 'true', 1])
    assert.equal(normalizeActiveWorkspaceSettings({showScrollbars:invalid}).showScrollbars, undefined);
  const saved = mergeActiveWorkspaceSettings({interfaceDensity:'comfortable'}, {showScrollbars:true});
  const loaded = normalizeActiveWorkspaceSettings(JSON.parse(JSON.stringify(saved)));
  assert.equal(loaded.showScrollbars, true);
  assert.equal(loaded.interfaceDensity, 'comfortable');
  const edited = lib.modifiedPreferences(lib.preferenceValues({...base, ...loaded}),lib.preferenceValues(base));
  assert.ok(edited.some(r => r.id === 'showScrollbars'));
  const reset = lib.preferenceReset([find('showScrollbars')], base);
  assert.deepEqual(reset.workspace, {showScrollbars:false});
  assert.equal(normalizeActiveWorkspaceSettings(mergeActiveWorkspaceSettings(loaded,reset.workspace)).showScrollbars, false);
});

test('Desktop defaults have no false positives in either locale, including initial language, ribbon and diary', async () => {
  for (const [locale,lang] of [['zh-CN','zh-CN'],['de-DE','en']]) {
    lib.setUiLanguage(lang);
    const fresh=await lib.desktopStartup(null,{exists:async()=>false},'.obsidian','smart-workspace-desktop',locale);
    const base=lib.desktopPreferenceDefaults(locale);
    const actual=lib.preferenceValues({...base, ...fresh.data.activeWorkspaceAppearance, ...fresh.data.focusSettingsFallback.settings, uiLanguage:lang});
    assert.equal(base.openOnStartup,false);
    assert.equal(base.globalFocusShortcutEnabled,false);
    assert.equal(base.uiLanguage,lang);
    assert.equal(base.focusJournalRule.when,'ask');
    assert.equal(base.focusJournalRule.interruptions,'omit');
    assert.equal(base.workspaceRibbonMode,'single');
    assert.equal(base.focusOrbSize,80);
    assert.equal(base.focusOrbFollowTheme,false);
    assert.equal(base.focusOrbAppearance.outerVisible,true);
    assert.equal(base.focusOrbAppearance.iconSize,11.3);
    assert.deepEqual(lib.modifiedPreferences(actual,lib.preferenceValues(base)),[]);
  }
});
test('Bilingual search covers the eight destinations, concealed controls and old aliases without searching user values', () => {
  assert.equal(new Set(lib.directory.map(r=>r.id)).size,lib.directory.length);
  assert.equal(new Set(lib.directory.map(r=>r.page)).size,9);
  for (const [word,id] of [['Rail','workspaceRibbonMode'],['启动时打开方式','startupOpenMode'],['侧边栏','workspaceRibbonMode'],['进程注册表','smartFocusCatalog'],
    ['中断','focusJournalRule.interruptions'],['日记','diaryLocation'],['SMTP','mail.smtp.host'],['project folder','projectFolder'],
    ['floating timer','focusOrbSize'],['自动写入','focusJournalRule.sources'],['授权码','mail.credential']]) {
    assert.ok(lib.searchPreferences(word).some(r=>r.id===id),word);
  }
  assert.equal(lib.searchPreferences('my-recipient@example.invalid').length,0);
  const base=lib.desktopPreferenceDefaults('zh-CN');
  const actual=lib.preferenceValues({...base,focusJournalRule:{...base.focusJournalRule,when:'never'}});
  const blocked=id=>lib.prerequisite(find(id),actual);
  assert.equal(blocked('focusJournalRule.interruptions'),'focusJournalRule.when');
  assert.equal(blocked('smartFocusCatalog'),'smartFocusEnabled');
  assert.equal(blocked('workspaceRibbonPages'),'workspaceRibbonMode');
  assert.equal(blocked('projectGridDensity'),'projectOverviewLayout');
  assert.equal(blocked('projectGridAutoColumns'),'projectOverviewLayout');
  actual.projectOverviewLayout='cards';
  assert.equal(blocked('projectGridDensity'),'projectGridAutoColumns');
  assert.equal(blocked('mail.smtp.host'),'mail.enabled');
  assert.equal(actual.smartFocusEnabled,false);
});
test('Reset is scoped to declared preferences and preserves destinations, pairing, resources and contacts', () => {
  const defaults=lib.desktopPreferenceDefaults('zh-CN');
  const state={...defaults, smartFocusEnabled:true,smartFocusBrowserKey:'private-key',
    smartFocusCatalog:{resources:[{id:'app'}],templates:[]},projectGridDensity:5,diaryFolder:'Keep',diaryLocation:'custom',
    diaryConfirmation:{target:'protected'},workspaceRibbonMode:'hidden',workspaceRibbonEnabled:false,
    focusJournalRule:{...defaults.focusJournalRule,excludeInterrupted:true,interruptions:'each',when:'auto'},
    calendarColors:{...defaults.calendarColors,normal:'#abcdef'},plannerCapacityDays:['wed']};
  const actual=lib.preferenceValues(state,{enabled:true,contacts:[{name:'Someone',email:'private@example.org'}]});
  const changes=lib.modifiedPreferences(actual,lib.preferenceValues(defaults));
  const plan=lib.preferenceReset(changes,defaults);
  assert.equal(plan.workspace.projectGridDensity,defaults.projectGridDensity);
  assert.equal(plan.workspace.workspaceRibbonMode,'single');
  assert.equal(plan.workspace.workspaceRibbonEnabled,true);
  assert.deepEqual(plan.workspace.plannerCapacityDays,[]);
  assert.equal(plan.focus.smartFocusEnabled,false);
  assert.deepEqual(plan.focus.focusJournalRule,defaults.focusJournalRule);
  assert.equal(plan.focus.focusJournalMode,'off');
  assert.deepEqual(plan.mail,{enabled:false});
  assert.ok(!JSON.stringify(actual).includes('private-key')&&!JSON.stringify(actual).includes('private@example.org'));
  for(const key of ['smartFocusBrowserKey','smartFocusCatalog','contacts','smtp','diaryLocation','diaryFolder','diaryConfirmation'])
    assert.ok(![plan.workspace,plan.mail,plan.focus].some(p=>Object.hasOwn(p,key)),key);
  const limited=lib.preferenceReset(changes.filter(r=>r.page==='projects'),defaults);
  assert.deepEqual(limited.workspace,{projectGridDensity:defaults.projectGridDensity});
  assert.deepEqual(limited.focus,{});
  assert.deepEqual(limited.mail,{});
});

test('A field reset preserves other journal conditions, weekdays, aliases and protected directories',()=>{
  const defaults=lib.desktopPreferenceDefaults('zh-CN');
  const state={...defaults,projectFolder:'My projects',projectCoverImageFolder:'Images',diaryTemplatePath:'Template.md',
    flashnoteHeadings:['## New','## Earlier'],plannerCapacityDays:['mon','tue'],
    plannerCapacityByWeekday:{...defaults.plannerCapacityByWeekday,mon:150,tue:0},
    focusJournalRule:{...defaults.focusJournalRule,when:'auto',minSeconds:70,excludeInterrupted:true,interruptions:'each'}};
  const reset=(...ids)=>lib.preferenceReset(ids.map(find),defaults,state);
  const one=reset('focusJournalRule.interruptions').focus.focusJournalRule;
  assert.equal(one.when,'auto');
  assert.equal(one.minSeconds,70);
  assert.equal(one.excludeInterrupted,true);
  assert.equal(one.interruptions,defaults.focusJournalRule.interruptions);
  const week=reset('plannerCapacityByWeekday.mon').workspace;
  assert.deepEqual(week.plannerCapacityDays,['tue']);
  assert.equal(week.plannerCapacityByWeekday.tue,undefined);
  assert.deepEqual(reset('projectFolder','projectCoverImageFolder','diaryTemplatePath').workspace,{});
  const titles=reset('flashnoteHeadings').workspace.flashnoteHeadings;
  assert.equal(titles[0],defaults.flashnoteHeadings[0]);
  assert.ok(titles.includes('## Earlier') && titles.includes('## New'));
  const restored=lib.preferenceValues({...defaults,flashnoteHeadings:titles});
  assert.deepEqual(lib.modifiedPreferences(restored,lib.preferenceValues(defaults)),[]);
});

test('Switching the workspace language does not turn built-in labels into user edits', () => {
  for (const [locale, language, caption, name] of [['zh-CN','en','工作台','闪念'],['en','zh-CN','Workspace','Quick Capture']]) {
    lib.setUiLanguage(language);
    const original = lib.desktopPreferenceDefaults(locale);
    assert.equal(original.headerKicker, caption);
    assert.equal(original.flashnoteDisplayName, name);
    const base = lib.preferenceValues(original);
    const edited = labels => lib.modifiedPreferences(lib.preferenceValues({...original, uiLanguage:language, ...labels}), base);
    assert.deepEqual(edited({}).map(item => item.id), ['uiLanguage']);
    const localized = lib.desktopPreferenceDefaults(language);
    assert.deepEqual(edited({headerKicker:localized.headerKicker,flashnoteDisplayName:localized.flashnoteDisplayName})
      .map(item => item.id), ['uiLanguage']);
    const custom = edited({headerKicker:'星野',flashnoteDisplayName:'Ideas',flashnoteHeadings:['# Ideas']});
    assert.deepEqual(custom.map(item => item.id).sort(), ['flashnoteDisplayName','flashnoteHeadings','headerKicker','uiLanguage']);
    const reset = lib.preferenceReset(custom.filter(item => item.id === 'headerKicker'), original);
    assert.deepEqual(reset.workspace, {headerKicker:caption});
  }
  lib.setUiLanguage('zh-CN');
});

test('Search and modified values show real units including zero and fractional orb settings', async () => {
  const {displayValue} = await runtime(['settings/preference-surface']);
  for (const [key,value,label] of [
    ['angularGapDegrees',0,'0°'], ['unfilledTrackOpacity',0,'0%'], ['unfilledTrackOpacity',100,'100%'],
    ['iconSize',11.3,'11.3 px'], ['outerRadius',28.2,'28.2 px'], ['innerStroke',2,'2 px'],
    ['clockVisualCenterY',32,'32 px'], ['clockWeight',650,'650'],
  ]) {
    const id = 'focusOrbAppearance.'+key;
    assert.equal(displayValue(id, {[id]:value}), label);
  }
});

test('Timer image errors use the workspace language for invalid formats and oversized files', async () => {
  const images = await runtime(['focus/timer-icon','i18n/language']);
  for (const [lang,message] of [['en',/up to 5 MB/],['zh-CN',/最多 5 MB/]]) {
    images.setUiLanguage(lang);
    await assert.rejects(images.importTimerImage({type:'text/plain',size:1840}), message);
    await assert.rejects(images.importTimerImage({type:'image/png',size:5242881}), message);
  }
});
