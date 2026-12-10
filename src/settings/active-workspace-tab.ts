import { createDetachedEl } from "../ui/create-detached-el";
import { handleAsyncAction } from "../ui/async-action";
import { PluginSettingTab, type SettingDefinitionItem, Setting, Notice, setIcon, type App, type Plugin } from 'obsidian';
import { DEFAULT_CALENDAR_COLORS, DEFAULT_SETTINGS, PLANNER_COLUMN_WIDTHS, normalizeCalendarColors, normalizeLightSurfaceColors, normalizePlannerCapacityByWeekday, normalizePlannerColumnWidth, type PlannerWeekdayKey, type SmartHomepageSettings, type CalendarColorKey, type LightSurfaceColorKey } from './model';
import { workspaceReviewLayers } from '../data/calendar-review';
import { mountTodoReminderSettings } from '../render/todo-reminder-panel';
import type { InteractionTraceEvent } from '../data/interaction-trace';
import { applyWorkspaceTypography, workspaceUiFont, WORKSPACE_FONT_DEFAULTS, WORKSPACE_FONT_FIELDS } from './workspace-typography';
import { isBrandingImagePath } from '../data/branding';
import { validateNotePath } from '../data/project-context-files';
import { mountPageOrder, mountShortcutRecorder } from './navigation-controls';
import { VaultImagePicker } from './vault-image-picker';
import type { FlashnoteShortcutPort } from '../focus/flashnote-shortcut-bridge';
import { orderedWorkspacePages } from '../render/primary-ribbon-navigation';
import { headingSubjectEquals } from '../utils/markdown';
import { normalizeDiaryFolder } from './diary-folder';
import { flashnoteEntry, flashnotePath, validDiaryHeading, validFlashnoteFilename } from './flashnote-rule';
import { readObsidianDiaryFolder } from './obsidian-diary-folder';
import { DEFAULT_FOCUS_ORB_APPEARANCE, normalizeFocusOrbAppearance, normalizeFocusOrbSize, type FocusOrbAppearance } from '../focus/orb-appearance';
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_NUMERIC_FONT, FOCUS_BODY_FONT_PRESETS, FOCUS_NUMERIC_FONT_PRESETS, normalizeFocusFontFamily, type FocusSingleFontPreset } from '../focus/display';
import { importTimerImage, normalizeTimerImage } from '../focus/timer-icon';
import { renderFocusOrbPreview } from './focus-orb-preview';
import { FOCUS_TIMER_DIMENSIONS, normalizeFocusTimerDimension } from '../focus/timer-window-size';
import { mountStandaloneSmartFocusSettings, type SmartFocusSettingsHost } from './smart-focus-settings';
import { isUiLanguage, UI_LANGUAGES, uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';

type Settings = SmartHomepageSettings;
type NestedSetting = 'calendarColors' | 'lightSurfaceColors' | 'plannerCapacityByWeekday' | 'focusOrbAppearance';
export type ActiveWorkspaceSettingsPatch = Partial<Omit<Settings, NestedSetting>> & {
  [Key in NestedSetting]?: Partial<Settings[Key]>;
};
export interface ActiveWorkspaceFlashnoteShortcutHost {
  globalFlashnoteShortcutStatus(): ReturnType<FlashnoteShortcutPort['getStatus']>;
  setGlobalFlashnoteShortcutEnabled(enabled: boolean): Promise<boolean>;
  updateGlobalFlashnoteShortcut(accelerator: string): Promise<boolean>;
}
export function mergeActiveWorkspaceSettings(current: Partial<Settings>, patch: ActiveWorkspaceSettingsPatch): Partial<Settings> {
  const next = { ...current, ...patch };
  for (const key of ['calendarColors', 'lightSurfaceColors', 'plannerCapacityByWeekday'] as const) {
    if (patch[key]) next[key] = { ...DEFAULT_SETTINGS[key], ...current[key], ...patch[key] };
  }
  if (patch.focusOrbAppearance) next.focusOrbAppearance = normalizeFocusOrbAppearance({
    ...DEFAULT_FOCUS_ORB_APPEARANCE, ...current.focusOrbAppearance, ...patch.focusOrbAppearance,
  });
  return normalizeActiveWorkspaceSettings(next);
}
const enums = {
  homepageFontFamily: { sp: '默认无衬线', obsidian: '跟随 Obsidian', wenkai: '文楷' },
  interfaceDensity: { compact: '紧凑', comfortable: '舒适' },
  feedbackAnimation: { off: '关闭', subtle: '轻微', moderate: '适中' },
} as const;
const openModes = { keep: '保留已有标签', 'replace-current': '替换当前标签', 'replace-all': '替换全部标签' } as const;
const flagKeys = ['flashnoteEnabled', 'interactionTraceEnabled', 'habitAllowBackfill', 'openOnStartup', 'openWhenEmpty', 'hideMainWorkspaceRail', 'workspaceRibbonEnabled', 'workspaceFloatEnabled', 'workspaceFloatPinned', 'progressAnimationEnabled', 'plannerQueueCollapsed',
  'calendarMonthShowKeyEvents', 'calendarProjectDeadlinesEnabled', 'calendarHideOtherRecipients', 'projectGridAutoColumns'] as const;
const weekdays: Record<PlannerWeekdayKey, string> = { mon: '周一', tue: '周二', wed: '周三', thu: '周四', fri: '周五', sat: '周六', sun: '周日' };
const colorKeys = ['accentColor', 'railFillColor', 'recordZeroColor'] as const;
const calendarLabels: Record<CalendarColorKey, string> = { keyEvent: '关键事件', normal: '普通待办', important: '重要待办', projectDeadline: '项目截止', routine: '重复待办',
  reviewProject: '已完成项目待办', reviewCompleted: '普通已完成待办', reviewUnfinished: '未完成事项' };
const surfaceLabels: Record<LightSurfaceColorKey, string> = { canvas: '画布', surface: '卡片', secondary: '次级背景' };

export function normalizeActiveWorkspaceSettings(raw: unknown): Partial<Settings> {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result: Partial<Settings> = {};
  if (isUiLanguage(data.uiLanguage)) result.uiLanguage = data.uiLanguage;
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
    result.flashnoteDisplayName = data.flashnoteDisplayName.trim().slice(0, 32) || '闪念';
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
const settingsGroups: { label: string; pages: ActiveSettingsCategory[] }[] = [
  { label: '工作台', pages: ['general', 'navigation', 'appearance'] },
  { label: '任务与项目', pages: ['planner', 'projects', 'calendar', 'habits', 'mail'] },
  { label: '记录与专注', pages: ['flashnote', 'focus'] },
  { label: '数据与备份', pages: ['data'] },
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

const activeSettingsCategories: { id: ActiveSettingsCategory; label: string; description: string }[] = [
  { id: 'habits', label: '习惯', description: '历史打卡和补记' },
  { id: 'general', label: '通用', description: '控制工作台何时打开，以及如何处理已有标签。' },
  { id: 'navigation', label: '导航页', description: '页面入口和题头菜单顺序。' },
  { id: 'appearance', label: '外观', description: '字体、题头、界面密度、配色和动画反馈。' },
  { id: 'flashnote', label: '闪念', description: '快速记录、写入位置、日记规则、小窗图标和系统快捷键。' },
  { id: 'focus', label: '番茄钟', description: '智能专注全局策略、计时器外观与高级参数。' },
  { id: 'planner', label: '规划', description: '调整日期列宽和每日可用容量。' },
  { id: 'projects', label: '项目', description: '卡片布局与执行页正文。' },
  { id: 'calendar', label: '日历', description: '月历与回顾的事项配色。' },
  { id: 'data', label: '数据目录', description: '日记和项目资料目录、完整备份和本地行为记录。' },
  { id: 'mail', label: '提醒', description: '连接邮箱、设置收件人和默认提醒方式。' },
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
    status.textContent = this.failedKeys.size ? '部分设置保存失败，请重试' :
      this.pendingSaves ? '正在保存…' : '已保存';
  }
  private readonly read: () => Partial<Settings>;
  private readonly save: (patch: ActiveWorkspaceSettingsPatch) => Promise<void>;
  private readonly flashnoteShortcutHost?: ActiveWorkspaceFlashnoteShortcutHost;
  constructor(app: App, plugin: Plugin, read: () => Partial<Settings>,
    save: (patch: ActiveWorkspaceSettingsPatch) => Promise<void>,
    flashnoteShortcutHost?: ActiveWorkspaceFlashnoteShortcutHost, private readonly smartFocusHost?: SmartFocusSettingsHost,
    private readonly readActivity?: () => Promise<InteractionTraceEvent[]>,
    private readonly hasDiaryBinding?: () => boolean) {
    super(app, plugin);
    this.read = read;
    this.save = save;
    this.flashnoteShortcutHost = flashnoteShortcutHost;
    const previous: unknown = app.loadLocalStorage('smart-workspace-desktop.settings-page');
    const savedCategory = activeSettingsCategories.find(category => category.id === previous);
    if (savedCategory) this.activeCategory = savedCategory.id;
  }
  focusDiaryFolder(): void {
    this.containerEl.querySelector<HTMLInputElement>('[aria-label="日记目录"]')?.focus();
  }
  selectCategory(category: ActiveSettingsCategory): void {
    this.activeCategory = category;
    this.searchQuery = '';
    if (this.containerEl.isConnected) this.update();
  }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [{
      name: t('settings.workspace'),
      aliases: activeSettingsCategories.flatMap(category => [category.label, category.description]),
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
    const status = toolbar.createSpan({ cls: 'sws-active-settings-status', text: '修改自动保存',
      attr: { role: 'status', 'aria-live': 'polite' } });
    this.saveStatusEl = status;
    this.updateSaveStatus();
    const shell = el.createDiv('sws-active-settings-shell');
    const nav = shell.createEl('nav', { cls: 'sws-active-settings-nav', attr: { 'aria-label': '设置分类' } });
    const subnav = shell.createEl('nav', { cls: 'sws-settings-subnav', attr: { 'aria-label': '组内设置' } });
    const choose = (category: ActiveSettingsCategory) => {
      this.activeCategory = category;
      this.app.saveLocalStorage('smart-workspace-desktop.settings-page', category);
      this.searchQuery = search.value = '';
      updateView();
    };
    const groupButtons = settingsGroups.map(group => {
      const button = nav.createEl('button', { text: group.label, attr: { type: 'button' } });
      button.onclick = () => choose(group.pages.includes(this.activeCategory) ? this.activeCategory : group.pages[0]);
      return button;
    });
    const content = shell.createDiv('sws-active-settings-content');
    const panes = new Map<ActiveSettingsCategory, HTMLElement>();
    const navButtons = new Map<ActiveSettingsCategory, HTMLButtonElement>();
    for (const category of activeSettingsCategories) {
      const categoryLabel = category.id === 'general' ? t('settings.general') : category.label;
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
      text: '没有找到匹配设置，请尝试其他关键词。' });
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
      for (const [details, open] of openBeforeSearch) details.open = open;
      openBeforeSearch.clear();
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
        const related = label === '保存邮箱配置' ? connectionMatches : label === '保存模板' && templateMatches;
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
    const updateView = () => {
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
        const categoryMatch = !!query && [category.label, category.description]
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
    };
    search.addEventListener('input', () => { this.searchQuery = search.value; updateView(); });
    search.addEventListener('keydown', event => {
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
        if (isLatestFailure) new Notice('未能保存设置，已保留当前输入。');
        return false;
      } finally {
        this.pendingSaves--;
        this.updateSaveStatus();
      }
    };
    // SW-040: a transient advanced editor with an actual 60-unit SVG preview.
    // The preview is local to this settings tab; the FocusController never
    // receives simulated progress, and only committed values are persisted.
    const focusPage = panes.get('focus')!;
    if (this.smartFocusHost) mountStandaloneSmartFocusSettings(focusPage, current, this.smartFocusHost);
    const focusPane = focusPage.createDiv('sws-focus-appearance');
    new Setting(focusPane).setName('番茄外观').setHeading();
    let preview = () => {};
    new Setting(focusPane).setName('计时图标').setDesc('项目优先时，无项目图标的专注使用默认图标。')
      .addDropdown(field => field.addOptions({ project: '优先使用项目图标', default: '始终使用默认图标' })
        .setValue(current().focusIconMode ?? 'project')
        .onChange(value => save({ focusIconMode: value === 'default' ? 'default' : 'project' })));
    const imageRow = new Setting(focusPane).setName('默认图标').setDesc('PNG、JPEG 或 WebP，最多 5 MB。');
    const upload = imageRow.controlEl.createEl('input', { type: 'file' });
    upload.hidden = true;
    upload.accept = 'image/png,image/jpeg,image/webp';
    upload.onchange = async () => {
      const file = upload.files?.[0]; upload.value = '';
      if (!file) return;
      try {
        const image = await importTimerImage(file);
        if (await save({ focusIconImage: image })) this.update();
      } catch (error) { new Notice(error instanceof Error ? error.message : '读取图标失败。'); }
    };
    imageRow.addButton(button => button.setButtonText('上传图片').onClick(() => upload.click()));
    if (current().focusIconImage) imageRow.addButton(button => button.setButtonText('恢复默认').onClick(async () => {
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
        for (const preset of presets) options[preset.id] = preset.label;
        options.custom = '自定义';
        field.addOptions(options).setValue(presets.find(preset => preset.family === family)?.id ?? 'custom');
        field.selectEl.setAttribute('aria-label', label + '预设');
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
        field.setValue(family).setPlaceholder('字体名称或 CSS 字体栈');
        field.inputEl.maxLength = 180;
        field.inputEl.setAttribute('aria-label', label + '自定义字体');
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
    addFocusFontSetting('focusFontCjk', '正文字体',
      '统一应用于启动窗、计时窗和结算窗的标题、任务名、说明、按钮与备注。',
      FOCUS_BODY_FONT_PRESETS, DEFAULT_FOCUS_CJK_FONT);
    addFocusFontSetting('focusFontNumeric', '数字字体',
      '统一应用于计时、时长参数、累计时长与圆环数字；数字保持等宽对齐。',
      FOCUS_NUMERIC_FONT_PRESETS, DEFAULT_FOCUS_NUMERIC_FONT);
    for (const [key, label] of [
      ['focusCompactWidth', '横向计时窗长度'],
      ['focusSidebarHeight', '纵向计时窗高度'],
    ] as const) {
      const { min, max, initial } = FOCUS_TIMER_DIMENSIONS[key];
      new Setting(focusPane).setName(label).setDesc(`${min}–${max} px，默认 ${initial} px。`)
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
    previewHeader.createEl('strong', { text: '实时圆环预览' });
    previewHeader.createSpan({ text: '24:17 · 剩余 47% · 不影响真实计时' });
    const previewStages = previewSection.createDiv({ cls: 'sws-focus-orb-preview-stages' });
    const makeStage = (dark: boolean): HTMLElement => {
      const shell = previewStages.createDiv({
        cls: 'sws-focus-orb-preview-stage ' + (dark ? 'is-dark' : 'is-light'),
      });
      shell.createSpan({ cls: 'sws-focus-orb-preview-stage-caption', text: dark ? '深色背景' : '浅色背景' });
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
    const sizeSetting = new Setting(focusPane).setName('圆环大小')
      .setDesc('普通设置 · 48–120px，默认 60px。拖动时先实时预览，松开后保存并调整悬浮窗。');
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
    new Setting(focusPane).setName('跟随 Obsidian 主题色')
      .setDesc('默认开启。关闭后使用下方自定义颜色；切回主题时不会丢失颜色。')
      .addToggle(field => field.setValue(followTheme).onChange(value => {
        followTheme = value; preview(); void save({ focusOrbFollowTheme: value });
      }));
    const advanced = focusPane.createEl('details', { cls: 'sws-focus-orb-advanced' });
    advanced.createEl('summary', { text: '高级外观参数（实验性）' });
    advanced.createDiv({ cls: 'sws-focus-orb-advanced-description',
      text: '实时修改圆环几何、数字尺寸、位置及颜色；展开状态是临时的，关闭设置后自动收起。' });
    const setAppearance = <K extends keyof FocusOrbAppearance>(key: K, value: FocusOrbAppearance[K]) => {
      orbAppearance = normalizeFocusOrbAppearance({ ...orbAppearance, [key]: value });
      preview();
    };
    const saveAppearance = <K extends keyof FocusOrbAppearance>(key: K) => {
      void save({ focusOrbAppearance: { [key]: orbAppearance[key] } });
    };
    new Setting(advanced).setName('显示外轨').setDesc('默认关闭；关闭后彻底不绘制外轨线条。')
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
    numericField('innerRadius', '内环半径', 21, 26.2, .1, ' px');
    numericField('innerStroke', '内环线宽', 1.5, 5.6, .1, ' px');
    numericField('angularGapDegrees', '顶部缺口', 0, 54, 1, '°');
    numericField('unfilledTrackOpacity', '空轨不透明度', 0, 100, 5, '%');
    numericField('outerRadius', '外轨半径（启用时）', 26.8, 28.8, .1, ' px');
    numericField('outerStroke', '外轨线宽（启用时）', .4, 2.8, .1, ' px');
    numericField('clockRequestedSize', '数字字号', 12, 18, .5, ' px');
    numericField('clockWeight', '数字字重', 500, 800, 50, '');
    numericField('clockVisualCenterY', '数字视觉中心 Y', 30, 42, .5, ' px');
    numericField('iconSize', '番茄尺寸', 8, 16, .5, ' px');
    numericField('iconTop', '番茄顶部 Y', 10, 22, .5, ' px');
    numericField('bubbleTailSize', '气泡根大小', 6, 18, 1, ' px');
    for (const [key, title] of [
      ['progressColor', '进度弧颜色'],
      ['trackColor', '空轨颜色'],
      ['outerColor', '外轨颜色'],
      ['faceColor', '圆面颜色'],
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
    new Setting(advanced).setName('恢复推荐外观')
      .setDesc('恢复已确认的 60px 无外轨方案；不会修改当前计时。')
      .addButton(field => field.setButtonText('恢复外观').onClick(async () => {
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
    new Setting(openingPane).setName('启动与标签').setHeading();
    for (const [key, label, description] of [
      ['openOnStartup', '启动时打开', 'Obsidian 启动后自动打开工作台。'],
      ['openWhenEmpty', '空标签时打开', '主窗口只剩一个空标签时自动打开工作台。'],
    ] as const) {
      new Setting(openingPane).setName(label).setDesc(description).addToggle(toggle => toggle
        .setValue(current()[key]).onChange(value => { void save({ [key]: value }); }));
    }
    for (const [key, label] of [['startupOpenMode', '启动打开方式'], ['manualOpenMode', '手动打开方式']] as const) {
      new Setting(openingPane).setName(label).addDropdown(dropdown => dropdown.addOptions(openModes)
        .setValue(current()[key]).onChange(value => { void save({ [key]: value }); }));
    }
    new Setting(panes.get('habits')!).setName('允许补打卡').setDesc('可补记或修改有效计划日内的历史记录，未来日期不可打卡。').addToggle(toggle => toggle.setValue(current().habitAllowBackfill === true).onChange(value => { void save({habitAllowBackfill:value}); }));
    const navigationPane = panes.get('navigation')!;
    const flashnotePane = panes.get('flashnote')!;
    const appearancePane = panes.get('appearance')!;
    const projectPane = panes.get('projects')!;
    const plannerPane = panes.get('planner')!;
    const calendarPane = panes.get('calendar')!;
    new Setting(navigationPane).setName('页面入口').setHeading();
    new Setting(navigationPane).setName('左侧导航图标').setDesc('在 Obsidian 左侧显示工作台各页面的入口。图标顺序由 Obsidian 管理。')
      .addToggle(field => field.setValue(current().workspaceRibbonEnabled).onChange(value => save({ workspaceRibbonEnabled: value })));
    const orderSetting = new Setting(navigationPane).setName('题头菜单顺序').setDesc('拖动页面，或用箭头调整顺序。');
    orderSetting.settingEl.addClass('sws-stacked-setting');
    mountPageOrder(orderSetting.controlEl, () => current().workspacePageOrder, ids => save({ workspacePageOrder: ids }));
    const dataPane = panes.get('data')!;
    new Setting(dataPane).setName('资料目录').setHeading();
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
    const diarySetting = new Setting(dataPane).setName('日记目录').setDesc('闪念、专注日记和日历共用此目录。输入库内路径，或明确选择库根目录。')
      .addText(field => {
        suggestFolders(field.inputEl);
        field.inputEl.setAttribute('aria-label', '日记目录');
        field.setValue(current().diaryFolder).setPlaceholder('例如 日记/每日');
        field.inputEl.addEventListener('change', () => {
          const value = field.getValue();
          if (normalizeActiveWorkspaceSettings({ diaryFolder: value }).diaryFolder === undefined) {
            new Notice('请输入库内的相对目录。');
            return;
          }
          void save({ diaryFolder: value }).then(ok => { if (ok) this.update(); });
        });
      })
      .addButton(button => button.setButtonText('使用库根目录').onClick(async () => {
        if (await save({ diaryFolder: '' })) this.update();
      }))
      .addButton(button => button.setButtonText('使用 Obsidian 日记目录').onClick(async () => {
        try {
          const folder = await readObsidianDiaryFolder(this.app.vault.adapter, this.app.vault.configDir, true);
          if (folder === undefined) throw new Error('Obsidian 日记目录格式无效');
          if (await save({ diaryFolder: folder })) this.update();
        } catch {
          new Notice('未找到有效的 Obsidian 日记配置。请选择库内目录或点击「使用库根目录」。');
        }
      }));
    diarySetting.settingEl.addClass('sws-stacked-setting');
    ruleText(dataPane, '新建日记模板', '填写库内 Markdown 模板路径。留空或找不到模板时，只初始化日期属性，所需段落在写入时创建。',
      current().diaryTemplatePath, input => {
        const path = normalizeActiveWorkspaceSettings({diaryTemplatePath: input}).diaryTemplatePath;
        return path !== undefined && (!path || this.app.vault.getMarkdownFiles().some(f => f.path === path)) ? { diaryTemplatePath: path } : undefined;
      }, '请选择库内已有的 .md 文件，或留空使用最简日记。');
    new Setting(dataPane).setName('项目文件夹')
      .setDesc('新建项目会在此目录下创建项目文件夹、同名项目笔记和上下文笔记。改目录后重开 Obsidian 生效，已有笔记需另行移动。')
      .addText(field => {
        field.setValue(current().projectFolder).setPlaceholder(DEFAULT_SETTINGS.projectFolder);
        suggestFolders(field.inputEl);
        field.inputEl.setAttribute('aria-label', '项目文件夹');
        field.inputEl.addEventListener('change', handleAsyncAction(async () => {
          const input = field.getValue();
          const projectFolder = normalizeActiveWorkspaceSettings({ projectFolder: input }).projectFolder;
          if (!projectFolder) {
            field.setValue(current().projectFolder);
            new Notice('请输入有效的库内项目文件夹路径。');
            return;
          }
          if (await save({ projectFolder }) && field.getValue() === input) field.setValue(projectFolder);
        }));
      });
    new Setting(dataPane).setName('备份与恢复').setHeading();
    new Setting(dataPane).setName('工作台数据').setDesc('待办、习惯、专注等数据位于库根目录的 .smart-workspace。日记和项目笔记使用各自的资料目录。');
    new Setting(dataPane).setName('完整备份').setDesc('关闭 Obsidian 后，一起备份整个库（含隐藏目录和插件配置）以及 %LOCALAPPDATA%\\SmartWorkSpace\\SingleMachineTodo 下的待办确认记录。恢复时使用同一 Windows 用户和原库路径。');
    new Setting(dataPane).setName('行为分析').setHeading();
    new Setting(dataPane).setName('本地行为记录')
      .setDesc('记录工作台页面访问及停留时间、待办操作类型和专注事件，按月写入 .smart-workspace/telemetry。关闭后历史保留。')
      .addToggle(toggle => toggle.setValue(current().interactionTraceEnabled === true)
        .onChange(value => { void save({ interactionTraceEnabled: value }); }));
    const analysis = new Setting(dataPane).setName('最近 30 天的行为')
      .setDesc('按需汇总本库的行为记录。每条原始记录也可从本地 JSONL 文件读取。');
    analysis.addButton(button => button.setButtonText('查看统计').setDisabled(!this.readActivity).onClick(async () => {
      button.setDisabled(true);
      try {
        const events = await this.readActivity!();
        const opens = events.filter(event => event.event === 'surface-open').length;
        const minutes = Math.round(events.reduce((total, event) =>
          total + (event.event === 'surface-close' ? event.durationMs ?? 0 : 0), 0) / 60000);
        const actions = events.filter(event => event.category === 'execution').length;
        const latest = events.at(-1);
        analysis.setDesc(latest ? `页面访问 ${opens} 次，停留 ${minutes} 分钟，执行事件 ${actions} 条。最后记录于 ${new Date(latest.timestamp).toLocaleString()}。` : '最近 30 天没有行为记录。');
      } catch { analysis.setDesc('行为记录读取失败，请检查库目录后重试。'); }
      finally { button.setDisabled(false); }
    }));
    new Setting(appearancePane).setName('题头').setHeading();
    new Setting(appearancePane).setName('副标题').addText(field => field
      .setValue(current().headerKicker).setPlaceholder('工作台').onChange(value => save({ headerKicker: value })));
    const titleText = [current().titlePrimary, current().titleSecondary].map(part => part.trim()).filter(Boolean).join(' ');
    new Setting(appearancePane).setName('标题').addText(field => {
      field.inputEl.maxLength = 161;
      field.setValue(titleText).setPlaceholder('Smart WorkSpace')
        .onChange(value => save({ titlePrimary: value, titleSecondary: '' }));
    });
    let imagePath: HTMLInputElement;
    new Setting(appearancePane).setName('插图')
      .addDropdown(field => field.addOptions({ default: '默认插图', custom: '库内图片', hidden: '不显示' })
        .setValue(current().brandingMode).onChange(value => save({ brandingMode: value as Settings['brandingMode'] })))
      .addText(field => {
        field.setValue(current().brandingImagePath).setPlaceholder('未选择 Vault 图片');
        imagePath = field.inputEl; imagePath.readOnly = true; imagePath.setAttribute('aria-label', '右侧插图路径');
      })
      .addButton(button => button.setButtonText('选择图片').onClick(() => {
        new VaultImagePicker(this.app, file => {
          imagePath.value = file.path;
          void save({ brandingMode: 'custom', brandingImagePath: file.path }).then(() => this.update());
        }).open();
      }));
    new Setting(flashnotePane).setName('记录与写入').setHeading();
    new Setting(flashnotePane).setName('启用闪念')
      .setDesc('随手记录想法，按提交时间追加到当天日记。关闭后暂停闪念小窗和系统快捷键，已保存的笔记仍可阅读。')
      .addToggle(toggle => toggle.setValue(current().flashnoteEnabled).onChange(async value => {
        if (await save({ flashnoteEnabled: value })) this.update();
      }));
    ruleText(flashnotePane, '闪念文件名', '用 {date} 表示提交日期。默认 {date}.md 写入日记；例如 闪念-{date}.md 会单独建档，日历和专注仍使用原日记。',
      current().flashnoteFilename, input => validFlashnoteFilename(input) ? {flashnoteFilename: input} : undefined,
      '请输入含一个 {date} 的 Markdown 文件名，例如 闪念-{date}.md。');
    ruleText(flashnotePane, '写入段落', '输入 Markdown 标题，例如 ## 灵感。修改后用于新闪念和专注日记摘要，已有记录保留原位。',
      current().flashnoteHeadings[0], input => validDiaryHeading(input) && !headingSubjectEquals(input, current().todoHeading.replace(/^#+\s*/, ''))
        ? {flashnoteHeadings: [input, ...current().flashnoteHeadings.filter(h => h !== input)]} : undefined,
      '请输入一行 Markdown 标题，例如 ## 灵感，并避开旧版待办专用标题。');
    new Setting(flashnotePane).setName('闪念时间格式').addDropdown(field => field
      .addOptions({bold: '加粗时间', plain: '普通时间', none: '只写正文'}).setValue(current().flashnoteTimeStyle)
      .onChange(async value => { if (await save({flashnoteTimeStyle: value as Settings['flashnoteTimeStyle']})) this.update(); }));
    const bound = this.hasDiaryBinding?.() ?? current().diaryFolder !== undefined;
    new Setting(flashnotePane).setName('闪念写入位置')
      .setDesc(bound ? `今天写入 ${flashnotePath(current(), new Date())}，段落为「${current().flashnoteHeadings[0] ?? '# 2 浮记'}」。示例：${flashnoteEntry(current(), "我的想法", new Date())}。`
        : '尚未绑定日记目录。选择目录后即可保存闪念。')
      .addButton(button => button.setButtonText('设置日记目录').onClick(() => {
        this.selectCategory('data');
        this.focusDiaryFolder();
      }));
    new Setting(flashnotePane).setName('小窗外观').setHeading();
    new Setting(flashnotePane).setName('闪念名称').addText(field => {
      field.setValue(current().flashnoteDisplayName).setPlaceholder('闪念');
      field.inputEl.maxLength = 32;
      field.inputEl.addEventListener('change', () => {
        const name = field.getValue().trim() || '闪念';
        field.setValue(name);
        void save({ flashnoteDisplayName: name });
      });
    });
    new Setting(flashnotePane).setName('闪念图标')
      .setDesc(current().quickCaptureIdentityMode === 'custom' ? current().quickCaptureIdentityImagePath : '默认使用 Obsidian 的紫色图标。')
      .addButton(button => button.setButtonText('选择库内图片').onClick(() => {
        new VaultImagePicker(this.app, file => {
          void save({ quickCaptureIdentityMode: 'custom', quickCaptureIdentityImagePath: file.path }).then(() => this.update());
        }, file => /\.(png|jpe?g|gif|ico)$/i.test(file.path)).open();
      }))
      .addButton(button => button.setButtonText('使用默认图标').onClick(() =>
        void save({ quickCaptureIdentityMode: 'default' }).then(() => this.update())));
    new Setting(flashnotePane).setName('快捷键').setHeading();
    const shortcutHost = this.flashnoteShortcutHost;
    const shortcutStatus = shortcutHost?.globalFlashnoteShortcutStatus()
      ?? { enabled: false, supported: false, registered: false, accelerator: '' };
    const shortcutDescription = !current().flashnoteEnabled ? '闪念已关闭，快捷键暂停使用。' : !shortcutStatus.supported ? 'Focus Host 不可用或当前平台不支持全局快捷键。'
      : !shortcutStatus.accelerator ? '尚未注册。先录入组合键，再打开右侧开关。'
      : shortcutStatus.registered ? '此组合键已注册。'
      : shortcutStatus.enabled ? '当前库未取得此组合键。多库同时打开时，请为每个库选择不同的键位。'
      : '已关闭。';
    const saveShortcut = async (update: () => Promise<boolean>) => {
      try {
        if (!await update()) new Notice('闪念快捷键未保存，请检查组合键是否有效或已被占用。');
      } catch (error) {
        new Notice(`闪念快捷键保存失败：${error instanceof Error ? error.message : String(error)}`);
      }
      this.update();
    };
    const shortcutSetting = new Setting(flashnotePane)
      .setName('全局闪念快捷键')
      .setDesc(shortcutDescription);
    mountShortcutRecorder(shortcutSetting.controlEl, shortcutStatus.accelerator, current().flashnoteEnabled && !!shortcutHost && shortcutStatus.supported,
      async value => { if (shortcutHost) await saveShortcut(() => shortcutHost.updateGlobalFlashnoteShortcut(value)); });
    shortcutSetting.addToggle(field => {
      field.toggleEl.setAttribute('aria-label', '启用全局闪念快捷键');
      field.setValue(shortcutStatus.enabled).setDisabled(!shortcutStatus.accelerator || !current().flashnoteEnabled || !shortcutHost || !shortcutStatus.supported);
      field.onChange(value => {
        if (shortcutHost) void saveShortcut(() => shortcutHost.setGlobalFlashnoteShortcutEnabled(value));
      });
    });
    new Setting(appearancePane).setName('字体').setHeading().setDesc('输入格式："字体一","字体二"。从左到右匹配，留空继承。');
    for (const [key, label] of WORKSPACE_FONT_FIELDS) {
      new Setting(appearancePane).setName(label).addText(field => {
        field.setValue(key === 'workspaceUiFontFamily' ? workspaceUiFont(current()) : current()[key]);
        field.setPlaceholder('输入已安装的字体名称');
        field.inputEl.setAttribute('aria-label', label);
        field.inputEl.maxLength = 200;
        field.inputEl.addEventListener('change', () => { void save({ [key]: field.getValue() }); });
      });
    }
    new Setting(appearancePane).setName('工作台字号').addSlider(field => {
      field.setLimits(11, 24, 1).setValue(current().homepageFontSize);
      showSliderValue(field, ' px');
      field.onChange(value => save({ homepageFontSize: value }));
    });
    new Setting(appearancePane).setName('界面布局').setHeading();
    new Setting(appearancePane).setName('卡片间距').addDropdown(field => field.addOptions(enums.interfaceDensity)
      .setValue(current().interfaceDensity).onChange(value => save({ interfaceDensity: value as Settings['interfaceDensity'] })));
    new Setting(appearancePane).setName('数量待办图标')
      .addDropdown(field => field.addOptions({ growth: '增长（默认）', ruler: '度量', gauge: '仪表' })
        .setValue(current().quantityTodoIcon)
        .onChange(value => save({ quantityTodoIcon: value as Settings['quantityTodoIcon'] })));
    new Setting(appearancePane).setName('工作台配色').setHeading();
    const comparisons = appearancePane.createDiv('sws-palette-comparison');
    const sample = (label: string, settings: Settings) => {
      const pane = comparisons.createDiv('sws-palette-sample');
      pane.createEl('strong', { text: label });
      const frame = pane.createDiv('sws-palette-frame');
      setIcon(frame.createSpan('sws-palette-rail'), 'calendar-days');
      const card = frame.createDiv('sws-palette-card');
      card.createEl('b', { text: '今日待办' });
      const task = card.createDiv();
      setIcon(task.createSpan(), 'circle-check');
      task.createSpan({text: '整理项目资料'});
      task.createEl('small', { text: '0', attr: { title: '已记录的零值' } });
      const paint = (values: Settings) => {
        const props = {canvas: values.lightSurfaceColors.canvas, card: values.lightSurfaceColors.surface,
          secondary: values.lightSurfaceColors.secondary, accent: values.accentColor || 'var(--interactive-accent)',
          rail: values.railFillColor || 'var(--background-secondary)', zero: values.recordZeroColor};
        for (const [name, color] of Object.entries(props)) frame.style.setProperty('--preview-' + name, color);
      };
      paint(settings);
      return paint;
    };
    sample('默认配色', DEFAULT_SETTINGS);
    const repaint = sample('当前配色', current());
    const saveColor = async (patch: ActiveWorkspaceSettingsPatch) => {
      const saving = save(patch);
      repaint(current());
      await saving;
      repaint(current());
    };
    for (const [key, label, fallback] of [['accentColor', '强调色', DEFAULT_SETTINGS.accentColor], ['railFillColor', '导航栏颜色', '#e7e9e8']] as const) {
      new Setting(appearancePane).setName(label).addColorPicker(field => field.setValue(current()[key] || fallback)
        .onChange(value => saveColor({ [key]: value }))).addButton(field => field.setButtonText('跟随主题')
        .onClick(async () => { if (await save({ [key]: '' })) this.update(); }));
    }
    new Setting(appearancePane).setName('项目数据 · 零值标记色').setDesc('仅用于已记录的 0；未填写的日期保持空白。')
      .addColorPicker(field => field.setValue(current().recordZeroColor || '#ba7832').onChange(value => saveColor({ recordZeroColor: value })))
      .addButton(field => field.setButtonText('恢复默认').onClick(async () => { if (await save({ recordZeroColor: '#ba7832' })) this.update(); }));
    for (const key of Object.keys(surfaceLabels) as LightSurfaceColorKey[]) {
      const row = new Setting(appearancePane).setName('浅色主题 · ' + surfaceLabels[key]);
      row.addColorPicker(picker => {
        picker.setValue(current().lightSurfaceColors[key])
          .onChange(value => saveColor({ lightSurfaceColors: { [key]: value } }));
        row.addButton(button => button.setButtonText('恢复默认').setTooltip('恢复' + surfaceLabels[key] + '的默认颜色')
          .onClick(async () => {
            const value = DEFAULT_SETTINGS.lightSurfaceColors[key];
            picker.setValue(value);
            await saveColor({ lightSurfaceColors: { [key]: value } });
          }));
      });
    }
    new Setting(appearancePane).setName('动效').setHeading();
    new Setting(appearancePane).setName('启用反馈动效').setDesc('控制项目进度条过渡及完成反馈。').addToggle(field => field.setValue(current().progressAnimationEnabled)
      .onChange(value => save({ progressAnimationEnabled: value, feedbackAnimation: value && current().feedbackAnimation === 'off' ? 'moderate' : current().feedbackAnimation })));

    new Setting(appearancePane).setName('进度变化时长').addSlider(field => {
      field.setLimits(0, 1500, 10).setValue(current().progressAnimationDuration);
      showSliderValue(field, ' ms');
      field.onChange(value => save({ progressAnimationDuration: value }));
    });

    new Setting(plannerPane).setName('规划表布局').setHeading();
    new Setting(plannerPane).setName('日期列宽').setDesc('列越宽，单行能显示的任务标题越长。').addDropdown(field => field
      .addOptions(Object.fromEntries(PLANNER_COLUMN_WIDTHS.map(width => [String(width), width ? width + ' px' : '自适应'])))
      .setValue(String(current().plannerColumnWidth))
      .onChange(value => save({ plannerColumnWidth: normalizePlannerColumnWidth(Number(value)) })));
    new Setting(plannerPane).setName('规划表每日容量').setHeading();
    for (const key of Object.keys(weekdays) as PlannerWeekdayKey[]) {
      new Setting(plannerPane).setName(weekdays[key] + '（分钟）').addSlider(field => {
        field.setLimits(0, 1440, 15).setValue(current().plannerCapacityByWeekday[key]);
        showSliderValue(field, ' min');
        field.onChange(value => save({ plannerCapacityByWeekday: { [key]: value } }));
      });
    }
    new Setting(projectPane).setName('项目卡片与执行页').setHeading();
    ruleText(projectPane, '项目封面目录', '封面选择器从此目录及子目录列出已有图片。选择后，项目笔记保存图片引用。',
      current().projectCoverImageFolder, input => {
        const path = normalizeActiveWorkspaceSettings({projectCoverImageFolder: input}).projectCoverImageFolder;
        return path ? {projectCoverImageFolder: path} : undefined;
      }, '请输入有效的库内目录。');
    new Setting(projectPane).setName('项目上下文字号').setDesc('调整执行页左栏的正文，阅读和编辑共用。').addSlider(field => {
      field.setLimits(11, 24, 1).setValue(current().projectContextFontSize);
      field.sliderEl.setAttribute('aria-label','项目上下文字号');
      showSliderValue(field, ' px');
      field.onChange(value => save({ projectContextFontSize: value }));
    });
    new Setting(projectPane).setName('自动调整项目卡片列数').addToggle(field => field
      .setValue(current().projectGridAutoColumns).onChange(value => save({ projectGridAutoColumns: value })));
    new Setting(projectPane).setName('固定项目列数').addDropdown(field => field
      .addOptions({ 2: '2', 3: '3', 4: '4', 5: '5', 6: '6' })
      .setValue(String(current().projectGridDensity))
      .onChange(value => save({ projectGridDensity: Number(value) as Settings['projectGridDensity'] })));
    const paletteHeader = new Setting(calendarPane).setName('事项').setHeading()
      .setDesc('在日历顶部的「显示」菜单中选择要展示的事项。');
    paletteHeader.controlEl.createSpan({ text: '颜色' });
    for (const key of ['keyEvent', 'projectDeadline', 'normal', 'important', 'routine', 'reviewProject', 'reviewCompleted', 'reviewUnfinished'] as const) {
      const row = new Setting(calendarPane).setName(calendarLabels[key]);
      row.controlEl.addClass("sws-calendar-color-control");
      row.addColorPicker(field => {
        field.setValue(current().calendarColors[key]).onChange(value => save({ calendarColors: { [key]: value } }));
        const input = row.controlEl.querySelector('input[type=color]');
        input?.setAttribute('data-color-key', key);
        input?.setAttribute('aria-label', calendarLabels[key] + '颜色');
      });
    }
    new Setting(calendarPane).setName('恢复日历默认配色').addButton(field => field.setButtonText('恢复默认').onClick(async () => {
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
        text: '邮件提醒服务尚未初始化；请检查插件加载状态。' });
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
