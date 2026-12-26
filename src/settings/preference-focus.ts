import { Notice, setIcon } from 'obsidian';
import { t } from '../i18n/messages';
import { mountSmartFocusSettings } from './smart-focus-settings';
import { orbValueText, type PreferencePanel } from './preference-surface';
import { mountShortcut, showSliderValue, type PreferenceHost } from './preference-shared';
import {
  FOCUS_ORB_DEFAULT_SIZE, FOCUS_ORB_MAX_SIZE, FOCUS_ORB_MIN_SIZE,
  normalizeFocusOrbAppearance, normalizeFocusOrbSize, type FocusOrbAppearance,
} from '../focus/orb-appearance';
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_NUMERIC_FONT, FOCUS_BODY_FONT_PRESETS, FOCUS_NUMERIC_FONT_PRESETS, normalizeFocusFontFamily, focusFontPresetLabel, type FocusSingleFontPreset } from '../focus/display';
import { importTimerImage } from '../focus/timer-icon';
import { renderFocusOrbPreview } from './focus-orb-preview';
import { FOCUS_TIMER_DIMENSIONS, normalizeFocusTimerDimension } from '../focus/timer-window-size';

export function mountFocusPreferences(panel: PreferencePanel, host: PreferenceHost) {
  const smartFocusEnabled = panel.row('smartFocusEnabled').setDesc(t('prefs.smartHint'));
  const focusJournalMode = panel.row('focusJournalRule.when');
  panel.fold('prefs.journal','prefs.generalFocus');
  mountShortcut(panel,host,true);
  mountTimerAppearance(panel,host);
  const smartFocusGraceMs = panel.row('smartFocusGraceMs').setDesc(t('settings.gracePeriodHelp'));
  const smartFocusCatalog = panel.row('smartFocusCatalog');
  smartFocusCatalog.infoEl.hidden = true;
  const smartFocusBrowserKey = panel.row('smartFocusBrowserKey').setDesc(t('prefs.browserHelp'));
  if (host.focus) {
    mountSmartFocusSettings({ smartFocusEnabled, focusJournalMode, smartFocusGraceMs, smartFocusCatalog, smartFocusBrowserKey },
      host.current,host.focus,()=>panel.refreshState(),{panel,host});
  } else {
    smartFocusEnabled.setDesc(t('prefs.notAvailable'));
    focusJournalMode.setDesc(t('prefs.notAvailable'));
  }
}

function mountTimerAppearance(panel:PreferencePanel, {current,save}:PreferenceHost) {
  const timer = panel.fold('prefs.timer','prefs.personal');
  const sample = timer.createDiv('sws-pref-timer');
  const icon = sample.createSpan();
  const label = sample.createSpan({text:t('prefs.journalSample')});
  const clock = sample.createEl('strong',{text:'24:17'});
  let lastImage: string | undefined;
  const preview = () => {
    if (panel.expanded('prefs.timer')) {
      const settings = current();
      if (lastImage !== settings.focusIconImage || !icon.childElementCount) {
        lastImage = settings.focusIconImage;
        icon.empty();
        if (lastImage) icon.createEl('img',{attr:{src:lastImage,alt:''}});
        else setIcon(icon,'timer');
      }
      label.style.fontFamily = settings.focusFontCjk;
      clock.style.fontFamily = settings.focusFontNumeric;
    }
    if (panel.expanded('prefs.orb')) requestOrb();
  };
  panel.onExpand('prefs.timer',preview);
  panel.row('focusIconMode').setDesc(t('settings.timerIconHelp'))
    .addDropdown(field => field.addOptions({ project: t('settings.preferProjectIcon'), default: t('settings.alwaysDefaultIcon') })
      .setValue(current().focusIconMode ?? 'project')
      .onChange(value => save({ focusIconMode: value === 'default' ? 'default' : 'project' })));
  const imageRow = panel.row('focusIconImage').setDesc(t('settings.iconFormats'));
  const upload = imageRow.controlEl.createEl('input', { type: 'file' });
  upload.hidden = true;
  upload.accept = 'image/png,image/jpeg,image/webp';
  upload.onchange = async () => {
    const file = upload.files?.[0]; upload.value = '';
    if (!file) return;
    try {
      const image = await importTimerImage(file);
      if (await save({ focusIconImage: image })) preview();
    } catch (error) { new Notice(error instanceof Error ? error.message : t('settings.iconReadFailed')); }
  };
  imageRow.addButton(button => button.setButtonText(t('settings.uploadImage')).onClick(() => upload.click()));

  imageRow.addButton(button => {
    button.setButtonText(t('prefs.reset')).onClick(()=>panel.reset(imageRow.settingEl,'focusIconImage'));
    panel.onRefresh(()=>{button.buttonEl.hidden=!current().focusIconImage;});
  });
  const addFocusFontSetting = (
    key: 'focusFontCjk' | 'focusFontNumeric', label: string, description: string,
    presets: readonly FocusSingleFontPreset[], fallback: string,
  ): void => {
    let family = normalizeFocusFontFamily(current()[key], fallback);
    const setting = panel.row(key).setDesc(description);
    setting.settingEl.addClass('sws-focus-font-setting');
    let customInput: HTMLInputElement | undefined;
    setting.addDropdown(field => {
      const options: Record<string, string> = {};
      for (const preset of presets) options[preset.id] = focusFontPresetLabel(preset);
      options.custom = t('settings.custom');
      field.addOptions(options).setValue(presets.find(preset => preset.family === family)?.id ?? 'custom');
      field.selectEl.setAttribute('aria-label', t('settings.fontPresetLabel', { label }));
      field.onChange(value => {
        if (customInput) customInput.hidden = value !== 'custom';
        if (value === 'custom') { customInput?.focus(); return; }
        const preset = presets.find(item => item.id === value);
        if (!preset) return;
        family = preset.family;
        if (customInput) customInput.value = family;
        void save({ [key]: family }).then(saved => { if (saved) preview(); });
      });
    });
    setting.addText(field => {
      field.setValue(family).setPlaceholder(t('settings.fontStack'));
      field.inputEl.maxLength = 180;
      field.inputEl.setAttribute('aria-label', t('settings.customFontLabel', { label }));
      customInput = field.inputEl;
      customInput.hidden = setting.controlEl.querySelector('select')?.value !== 'custom';
      field.inputEl.addEventListener('change', () => {
        family = normalizeFocusFontFamily(field.getValue(), fallback);
        field.setValue(family);
        const select = setting.controlEl.querySelector('select');
        if (select) select.value = 'custom';
        void save({ [key]: family }).then(saved => { if (saved) preview(); });
      });
    });
  };
  addFocusFontSetting('focusFontCjk', t('settings.bodyFont'),
    t("settings.focusTextFontHelp"),
    FOCUS_BODY_FONT_PRESETS, DEFAULT_FOCUS_CJK_FONT);
  addFocusFontSetting('focusFontNumeric', t('settings.numberFont'),
    t("settings.focusNumberFontHelp"),
    FOCUS_NUMERIC_FONT_PRESETS, DEFAULT_FOCUS_NUMERIC_FONT);
  for (const [key, label] of [
    ['focusCompactWidth', t('settings.timerWidth')],
    ['focusSidebarHeight', t('settings.timerHeight')],
  ] as const) {
    const { min, max, initial } = FOCUS_TIMER_DIMENSIONS[key];
    panel.row(key,label).setDesc(t("settings.fontSizeRange", { min, max, initial }))
      .addSlider(field => {
        field.setLimits(min, max, 1).setValue(normalizeFocusTimerDimension(key, current()[key]));
        showSliderValue(field, ' px');
        field.sliderEl.addEventListener('change', () => { void save({ [key]: Number(field.sliderEl.value) }); });
      });
  }

  const focusPane=panel.fold('prefs.orb','prefs.personal');
  let orbSize = normalizeFocusOrbSize(current().focusOrbSize);
  let followTheme = current().focusOrbFollowTheme === true;
  let orbAppearance = normalizeFocusOrbAppearance(current().focusOrbAppearance);
  const previewSection = focusPane.createDiv({ cls: 'sws-focus-orb-preview-section' });
  const previewHeader = previewSection.createDiv({ cls: 'sws-focus-orb-preview-heading' });
  previewHeader.createEl('strong', { text: t('settings.ringPreview') });
  previewHeader.createSpan({ text: t('settings.ringPreviewDemo') });
  const previewStages = previewSection.createDiv({ cls: 'sws-focus-orb-preview-stages' });
  const makeStage = (dark: boolean): HTMLElement => {
    const shell = previewStages.createDiv({
      cls: 'sws-focus-orb-preview-stage ' + (dark ? 'is-dark' : 'is-light'),
    });
    shell.createSpan({ cls: 'sws-focus-orb-preview-stage-caption', text: dark ? t('settings.darkBackground') : t('settings.lightBackground') });
    return shell.createDiv({ cls: 'sws-focus-orb-preview-svg' });
  };
  const darkStage = makeStage(true), lightStage = makeStage(false);

  let frame=0;
  const win=panel.root.ownerDocument.defaultView!;
  // Coalesce slider updates. Only these preview SVGs change during a drag.
  const requestOrb=()=>{
    if(frame) return;
    frame=win.requestAnimationFrame(()=>{
      frame=0;
      if(!panel.expanded('prefs.orb') || panel.root.hidden) return;
      const model = { size: orbSize, followTheme, appearance: orbAppearance, numericFont: current().focusFontNumeric,
        clock: '24:17', iconImage: current().focusIconImage, remainingPercent: 47 };
      renderFocusOrbPreview(darkStage, model, true);
      renderFocusOrbPreview(lightStage, model, false);
    });
  };
  panel.onExpand('prefs.orb',requestOrb);
  panel.onDispose(()=>{if(frame)win.cancelAnimationFrame(frame);});
  const sizeSetting = panel.row('focusOrbSize')
    .setDesc(t('settings.ringSizeHelp', { min: FOCUS_ORB_MIN_SIZE, max: FOCUS_ORB_MAX_SIZE, initial: FOCUS_ORB_DEFAULT_SIZE }));
  sizeSetting.addSlider(field => {
    field.setLimits(FOCUS_ORB_MIN_SIZE, FOCUS_ORB_MAX_SIZE, 1).setValue(orbSize);
    const output = sizeSetting.controlEl.createSpan({ cls: 'sws-focus-orb-preview-value', text: orbSize + ' px' });
    field.sliderEl.addEventListener('input', () => {
      orbSize = normalizeFocusOrbSize(Number(field.sliderEl.value));
      output.setText(orbSize + ' px');
      requestOrb();
    });
    field.sliderEl.addEventListener('change', () => { void save({ focusOrbSize: orbSize }); });
  });
  panel.row('focusOrbFollowTheme')
    .setDesc(t('settings.themeColorHelp'))
    .addToggle(field => field.setValue(followTheme).onChange(value => {
      followTheme = value; requestOrb(); void save({ focusOrbFollowTheme: value });
    }));
  const advanced = focusPane.createEl('details', { cls: 'sws-focus-orb-advanced' });
  advanced.createEl('summary', { text: t('settings.advancedAppearance') });
  advanced.createDiv({ cls: 'sws-focus-orb-advanced-description',
    text: t('settings.advancedAppearanceHelp') });
  const setAppearance = <K extends keyof FocusOrbAppearance>(key: K, value: FocusOrbAppearance[K]) => {
    orbAppearance = normalizeFocusOrbAppearance({ ...orbAppearance, [key]: value });
    requestOrb();
  };
  const saveAppearance = <K extends keyof FocusOrbAppearance>(key: K) => {
    void save({ focusOrbAppearance: { [key]: orbAppearance[key] } });
  };
  panel.row('focusOrbAppearance.outerVisible',undefined,advanced).setDesc(t('settings.outerTrackHelp'))
    .addToggle(field => field.setValue(orbAppearance.outerVisible).onChange(value => {
      setAppearance('outerVisible', value); saveAppearance('outerVisible');
    }));
  const numericField = (key: keyof Pick<FocusOrbAppearance,
    'innerRadius' | 'innerStroke' | 'outerRadius' | 'outerStroke' |
    'angularGapDegrees' | 'unfilledTrackOpacity' | 'clockRequestedSize' |
    'clockWeight' | 'clockVisualCenterY' | 'iconSize' | 'iconTop' | 'bubbleTailSize'>,
    title: string, min: number, max: number, step: number): void => {
    const setting = panel.row('focusOrbAppearance.'+key,title,advanced);
    setting.addSlider(field => {
      field.setLimits(min, max, step).setValue(orbAppearance[key]);
      const output = setting.controlEl.createSpan({
        cls: 'sws-focus-orb-preview-value', text: orbValueText(key, orbAppearance[key]),
      });
      field.sliderEl.addEventListener('input', () => {
        const value = Number(field.sliderEl.value);
        setAppearance(key, value);
        output.setText(orbValueText(key, orbAppearance[key]));
      });
      field.sliderEl.addEventListener('change', () => saveAppearance(key));
    });
  };
  numericField('innerRadius', t('settings.innerRadius'), 21, 26.2, .1);
  numericField('innerStroke', t('settings.innerStroke'), 1.5, 5.6, .1);
  numericField('angularGapDegrees', t('settings.angularGap'), 0, 54, 1);
  numericField('unfilledTrackOpacity', t('settings.trackOpacity'), 0, 100, 5);
  numericField('outerRadius', t('settings.outerRadius'), 26.8, 28.8, .1);
  numericField('outerStroke', t('settings.outerStroke'), .4, 2.8, .1);
  numericField('clockRequestedSize', t('settings.clockSize'), 12, 18, .5);
  numericField('clockWeight', t('settings.clockWeight'), 500, 800, 50);
  numericField('clockVisualCenterY', t('settings.clockY'), 30, 42, .5);
  numericField('iconSize', t('settings.iconSize'), 8, 16, .1);
  numericField('iconTop', t('settings.iconY'), 10, 22, .5);
  numericField('bubbleTailSize', t('settings.bubbleTail'), 6, 18, 1);
  for (const [key, title] of [
    ['progressColor', t('settings.progressColor')],
    ['trackColor', t('settings.trackColor')],
    ['outerColor', t('settings.outerColor')],
    ['faceColor', t('settings.faceColor')],
  ] as const) {
    const setting = panel.row('focusOrbAppearance.'+key,title,advanced);
    setting.addColorPicker(field => {
      field.setValue(orbAppearance[key]);
      field.onChange(value => {
        setAppearance(key, value);
        saveAppearance(key);
      });
    });
  }

  const reset=advanced.createDiv('sws-pref-end');
  reset.createEl('button',{text:t('settings.resetAppearance'),attr:{type:'button',title:t('settings.resetAppearanceHelp')}})
    .onclick=()=>panel.reset(reset,'focusOrbAppearance');
}
