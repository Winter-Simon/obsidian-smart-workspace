import { PluginSettingTab, type SettingDefinitionItem, Notice, getLanguage, type App, type Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, isProjectOverviewLayout, normalizeProjectPriority, normalizeProjectTone, workspaceAccent, normalizeCalendarColors, normalizeLightSurfaceColors, normalizePlannerCapacityByWeekday, plannerCapacityDays, normalizePlannerColumnWidth, type SmartHomepageSettings } from './model';
import type { ProjectItem } from '../data/projects';
import { workspaceReviewLayers } from '../data/calendar-review';
import type { InteractionTraceEvent } from '../data/interaction-trace';
import { applyWorkspaceTypography, WORKSPACE_FONT_DEFAULTS, WORKSPACE_FONT_FIELDS } from './workspace-typography';
import { isBrandingImagePath } from '../data/branding';
import { validateNotePath } from '../data/project-context-files';
import type { FlashnoteShortcutPort } from '../focus/flashnote-shortcut-bridge';
import { orderedWorkspacePages, ribbonPreferences } from '../render/primary-ribbon-navigation';
import { normalizeDiaryFolder } from './diary-folder';
import { validDiaryHeading, validFlashnoteFilename } from './flashnote-rule';
import { DEFAULT_FOCUS_ORB_APPEARANCE, normalizeFocusOrbAppearance, normalizeFocusOrbSize } from '../focus/orb-appearance';
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_NUMERIC_FONT, normalizeFocusFontFamily } from '../focus/display';
import { normalizeTimerImage } from '../focus/timer-icon';
import { normalizeFocusTimerDimension } from '../focus/timer-window-size';
import type { SmartFocusSettingsHost } from './smart-focus-settings';
import { isUiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { desktopPreferenceDefaults, preferenceValues, preferenceReset, directory, searchTerms, type PreferencePage, type Preference } from './preference-directory';
import { statisticsPatch } from './statistics-appearance';
import { PreferenceSurface } from './preference-surface';
import { buildPreferencePanel } from './preference-controls';
import { getTodoReminderPanelContext } from '../render/todo-reminder-panel';

type Settings = SmartHomepageSettings;
type NestedSetting = 'calendarColors' | 'lightSurfaceColors' | 'plannerCapacityByWeekday' | 'focusOrbAppearance';
export type ActiveWorkspaceSettingsPatch = Partial<Omit<Settings, NestedSetting>> & {
  [Key in NestedSetting]?: Partial<Settings[Key]>;
};
export interface ActiveWorkspaceFlashnoteShortcutHost {
  focusShortcutStatus?(): { supported: boolean; registered: boolean; accelerator: string } | undefined;
  setFocusShortcutEnabled?(enabled: boolean): Promise<boolean>;
  updateFocusShortcut?(accelerator: string): Promise<boolean>;
  globalFlashnoteShortcutStatus(): ReturnType<FlashnoteShortcutPort['getStatus']>;
  setGlobalFlashnoteShortcutEnabled(enabled: boolean): Promise<boolean>;
  updateGlobalFlashnoteShortcut(accelerator: string): Promise<boolean>;
  resetFlashnoteShortcut(): Promise<boolean>;
}
export function mergeActiveWorkspaceSettings(current: Partial<Settings>, patch: ActiveWorkspaceSettingsPatch): Partial<Settings> {
  const next = { ...current, ...patch };
  for (const key of ['calendarColors', 'lightSurfaceColors', 'plannerCapacityByWeekday'] as const) {
    if (patch[key]) next[key] = { ...DEFAULT_SETTINGS[key], ...current[key], ...patch[key] };
  }
  if (patch.plannerCapacityByWeekday && patch.plannerCapacityDays === undefined) {
    const existing = plannerCapacityDays(current.plannerCapacityByWeekday, current.plannerCapacityDays);
    next.plannerCapacityDays = plannerCapacityDays(next.plannerCapacityByWeekday, [...existing, ...Object.keys(patch.plannerCapacityByWeekday)]);
  }
  if (patch.focusOrbAppearance) next.focusOrbAppearance = normalizeFocusOrbAppearance({
    ...DEFAULT_FOCUS_ORB_APPEARANCE, ...current.focusOrbAppearance, ...patch.focusOrbAppearance,
  });
  return normalizeActiveWorkspaceSettings(next);
}
const enums = {
  homepageFontFamily: { sp: '默认无衬线', obsidian: '跟随 Obsidian', wenkai: '文楷' },
  interfaceDensity: { compact: 'settings.compactDensity', comfortable: 'settings.comfortableDensity' },
  feedbackAnimation: { off: '关闭', subtle: '轻微', moderate: '适中' },
} as const;
const openModes = { keep: 'settings.keepTabs', 'replace-current': 'settings.replaceCurrent', 'replace-all': 'settings.replaceAll' } as const;
const flagKeys = ['flashnoteEnabled', 'interactionTraceEnabled', 'noteIncludePaste', 'habitAllowBackfill', 'openOnStartup', 'openWhenEmpty', 'hideMainWorkspaceRail', 'workspaceFloatEnabled', 'workspaceFloatPinned', 'progressAnimationEnabled', 'plannerQueueCollapsed',
  'calendarMonthShowKeyEvents', 'calendarProjectDeadlinesEnabled', 'calendarHideOtherRecipients', 'projectGridAutoColumns', 'showScrollbars'] as const;
const colorKeys = ['accentColor', 'railFillColor', 'recordZeroColor'] as const;

export function normalizeActiveWorkspaceSettings(raw: unknown): Partial<Settings> {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result: Partial<Settings> = statisticsPatch(data);
  if (isUiLanguage(data.uiLanguage)) result.uiLanguage = data.uiLanguage;
  if (data.diaryLocation === 'obsidian' || data.diaryLocation === 'custom' || data.diaryLocation === 'root')
    result.diaryLocation = data.diaryLocation;
  const confirmation = data.diaryConfirmation as Partial<Settings['diaryConfirmation']>;
  if (confirmation && typeof confirmation.target === 'string' && /^[a-f0-9]{64}$/.test(confirmation.target))
    result.diaryConfirmation = { target: confirmation.target,
      ...(typeof confirmation.flashnote === 'string' ? { flashnote: confirmation.flashnote } : {}),
      ...(typeof confirmation.focus === 'string' ? { focus: confirmation.focus } : {}) };
  const diaryFolder = normalizeDiaryFolder(data.diaryFolder);
  if (diaryFolder !== undefined) result.diaryFolder = diaryFolder;
  if (typeof data.flashnoteFilename === 'string' && validFlashnoteFilename(data.flashnoteFilename)) result.flashnoteFilename = data.flashnoteFilename;
  if (data.flashnoteTimeStyle === 'plain' || data.flashnoteTimeStyle === 'bold' || data.flashnoteTimeStyle === 'none') result.flashnoteTimeStyle = data.flashnoteTimeStyle;
  if (Array.isArray(data.flashnoteHeadings) && data.flashnoteHeadings.length && data.flashnoteHeadings.every(h => typeof h === 'string' && validDiaryHeading(h)))
    result.flashnoteHeadings = [...new Set<string>(data.flashnoteHeadings)];
  for (const key of ['diaryTemplatePath', 'projectCoverImageFolder'] as const) {
    const path = normalizeDiaryFolder(data[key]);
    if (key === 'diaryTemplatePath' && path === '') result[key] = '';
    else if (path && (key !== 'diaryTemplatePath' || /\.md$/i.test(path))) {
      try { validateNotePath(path); result[key] = path; } catch { /* Ignore malformed stored paths. */ }
    }
  }
  const projectFolder = normalizeDiaryFolder(data.projectFolder);
  if (projectFolder) {
    try {
      validateNotePath(projectFolder);
      result.projectFolder = projectFolder;
    } catch { /* Keep the previous default for invalid stored paths. */ }
  }
  for (const key of ['startupOpenMode', 'manualOpenMode'] as const) {
    const value = data[key];
    if (typeof value === 'string' && Object.hasOwn(openModes, value)) result[key] = value as Settings[typeof key];
  }
  Object.assign(result, ribbonPreferences(data));
  if (Array.isArray(data.workspacePageOrder)) result.workspacePageOrder = orderedWorkspacePages(data.workspacePageOrder).map(page => page.id);
  for (const key of flagKeys) if (typeof data[key] === 'boolean') result[key] = data[key];
  if (typeof data.workspaceFloatEnabled !== 'boolean' && data.hideMainWorkspaceRail === false) result.workspaceFloatEnabled = true;
  for (const [key] of WORKSPACE_FONT_FIELDS) {
    const value = data[key];
    if (typeof value === 'string' && !/[;{}\r\n]/.test(value)) result[key] = value.trim().slice(0, 200);
  }
  for (const key of colorKeys) if (typeof data[key] === 'string' && /^(#[0-9a-f]{6})?$/i.test(data[key])) result[key] = data[key];
  for (const key of ['headerKicker', 'titlePrimary', 'titleSecondary'] as const) {
    const value = data[key];
    if (typeof value === 'string' && !/[{}\r\n]/.test(value)) result[key] = value.trim().slice(0, key === 'titlePrimary' ? 161 : 80);
  }
  if (typeof data.flashnoteDisplayName === 'string')
    result.flashnoteDisplayName = data.flashnoteDisplayName.trim().slice(0, 32) || DEFAULT_SETTINGS.flashnoteDisplayName;
  if (data.quickCaptureIdentityMode === 'default' || data.quickCaptureIdentityMode === 'custom' || data.quickCaptureIdentityMode === 'hidden')
    result.quickCaptureIdentityMode = data.quickCaptureIdentityMode;
  if (typeof data.quickCaptureIdentityImagePath === 'string' && isBrandingImagePath(data.quickCaptureIdentityImagePath))
    result.quickCaptureIdentityImagePath = data.quickCaptureIdentityImagePath;
  if (data.brandingMode === 'default' || data.brandingMode === 'custom' || data.brandingMode === 'hidden')
    result.brandingMode = data.brandingMode;
  if (typeof data.brandingImagePath === 'string' && isBrandingImagePath(data.brandingImagePath))
    result.brandingImagePath = data.brandingImagePath.trim().replaceAll('\\', '/');
  if (typeof data.homepageFontFamily === 'string' && Object.hasOwn(enums.homepageFontFamily, data.homepageFontFamily))
    result.homepageFontFamily = data.homepageFontFamily as Settings['homepageFontFamily'];
  if (typeof data.interfaceDensity === 'string' && Object.hasOwn(enums.interfaceDensity, data.interfaceDensity))
    result.interfaceDensity = data.interfaceDensity as Settings['interfaceDensity'];
  if (data.quantityTodoIcon === 'growth' || data.quantityTodoIcon === 'ruler' || data.quantityTodoIcon === 'gauge')
    result.quantityTodoIcon = data.quantityTodoIcon;
  if (typeof data.feedbackAnimation === 'string' && Object.hasOwn(enums.feedbackAnimation, data.feedbackAnimation))
    result.feedbackAnimation = data.feedbackAnimation as Settings['feedbackAnimation'];
  if (typeof data.projectContextFontSize === 'number' && Number.isFinite(data.projectContextFontSize))
    result.projectContextFontSize = Math.min(24, Math.max(11, Math.round(data.projectContextFontSize)));
  if (typeof data.homepageFontSize === 'number' && Number.isFinite(data.homepageFontSize))
    result.homepageFontSize = Math.min(24, Math.max(11, data.homepageFontSize));
  if (typeof data.progressAnimationDuration === 'number' && Number.isFinite(data.progressAnimationDuration))
    result.progressAnimationDuration = Math.min(1500, Math.max(0, data.progressAnimationDuration));
  if (Array.isArray(data.calendarReviewDisplayLayers))
    result.calendarReviewDisplayLayers = workspaceReviewLayers(data.calendarReviewDisplayLayers);
  if (isProjectOverviewLayout(data.projectOverviewLayout)) result.projectOverviewLayout = data.projectOverviewLayout;
  if (data.projectPriority !== undefined) result.projectPriority = normalizeProjectPriority(data.projectPriority);
  if (data.projectTone !== undefined) result.projectTone = normalizeProjectTone(data.projectTone);
  if (data.projectGridDensity === 2 || data.projectGridDensity === 3 || data.projectGridDensity === 4 ||
      data.projectGridDensity === 5 || data.projectGridDensity === 6)
    result.projectGridDensity = data.projectGridDensity;
  if (data.calendarColors) result.calendarColors = normalizeCalendarColors(data.calendarColors);
  if (data.plannerCapacityByWeekday || Array.isArray(data.plannerCapacityDays))
    result.plannerCapacityDays = plannerCapacityDays(data.plannerCapacityByWeekday, data.plannerCapacityDays);
  if (data.plannerCapacityByWeekday) result.plannerCapacityByWeekday = normalizePlannerCapacityByWeekday(data.plannerCapacityByWeekday);
  if (data.plannerColumnWidth !== undefined) result.plannerColumnWidth = normalizePlannerColumnWidth(data.plannerColumnWidth);
  if (data.focusOrbSize !== undefined) result.focusOrbSize = normalizeFocusOrbSize(data.focusOrbSize);
  if (data.focusCompactWidth !== undefined) result.focusCompactWidth = normalizeFocusTimerDimension('focusCompactWidth', data.focusCompactWidth);
  if (data.focusSidebarHeight !== undefined) result.focusSidebarHeight = normalizeFocusTimerDimension('focusSidebarHeight', data.focusSidebarHeight);
  if (typeof data.focusOrbFollowTheme === 'boolean') result.focusOrbFollowTheme = data.focusOrbFollowTheme;
  if (data.focusIconMode === 'default' || data.focusIconMode === 'project') result.focusIconMode = data.focusIconMode;
  if (data.focusIconImage !== undefined) result.focusIconImage = normalizeTimerImage(data.focusIconImage);
  if (data.focusOrbAppearance !== undefined) result.focusOrbAppearance = normalizeFocusOrbAppearance(data.focusOrbAppearance);
  if (typeof data.focusFontCjk === 'string') result.focusFontCjk = normalizeFocusFontFamily(data.focusFontCjk, DEFAULT_FOCUS_CJK_FONT);
  if (typeof data.focusFontNumeric === 'string') result.focusFontNumeric = normalizeFocusFontFamily(data.focusFontNumeric, DEFAULT_FOCUS_NUMERIC_FONT);
  if (data.lightSurfaceColors) result.lightSurfaceColors = normalizeLightSurfaceColors(data.lightSurfaceColors);
  return result;
}

const settingsPatchEntries = (value: unknown, prefix = ''): Array<[string, unknown]> => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length) return entries.flatMap(([key, child]) => settingsPatchEntries(child, prefix ? prefix + '.' + key : key));
  }
  return prefix ? [[prefix, value]] : [];
};
const applySettingsDraft = (target: Record<string, unknown>, path: string, value: unknown): void => {
  const parts = path.split('.');
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    const existing = cursor[part];
    cursor[part] = existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) } : {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = value;
};

export class ActiveWorkspaceSettingsTab extends PluginSettingTab {
  private surface?: PreferenceSurface;
  private destination?: { page: PreferencePage; id?: string };
  private readonly failedKeys = new Set<string>();
  private readonly latestRequestByKey = new Map<string, number>();
  private readonly draftValues = new Map<string, unknown>();
  private nextRequestRevision = 0;
  private pendingSaves = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private readonly read: () => Partial<Settings>;
  private readonly save: (patch: ActiveWorkspaceSettingsPatch) => Promise<void>;
  private readonly flashnoteShortcutHost?: ActiveWorkspaceFlashnoteShortcutHost;
  constructor(app: App, plugin: Plugin, read: () => Partial<Settings>,
    save: (patch: ActiveWorkspaceSettingsPatch) => Promise<void>,
    flashnoteShortcutHost?: ActiveWorkspaceFlashnoteShortcutHost, private readonly smartFocusHost?: SmartFocusSettingsHost,
    private readonly readActivity?: () => Promise<InteractionTraceEvent[]>,
    private readonly hasDiaryBinding?: () => boolean,
    private readonly resolveDiaryPath?: (at: Date) => string,
    private readonly readProjects?: () => Promise<ProjectItem[]>,
    private readonly verifySync?: () => Promise<void>) {
    super(app, plugin);
    this.read = read;
    this.save = save;
    this.flashnoteShortcutHost = flashnoteShortcutHost;
  }
  refreshProjectPreferences(): void { this.surface?.refresh(true); }
  selectCategory(page: PreferencePage, id?: string): void {
    if (this.surface && this.containerEl.isConnected) this.surface.open(page,id);
    else this.destination = {page,id};
  }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [{
      name: t('settings.workspace'),
      aliases: [...new Set(directory.flatMap(searchTerms).filter(Boolean))],
      render: setting => {
        setting.settingEl.empty();
        setting.settingEl.addClass('sws-settings-editor-row');
        const group = setting.settingEl.closest('.setting-items');
        group?.classList.add('sws-settings-editor-group');
        const scroller = setting.settingEl.closest('.vertical-tab-content');
        this.surface?.dispose();
        const destination = this.destination;
        this.destination = undefined;
        const surface = this.renderEditor(setting.settingEl.createDiv('sws-active-settings'), destination);
        this.surface = surface;
        // A separate desktop settings window can close without a tab hide.
        const win=setting.settingEl.ownerDocument.defaultView;
        const onClose=()=>{surface.dispose();if(this.surface===surface)this.surface=undefined;};
        win?.addEventListener('pagehide',onClose,{once:true});
        return () => {
          win?.removeEventListener('pagehide',onClose);
          group?.classList.remove('sws-settings-editor-group');
          scroller?.classList.remove('sws-settings-hide-scrollbars');
          surface.dispose();
          if (surface === this.surface) this.surface = undefined;
        };
      },
    }];
  }

  private renderEditor(el: HTMLElement, destination?: { page: PreferencePage; id?: string }): PreferenceSurface {
    const defaults = desktopPreferenceDefaults(getLanguage());
    const current = (): Settings => {
      const settings = { ...DEFAULT_SETTINGS, ...WORKSPACE_FONT_DEFAULTS, ...this.read() };
      for(const [key,draft] of this.draftValues) applySettingsDraft(settings,key,draft);
      return settings;
    };
    const appearance = () => {
      const settings=current();
      applyWorkspaceTypography(el,settings);
      el.closest('.vertical-tab-content')?.classList.toggle('sws-settings-hide-scrollbars', !settings.showScrollbars);
      el.style.setProperty('--sws-settings-accent',settings.accentColor || 'var(--interactive-accent)');
      if (settings.accentColor) el.style.setProperty('--sws-project-theme', workspaceAccent(settings.accentColor));
      else el.style.removeProperty('--sws-project-theme');
    };
    appearance();
    const service = getTodoReminderPanelContext()?.service;
    const values = () => preferenceValues(current(), service?.settingsSnapshot(), service?.connectionStatus().state === 'connected');
    const save = async (patch: ActiveWorkspaceSettingsPatch, source: 'inline' | 'dialog' = 'inline'): Promise<boolean> => {
      const entries = settingsPatchEntries(patch);
      const keys = entries.map(([key]) => key);
      const revision = ++this.nextRequestRevision;
      for (const [key, value] of entries) {
        // Dialogs own drafts and retry feedback until a successful commit.
        if (source === 'inline') {
          this.latestRequestByKey.set(key, revision);
          this.draftValues.set(key, value);
        }
      }
      this.pendingSaves++;
      this.surface?.refresh();
      try {
        // Persist every issued patch in order. Without this queue, two successful
        // writes to one setting can finish in reverse order and leave the older value.
        const operation = this.saveQueue.then(() => this.save(patch));
        this.saveQueue = operation.catch(() => {});
        await operation;
        if(keys.some(k=>k.endsWith('FontFamily')||k==='homepageFontSize'||k==='accentColor'||k==='projectContextFontSize'||k==='showScrollbars'))appearance();
        for (const key of keys) {
          if (this.latestRequestByKey.get(key) === revision) {
            this.failedKeys.delete(key);
            this.draftValues.delete(key);
          }
        }
        return true;
      } catch {
        if (source === 'dialog') return false;
        let isLatestFailure = false;
        for (const key of keys) {
          if (this.latestRequestByKey.get(key) !== revision) continue;
          this.failedKeys.add(key);
          isLatestFailure = true;
        }
        if (isLatestFailure) new Notice(t('settings.inputKept'));
        return false;
      } finally {
        this.pendingSaves--;
        this.surface?.refresh();
        if (source === 'inline' && !this.pendingSaves) this.surface?.notify(t(this.failedKeys.size ? 'settings.saveFailed' : 'settings.saved'), this.failedKeys.size ? 0 : 1150);
      }
    };
    const smart = this.smartFocusHost;
    const focus = smart && { ...smart, save: async (...args: Parameters<SmartFocusSettingsHost['save']>) => {
      await smart.save(...args);
      this.surface?.refresh();
      this.surface?.notify(t('settings.saved'),1150);
    } };
    const shortcuts = this.flashnoteShortcutHost;
    const reset = async (items: Preference[]) => {
      await this.saveQueue;
      const plan = preferenceReset(items,defaults,current());
      if (Object.keys(plan.workspace).length && !await save(plan.workspace)) return false;
      if (Object.keys(plan.focus).length) {
        if (!focus) return false;
        await focus.save(plan.focus);
      }
      if (Object.keys(plan.mail).length) {
        if (!service) return false;
        await service.updateSettings(plan.mail);
      }
      for (const key of plan.shortcuts) {
        if (!shortcuts) return false;
        if (key === 'globalFocusShortcut') {
          if (!await shortcuts.setFocusShortcutEnabled?.(false) ||
              !await shortcuts.updateFocusShortcut?.(defaults.globalFocusShortcut)) return false;
        } else if (!await shortcuts.resetFlashnoteShortcut()) return false;
      }
      return true;
    };
    const surface = new PreferenceSurface(el,{
      defaults:preferenceValues(defaults), values, reset,
      build: panel => buildPreferencePanel(panel, {
        app:this.app, current, normalize:normalizeActiveWorkspaceSettings, save, focus, shortcuts, readActivity:this.readActivity,
        hasDiaryBinding:this.hasDiaryBinding, resolveDiaryPath:this.resolveDiaryPath, readProjects:this.readProjects,
        verifySync: this.verifySync && (async () => {
          await this.saveQueue;
          if (this.failedKeys.size || this.pendingSaves) {
            this.surface?.notify(t('settings.inputKept'), 0);
            return;
          }
          // Desktop settings can live in their own native window. Return to
          // the vault before opening verification or its recovery dialog.
          const settings = (this.app as App & { setting?: { close?(): void } }).setting;
          settings?.close?.();
          await this.verifySync!();
        }),
      }),
    },destination?.page,destination?.id);
    if(this.failedKeys.size)surface.notify(t('settings.saveFailed'),0);
    return surface;
  }
  hide(): void {
    this.surface?.dispose();
    this.surface=undefined;
    super.hide();
  }
}
