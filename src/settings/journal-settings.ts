import { Notice, Setting } from 'obsidian';
import { createDetachedEl } from '../ui/create-detached-el';
import { t } from '../i18n/messages';
import { renderFocusJournalEntry } from '../focus/journal';
import { DEFAULT_FOCUS_PLAN, type FocusSession } from '../focus/types';
import { journalPath, type PreferenceHost } from './preference-shared';
import type { PreferencePanel } from './preference-surface';
import { automaticJournal, journalRule, journalSources, type FocusJournalRule } from '../focus/journal-rule';
import { headingSubjectEquals } from '../utils/markdown';
import { validDiaryHeading } from './flashnote-rule';
import type { SmartHomepageSettings } from './model';
import type { SmartFocusSettingsHost } from './smart-focus-settings';

export interface JournalSurface { panel:PreferencePanel; host:PreferenceHost; }

/** A local example for the real formatter. This never reaches the focus controller or store. */
function example(date: Date): FocusSession {
  const at=(minutes:number)=>date.getTime()+minutes*60000;
  const manual = {start:at(6),end:at(7)};
  const away = {start:at(19),end:at(21),reason:'disallowed' as const};
  return {
    schemaVersion:1, id:'preview', startedAt:at(0), endedAt:at(33), status:'completed',
    subject:t('prefs.journalSample'),source:{kind:'todo'},plan:{...DEFAULT_FOCUS_PLAN,mode:'pomodoro',focusMinutes:15,shortBreakMinutes:3},
    segments:[
      {kind:'focus',startedAt:at(0),endedAt:at(16),plannedSeconds:900,actualSeconds:900,pauses:[manual]},
      {kind:'short-break',startedAt:at(16),endedAt:at(19),plannedSeconds:180,actualSeconds:180,pauses:[]},
      {kind:'focus',startedAt:at(19),endedAt:at(33),plannedSeconds:900,actualSeconds:720,pauses:[away]},
    ],
    effectiveFocusSeconds:1620, breakSeconds:180, pausedSeconds:60, pauseCount:1,
    interruptions:[away],note:t('prefs.reflection'),journal:{startLogged:false,endLogged:false},
  };
}

/** The journal format does not select sessions or authorize a write. */
export function mountJournalSettings(row: Setting, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost,
  surface?:JournalSurface): void {
  const root = surface?.panel.fold('prefs.journal','prefs.generalFocus') ?? createDetachedEl(row.settingEl.ownerDocument, 'div');
  if (!surface) {
    root.className = 'sws-journal-settings';
    row.settingEl.replaceWith(root);
  }
  let value = journalRule(read());
  let revision = 0;
  const save = async (change: Partial<FocusJournalRule>) => {
    const own = ++revision;
    value = { ...value, ...change };
    update();
    try {
      // Older versions don't understand one-time consent. They must not infer automatic writing.
      await host.save({ focusJournalRule: structuredClone(value), focusJournalMode: 'off' });
    } catch {
      if (revision === own) {
        value = journalRule(read());
        render();
      }
      new Notice(t('settings.inputKept'));
    }
  };
  let update = () => {};
  const render = () => {
    if(surface) root.empty();
    else root.replaceChildren(row.settingEl);
    row.controlEl.empty();
    row.setName(t('diary.writeSettings')).setDesc(surface?'':t('diary.ruleHelp')).addDropdown(field => {
      field.addOptions({ ask: t('diary.ask'), never: t('diary.never'), auto: t('diary.automatic') })
        .setValue(value.when).onChange(async when => {
          await save({ when: when as FocusJournalRule['when'] });
          if (value.when==='auto') surface?.panel.expand('prefs.journal');
        });
      field.selectEl.setAttribute('aria-label', t('diary.mode'));
    });
    const body = root.createDiv('sws-journal-options');
    const fieldRow=(parent:HTMLElement,key:keyof FocusJournalRule) => {
      const setting=new Setting(parent);
      setting.settingEl.dataset.pref='focusJournalRule.'+key;
      return setting;
    };
    const auto = body.createDiv('sws-journal-automatic');
    const sourceRow=fieldRow(auto,'sources').setName(t('prefs.journalSources'));
    if(!surface)sourceRow.setDesc(t('diary.autoHelp'));
    const sources = sourceRow.settingEl.createDiv('sws-journal-choices');
    for (const kind of journalSources) {
      const label = sources.createEl('label');
      const toggle = label.createEl('input', { type: 'checkbox' });
      toggle.checked = value.sources.includes(kind);
      label.createSpan({ text: t(('diary.' + kind) as 'diary.todo' | 'diary.free' | 'diary.project' | 'diary.weekly-focus') });
      toggle.onchange = () => void save({ sources: journalSources.filter(item =>
        item === kind ? toggle.checked : value.sources.includes(item)) });
    }
    fieldRow(auto,'minSeconds').setName(t('diary.threshold')).setDesc(t('diary.thresholdHelp')).addText(field => {
      field.inputEl.type = 'number';
      field.inputEl.min = '0';
      field.inputEl.step = '1';
      field.inputEl.setAttribute('aria-label', t('diary.threshold'));
      field.setValue(String(value.minSeconds));
      field.inputEl.onchange = () => {
        const seconds = Number(field.getValue());
        if (Number.isSafeInteger(seconds) && seconds >= 0) void save({ minSeconds: seconds });
        else field.setValue(String(value.minSeconds));
      };
    });
    fieldRow(auto,'excludeInterrupted').setName(t('diary.exclude')).addToggle(toggle => toggle
      .setValue(value.excludeInterrupted).onChange(excludeInterrupted => save({ excludeInterrupted })));
    fieldRow(body,'interruptions').setName(t('diary.interruptions')).addDropdown(field => {
      field.selectEl.setAttribute('aria-label', t('diary.interruptions'));
      field.addOptions({ omit: t('prefs.noInterruptions'), total: t('diary.total'), each: t('diary.each') })
        .setValue(value.interruptions).onChange(mode => save({ interruptions: mode as FocusJournalRule['interruptions'] }));
    });
    fieldRow(body,'format').setName(t('diary.format')).addDropdown(field => {
      field.selectEl.setAttribute('aria-label', t('diary.format'));
      field.addOptions({ simple: t('diary.simple'), segmented: t('diary.segmented'), detailed: t('settings.journalDetailed') })
        .setValue(value.format).onChange(format => save({ format: format as FocusJournalRule['format'] }));
    });
    let draft = value.heading;
    fieldRow(body,'heading').setName(t('diary.heading')).addText(field => {
      field.setValue(draft);
      field.inputEl.setAttribute('aria-label', t('diary.heading'));
      field.inputEl.oninput = () => { draft = field.getValue().trim(); update(); };
      field.inputEl.onchange = () => {
        if (!validDiaryHeading(draft) || headingSubjectEquals(draft, (read().todoHeading ?? '').replace(/^#+\s*/, ''))) {
          new Notice(t('settings.captureHeadingInvalid'));
          field.setValue(draft = value.heading); update(); return;
        }
        void save({ heading: draft });
      };
    });
    const details = new Setting(body).setName(t('prefs.journalExtra')).setClass('sws-stacked-setting');
    const options = details.controlEl.createDiv('sws-journal-choices');
    for (const key of ['includeNote', 'includeRounds', 'includePauses', 'includeBreaks'] as const) {
      const label = options.createEl('label');
      label.dataset.pref='focusJournalRule.'+key;
      const toggle = label.createEl('input', { type: 'checkbox' });
      toggle.checked = value[key];
      label.createSpan({ text: t(('diary.' + key) as 'diary.includeNote' | 'diary.includeRounds' | 'diary.includePauses' | 'diary.includeBreaks') });
      toggle.onchange = () => void save({ [key]: toggle.checked });
    }
    const sample = body.createDiv({cls:'sws-pref-preview',attr:{'data-pref':'journalPreview'}});
    const head = sample.createDiv('sws-pref-preview-head');
    head.createSpan({text:t('diary.preview')});
    const path = head.createEl('button',{attr:{type:'button',title:t('settings.configureJournal')}});
    path.hidden=!surface;
    path.onclick=()=>surface?.panel.jump('diaryLocation');
    const heading = sample.createEl('strong');
    const entry = sample.createDiv('sws-pref-preview-text');
    const hint = sample.createDiv('sws-pref-description');
    update = () => {
      auto.hidden = value.when !== 'auto';
      body.hidden = value.when === 'never';
      if (surface) {
        const description=value.when==='never'?t('prefs.journalNever'):value.when==='auto'?t('diary.autoHelp'):'';
        if(row.descEl.textContent!==description)row.setDesc(description);
        if(!surface.panel.expanded('prefs.journal'))return;
      }
      if(body.hidden)return;
      const date=new Date();
      date.setHours(9,15,0,0);
      const session=example(date);
      if(surface)path.textContent=journalPath(surface.host,date)??t('settings.configureJournal');
      heading.textContent=draft;
      entry.textContent=renderFocusJournalEntry(session,undefined,value).replace(/^\*\*(.*?)\*\*/, '$1');
      hint.textContent=value.when!=='auto'||automaticJournal(session,value)?'':t(
        !value.sources.length?'prefs.autoNoSource':value.excludeInterrupted?'prefs.autoSkip':'prefs.noSample');
      hint.hidden=!hint.textContent;
    };
    update();
  };
  render();
  surface?.panel.onExpand('prefs.journal',()=>update());
  surface?.panel.onRefresh(()=>{
    if (surface.panel.expanded('prefs.journal')) {
      const path=root.querySelector('button[title]');
      if(path)path.textContent=journalPath(surface.host,new Date())??t('settings.configureJournal');
    }
  });
}
