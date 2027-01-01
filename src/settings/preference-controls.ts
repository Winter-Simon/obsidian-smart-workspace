import { Notice, setIcon } from 'obsidian';
import { handleAsyncAction } from '../ui/async-action';
import { isUiLanguage, UI_LANGUAGES, uiLanguage } from '../i18n/language';
import { t, type MessageKey } from '../i18n/messages';
import { orderedWorkspacePages } from '../render/primary-ribbon-navigation';
import { mountTodoReminderSettings, getTodoReminderPanelContext } from '../render/todo-reminder-panel';
import { workspaceReviewLayers, type WorkspaceReviewLayer } from '../data/calendar-review';
import { headingSubjectEquals } from '../utils/markdown';
import { DEFAULT_SETTINGS, isProjectOverviewLayout, PLANNER_COLUMN_WIDTHS, normalizePlannerColumnWidth, plannerCapacityDays,
  type PlannerWeekdayKey, type SmartHomepageSettings as Settings } from './model';
import { mountPageOrder } from './navigation-controls';
import { VaultImagePicker } from './vault-image-picker';
import { readObsidianDiaryFolder } from './obsidian-diary-folder';
import { flashnoteEntry, validDiaryHeading, validFlashnoteFilename } from './flashnote-rule';
import { workspaceUiFont, WORKSPACE_FONT_FIELDS } from './workspace-typography';
import type { ActiveWorkspaceSettingsPatch } from './active-workspace-tab';
import { calendarLabels, weekdays } from './preference-directory';
import { choiceLabels, type PreferencePanel } from './preference-surface';
import { journalPath, mountShortcut, showSliderValue, type PreferenceHost } from './preference-shared';
import { mountFocusPreferences } from './preference-focus';
import { mountChartPreferences } from './preference-statistics';
import { openProjectPriorityPicker, projectPriorityLabel } from '../render/project-priority-picker';
import { openProjectTone, projectToneLabel } from '../render/project-tone';

export function buildPreferencePanel(panel: PreferencePanel, host: PreferenceHost) {
  switch(panel.page) {
    case 'home': return home(panel,host);
    case 'tasks': return tasks(panel,host);
    case 'projects': return projects(panel,host);
    case 'data': return data(panel,host);
    case 'calendar': return calendar(panel,host);
    case 'flashnote': return capture(panel,host);
    case 'appearance': return appearance(panel,host);
    case 'focus': return mountFocusPreferences(panel,host);
    case 'habits':
      panel.row('habitAllowBackfill').setDesc(t('settings.habitBackfillHelp')).addToggle(field =>
        field.setValue(host.current().habitAllowBackfill).onChange(value=>host.save({habitAllowBackfill:value})));
  }
}

function home(panel: PreferencePanel, {current,save}: PreferenceHost) {
  const language=panel.row('uiLanguage');
  const choices=language.controlEl.createDiv({cls:'sws-pref-languages',attr:{role:'radiogroup','aria-label':t('prefs.language')}});
  const languages=Object.entries(UI_LANGUAGES).map(([value,label])=>{
    const option=choices.createEl('label',{attr:{lang:value}});
    const input=option.createEl('input',{type:'radio',value,attr:{name:'sws-ui-language'}});
    option.createSpan({text:label});
    input.onchange=()=>{
      if(input.checked && isUiLanguage(value) && value!==current().uiLanguage) void save({uiLanguage:value});
    };
    return input;
  });
  panel.onRefresh(()=>{
    const selected=current().uiLanguage;
    for(const input of languages) input.checked=input.value===selected;
    const message=selected===uiLanguage()?'':t('settings.languagePending');
    if (language.descEl.textContent!==message) language.setDesc(message);
  });
  panel.row('openOnStartup').addToggle(field=>field.setValue(current().openOnStartup)
    .onChange(value=>save({openOnStartup:value})));
  panel.row('workspaceRibbonMode').addDropdown(field=>field.addOptions(choiceLabels('workspaceRibbonMode'))
    .setValue(current().workspaceRibbonMode).onChange(value=>{
      if (value!=='single' && value!=='hidden' && value!=='all' && value!=='custom') return;
      void save({workspaceRibbonMode:value,workspaceRibbonEnabled:value!=='hidden'});
      panel.expand('prefs.pinned',value==='custom');
    }));
  const selection=panel.row('workspaceRibbonPages').setDesc(t('settings.ribbonChooseHelp'));
  selection.settingEl.addClass('sws-stacked-setting');
  const preview=selection.settingEl.createDiv({cls:'sws-pref-ribbon',attr:{'aria-hidden':'true'}});
  const pages=orderedWorkspacePages([]);
  for(const page of pages) {
    const label=selection.controlEl.createEl('label',{cls:'sws-ribbon-choice'});
    const check=label.createEl('input',{type:'checkbox'});
    const sample=preview.createSpan({attr:{title:page.label}});
    setIcon(sample,page.icon);
    label.createSpan({text:page.label});
    check.checked=current().workspaceRibbonPages.includes(page.id);
    sample.hidden=!check.checked;
    check.onchange=()=>{
      const chosen=new Set(current().workspaceRibbonPages);
      if(check.checked) chosen.add(page.id); else chosen.delete(page.id);
      if(!chosen.size) {
        check.checked=true;
        panel.notify(t('settings.ribbonRequired'));
        return;
      }
      sample.hidden=!check.checked;
      void save({workspaceRibbonPages:pages.filter(p=>chosen.has(p.id)).map(p=>p.id)});
    };
  }
  const accent=panel.row('accentColor');
  accent.controlEl.addClass('sws-pref-swatches');
  const swatches=[DEFAULT_SETTINGS.accentColor,'#2679ce','#14836f','#b5682d','#ba5276','#8451bd'];
  const options=swatches.map(color=>{
    const b=accent.controlEl.createEl('button',{cls:'sws-pref-swatch',attr:{type:'button','aria-label':t('prefs.swatch',{color}),title:color}});
    b.style.setProperty('--swatch',color);
    b.onclick=()=>{ void save({accentColor:color}); };
    return b;
  });
  accent.addColorPicker(field=>{
    const input=accent.controlEl.querySelector<HTMLInputElement>('input[type="color"]')!;
    input.setAttribute('aria-label',t('prefs.customColor'));
    input.title=t('prefs.customColor');
    // ColorComponent.setValue fires onChange in desktop Obsidian. Synchronizing
    // presets must never turn viewing this page into a write.
    const custom=accent.controlEl.createEl('label',{cls:'sws-pref-custom',attr:{title:t('prefs.customColor')}});
    setIcon(custom,'pipette');
    custom.append(input);
    field.onChange(color=>save({accentColor:color}));
    const theme=accent.controlEl.createEl('button',{cls:'sws-pref-theme',attr:{type:'button','aria-label':t('settings.followTheme'),title:t('settings.followTheme')}});
    setIcon(theme,'palette');
    theme.onclick=()=>{void save({accentColor:''});};
    panel.onRefresh(()=>{
      const color=current().accentColor.toLowerCase();
      for (const [i,b] of options.entries()) b.setAttribute('aria-pressed',String(color===swatches[i]));
      theme.setAttribute('aria-pressed',String(!color));
      custom.classList.toggle('is-active',!!color&&!swatches.includes(color));
      const value=color||DEFAULT_SETTINGS.accentColor;
      if(input.value!==value) input.value=value;
    });
  });
}

function tasks(panel: PreferencePanel,{current,save}: PreferenceHost) {
  panel.row('quantityTodoIcon').addDropdown(field=>{
    field.addOptions(choiceLabels('quantityTodoIcon')).setValue(current().quantityTodoIcon)
      .onChange(value=>save({quantityTodoIcon:value as Settings['quantityTodoIcon']}));
    panel.onRefresh(()=>{
      const value=current().quantityTodoIcon;
      if (field.getValue()!==value) field.setValue(value);
    });
  });
  const parent=panel.group('prefs.mail');
  const context=getTodoReminderPanelContext();
  if(!context){parent.createDiv({cls:'sws-pref-description',text:t('settings.mailUnavailable')});return;}
  const controls=mountTodoReminderSettings(parent);
  panel.onDispose(()=>controls?.dispose());
  panel.onDispose(context.service.subscribe(()=>panel.refreshState()));
}

function folderSuggestions(panel: PreferencePanel,host: PreferenceHost) {
  const folders=panel.root.createEl('datalist');
  folders.id='sws-vault-folders-'+panel.page;
  return (input:HTMLInputElement)=>{
    input.setAttribute('list',folders.id);
    input.addEventListener('focus',()=>{
      folders.replaceChildren();
      for(const folder of host.app.vault.getAllFolders()) folders.createEl('option',{value:folder.path});
    });
  };
}

function validatedText(panel: PreferencePanel, host: PreferenceHost, key: string, help: string,
  read:()=>string, validate:(value:string)=>ActiveWorkspaceSettingsPatch|undefined, invalid:string,
  setup?:(input:HTMLInputElement)=>void) {
  const row=panel.row(key).setDesc(help).setClass('sws-pref-long-text');
  row.addText(field=>{
    field.setValue(read());
    setup?.(field.inputEl);
    field.inputEl.addEventListener('change', handleAsyncAction(async ()=>{
      const raw=field.getValue();
      const patch=validate(raw.trim());
      if(!patch){ new Notice(invalid); field.setValue(read());return; }
      if(await host.save(patch) && field.getValue()===raw) field.setValue(read());
    }));
  });
  return row;
}

function projects(panel: PreferencePanel,host: PreferenceHost) {
  const {current,save,normalize}=host;
  const suggest=folderSuggestions(panel,host);
  validatedText(panel,host,'projectFolder',t('settings.projectFolderHelp'),()=>current().projectFolder,
    input=>{
      const projectFolder=normalize({projectFolder:input}).projectFolder;
      return projectFolder ? {projectFolder} : undefined;
    },t('settings.projectFolderInvalid'),field=>{
      suggest(field);
      field.dataset.swsProjectFolder='true';
      field.placeholder=DEFAULT_SETTINGS.projectFolder;
    });
  validatedText(panel,host,'projectCoverImageFolder',t('settings.projectCoverHelp'),()=>current().projectCoverImageFolder,
    input=>{
      const path=normalize({projectCoverImageFolder:input}).projectCoverImageFolder;
      return path ? {projectCoverImageFolder:path} : undefined;
    },t('settings.invalidVaultFolder'),suggest);
  panel.row('projectOverviewLayout').addDropdown(field => {
    field.addOptions(choiceLabels('projectOverviewLayout')).setValue(current().projectOverviewLayout).onChange(value => {
      if (isProjectOverviewLayout(value)) void save({ projectOverviewLayout: value });
    });
    panel.onRefresh(() => { field.setValue(current().projectOverviewLayout); });
  });
  panel.row('projectPriority').addButton(button => {
    const update = () => { button.setButtonText(projectPriorityLabel(current().projectPriority)); };
    update();
    panel.onRefresh(update);
    const choose = async () => {
      if (!host.readProjects) return;
      button.setDisabled(true);
      try {
        const projects = await host.readProjects();
        if (button.buttonEl.isConnected)
          openProjectPriorityPicker(panel.root, button.buttonEl, current().projectPriority, projects, projectPriority => save({ projectPriority }));
      } catch { panel.notify(t('projects.metadataUnavailable')); }
      finally { button.setDisabled(false); }
    };
    button.setDisabled(!host.readProjects).onClick(() => { void choose(); });
  });
  panel.row('projectTone').setDesc(t('projects.toneScope')).addButton(button => {
    const update = () => { button.setButtonText(projectToneLabel(current().projectTone)); };
    update();
    panel.onRefresh(update);
    button.buttonEl.setAttribute('aria-haspopup', 'dialog');
    button.onClick(() => openProjectTone(panel.root, button.buttonEl, current().projectTone, projectTone => save({ projectTone }, 'dialog')));
  });
  panel.row('projectContextFontSize').addSlider(field => {
    field.setLimits(11, 24, 1).setValue(current().projectContextFontSize);
    field.sliderEl.setAttribute('aria-label',t('settings.projectFontSize'));
    showSliderValue(field, ' px');
    field.sliderEl.addEventListener('change',()=>{void save({projectContextFontSize:Number(field.sliderEl.value)});});
  });
  panel.row('projectGridAutoColumns').addToggle(field => {
    field.setValue(current().projectGridAutoColumns).onChange(value => save({ projectGridAutoColumns: value }));
    panel.onRefresh(() => { field.setValue(current().projectGridAutoColumns); });
  });
  panel.row('projectGridDensity').addDropdown(field => {
    field.addOptions({ 2: '2', 3: '3', 4: '4', 5: '5', 6: '6' })
      .setValue(String(current().projectGridDensity))
      .onChange(value => save({ projectGridDensity: Number(value) as Settings['projectGridDensity'] }));
    panel.onRefresh(() => { field.setValue(String(current().projectGridDensity)); });
  });
}

function calendar(panel:PreferencePanel,{current,save}:PreferenceHost) {
  for (const key of ['calendarMonthShowKeyEvents','calendarProjectDeadlinesEnabled','calendarHideOtherRecipients'] as const)
    panel.row(key).addToggle(field=>field.setValue(current()[key]).onChange(value=>save({[key]:value})));
  const review=panel.row('calendarReviewDisplayLayers').setClass('sws-stacked-setting');
  const choices: Record<WorkspaceReviewLayer,MessageKey>={
    keyEvents:'calendar.keyEvents',important:'calendar.completedImportant',project:'calendar.completedProjectTasks',
    completed:'calendar.completedRegular',unfinished:'calendar.openTasks',
  };
  for(const key of Object.keys(choices) as WorkspaceReviewLayer[]) {
    const label=review.controlEl.createEl('label');
    const input=label.createEl('input',{type:'checkbox'});
    input.checked=workspaceReviewLayers(current().calendarReviewDisplayLayers).includes(key);
    label.createSpan({text:t(choices[key])});
    input.onchange=()=>{
      const layers=new Set(workspaceReviewLayers(current().calendarReviewDisplayLayers));
      if(input.checked) layers.add(key); else layers.delete(key);
      void save({calendarReviewDisplayLayers:[...layers]});
    };
  }
  for(const key of Object.keys(calendarLabels) as Array<keyof typeof calendarLabels>){
    const row=panel.row('calendarColors.'+key);
    row.addColorPicker(field=>{
      field.setValue(current().calendarColors[key]).onChange(value=>save({calendarColors:{[key]:value}}));
      const input=row.controlEl.querySelector('input[type=color]');
      input?.setAttribute('data-color-key',key);
      input?.setAttribute('aria-label',t('settings.calendarColor',{label:t(calendarLabels[key])}));
    });
  }
  const resetColors=panel.slot('calendarColors.normal').createDiv('sws-pref-end');
  resetColors.createEl('button',{text:t('settings.resetCalendarColors'),attr:{type:'button'}})
    .onclick=()=>panel.reset(resetColors,'calendarColors');
  panel.row('plannerColumnWidth').addDropdown(field => field
    .addOptions(Object.fromEntries(PLANNER_COLUMN_WIDTHS.map(width => [String(width), width ? width + ' px' : t('settings.autoFit')])))
    .setValue(String(current().plannerColumnWidth))
    .onChange(value => save({ plannerColumnWidth: normalizePlannerColumnWidth(Number(value)) })));
  const capacities = panel.slot('plannerCapacityByWeekday.mon');
  capacities.createDiv({ cls: 'setting-item-description', text: t('settings.capacityHelp') });
  for (const key of Object.keys(weekdays) as PlannerWeekdayKey[]) {
    const day = t(weekdays[key]);
    const enabled = () => plannerCapacityDays(current().plannerCapacityByWeekday, current().plannerCapacityDays);
    const row = panel.row('plannerCapacityByWeekday.'+key);
    let markEnabled: () => void;
    row.addToggle(toggle => {
      markEnabled = () => { toggle.setValue(true); };
      toggle.toggleEl.setAttribute('aria-label', t('settings.capacityEnabled', { day }));
      toggle.setValue(enabled().includes(key)).onChange(async show => {
        const days = new Set(enabled());
        if (show) days.add(key); else days.delete(key);
        if (!await save({ plannerCapacityDays: [...days] })) toggle.setValue(enabled().includes(key));
      });
    });
    row.addSlider(field => {
      field.setLimits(0, 1440, 15).setValue(current().plannerCapacityByWeekday[key]);
      field.sliderEl.setAttribute('aria-label', t('settings.plannerWeekdayMinutes', { day }));
      showSliderValue(field, ' min');
      field.sliderEl.addEventListener('change',()=>{
        void save({plannerCapacityByWeekday:{[key]:Number(field.sliderEl.value)}}).then(saved=>{if(saved)markEnabled();});
      });
    });
  }
}

function data(panel: PreferencePanel,host: PreferenceHost) {
  const {app,save,current,normalize,readActivity}=host;
  const suggest=folderSuggestions(panel,host);
  const location=panel.row('diaryLocation').setDesc(t('prefs.dirWarning'));
  const bound=()=>host.hasDiaryBinding?.() ?? false;
  const source=()=>bound() ? (current().diaryLocation ?? 'custom') : '';
  const detail=location.settingEl.createDiv('sws-pref-folder');
  const input=detail.createEl('input',{type:'text',placeholder:t('settings.journalFolderExample'),
    attr:{'aria-label':t('settings.journalFolder'),'data-sws-journal-folder':''}});
  const path=detail.createSpan('sws-pref-description');
  suggest(input);
  input.value=current().diaryFolder ?? '';
  location.addDropdown(field=>{
    field.addOptions({'':t('prefs.unused'),...choiceLabels('diaryLocation'),custom:t('prefs.dirEdit')}).setValue(source());
    field.selectEl.setAttribute('aria-label',t('prefs.diaryMode'));
    field.selectEl.options[0].disabled=true;
    const update=()=>{
      const mode=field.getValue();
      input.hidden=mode!=='custom';
      path.textContent=mode==='obsidian'?current().diaryFolder||'/':'';
      detail.hidden=input.hidden&&!path.textContent;
    };
    update();
    field.onChange(async mode=>{
      if(mode==='custom'){update();input.focus();input.select();return;}
      const prior=source();
      field.setDisabled(true);
      try {
        const folder=mode==='root'?'':await readObsidianDiaryFolder(app.vault.adapter,app.vault.configDir,true);
        if(mode==='obsidian'&&!folder) throw Error(t('settings.dailyFolderMissing'));
        if(mode!==prior || folder!==current().diaryFolder) {
          if(!await save({diaryFolder:folder,diaryLocation:mode==='root'?'root':'obsidian',diaryConfirmation:undefined}))
            field.setValue(prior);
        }
      } catch { new Notice(t('settings.dailyFolderMissing')); field.setValue(prior); }
      finally {field.setDisabled(false);update();}
    });
    input.onchange=()=>{
      const folder=normalize({diaryFolder:input.value}).diaryFolder;
      if(!folder){new Notice(t('settings.invalidJournalFolder'));input.value=current().diaryFolder??'';return;}
      input.value=folder;
      if(folder!==current().diaryFolder||source()!=='custom')
        void save({diaryFolder:folder,diaryLocation:'custom',diaryConfirmation:undefined});
    };
  });
  validatedText(panel,host,'diaryTemplatePath',t('settings.journalTemplateHelp'),()=>current().diaryTemplatePath,
    value=>{
      const path=normalize({diaryTemplatePath:value}).diaryTemplatePath;
      return path!==undefined && (!path||app.vault.getMarkdownFiles().some(file=>file.path===path)) ? {diaryTemplatePath:path} : undefined;
    },t('settings.journalTemplateValidation'));
  panel.row('noteIncludePaste').setDesc(t('writing.privacy'))
    .addToggle(field=>field.setValue(current().noteIncludePaste).onChange(value=>save({noteIncludePaste:value})));
  const sync = host.sync;
  const workspace = panel.row('workspaceData').setDesc(sync?.description() ?? t('settings.workspaceStorageHelp'));
  if (sync) workspace.addButton(button => button.setButtonText(sync.name()).onClick(() => sync.open()));
  panel.row('fullBackup').setDesc(t('settings.fullBackupHelp'));
  panel.row('interactionTraceEnabled').setDesc(t('settings.telemetryStorageHelp'))
    .addToggle(field=>field.setValue(current().interactionTraceEnabled).onChange(value=>save({interactionTraceEnabled:value})));
  const analysis=panel.row('activity').setDesc(t('settings.telemetrySummaryHelp'));
  analysis.addButton(button => button.setButtonText(t('settings.viewStatistics')).setDisabled(!readActivity).onClick(async () => {
    button.setDisabled(true);
    try {
      const events = await readActivity!();
      const opens = events.filter(event => event.event === 'surface-open').length;
      const minutes = Math.round(events.reduce((total, event) =>
        total + (event.event === 'surface-close' ? event.durationMs ?? 0 : 0), 0) / 60000);
      const actions = events.filter(event => event.category === 'execution').length;
      const latest = events.at(-1);
      analysis.setDesc(latest ? t('settings.activitySummary', { opens, minutes, actions, date: new Date(latest.timestamp).toLocaleString(uiLanguage()) }) : t("settings.noRecentActivity"));
    } catch { analysis.setDesc(t("settings.activityReadFailed")); }
    finally { button.setDisabled(false); }
  }));
}

function capture(panel: PreferencePanel,host: PreferenceHost) {
  const {current,save,app}=host;
  panel.row('flashnoteEnabled').setDesc(t('settings.enableCaptureHelp'))
    .addToggle(field=>field.setValue(current().flashnoteEnabled).onChange(value=>save({flashnoteEnabled:value})));
  mountShortcut(panel,host,false);
  validatedText(panel,host,'flashnoteFilename',t('settings.captureFilenameHelp',{date:'{date}'}),()=>current().flashnoteFilename,
    value=>validFlashnoteFilename(value)?{flashnoteFilename:value}:undefined,t('settings.captureFilenameInvalid',{date:'{date}'}));
  validatedText(panel,host,'flashnoteHeadings',t('settings.captureHeadingHelp'),()=>current().flashnoteHeadings[0],
    value=>validDiaryHeading(value)&&!headingSubjectEquals(value,current().todoHeading.replace(/^#+\s*/, ''))
      ? {flashnoteHeadings:[value,...current().flashnoteHeadings.filter(h=>h!==value)]}:undefined,t('settings.captureHeadingInvalid'));
  panel.row('flashnoteTimeStyle').addDropdown(field=>field.addOptions(choiceLabels('flashnoteTimeStyle'))
    .setValue(current().flashnoteTimeStyle).onChange(value=>save({flashnoteTimeStyle:value as Settings['flashnoteTimeStyle']})));
  const preview=panel.row('capturePreview').setClass('sws-pref-preview')
    .addButton(button=>button.setButtonText(t('settings.configureJournal')).onClick(()=>panel.jump('diaryLocation')));
  const refresh=()=>{
    if(!panel.expanded('settings.journalCapture'))return;
    const date=new Date();
    const path=journalPath(host,date);
    const text=path?[path,current().flashnoteHeadings[0],flashnoteEntry(current(),t('settings.captureExampleNote'),date)].join('\n')
      :t('settings.journalNotSet');
    if(preview.descEl.textContent!==text) preview.setDesc(text);
  };
  panel.onRefresh(refresh);
  panel.onExpand('settings.journalCapture',refresh);
  panel.row('flashnoteDisplayName').addText(field => {
    field.setValue(current().flashnoteDisplayName).setPlaceholder(t('settings.quickCapture'));
    field.inputEl.maxLength = 32;
    field.inputEl.addEventListener('change', () => {
      const name = field.getValue().trim() || DEFAULT_SETTINGS.flashnoteDisplayName;
      field.setValue(name);
      void save({ flashnoteDisplayName: name });
    });
  });
  const identity=panel.row('quickCaptureIdentityMode')
    .addButton(button=>button.setButtonText(t('settings.chooseVaultImage')).onClick(()=>{
      new VaultImagePicker(app,file=>{
        void save({quickCaptureIdentityMode:'custom',quickCaptureIdentityImagePath:file.path});
      },file=>/\.(png|jpe?g|gif|ico)$/i.test(file.path)).open();
    }))
    .addButton(button=>button.setButtonText(t('settings.useDefaultIcon')).onClick(()=>panel.reset(identity.settingEl,'quickCaptureIdentityMode')));
  panel.onRefresh(()=>{
    const path = current().quickCaptureIdentityMode === 'custom' && current().quickCaptureIdentityImagePath;
    const text = !path ? t('settings.captureDefaultIconHelp') :
      app.vault.getAbstractFileByPath(path) ? path : t('notes.missing') + ' · ' + path;
    if(identity.descEl.textContent!==text)identity.setDesc(text);
  });
}

function appearance(panel: PreferencePanel,host: PreferenceHost) {
  const {current,save,app}=host;
  panel.row('homepageFontSize').addSlider(field=>{
    field.setLimits(11,24,1).setValue(current().homepageFontSize);
    showSliderValue(field,' px');
    field.sliderEl.addEventListener('change',()=>{void save({homepageFontSize:Number(field.sliderEl.value)});});
  });
  panel.row('interfaceDensity').addDropdown(field=>field.addOptions(choiceLabels('interfaceDensity')).setValue(current().interfaceDensity)
    .onChange(value=>save({interfaceDensity:value as Settings['interfaceDensity']})));
  panel.row('showScrollbars').addToggle(field=>field.setValue(current().showScrollbars)
    .onChange(value=>save({showScrollbars:value})));
  const fonts=panel.fold('settings.fonts','prefs.interface');
  fonts.createDiv({ cls: 'setting-item-description', text: t('settings.fontStackHelp') });
  for (const [key, labelKey] of WORKSPACE_FONT_FIELDS) {
    const label = t(labelKey);
    panel.row(key).addText(field => {
      field.setValue(key === 'workspaceUiFontFamily' ? workspaceUiFont(current()) : current()[key]);
      field.setPlaceholder(t('settings.installedFont'));
      field.inputEl.setAttribute('aria-label', label);
      field.inputEl.maxLength = 200;
      field.inputEl.addEventListener('change', () => { void save({ [key]: field.getValue() }); });
    });
  }
  panel.row('headerKicker').addText(field => {
    field.inputEl.maxLength = 80;
    field.setValue(current().headerKicker).setPlaceholder(t('settings.workspaceGroup'));
    field.inputEl.addEventListener('change',()=>{void save({headerKicker:field.getValue()});});
  });
  const titleText = [current().titlePrimary, current().titleSecondary].map(part => part.trim()).filter(Boolean).join(' ');
  panel.row('titlePrimary').addText(field => {
    field.inputEl.maxLength = 161;
    field.setValue(titleText).setPlaceholder('Smart WorkSpace');
    field.inputEl.addEventListener('change',()=>{void save({titlePrimary:field.getValue(),titleSecondary:''});});
  });
  const illustration=panel.row('brandingMode');
  illustration.addDropdown(field=>field.addOptions(choiceLabels('brandingMode'))
    .setValue(current().brandingMode).onChange(value=>save({brandingMode:value as Settings['brandingMode']})));
  illustration.addButton(button=>{
    button.setButtonText(t('settings.chooseImage')).onClick(()=>{
      new VaultImagePicker(app,file=>{
        void save({brandingMode:'custom',brandingImagePath:file.path});
      }).open();
    });
    panel.onRefresh(()=>{
      const custom=current().brandingMode==='custom';
      button.buttonEl.hidden=!custom;
      const path=custom?current().brandingImagePath||t('settings.noVaultImage'):'';
      if(illustration.descEl.textContent!==path) illustration.setDesc(path);
    });
  });
  const colors=panel.fold('settings.workspaceColors','prefs.interface');
  const comparisons = colors.createDiv('sws-palette-comparison');
  const sample = (label: string, settings: Settings) => {
    const pane = comparisons.createDiv('sws-palette-sample');
    pane.createEl('strong', { text: label });
    const frame = pane.createDiv('sws-palette-frame');
    setIcon(frame.createSpan('sws-palette-rail'), 'calendar-days');
    const card = frame.createDiv('sws-palette-card');
    card.createEl('b', { text: t('focus.todayTasks') });
    const task = card.createDiv();
    setIcon(task.createSpan(), 'circle-check');
    task.createSpan({text: t('settings.sampleTask')});
    task.createEl('small', { text: '0', attr: { title: t('settings.recordedZero') } });
    const paint = (values: Settings) => {
      const props = {canvas: values.lightSurfaceColors.canvas, card: values.lightSurfaceColors.surface,
        secondary: values.lightSurfaceColors.secondary, accent: values.accentColor || 'var(--interactive-accent)',
        rail: values.railFillColor || 'var(--background-secondary)', zero: values.recordZeroColor};
      for (const [name, color] of Object.entries(props)) frame.style.setProperty('--preview-' + name, color);
    };
    paint(settings);
    return paint;
  };
  sample(t('settings.defaultColors'), DEFAULT_SETTINGS);
  const repaint=sample(t('settings.currentColors'),current());
  panel.onExpand('settings.workspaceColors',()=>repaint(current()));
  panel.onRefresh(()=>{if(panel.expanded('settings.workspaceColors'))repaint(current());});
  const rail=panel.row('railFillColor');
  rail.addColorPicker(field=>field.setValue(current().railFillColor||'#e7e9e8').onChange(value=>save({railFillColor:value})))
    .addButton(button=>button.setButtonText(t('settings.followTheme')).onClick(()=>{
      const input=rail.controlEl.querySelector<HTMLInputElement>('input[type="color"]');
      if(input)input.value='#e7e9e8';
      void save({railFillColor:''});
    }));
  const zero=panel.row('recordZeroColor').setDesc(t('settings.zeroColorHelp'));
  zero.addColorPicker(field=>field.setValue(current().recordZeroColor||DEFAULT_SETTINGS.recordZeroColor).onChange(value=>save({recordZeroColor:value})))
    .addButton(button=>button.setButtonText(t('prefs.reset')).onClick(()=>panel.reset(zero.settingEl,'recordZeroColor')));
  for(const key of ['canvas','surface','secondary'] as const){
    const id='lightSurfaceColors.'+key;
    const row=panel.row(id);
    row.addColorPicker(field=>field.setValue(current().lightSurfaceColors[key]).onChange(value=>save({lightSurfaceColors:{[key]:value}})))
      .addButton(button=>button.setButtonText(t('prefs.reset')).onClick(()=>panel.reset(row.settingEl,id)));
  }
  panel.row('openWhenEmpty').addToggle(field=>field.setValue(current().openWhenEmpty).onChange(value=>save({openWhenEmpty:value})));
  for (const key of ['startupOpenMode','manualOpenMode'] as const){
    const row=panel.row(key);
    row.addDropdown(field=>field.addOptions(choiceLabels(key)).setValue(current()[key]).onChange(value=>save({[key]:value})));
    panel.onRefresh(()=>{
      const hint=current()[key]==='replace-all'?t('prefs.replaceWarn'):'';
      if(row.descEl.textContent!==hint) row.setDesc(hint);
    });
  }
  const orderSetting=panel.row('workspacePageOrder').setDesc(t('settings.reorderPages'));
  orderSetting.settingEl.addClass('sws-stacked-setting');
  mountPageOrder(orderSetting.controlEl, () => current().workspacePageOrder, ids => save({ workspacePageOrder: ids }));
  panel.row('progressAnimationEnabled').addToggle(field => field.setValue(current().progressAnimationEnabled)
    .onChange(value => save({ progressAnimationEnabled: value, feedbackAnimation: value && current().feedbackAnimation === 'off' ? 'moderate' : current().feedbackAnimation })));

  panel.row('progressAnimationDuration').addSlider(field => {
    field.setLimits(0, 1500, 10).setValue(current().progressAnimationDuration);
    showSliderValue(field, ' ms');
    field.sliderEl.addEventListener('change',()=>{void save({progressAnimationDuration:Number(field.sliderEl.value)});});
  });
  mountChartPreferences(panel,host);
}
