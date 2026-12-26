import { Notice, Setting } from 'obsidian';
import { createDetachedEl } from '../ui/create-detached-el';
import { t } from '../i18n/messages';
import { formatFocusDuration } from '../focus/duration';
import { journalRule, journalSources, type FocusJournalRule } from '../focus/journal-rule';
import { headingSubjectEquals } from '../utils/markdown';
import { validDiaryHeading } from './flashnote-rule';
import type { SmartHomepageSettings } from './model';
import type { SmartFocusSettingsHost } from './smart-focus-settings';

/** The journal format does not select sessions or authorize a write. */
export function mountJournalSettings(row: Setting, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost): void {
  const root = createDetachedEl(row.settingEl.ownerDocument, 'div');
  root.className = 'sws-journal-settings';
  row.settingEl.replaceWith(root);
  root.append(row.settingEl);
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
    root.replaceChildren(row.settingEl);
    row.controlEl.empty();
    row.setName(t('diary.writeSettings')).setDesc(t('diary.ruleHelp')).addDropdown(field => {
      field.addOptions({ ask: t('diary.ask'), never: t('diary.never'), auto: t('diary.automatic') })
        .setValue(value.when).onChange(when => save({ when: when as FocusJournalRule['when'] }));
      field.selectEl.setAttribute('aria-label', t('diary.mode'));
    });
    const body = root.createDiv('sws-journal-options');
    const auto = body.createDiv('sws-journal-automatic');
    new Setting(auto).setName(t('diary.rules')).setDesc(t('diary.autoHelp')).setHeading();
    const sources = auto.createDiv('sws-journal-choices');
    for (const kind of journalSources) {
      const label = sources.createEl('label');
      const toggle = label.createEl('input', { type: 'checkbox' });
      toggle.checked = value.sources.includes(kind);
      label.createSpan({ text: t(('diary.' + kind) as 'diary.todo' | 'diary.free' | 'diary.project' | 'diary.weekly-focus') });
      toggle.onchange = () => void save({ sources: journalSources.filter(item =>
        item === kind ? toggle.checked : value.sources.includes(item)) });
    }
    new Setting(auto).setName(t('diary.threshold')).setDesc(t('diary.thresholdHelp')).addText(field => {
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
    new Setting(auto).setName(t('diary.exclude')).addToggle(toggle => toggle
      .setValue(value.excludeInterrupted).onChange(excludeInterrupted => save({ excludeInterrupted })));
    new Setting(body).setName(t('diary.interruptions')).addDropdown(field => {
      field.selectEl.setAttribute('aria-label', t('diary.interruptions'));
      field.addOptions({ omit: t('diary.omit'), total: t('diary.total'), each: t('diary.each') })
        .setValue(value.interruptions).onChange(mode => save({ interruptions: mode as FocusJournalRule['interruptions'] }));
    });
    new Setting(body).setName(t('diary.format')).addDropdown(field => {
      field.selectEl.setAttribute('aria-label', t('diary.format'));
      field.addOptions({ simple: t('diary.simple'), segmented: t('diary.segmented'), detailed: t('settings.journalDetailed') })
        .setValue(value.format).onChange(format => save({ format: format as FocusJournalRule['format'] }));
    });
    const details = new Setting(body).setName(t('diary.details')).setClass('sws-stacked-setting');
    const options = details.controlEl.createDiv('sws-journal-choices');
    for (const key of ['includeNote', 'includeRounds', 'includePauses', 'includeBreaks'] as const) {
      const label = options.createEl('label');
      const toggle = label.createEl('input', { type: 'checkbox' });
      toggle.checked = value[key];
      label.createSpan({ text: t(('diary.' + key) as 'diary.includeNote' | 'diary.includeRounds' | 'diary.includePauses' | 'diary.includeBreaks') });
      toggle.onchange = () => void save({ [key]: toggle.checked });
    }
    let draft = value.heading;
    new Setting(body).setName(t('diary.heading')).addText(field => {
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
    const sample = new Setting(body).setName(t('diary.preview'));
    update = () => {
      auto.hidden = value.when !== 'auto';
      body.hidden = value.when === 'never';
      const line = '09:15 ' + t('diary.sample') + ' · ' + t('notes.focus') + ' ' + formatFocusDuration(101);
      sample.setDesc(draft + '\n' + line);
    };
    update();
  };
  render();
}
