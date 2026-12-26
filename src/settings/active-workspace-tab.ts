import { createDetachedEl } from "../ui/create-detached-el";
import { handleAsyncAction } from "../ui/async-action";
import { PluginSettingTab, type SettingDefinitionItem, Setting, Notice, setIcon, type App, type Plugin } from 'obsidian';
import { DEFAULT_CALENDAR_COLORS, DEFAULT_SETTINGS, PLANNER_COLUMN_WIDTHS, normalizeCalendarColors, normalizeLightSurfaceColors, normalizePlannerCapacityByWeekday, plannerCapacityDays, normalizePlannerColumnWidth, type PlannerWeekdayKey, type SmartHomepageSettings, type CalendarColorKey, type LightSurfaceColorKey } from './model';
import { workspaceReviewLayers } from '../data/calendar-review';
import { mountTodoReminderSettings } from '../render/todo-reminder-panel';
import type { InteractionTraceEvent } from '../data/interaction-trace';
import { applyWorkspaceTypography, workspaceUiFont, WORKSPACE_FONT_DEFAULTS, WORKSPACE_FONT_FIELDS } from './workspace-typography';
import { isBrandingImagePath } from '../data/branding';
import { validateNotePath } from '../data/project-context-files';
import { mountPageOrder, mountShortcutRecorder } from './navigation-controls';
import { VaultImagePicker } from './vault-image-picker';
import type { FlashnoteShortcutPort } from '../focus/flashnote-shortcut-bridge';
import { orderedWorkspacePages, ribbonPreferences } from '../render/primary-ribbon-navigation';
import { headingSubjectEquals } from '../utils/markdown';
import { normalizeDiaryFolder } from './diary-folder';
import { flashnoteEntry, flashnotePath, validDiaryHeading, validFlashnoteFilename } from './flashnote-rule';
import { readObsidianDiaryFolder } from './obsidian-diary-folder';
import { DEFAULT_FOCUS_ORB_APPEARANCE, normalizeFocusOrbAppearance, normalizeFocusOrbSize, type FocusOrbAppearance } from '../focus/orb-appearance';
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_NUMERIC_FONT, FOCUS_BODY_FONT_PRESETS, FOCUS_NUMERIC_FONT_PRESETS, normalizeFocusFontFamily, focusFontPresetLabel, type FocusSingleFontPreset } from '../focus/display';
import { importTimerImage, normalizeTimerImage } from '../focus/timer-icon';
import { renderFocusOrbPreview } from './focus-orb-preview';
import { FOCUS_TIMER_DIMENSIONS, normalizeFocusTimerDimension } from '../focus/timer-window-size';
import { mountStandaloneSmartFocusSettings, type SmartFocusSettingsHost } from './smart-focus-settings';
import { isUiLanguage, UI_LANGUAGES, uiLanguage } from '../i18n/language';
import { t, type MessageKey } from '../i18n/messages';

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
const flagKeys = ['flashnoteEnabled', 'interactionTraceEnabled', 'habitAllowBackfill', 'openOnStartup', 'openWhenEmpty', 'hideMainWorkspaceRail', 'workspaceFloatEnabled', 'workspaceFloatPinned', 'progressAnimationEnabled', 'plannerQueueCollapsed',
  'calendarMonthShowKeyEvents', 'calendarProjectDeadlinesEnabled', 'calendarHideOtherRecipients', 'projectGridAutoColumns'] as const;
const weekdays = {
  mon: 'planner.monday', tue: 'planner.tuesday', wed: 'planner.wednesday',
  thu: 'planner.thursday', fri: 'planner.friday', sat: 'planner.saturday', sun: 'planner.sunday',
} as const satisfies Record<PlannerWeekdayKey, MessageKey>;
const colorKeys = ['accentColor', 'railFillColor', 'recordZeroColor'] as const;
const calendarLabels = {
  keyEvent: 'calendar.keyEvents', normal: 'settings.calendarNormalTask', important: 'settings.calendarImportantTask',
  projectDeadline: 'calendar.projectDeadline', routine: 'settings.calendarRecurringTask', reviewProject: 'calendar.completedProjectTasks',
  reviewCompleted: 'calendar.completedRegular', reviewUnfinished: 'calendar.openTasks',
} as const satisfies Record<CalendarColorKey, MessageKey>;
const surfaceLabels: Record<LightSurfaceColorKey, MessageKey> = { canvas: 'settings.canvasColor', surface: 'settings.cardColor', secondary: 'settings.secondaryColor' };

export function normalizeActiveWorkspaceSettings(raw: unknown): Partial<Settings> {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result: Partial<Settings> = {};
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

type ActiveSettingsCategory = 'flashnote' | 'navigation' | 'general' | 'appearance' | 'focus' | 'planner' | 'projects' | 'calendar' | 'habits' | 'mail' | 'data';
const settingsGroups: { label: MessageKey; pages: ActiveSettingsCategory[] }[] = [
  { label: 'settings.workspaceGroup', pages: ['general', 'navigation', 'appearance'] },
  { label: 'settings.tasksGroup', pages: ['planner', 'projects', 'calendar', 'habits', 'mail'] },
  { label: 'settings.focusGroup', pages: ['flashnote', 'focus'] },
  { label: 'settings.dataGroup', pages: ['data'] },
];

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

const activeSettingsCategories: { id: ActiveSettingsCategory; label: MessageKey; description: MessageKey }[] = [
  { id: 'habits', label: 'navigation.habits', description: 'settings.habitsHelp' },
  { id: 'general', label: 'settings.general', description: 'settings.generalHelp' },
  { id: 'navigation', label: 'settings.navigationTab', description: 'settings.navigationHelp' },
  { id: 'appearance', label: 'settings.appearance', description: 'settings.appearanceHelp' },
  { id: 'flashnote', label: 'settings.quickCapture', description: 'settings.captureHelp' },
  { id: 'focus', label: 'settings.pomodoro', description: 'settings.focusHelp' },
  { id: 'planner', label: 'navigation.planner', description: 'settings.plannerHelp' },
  { id: 'projects', label: 'navigation.projects', description: 'settings.projectsHelp' },
  { id: 'calendar', label: 'navigation.calendar', description: 'settings.calendarHelp' },
  { id: 'data', label: 'settings.dataTab', description: 'settings.dataHelp' },
  { id: 'mail', label: 'settings.reminders', description: 'settings.mailHelp' },
];

export class ActiveWorkspaceSettingsTab extends PluginSettingTab {
  private reminder?: ReturnType<typeof mountTodoReminderSettings>;
  private reminderErrorObserver?: MutationObserver;
  private activeCategory: ActiveSettingsCategory = 'general';
  private searchQuery = '';
  private readonly failedKeys = new Set<string>();
  private readonly latestRequestByKey = new Map<string, number>();
  private readonly draftValues = new Map<string, unknown>();
  private nextRequestRevision = 0;
  private pendingSaves = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private saveStatusEl?: HTMLElement;
  private updateSaveStatus(): void {
    const status = this.saveStatusEl;
    if (!status?.isConnected) return;
    status.textContent = this.failedKeys.size ? t('settings.saveFailed') :
      this.pendingSaves ? t('settings.saving') : t('settings.saved');
  }
  private readonly read: () => Partial<Settings>;
  private readonly save: (patch: ActiveWorkspaceSettingsPatch) => Promise<void>;
  private readonly flashnoteShortcutHost?: ActiveWorkspaceFlashnoteShortcutHost;
  constructor(app: App, plugin: Plugin, read: () => Partial<Settings>,
    save: (patch: ActiveWorkspaceSettingsPatch) => Promise<void>,
    flashnoteShortcutHost?: ActiveWorkspaceFlashnoteShortcutHost, private readonly smartFocusHost?: SmartFocusSettingsHost,
    private readonly readActivity?: () => Promise<InteractionTraceEvent[]>,
    private readonly hasDiaryBinding?: () => boolean,
    private readonly resolveDiaryPath?: (at: Date) => string) {
    super(app, plugin);
    this.read = read;
    this.save = save;
    this.flashnoteShortcutHost = flashnoteShortcutHost;
    const previous: unknown = app.loadLocalStorage('smart-workspace-desktop.settings-page');
    const savedCategory = activeSettingsCategories.find(category => category.id === previous);
    if (savedCategory) this.activeCategory = savedCategory.id;
  }
  focusProjectFolder(): void {
    this.containerEl.querySelector<HTMLInputElement>('[data-sws-project-folder]')?.focus();
  }
  focusDiaryFolder(): void {
    this.containerEl.querySelector<HTMLInputElement>('[data-sws-journal-folder]')?.focus();
  }
  selectCategory(category: ActiveSettingsCategory): void {
    this.activeCategory = category;
    this.searchQuery = '';
    if (this.containerEl.isConnected) this.update();
  }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [{
      name: t('settings.workspace'),
      aliases: activeSettingsCategories.flatMap(category => [t(category.label), t(category.description)]),
      render: setting => {
        setting.settingEl.empty();
        setting.settingEl.addClass("sws-settings-editor-row");
        const group = setting.settingEl.closest('.setting-items');
        group?.classList.add('sws-settings-editor-group');
        this.renderEditor(setting.settingEl.createDiv());
        return () => {
          group?.classList.remove('sws-settings-editor-group');
          this.disposeControls();
        };
      },
    }];
  }

  private renderEditor(el: HTMLElement): void {
    el.addClass('sws-active-settings');
    const applyTypography = () => {
      const settings = this.read();
      applyWorkspaceTypography(el, { ...WORKSPACE_FONT_DEFAULTS, ...settings });
      const accent = settings.accentColor ?? DEFAULT_SETTINGS.accentColor;
      el.style.setProperty('--sws-settings-accent', accent === '#140bc0'
        ? 'var(--sws-default-blue, #140bc0)' : accent || 'var(--interactive-accent)');
    };
    applyTypography();
    const header = el.createDiv('sws-active-settings-header');
    new Setting(header).setName(t('settings.workspace')).setHeading().setClass('sws-active-settings-title');
    const toolbar = header.createDiv('sws-active-settings-toolbar');
    const search = toolbar.createEl('input', { type: 'search', cls: 'sws-active-settings-search',
      placeholder: t('settings.search'), attr: { 'aria-label': t('settings.search') } });
    search.value = this.searchQuery;
    const status = toolbar.createSpan({ cls: 'sws-active-settings-status', text: t('settings.autosave'),
      attr: { role: 'status', 'aria-live': 'polite' } });
    this.saveStatusEl = status;
    this.updateSaveStatus();
    const shell = el.createDiv('sws-active-settings-shell');
    const nav = shell.createEl('nav', { cls: 'sws-active-settings-nav', attr: { 'aria-label': t('settings.groupsAria') } });
    const subnav = shell.createEl('nav', { cls: 'sws-settings-subnav', attr: { 'aria-label': t('settings.pagesAria') } });
    const choose = (category: ActiveSettingsCategory) => {
      this.activeCategory = category;
      this.app.saveLocalStorage('smart-workspace-desktop.settings-page', category);
      this.searchQuery = search.value = '';
      updateView();
    };
    const groupButtons = settingsGroups.map(group => {
      const button = nav.createEl('button', { text: t(group.label), attr: { type: 'button' } });
      button.onclick = () => choose(group.pages.includes(this.activeCategory) ? this.activeCategory : group.pages[0]);
      return button;
    });
    const content = shell.createDiv('sws-active-settings-content');
    const panes = new Map<ActiveSettingsCategory, HTMLElement>();
    const navButtons = new Map<ActiveSettingsCategory, HTMLButtonElement>();
    for (const category of activeSettingsCategories) {
      const categoryLabel = t(category.label);
      const button = subnav.createEl('button', { text: categoryLabel, attr: { type: 'button' } });
      button.onclick = () => choose(category.id);
      navButtons.set(category.id, button);
      const pane = content.createDiv('sws-active-settings-pane');
      pane.dataset.category = category.id;
      pane.id = 'sws-settings-' + category.id;
      button.setAttribute('aria-controls', pane.id);
      pane.setAttribute('role', 'region');
      pane.setAttribute('aria-label', categoryLabel);
      panes.set(category.id, pane);
    }
    const noMatches = content.createDiv({ cls: 'sws-active-settings-no-match',
      text: t('settings.noMatches') });
    const containsQuery = (value: string, query: string) => value.toLocaleLowerCase().includes(query);
    const controlMatches = (node: HTMLElement, query: string) => [
      node.getAttribute('aria-label') ?? '', node.getAttribute('placeholder') ?? '',
      node.instanceOf(HTMLButtonElement) ? node.textContent ?? '' : '',
      node.instanceOf(HTMLSelectElement) ? Array.from(node.options).map(option => option.textContent ?? '').join(' ') : '',
    ].some(value => containsQuery(value, query));
    const rowMatches = (row: HTMLElement, query: string) =>
      containsQuery(row.querySelector(':scope > span')?.textContent ?? '', query) ||
      (Array.from(row.querySelectorAll<HTMLElement>('input,select,textarea,button'))).some(node => controlMatches(node, query));
    const clearHidden = (root: HTMLElement) => {
      root.hidden = false;
      root.querySelectorAll<HTMLElement>('[hidden]').forEach(node => { node.hidden = false; });
    };
    const openBeforeSearch = new Map<HTMLDetailsElement, boolean>();
    const filterMailEditor = (root: HTMLElement, query: string, showAll: boolean): boolean => {
      if (showAll) { clearHidden(root); return true; }
      const body = root.querySelector('.sws-p3-reminder-body');
      if (!body) { root.hidden = true; return false; }
      let anyVisible = false;
      let connectionMatches = false, templateMatches = false;
      for (const row of Array.from(body.querySelectorAll<HTMLElement>('.sws-p3-reminder-row'))) {
        row.hidden = !!row.closest('[data-unavailable=true]') || !rowMatches(row, query);
        if (!row.hidden) {
          connectionMatches ||= !!row.closest('.sws-p3-reminder-connection-group');
          templateMatches ||= !!row.closest('.sws-p3-reminder-template-settings');
        }
      }
      for (const shortcuts of Array.from(body.querySelectorAll<HTMLElement>('.sws-p3-reminder-shortcuts'))) {
        let matchedControl = false;
        for (const item of Array.from(shortcuts.children) as HTMLElement[]) {
          if (item.matches('button')) continue;
          item.hidden = !controlMatches(item, query);
          matchedControl ||= !item.hidden;
        }
        for (const action of Array.from(shortcuts.querySelectorAll('button')) as HTMLElement[])
          action.hidden = !(controlMatches(action, query) || matchedControl);
        shortcuts.hidden = !matchedControl && !shortcuts.querySelector('button:not([hidden])');
      }
      for (const action of Array.from(body.querySelectorAll('button')) as HTMLElement[]) {
        if (action.closest('.sws-p3-reminder-shortcuts')) continue;
        const label = action.textContent?.trim();
        const related = label === t('reminder.saveSmtp') ? connectionMatches : label === t('reminder.saveTemplate') && templateMatches;
        action.hidden = !(controlMatches(action, query) || related);
      }
      for (const details of Array.from(body.querySelectorAll<HTMLDetailsElement>('details'))) {
        const titleMatch = containsQuery(details.querySelector(':scope > summary .sws-p3-reminder-disclosure-label')?.textContent ?? '', query);
        const visible = details.querySelector('.sws-p3-reminder-row:not([hidden]),.sws-p3-reminder-shortcuts:not([hidden]),button:not([hidden])');
        details.hidden = !titleMatch && !visible;
        if (titleMatch) clearHidden(details);
        if (!details.hidden) {
          openBeforeSearch.set(details, details.open);
          details.open = true;
        }
      }
      for (const group of Array.from(body.querySelectorAll<HTMLElement>('.sws-p3-reminder-group'))) {
        const headingMatch = containsQuery(group.querySelector('h4')?.textContent ?? '', query);
        const runtimeMatch = containsQuery(group.querySelector('.sws-p3-reminder-runtime-note')?.textContent ?? '', query);
        if (headingMatch) clearHidden(group);
        group.hidden = !headingMatch && !runtimeMatch && !group.querySelector('.sws-p3-reminder-row:not([hidden]),details:not([hidden]),button:not([hidden])');
      }
      for (const child of Array.from(body.children) as HTMLElement[]) {
        if (child.dataset.unavailable === 'true') continue;
        if (child.matches('.sws-p3-reminder-group,details')) {
          anyVisible ||= !child.hidden;
        } else if (child.matches('.sws-p3-reminder-error,.sws-p3-reminder-status')) {
          child.hidden = !(child.textContent ?? '').trim();
          anyVisible ||= !child.hidden;
        } else {
          child.hidden = !containsQuery(child.textContent ?? '', query);
          anyVisible ||= !child.hidden;
        }
      }
      root.hidden = !anyVisible;
      return anyVisible;
    };
    const matchingControl = (row: HTMLElement) => row.querySelector<HTMLElement>(
      'input:not([type=hidden]):not([hidden]), select, textarea, .checkbox-container, button:not([hidden])');
    let firstMatch: HTMLElement | null = null;
    const updateView = () => {
      firstMatch = null;
      for (const [details, open] of openBeforeSearch) details.open = open;
      openBeforeSearch.clear();
      const query = this.searchQuery.trim().toLocaleLowerCase();
      el.classList.toggle('is-searching', Boolean(query));
      const activeGroup = settingsGroups.find(group => group.pages.includes(this.activeCategory))!;
      subnav.hidden = !!query || activeGroup.pages.length === 1;
      settingsGroups.forEach((group, index) => {
        const active = group === activeGroup && !query;
        groupButtons[index].classList.toggle('is-current', active);
        groupButtons[index].setAttribute('aria-current', active ? 'page' : 'false');
      });
      for (const [category, button] of navButtons) button.hidden = !activeGroup.pages.includes(category);
      let matches = 0;
      for (const category of activeSettingsCategories) {
        const pane = panes.get(category.id)!;
        const categoryMatch = !!query && [t(category.label), t(category.description)]
          .some(value => value.toLocaleLowerCase().includes(query));
        let found = false;
        let group: HTMLElement | undefined;
        let groupMatch = false;
        const body = pane;
        for (const child of Array.from(body.children)) {
          if ((child as HTMLElement).dataset.unavailable === 'true') continue;
          if (child.matches('.setting-item-heading')) {
            group = child as HTMLElement;
            groupMatch = !!query && containsQuery(group.textContent ?? '', query);
            group.hidden = Boolean(query);
            continue;
          }
          let visible: boolean;
          if (child.matches('.sws-p3-reminder')) {
            // Search inside the mounted mail editor at field level; never index input values.
            visible = filterMailEditor(child as HTMLElement, query, !query || categoryMatch);
          } else {
            const controls = Array.from(child.querySelectorAll('input,select,textarea,button'))
              .map(node => [
                node.getAttribute('aria-label') ?? '',
                node.getAttribute('placeholder') ?? '',
                node.instanceOf(HTMLSelectElement) ? Array.from(node.options).map(option => option.textContent).join(' ') : '',
              ].join(' ')).join(' ');
            visible = !query || categoryMatch || groupMatch ||
              ((child.textContent ?? '') + ' ' + controls).toLocaleLowerCase().includes(query);
            (child as HTMLElement).hidden = !visible;
          }
          if (visible && group) group.hidden = false;
          found ||= visible;
        }
        pane.hidden = query ? !found : category.id !== this.activeCategory;
        if (query && found) matches++;
        navButtons.get(category.id)!.classList.toggle('is-current', category.id === this.activeCategory && !query);
        navButtons.get(category.id)!.setAttribute('aria-current',
          category.id === this.activeCategory && !query ? 'page' : 'false');
      }
      noMatches.hidden = !query || matches > 0;
      if (!query) return;
      for (const row of Array.from(content.querySelectorAll<HTMLElement>('.setting-item:not(.setting-item-heading), .sws-p3-reminder-row'))) {
        if (row.closest('[hidden]') || !(containsQuery(row.textContent ?? '', query) || rowMatches(row, query))) continue;
        for (let section = row.closest('details'); section; section = section.parentElement?.closest('details') ?? null) {
          if (!openBeforeSearch.has(section)) openBeforeSearch.set(section, section.open);
          section.open = true;
        }
        firstMatch ??= matchingControl(row);
      }
      firstMatch?.scrollIntoView({ block: 'nearest' });
    };
    search.addEventListener('input', () => { this.searchQuery = search.value; updateView(); });
    search.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter' && firstMatch) {
        event.preventDefault();
        firstMatch.focus();
        firstMatch.scrollIntoView({ block: 'center' });
      }
      if (event.key === 'Escape' && search.value) {
        event.preventDefault();
        this.searchQuery = '';
        search.value = '';
        updateView();
      }
    });

    const current = (): Settings => {
      const value = { ...DEFAULT_SETTINGS, ...WORKSPACE_FONT_DEFAULTS, startupOpenMode: 'keep', ...this.read() } as Settings;
      for (const [key, draft] of this.draftValues) applySettingsDraft(value as unknown as Record<string, unknown>, key, draft);
      return value;
    };
    const showSliderValue = (field: { sliderEl: HTMLInputElement }, unit: string) => {
      const value = createDetachedEl(field.sliderEl.ownerDocument, 'output');
      value.className = 'sws-active-settings-slider-value';
      value.setAttribute('aria-live', 'off');
      const update = () => { value.textContent = field.sliderEl.value + unit; };
      field.sliderEl.insertAdjacentElement('afterend', value);
      field.sliderEl.addEventListener('input', update);
      update();
    };
    const save = async (patch: ActiveWorkspaceSettingsPatch): Promise<boolean> => {
      const entries = settingsPatchEntries(patch);
      const keys = entries.map(([key]) => key);
      const revision = ++this.nextRequestRevision;
      for (const [key, value] of entries) {
        this.latestRequestByKey.set(key, revision);
        this.draftValues.set(key, value);
      }
      this.pendingSaves++;
      this.updateSaveStatus();
      try {
        // Persist every issued patch in order. Without this queue, two successful
        // writes to one setting can finish in reverse order and leave the older value.
        const operation = this.saveQueue.then(() => this.save(patch));
        this.saveQueue = operation.catch(() => {});
        await operation;
        applyTypography();
        for (const key of keys) {
          if (this.latestRequestByKey.get(key) === revision) {
            this.failedKeys.delete(key);
            this.draftValues.delete(key);
          }
        }
        return true;
      } catch {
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
        this.updateSaveStatus();
      }
    };
    // SW-040: a transient advanced editor with an actual 60-unit SVG preview.
    // The preview is local to this settings tab; the FocusController never
    // receives simulated progress, and only committed values are persisted.
    const advancedSection = (pane: HTMLElement, topic: MessageKey) => {
      const section = pane.createEl('details', { cls: 'sws-settings-advanced' });
      section.createEl('summary', { text: t('settings.advanced') + ' · ' + t(topic) });
      return section;
    };
    const focusPage = panes.get('focus')!;
    if (this.smartFocusHost) mountStandaloneSmartFocusSettings(focusPage, current, this.smartFocusHost);
    const shortcuts = this.flashnoteShortcutHost;
    const focusShortcut = shortcuts?.focusShortcutStatus?.();
    if (focusShortcut && shortcuts?.setFocusShortcutEnabled && shortcuts.updateFocusShortcut) {
      const row = new Setting(focusPage).setName(t('settings.focusShortcut'))
        .setDesc(!focusShortcut.supported ? t('focus.shortcutUnsupported')
          : focusShortcut.registered ? t('settings.shortcutRegistered')
          : current().globalFocusShortcutEnabled ? t('focus.shortcutConflict') : t('settings.shortcutOff'));
      const change = async (update: Promise<boolean>) => {
        // The host reports the specific shortcut if registration failed.
        try { await update; } catch { new Notice(t('focus.shortcutSaveError')); }
        this.update();
      };
      mountShortcutRecorder(row.controlEl, focusShortcut.accelerator, focusShortcut.supported,
        value => change(shortcuts.updateFocusShortcut!(value)), t('settings.recordFocusShortcut'));
      row.addToggle(toggle => {
        toggle.toggleEl.setAttribute('aria-label', t('settings.focusShortcut'));
        toggle.setValue(current().globalFocusShortcutEnabled).setDisabled(!focusShortcut.supported)
          .onChange(value => change(shortcuts.setFocusShortcutEnabled!(value)));
      });
    }
    const focusPane = focusPage.createDiv('sws-focus-appearance');
    new Setting(focusPane).setName(t('settings.timerAppearance')).setHeading();
    let preview = () => {};
    new Setting(focusPane).setName(t('settings.timerIcon')).setDesc(t('settings.timerIconHelp'))
      .addDropdown(field => field.addOptions({ project: t('settings.preferProjectIcon'), default: t('settings.alwaysDefaultIcon') })
        .setValue(current().focusIconMode ?? 'project')
        .onChange(value => save({ focusIconMode: value === 'default' ? 'default' : 'project' })));
    const imageRow = new Setting(focusPane).setName(t('settings.defaultIcon')).setDesc(t('settings.iconFormats'));
    const upload = imageRow.controlEl.createEl('input', { type: 'file' });
    upload.hidden = true;
    upload.accept = 'image/png,image/jpeg,image/webp';
    upload.onchange = async () => {
      const file = upload.files?.[0]; upload.value = '';
      if (!file) return;
      try {
        const image = await importTimerImage(file);
        if (await save({ focusIconImage: image })) this.update();
      } catch (error) { new Notice(error instanceof Error ? error.message : t('settings.iconReadFailed')); }
    };
    imageRow.addButton(button => button.setButtonText(t('settings.uploadImage')).onClick(() => upload.click()));
    if (current().focusIconImage) imageRow.addButton(button => button.setButtonText(t('settings.reset')).onClick(async () => {
      if (await save({ focusIconImage: '' })) this.update();
    }));
    const addFocusFontSetting = (
      key: 'focusFontCjk' | 'focusFontNumeric', label: string, description: string,
      presets: readonly FocusSingleFontPreset[], fallback: string,
    ): void => {
      let family = normalizeFocusFontFamily(current()[key], fallback);
      const setting = new Setting(focusPane).setName(label).setDesc(description);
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
    const dimensions = advancedSection(focusPane, 'settings.timerAppearance');
    for (const [key, label] of [
      ['focusCompactWidth', t('settings.timerWidth')],
      ['focusSidebarHeight', t('settings.timerHeight')],
    ] as const) {
      const { min, max, initial } = FOCUS_TIMER_DIMENSIONS[key];
      new Setting(dimensions).setName(label).setDesc(t("settings.fontSizeRange", { min, max, initial }))
        .addSlider(field => {
          field.setLimits(min, max, 1).setValue(normalizeFocusTimerDimension(key, current()[key]));
          showSliderValue(field, ' px');
          field.sliderEl.addEventListener('change', () => { void save({ [key]: Number(field.sliderEl.value) }); });
        });
    }
    let orbSize = normalizeFocusOrbSize(current().focusOrbSize);
    let followTheme = current().focusOrbFollowTheme === true;
    let orbAppearance = normalizeFocusOrbAppearance(current().focusOrbAppearance);
    const previewSection = focusPane.createDiv({ cls: 'sws-focus-orb-preview-section' });
    focusPane.firstElementChild?.after(previewSection);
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
    preview = () => {
      const model = { size: orbSize, followTheme, appearance: orbAppearance, numericFont: current().focusFontNumeric,
        clock: '24:17', iconImage: current().focusIconImage, remainingPercent: 47 };
      renderFocusOrbPreview(darkStage, model, true);
      renderFocusOrbPreview(lightStage, model, false);
    };
    preview();
    const sizeSetting = new Setting(dimensions).setName(t('settings.ringSize'))
      .setDesc(t('settings.ringSizeHelp'));
    sizeSetting.addSlider(field => {
      field.setLimits(48, 120, 2).setValue(orbSize);
      const output = sizeSetting.controlEl.createSpan({ cls: 'sws-focus-orb-preview-value', text: orbSize + ' px' });
      field.sliderEl.addEventListener('input', () => {
        orbSize = normalizeFocusOrbSize(Number(field.sliderEl.value));
        output.setText(orbSize + ' px');
        preview();
      });
      field.sliderEl.addEventListener('change', () => { void save({ focusOrbSize: orbSize }); });
    });
    new Setting(focusPane).setName(t('settings.useThemeColor'))
      .setDesc(t('settings.themeColorHelp'))
      .addToggle(field => field.setValue(followTheme).onChange(value => {
        followTheme = value; preview(); void save({ focusOrbFollowTheme: value });
      }));
    const advanced = focusPane.createEl('details', { cls: 'sws-focus-orb-advanced' });
    advanced.createEl('summary', { text: t('settings.advancedAppearance') });
    advanced.createDiv({ cls: 'sws-focus-orb-advanced-description',
      text: t('settings.advancedAppearanceHelp') });
    const setAppearance = <K extends keyof FocusOrbAppearance>(key: K, value: FocusOrbAppearance[K]) => {
      orbAppearance = normalizeFocusOrbAppearance({ ...orbAppearance, [key]: value });
      preview();
    };
    const saveAppearance = <K extends keyof FocusOrbAppearance>(key: K) => {
      void save({ focusOrbAppearance: { [key]: orbAppearance[key] } });
    };
    new Setting(advanced).setName(t('settings.showOuterTrack')).setDesc(t('settings.outerTrackHelp'))
      .addToggle(field => field.setValue(orbAppearance.outerVisible).onChange(value => {
        setAppearance('outerVisible', value); saveAppearance('outerVisible');
      }));
    const numericField = (key: keyof Pick<FocusOrbAppearance,
      'innerRadius' | 'innerStroke' | 'outerRadius' | 'outerStroke' |
      'angularGapDegrees' | 'unfilledTrackOpacity' | 'clockRequestedSize' |
      'clockWeight' | 'clockVisualCenterY' | 'iconSize' | 'iconTop' | 'bubbleTailSize'>,
      title: string, min: number, max: number, step: number, unit: string): void => {
      const setting = new Setting(advanced).setName(title);
      setting.addSlider(field => {
        field.setLimits(min, max, step).setValue(orbAppearance[key]);
        const output = setting.controlEl.createSpan({
          cls: 'sws-focus-orb-preview-value', text: orbAppearance[key] + unit,
        });
        field.sliderEl.addEventListener('input', () => {
          const value = Number(field.sliderEl.value);
          setAppearance(key, value);
          output.setText(orbAppearance[key] + unit);
        });
        field.sliderEl.addEventListener('change', () => saveAppearance(key));
      });
    };
    numericField('innerRadius', t('settings.innerRadius'), 21, 26.2, .1, ' px');
    numericField('innerStroke', t('settings.innerStroke'), 1.5, 5.6, .1, ' px');
    numericField('angularGapDegrees', t('settings.angularGap'), 0, 54, 1, '°');
    numericField('unfilledTrackOpacity', t('settings.trackOpacity'), 0, 100, 5, '%');
    numericField('outerRadius', t('settings.outerRadius'), 26.8, 28.8, .1, ' px');
    numericField('outerStroke', t('settings.outerStroke'), .4, 2.8, .1, ' px');
    numericField('clockRequestedSize', t('settings.clockSize'), 12, 18, .5, ' px');
    numericField('clockWeight', t('settings.clockWeight'), 500, 800, 50, '');
    numericField('clockVisualCenterY', t('settings.clockY'), 30, 42, .5, ' px');
    numericField('iconSize', t('settings.iconSize'), 8, 16, .5, ' px');
    numericField('iconTop', t('settings.iconY'), 10, 22, .5, ' px');
    numericField('bubbleTailSize', t('settings.bubbleTail'), 6, 18, 1, ' px');
    for (const [key, title] of [
      ['progressColor', t('settings.progressColor')],
      ['trackColor', t('settings.trackColor')],
      ['outerColor', t('settings.outerColor')],
      ['faceColor', t('settings.faceColor')],
    ] as const) {
      const setting = new Setting(advanced).setName(title);
      setting.addColorPicker(field => {
        field.setValue(orbAppearance[key]);
        field.onChange(value => {
          setAppearance(key, value);
          saveAppearance(key);
        });
      });
    }
    new Setting(advanced).setName(t('settings.recommendedAppearance'))
      .setDesc(t('settings.resetAppearanceHelp'))
      .addButton(field => field.setButtonText(t('settings.resetAppearance')).onClick(async () => {
        orbAppearance = normalizeFocusOrbAppearance(DEFAULT_FOCUS_ORB_APPEARANCE);
        preview();
        if (await save({ focusOrbAppearance: { ...orbAppearance } })) this.update();
      }));

    const openingPane = panes.get('general')!;
    const languageSetting = new Setting(openingPane).setName(t('settings.language'));
    const updateLanguageDescription = () => languageSetting.setDesc(
      this.read().uiLanguage && this.read().uiLanguage !== uiLanguage()
        ? t('settings.languagePending') : t('settings.languageDescription'));
    updateLanguageDescription();
    languageSetting.addDropdown(field => field.addOptions(UI_LANGUAGES)
      .setValue(current().uiLanguage)
      .onChange(async value => {
        if (!isUiLanguage(value)) return;
        await save({ uiLanguage: value });
        updateLanguageDescription();
      }));
    new Setting(openingPane).setName(t('settings.startupAndTabs')).setHeading();
    for (const [key, label, description] of [
      ['openOnStartup', t('settings.openOnStartup'), t('settings.openOnStartupHelp')],
      ['openWhenEmpty', t('settings.openWhenEmpty'), t('settings.openWhenEmptyHelp')],
    ] as const) {
      new Setting(openingPane).setName(label).setDesc(description).addToggle(toggle => toggle
        .setValue(current()[key]).onChange(value => { void save({ [key]: value }); }));
    }
    for (const [key, label] of [['startupOpenMode', t('settings.startupMode')], ['manualOpenMode', t('settings.manualMode')]] as const) {
      new Setting(openingPane).setName(label).addDropdown(dropdown => dropdown.addOptions(Object.fromEntries(Object.entries(openModes).map(([key, label]) => [key, t(label)])))
        .setValue(current()[key]).onChange(value => { void save({ [key]: value }); }));
    }
    for (const [page, label, help] of [
      ['navigation', 'settings.ribbonIcons', 'settings.ribbonHelp'],
      ['data', 'settings.commonFolders', 'settings.commonFoldersHelp'],
      ['mail', 'settings.reminders', 'settings.commonRemindersHelp'],
    ] as const) {
      new Setting(openingPane).setName(t(label)).setDesc(t(help)).addButton(button => {
        button.buttonEl.setAttribute('aria-label', t(label));
        button.setButtonText(t('settings.openSection')).onClick(() => choose(page));
      });
    }
    new Setting(panes.get('habits')!).setName(t('settings.habitBackfill')).setDesc(t('settings.habitBackfillHelp')).addToggle(toggle => toggle.setValue(current().habitAllowBackfill === true).onChange(value => { void save({habitAllowBackfill:value}); }));
    const navigationPane = panes.get('navigation')!;
    const flashnotePane = panes.get('flashnote')!;
    const appearancePane = panes.get('appearance')!;
    const projectPane = panes.get('projects')!;
    const plannerPane = panes.get('planner')!;
    const calendarPane = panes.get('calendar')!;
    new Setting(navigationPane).setName(t('settings.pageShortcuts')).setHeading();
    const ribbon = new Setting(navigationPane).setName(t('settings.ribbonIcons')).setDesc(t('settings.ribbonHelp'));
    const selection = new Setting(navigationPane).setName(t('settings.ribbonChoose')).setDesc(t('settings.ribbonChooseHelp'));
    selection.settingEl.addClass('sws-stacked-setting');
    const showSelection = (show: boolean) => {
      selection.settingEl.dataset.unavailable = String(!show);
      selection.settingEl.hidden = !show;
    };
    showSelection(current().workspaceRibbonMode === 'custom');
    ribbon.addDropdown(field => field.addOptions({
      single: t('settings.ribbonSingle'), all: t('settings.ribbonAll'),
      custom: t('settings.ribbonCustom'), hidden: t('settings.ribbonHidden'),
    }).setValue(current().workspaceRibbonMode).onChange(value => {
      if (value !== 'single' && value !== 'all' && value !== 'custom' && value !== 'hidden') return;
      showSelection(value === 'custom');
      void save({ workspaceRibbonMode: value, workspaceRibbonEnabled: value !== 'hidden' });
    }));
    for (const page of orderedWorkspacePages([])) {
      const label = selection.controlEl.createEl('label', { cls: 'sws-ribbon-choice' });
      const checkbox = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': page.label } });
      label.createSpan({ text: page.label });
      checkbox.checked = current().workspaceRibbonPages.includes(page.id);
      checkbox.onchange = () => {
        const pages = new Set(current().workspaceRibbonPages);
        if (checkbox.checked) pages.add(page.id);
        else pages.delete(page.id);
        if (!pages.size) {
          checkbox.checked = true;
          new Notice(t('settings.ribbonRequired'));
          return;
        }
        void save({ workspaceRibbonPages: [...pages] });
      };
    }
    const orderSetting = new Setting(navigationPane).setName(t('settings.pageOrder')).setDesc(t('settings.reorderPages'));
    orderSetting.settingEl.addClass('sws-stacked-setting');
    mountPageOrder(orderSetting.controlEl, () => current().workspacePageOrder, ids => save({ workspacePageOrder: ids }));
    const dataPane = panes.get('data')!;
    new Setting(dataPane).setName(t('settings.contentFolders')).setHeading();
    const folders = header.createEl('datalist');
    folders.id = 'sws-settings-vault-folders';
    const suggestFolders = (input: HTMLInputElement) => {
      input.setAttribute('list', folders.id);
      input.addEventListener('focus', () => {
        folders.replaceChildren();
        for (const folder of this.app.vault.getAllFolders?.() ?? [])
          folders.createEl('option', { value: folder.path });
      });
    };
    const ruleText = (pane: HTMLElement, label: string, description: string, value: string,
      patchFor: (input: string) => ActiveWorkspaceSettingsPatch | undefined, invalid: string) => {
      new Setting(pane).setName(label).setDesc(description).addText(field => {
        field.setValue(value);
        field.inputEl.setAttribute('aria-label', label);
        field.inputEl.addEventListener('change', handleAsyncAction(async () => {
          const patch = patchFor(field.getValue().trim());
          if (!patch) { new Notice(invalid); field.setValue(value); return; }
          if (await save(patch)) this.update();
        }));
      });
    };
    const diarySetting = new Setting(dataPane).setName(t('settings.journalFolder')).setDesc(t('settings.journalFolderHelp'))
      .addText(field => {
        suggestFolders(field.inputEl);
        field.inputEl.setAttribute('aria-label', t('settings.journalFolder'));
        field.inputEl.dataset.swsJournalFolder = '';
        field.setValue(current().diaryFolder).setPlaceholder(t('settings.journalFolderExample'));
        field.inputEl.addEventListener('change', () => {
          const value = field.getValue();
          if (!normalizeActiveWorkspaceSettings({ diaryFolder: value }).diaryFolder) {
            new Notice(t('settings.invalidJournalFolder'));
            return;
          }
          void save({ diaryFolder: value, diaryLocation: 'custom', diaryConfirmation: undefined }).then(ok => { if (ok) this.update(); });
        });
      })
      .addButton(button => button.setButtonText(t('settings.useVaultRoot')).onClick(async () => {
        if (await save({ diaryFolder: '', diaryLocation: 'root', diaryConfirmation: undefined })) this.update();
      }))
      .addButton(button => button.setButtonText(t('settings.useObsidianJournal')).onClick(async () => {
        try {
          const folder = await readObsidianDiaryFolder(this.app.vault.adapter, this.app.vault.configDir, true);
          if (!folder) throw new Error(t("diary.noHost"));
          if (await save({ diaryFolder: folder, diaryLocation: 'obsidian', diaryConfirmation: undefined })) this.update();
        } catch {
          new Notice(t("settings.dailyFolderMissing"));
        }
      }));
    diarySetting.settingEl.addClass('sws-stacked-setting');
    ruleText(dataPane, t('settings.newJournalTemplate'), t("settings.journalTemplateHelp"),
      current().diaryTemplatePath, input => {
        const path = normalizeActiveWorkspaceSettings({diaryTemplatePath: input}).diaryTemplatePath;
        return path !== undefined && (!path || this.app.vault.getMarkdownFiles().some(f => f.path === path)) ? { diaryTemplatePath: path } : undefined;
      }, t("settings.journalTemplateValidation"));
    new Setting(dataPane).setName(t('settings.projectFolder'))
      .setDesc(t("settings.projectFolderHelp"))
      .addText(field => {
        field.setValue(current().projectFolder).setPlaceholder(DEFAULT_SETTINGS.projectFolder);
        suggestFolders(field.inputEl);
        field.inputEl.setAttribute('aria-label', t('settings.projectFolder'));
        field.inputEl.dataset.swsProjectFolder = 'true';
        field.inputEl.addEventListener('change', handleAsyncAction(async () => {
          const input = field.getValue();
          const projectFolder = normalizeActiveWorkspaceSettings({ projectFolder: input }).projectFolder;
          if (!projectFolder) {
            field.setValue(current().projectFolder);
            new Notice(t("settings.projectFolderInvalid"));
            return;
          }
          if (await save({ projectFolder }) && field.getValue() === input) field.setValue(projectFolder);
        }));
      });
    new Setting(dataPane).setName(t('settings.backupRestore')).setHeading();
    new Setting(dataPane).setName(t('settings.workspaceData')).setDesc(t("settings.workspaceStorageHelp"));
    new Setting(dataPane).setName(t('settings.fullBackup')).setDesc(t('settings.fullBackupHelp'));
    new Setting(dataPane).setName(t('settings.activity')).setHeading();
    new Setting(dataPane).setName(t('settings.localActivity'))
      .setDesc(t("settings.telemetryStorageHelp"))
      .addToggle(toggle => toggle.setValue(current().interactionTraceEnabled === true)
        .onChange(value => { void save({ interactionTraceEnabled: value }); }));
    const analysis = new Setting(dataPane).setName(t('settings.recentActivity'))
      .setDesc(t("settings.telemetrySummaryHelp"));
    analysis.addButton(button => button.setButtonText(t('settings.viewStatistics')).setDisabled(!this.readActivity).onClick(async () => {
      button.setDisabled(true);
      try {
        const events = await this.readActivity!();
        const opens = events.filter(event => event.event === 'surface-open').length;
        const minutes = Math.round(events.reduce((total, event) =>
          total + (event.event === 'surface-close' ? event.durationMs ?? 0 : 0), 0) / 60000);
        const actions = events.filter(event => event.category === 'execution').length;
        const latest = events.at(-1);
        analysis.setDesc(latest ? t('settings.activitySummary', { opens, minutes, actions, date: new Date(latest.timestamp).toLocaleString(uiLanguage()) }) : t("settings.noRecentActivity"));
      } catch { analysis.setDesc(t("settings.activityReadFailed")); }
      finally { button.setDisabled(false); }
    }));
    new Setting(appearancePane).setName(t('settings.header')).setHeading();
    new Setting(appearancePane).setName(t('settings.subtitle')).addText(field => field
      .setValue(current().headerKicker).setPlaceholder(t('settings.workspaceGroup')).onChange(value => save({ headerKicker: value })));
    const titleText = [current().titlePrimary, current().titleSecondary].map(part => part.trim()).filter(Boolean).join(' ');
    new Setting(appearancePane).setName(t('settings.title')).addText(field => {
      field.inputEl.maxLength = 161;
      field.setValue(titleText).setPlaceholder('Smart WorkSpace')
        .onChange(value => save({ titlePrimary: value, titleSecondary: '' }));
    });
    let imagePath: HTMLInputElement;
    new Setting(appearancePane).setName(t('settings.illustration'))
      .addDropdown(field => field.addOptions({ default: t('settings.defaultIllustration'), custom: t('settings.vaultImage'), hidden: t('settings.hide') })
        .setValue(current().brandingMode).onChange(value => save({ brandingMode: value as Settings['brandingMode'] })))
      .addText(field => {
        field.setValue(current().brandingImagePath).setPlaceholder(t('settings.noVaultImage'));
        imagePath = field.inputEl; imagePath.readOnly = true; imagePath.setAttribute('aria-label', t('settings.illustrationPath'));
      })
      .addButton(button => button.setButtonText(t('settings.chooseImage')).onClick(() => {
        new VaultImagePicker(this.app, file => {
          imagePath.value = file.path;
          void save({ brandingMode: 'custom', brandingImagePath: file.path }).then(() => this.update());
        }).open();
      }));
    new Setting(flashnotePane).setName(t('settings.journalCapture')).setHeading();
    new Setting(flashnotePane).setName(t('settings.enableCapture'))
      .setDesc(t('settings.enableCaptureHelp'))
      .addToggle(toggle => toggle.setValue(current().flashnoteEnabled).onChange(async value => {
        if (await save({ flashnoteEnabled: value })) this.update();
      }));
    ruleText(flashnotePane, t('settings.captureFilename'), t("settings.captureFilenameHelp", { date: "{date}" }),
      current().flashnoteFilename, input => validFlashnoteFilename(input) ? {flashnoteFilename: input} : undefined,
      t("settings.captureFilenameInvalid", { date: "{date}" }));
    ruleText(flashnotePane, t('settings.captureHeading'), t("settings.captureHeadingHelp"),
      current().flashnoteHeadings[0], input => validDiaryHeading(input) && !headingSubjectEquals(input, current().todoHeading.replace(/^#+\s*/, ''))
        ? {flashnoteHeadings: [input, ...current().flashnoteHeadings.filter(h => h !== input)]} : undefined,
      t("settings.captureHeadingInvalid"));
    new Setting(flashnotePane).setName(t('settings.captureTimeFormat')).addDropdown(field => field
      .addOptions({bold: t('settings.boldTime'), plain: t('settings.plainTime'), none: t('settings.noTime')}).setValue(current().flashnoteTimeStyle)
      .onChange(async value => { if (await save({flashnoteTimeStyle: value as Settings['flashnoteTimeStyle']})) this.update(); }));
    const bound = this.hasDiaryBinding?.() ?? current().diaryFolder !== undefined;
    const captureDate = new Date();
    let capturePath: string | undefined;
    if (bound) {
      try { capturePath = this.resolveDiaryPath?.(captureDate) ?? flashnotePath(current(), captureDate); }
      catch { /* An invalid host format must never turn into an example at the vault root. */ }
    }
    new Setting(flashnotePane).setName(t('settings.captureDestination'))
      .setDesc(capturePath ? t('settings.captureDestinationExample', {
        path: capturePath,
        heading: current().flashnoteHeadings[0] ?? DEFAULT_SETTINGS.flashnoteHeadings[0],
        entry: flashnoteEntry(current(), t('settings.captureExampleThought'), captureDate),
      })
        : t('settings.journalNotSet'))
      .addButton(button => button.setButtonText(t('settings.configureJournal')).onClick(() => {
        this.selectCategory('data');
        this.focusDiaryFolder();
      }));
    new Setting(flashnotePane).setName(t('settings.captureAppearance')).setHeading();
    new Setting(flashnotePane).setName(t('settings.captureName')).addText(field => {
      field.setValue(current().flashnoteDisplayName).setPlaceholder(t('settings.quickCapture'));
      field.inputEl.maxLength = 32;
      field.inputEl.addEventListener('change', () => {
        const name = field.getValue().trim() || DEFAULT_SETTINGS.flashnoteDisplayName;
        field.setValue(name);
        void save({ flashnoteDisplayName: name });
      });
    });
    new Setting(flashnotePane).setName(t('settings.captureIcon'))
      .setDesc(current().quickCaptureIdentityMode === 'custom' ? current().quickCaptureIdentityImagePath : t('settings.captureDefaultIconHelp'))
      .addButton(button => button.setButtonText(t('settings.chooseVaultImage')).onClick(() => {
        new VaultImagePicker(this.app, file => {
          void save({ quickCaptureIdentityMode: 'custom', quickCaptureIdentityImagePath: file.path }).then(() => this.update());
        }, file => /\.(png|jpe?g|gif|ico)$/i.test(file.path)).open();
      }))
      .addButton(button => button.setButtonText(t('settings.useDefaultIcon')).onClick(() =>
        void save({ quickCaptureIdentityMode: 'default' }).then(() => this.update())));
    new Setting(flashnotePane).setName(t('settings.shortcuts')).setHeading();
    const shortcutHost = this.flashnoteShortcutHost;
    const shortcutStatus = shortcutHost?.globalFlashnoteShortcutStatus()
      ?? { enabled: false, supported: false, registered: false, accelerator: '' };
    const shortcutDescription = !current().flashnoteEnabled ? t("settings.quickCaptureOff") : !shortcutStatus.supported ? t("flashnote.shortcutUnsupported")
      : !shortcutStatus.accelerator ? t("settings.shortcutUnregistered")
      : shortcutStatus.registered ? t("settings.shortcutRegistered")
      : shortcutStatus.enabled ? t("flashnote.shortcutConflict")
      : t("settings.shortcutOff");
    const saveShortcut = async (update: () => Promise<boolean>) => {
      try {
        if (!await update()) new Notice(t("flashnote.shortcutSaveError"));
      } catch (error) {
        new Notice(t('settings.captureShortcutError', { error: error instanceof Error ? error.message : String(error) }));
      }
      this.update();
    };
    const shortcutSetting = new Setting(flashnotePane)
      .setName(t('settings.globalCaptureShortcut'))
      .setDesc(shortcutDescription);
    mountShortcutRecorder(shortcutSetting.controlEl, shortcutStatus.accelerator, current().flashnoteEnabled && !!shortcutHost && shortcutStatus.supported,
      async value => { if (shortcutHost) await saveShortcut(() => shortcutHost.updateGlobalFlashnoteShortcut(value)); });
    shortcutSetting.addToggle(field => {
      field.toggleEl.setAttribute('aria-label', t('settings.enableGlobalCaptureShortcut'));
      field.setValue(shortcutStatus.enabled).setDisabled(!shortcutStatus.accelerator || !current().flashnoteEnabled || !shortcutHost || !shortcutStatus.supported);
      field.onChange(value => {
        if (shortcutHost) void saveShortcut(() => shortcutHost.setGlobalFlashnoteShortcutEnabled(value));
      });
    });
    const fonts = advancedSection(appearancePane, 'settings.fonts');
    fonts.createDiv({ cls: 'setting-item-description', text: t('settings.fontStackHelp') });
    for (const [key, labelKey] of WORKSPACE_FONT_FIELDS) {
      const label = t(labelKey);
      new Setting(fonts).setName(label).addText(field => {
        field.setValue(key === 'workspaceUiFontFamily' ? workspaceUiFont(current()) : current()[key]);
        field.setPlaceholder(t('settings.installedFont'));
        field.inputEl.setAttribute('aria-label', label);
        field.inputEl.maxLength = 200;
        field.inputEl.addEventListener('change', () => { void save({ [key]: field.getValue() }); });
      });
    }
    new Setting(appearancePane).setName(t('settings.fontSize')).addSlider(field => {
      field.setLimits(11, 24, 1).setValue(current().homepageFontSize);
      showSliderValue(field, ' px');
      field.onChange(value => save({ homepageFontSize: value }));
    });
    new Setting(appearancePane).setName(t('settings.layout')).setHeading();
    new Setting(appearancePane).setName(t('settings.cardSpacing')).addDropdown(field => field.addOptions(Object.fromEntries(Object.entries(enums.interfaceDensity).map(([key, label]) => [key, t(label)])))
      .setValue(current().interfaceDensity).onChange(value => save({ interfaceDensity: value as Settings['interfaceDensity'] })));
    new Setting(appearancePane).setName(t('settings.quantityIcon'))
      .addDropdown(field => field.addOptions({ growth: t('settings.growthIcon'), ruler: t('settings.rulerIcon'), gauge: t('settings.gaugeIcon') })
        .setValue(current().quantityTodoIcon)
        .onChange(value => save({ quantityTodoIcon: value as Settings['quantityTodoIcon'] })));
    const colors = advancedSection(appearancePane, 'settings.workspaceColors');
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
    const repaint = sample(t('settings.currentColors'), current());
    const saveColor = async (patch: ActiveWorkspaceSettingsPatch) => {
      const saving = save(patch);
      repaint(current());
      await saving;
      repaint(current());
    };
    for (const [key, label, fallback] of [['accentColor', t('settings.accentColor'), DEFAULT_SETTINGS.accentColor], ['railFillColor', t('settings.railColor'), '#e7e9e8']] as const) {
      new Setting(colors).setName(label).addColorPicker(field => field.setValue(current()[key] || fallback)
        .onChange(value => saveColor({ [key]: value }))).addButton(field => field.setButtonText(t('settings.followTheme'))
        .onClick(async () => { if (await save({ [key]: '' })) this.update(); }));
    }
    new Setting(colors).setName(t('settings.zeroColor')).setDesc(t('settings.zeroColorHelp'))
      .addColorPicker(field => field.setValue(current().recordZeroColor || '#ba7832').onChange(value => saveColor({ recordZeroColor: value })))
      .addButton(field => field.setButtonText(t('settings.reset')).onClick(async () => { if (await save({ recordZeroColor: '#ba7832' })) this.update(); }));
    for (const key of Object.keys(surfaceLabels) as LightSurfaceColorKey[]) {
      const row = new Setting(colors).setName(t('settings.lightSurface', { surface: t(surfaceLabels[key]) }));
      row.addColorPicker(picker => {
        picker.setValue(current().lightSurfaceColors[key])
          .onChange(value => saveColor({ lightSurfaceColors: { [key]: value } }));
        row.addButton(button => button.setButtonText(t('settings.reset')).setTooltip(t('settings.resetSurface', { surface: t(surfaceLabels[key]) }))
          .onClick(async () => {
            const value = DEFAULT_SETTINGS.lightSurfaceColors[key];
            picker.setValue(value);
            await saveColor({ lightSurfaceColors: { [key]: value } });
          }));
      });
    }
    new Setting(appearancePane).setName(t('settings.animations')).setHeading();
    new Setting(appearancePane).setName(t('settings.animateFeedback')).setDesc(t('settings.animateFeedbackHelp')).addToggle(field => field.setValue(current().progressAnimationEnabled)
      .onChange(value => save({ progressAnimationEnabled: value, feedbackAnimation: value && current().feedbackAnimation === 'off' ? 'moderate' : current().feedbackAnimation })));

    new Setting(appearancePane).setName(t('settings.progressAnimationDuration')).addSlider(field => {
      field.setLimits(0, 1500, 10).setValue(current().progressAnimationDuration);
      showSliderValue(field, ' ms');
      field.onChange(value => save({ progressAnimationDuration: value }));
    });

    new Setting(plannerPane).setName(t('settings.plannerLayout')).setHeading();
    new Setting(plannerPane).setName(t('settings.dateWidth')).setDesc(t('settings.dateWidthHelp')).addDropdown(field => field
      .addOptions(Object.fromEntries(PLANNER_COLUMN_WIDTHS.map(width => [String(width), width ? width + ' px' : t('settings.autoFit')])))
      .setValue(String(current().plannerColumnWidth))
      .onChange(value => save({ plannerColumnWidth: normalizePlannerColumnWidth(Number(value)) })));
    const capacities = advancedSection(plannerPane, 'settings.plannerCapacity');
    capacities.createDiv({ cls: 'setting-item-description', text: t('settings.capacityHelp') });
    for (const key of Object.keys(weekdays) as PlannerWeekdayKey[]) {
      const day = t(weekdays[key]);
      const enabled = () => plannerCapacityDays(current().plannerCapacityByWeekday, current().plannerCapacityDays);
      const row = new Setting(capacities).setName(t("settings.plannerWeekdayMinutes", { day }));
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
        field.onChange(async value => {
          if (await save({ plannerCapacityByWeekday: { [key]: value } })) markEnabled();
        });
      });
    }
    new Setting(projectPane).setName(t('settings.projectLayout')).setHeading();
    ruleText(projectPane, t('settings.projectCoverFolder'), t("settings.projectCoverHelp"),
      current().projectCoverImageFolder, input => {
        const path = normalizeActiveWorkspaceSettings({projectCoverImageFolder: input}).projectCoverImageFolder;
        return path ? {projectCoverImageFolder: path} : undefined;
      }, t("settings.invalidVaultFolder"));
    new Setting(projectPane).setName(t('settings.projectFontSize')).setDesc(t('settings.projectFontSizeHelp')).addSlider(field => {
      field.setLimits(11, 24, 1).setValue(current().projectContextFontSize);
      field.sliderEl.setAttribute('aria-label',t('settings.projectFontSize'));
      showSliderValue(field, ' px');
      field.onChange(value => save({ projectContextFontSize: value }));
    });
    new Setting(projectPane).setName(t('settings.autoProjectColumns')).addToggle(field => field
      .setValue(current().projectGridAutoColumns).onChange(value => save({ projectGridAutoColumns: value })));
    new Setting(projectPane).setName(t('settings.projectColumns')).addDropdown(field => field
      .addOptions({ 2: '2', 3: '3', 4: '4', 5: '5', 6: '6' })
      .setValue(String(current().projectGridDensity))
      .onChange(value => save({ projectGridDensity: Number(value) as Settings['projectGridDensity'] })));
    const calendarColors = advancedSection(calendarPane, 'settings.calendarItems');
    const paletteHeader = new Setting(calendarColors).setName(t('settings.calendarItems')).setHeading()
      .setDesc(t('settings.calendarItemsHelp'));
    paletteHeader.controlEl.createSpan({ text: t('settings.color') });
    for (const key of ['keyEvent', 'projectDeadline', 'normal', 'important', 'routine', 'reviewProject', 'reviewCompleted', 'reviewUnfinished'] as const) {
      const row = new Setting(calendarColors).setName(t(calendarLabels[key]));
      row.controlEl.addClass("sws-calendar-color-control");
      row.addColorPicker(field => {
        field.setValue(current().calendarColors[key]).onChange(value => save({ calendarColors: { [key]: value } }));
        const input = row.controlEl.querySelector('input[type=color]');
        input?.setAttribute('data-color-key', key);
        input?.setAttribute('aria-label', t("settings.calendarColor", { label: t(calendarLabels[key]) }));
      });
    }
    new Setting(calendarColors).setName(t('settings.resetCalendarColors')).addButton(field => field.setButtonText(t('settings.reset')).onClick(async () => {
      if (await save({ calendarColors: { ...DEFAULT_CALENDAR_COLORS } })) this.update();
    }));
    this.reminder = mountTodoReminderSettings(panes.get('mail')!);
    const reminderError = el.querySelector<HTMLElement>('.sws-p3-reminder-error');
    if (reminderError) {
      this.reminderErrorObserver = new MutationObserver(() => {
        reminderError.hidden = !(reminderError.textContent ?? '').trim();
      });
      this.reminderErrorObserver.observe(reminderError, { childList: true, characterData: true, subtree: true });
    }
    if (!panes.get('mail')!.querySelector('.sws-p3-reminder')) {
      panes.get('mail')!.createDiv({ cls: 'sws-active-settings-empty',
        text: t('settings.mailUnavailable') });
    }
    updateView();
  }
  private disposeControls(): void {
    this.reminderErrorObserver?.disconnect();
    this.reminderErrorObserver = undefined;
    this.reminder?.dispose();
    this.reminder = undefined;
  }
  hide(): void {
    this.disposeControls();
    super.hide();
  }
}
