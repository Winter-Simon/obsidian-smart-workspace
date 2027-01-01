import { Notice, ToggleComponent, type App } from 'obsidian';
import { createDetachedEl } from '../ui/create-detached-el';
import type { InteractionTraceEvent } from '../data/interaction-trace';
import { t } from '../i18n/messages';
import type { SmartHomepageSettings as Settings } from './model';
import type { ActiveWorkspaceSettingsPatch, ActiveWorkspaceFlashnoteShortcutHost } from './active-workspace-tab';
import type { SmartFocusSettingsHost } from './smart-focus-settings';
import type { PreferencePanel } from './preference-surface';
import { mountShortcutRecorder } from './navigation-controls';

export interface PreferenceHost {
  sync?: { description(): string; name(): string; open(): void };
  readProjects?: () => Promise<import('../data/projects').ProjectItem[]>;
  app: App;
  current: () => Settings;
  save: (patch: ActiveWorkspaceSettingsPatch, source?: 'inline' | 'dialog') => Promise<boolean>;
  normalize: (value: unknown) => Partial<Settings>;
  focus?: SmartFocusSettingsHost;
  shortcuts?: ActiveWorkspaceFlashnoteShortcutHost;
  readActivity?: () => Promise<InteractionTraceEvent[]>;
  hasDiaryBinding?: () => boolean;
  resolveDiaryPath?: (at: Date) => string;
}

export function journalPath(host: PreferenceHost, date: Date) {
  if (!host.hasDiaryBinding?.()) return;
  try { return host.resolveDiaryPath?.(date); }
  catch { return; }
}

export const showSliderValue = (field: { sliderEl: HTMLInputElement }, unit: string) => {
  const value = createDetachedEl(field.sliderEl.ownerDocument, 'output');
  value.className = 'sws-active-settings-slider-value';
  value.setAttribute('aria-live', 'off');
  const update = () => { value.textContent = field.sliderEl.value + unit; };
  field.sliderEl.insertAdjacentElement('afterend', value);
  field.sliderEl.addEventListener('input', update);
  update();
};

export function mountShortcut(panel: PreferencePanel, host: PreferenceHost, focus: boolean) {
  const port = host.shortcuts;
  const row = panel.row(focus ? 'globalFocusShortcut' : 'globalFlashnoteShortcut',t('prefs.flashShortcut'));
  const status = () => focus ? port?.focusShortcutStatus?.() : port?.globalFlashnoteShortcutStatus();
  const enabled = () => focus ? host.current().globalFocusShortcutEnabled : host.current().globalFlashnoteShortcutEnabled;
  const supported = !!status()?.supported;
  const sync = () => {
    const state = status();
    const hint = !state?.supported ? t(focus ? 'focus.shortcutUnsupported' : 'flashnote.shortcutUnsupported')
      : enabled() && !state.registered ? t(focus ? 'focus.shortcutConflict' : 'flashnote.shortcutConflict')
      : !state.accelerator ? t('settings.shortcutUnregistered') : '';
    if (row.descEl.textContent !== hint) row.setDesc(hint);
    recorder.setAccelerator(state?.accelerator ?? '');
    toggle.setValue(enabled()).setDisabled(!state?.supported || !state.accelerator);
  };
  const commit = async (update: Promise<boolean> | undefined) => {
    try {
      if (await update) panel.notify(t('settings.saved'));
      else new Notice(t(focus ? 'focus.shortcutSaveError' : 'flashnote.shortcutSaveError'));
    } catch { new Notice(t(focus ? 'focus.shortcutSaveError' : 'flashnote.shortcutSaveError')); }
    sync();
    panel.refreshState();
  };
  const recorder = mountShortcutRecorder(row.controlEl, status()?.accelerator ?? '', supported,
    value => commit(focus ? port?.updateFocusShortcut?.(value) : port?.updateGlobalFlashnoteShortcut(value)),
    t(focus ? 'settings.recordFocusShortcut' : 'settings.recordCaptureShortcut'));
  const toggle = new ToggleComponent(row.controlEl);
  toggle.toggleEl.setAttribute('aria-label',t(focus ? 'settings.focusShortcut' : 'settings.enableGlobalCaptureShortcut'));
  toggle.onChange(value => commit(focus ? port?.setFocusShortcutEnabled?.(value) : port?.setGlobalFlashnoteShortcutEnabled(value)));
  sync();
}
