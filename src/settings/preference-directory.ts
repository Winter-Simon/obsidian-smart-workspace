import { statisticsFields } from './statistics-appearance';
import { messages } from '../i18n/catalog';
import type { MessageKey } from '../i18n/messages';
import { orderedWorkspacePages } from '../render/primary-ribbon-navigation';
import { journalRule } from '../focus/journal-rule';
import { DEFAULT_REMINDER_SETTINGS, type ReminderSettings } from '../todo/reminder-config';
import { workspaceReviewLayers } from '../data/calendar-review';
import { DEFAULT_SETTINGS, plannerCapacityDays, type SmartHomepageSettings, type PlannerWeekdayKey } from './model';
import { WORKSPACE_FONT_DEFAULTS, WORKSPACE_FONT_FIELDS, workspaceUiFont } from './workspace-typography';
import { desktopDefaults, desktopLanguage } from './desktop-startup';
import type { ActiveWorkspaceSettingsPatch } from './active-workspace-tab';
import type { SmartFocusProductPatch } from './smart-focus-settings';

export const pages = {
  home: ['settings.workspace','sun','prefs.general'],
  tasks: ['prefs.tasks','check-square','prefs.tasksHint'],
  calendar: ['prefs.calendar','calendar-days','prefs.calendarHint'],
  projects: ['navigation.projects','folder-kanban','prefs.projectsHint'],
  habits: ['navigation.habits','sprout','prefs.habitsHint'],
  focus: ['settings.pomodoro','timer','prefs.focusHint'],
  flashnote: ['settings.quickCapture','notebook-pen','prefs.captureHint'],
  appearance: ['prefs.look','panels-top-left','prefs.lookHint'],
  data: ['prefs.data','database','prefs.dataHint'],
} as const satisfies Record<string, readonly [MessageKey, string, MessageKey]>;
export type PreferencePage = keyof typeof pages;
export const calendarLabels = {
  keyEvent:'calendar.keyEvents', projectDeadline:'calendar.projectDeadline', normal:'settings.calendarNormalTask',
  important:'settings.calendarImportantTask', routine:'settings.calendarRecurringTask',
  reviewProject:'calendar.completedProjectTasks', reviewCompleted:'calendar.completedRegular', reviewUnfinished:'calendar.openTasks',
} as const satisfies Record<keyof SmartHomepageSettings['calendarColors'], MessageKey>;
export const weekdays = {
  mon: 'planner.monday', tue: 'planner.tuesday', wed: 'planner.wednesday', thu: 'planner.thursday',
  fri: 'planner.friday', sat: 'planner.saturday', sun: 'planner.sunday',
} as const satisfies Record<PlannerWeekdayKey, MessageKey>;
export const orbLabels = {
  outerVisible:'settings.showOuterTrack', innerRadius:'settings.innerRadius', innerStroke:'settings.innerStroke',
  angularGapDegrees:'settings.angularGap', unfilledTrackOpacity:'settings.trackOpacity', outerRadius:'settings.outerRadius',
  outerStroke:'settings.outerStroke', clockRequestedSize:'settings.clockSize', clockWeight:'settings.clockWeight',
  clockVisualCenterY:'settings.clockY', iconSize:'settings.iconSize', iconTop:'settings.iconY', bubbleTailSize:'settings.bubbleTail',
  progressColor:'settings.progressColor', trackColor:'settings.trackColor', outerColor:'settings.outerColor', faceColor:'settings.faceColor',
} as const;
type Owner = 'workspace' | 'focus' | 'shortcut' | 'mail' | 'protected' | 'info';
export interface Preference {
  id: string;
  page: PreferencePage;
  group: MessageKey;
  fold?: MessageKey;
  name: MessageKey;
  aliases: string;
  owner: Owner;
}
type Row = [string, MessageKey, string?, Owner?];
const entries: Preference[] = [];
function add(page: PreferencePage, group: MessageKey, fold: MessageKey | undefined, rows: Row[]) {
  for (const [id, name, aliases = '', owner = 'workspace'] of rows)
    entries.push({ id, page, group, fold, name, aliases, owner });
}
// Search, conditional navigation and resets use stable IDs, never translated DOM text.
add('home','prefs.general',undefined,[
  ['uiLanguage','prefs.language','界面语言 简体中文 English language locale'],
  ['openOnStartup','prefs.startup','首启 启动方式 startup launch'],
  ['workspaceRibbonMode','prefs.rail','左侧栏入口 侧边栏 导航栏 主页 常驻 隐藏 Rail ribbon pinned pages home'],
  ['accentColor','prefs.accent','配色 强调色 颜色 跟随主题 accent color colour theme'],
]);
add('home','prefs.general','prefs.pinned',[
  ['workspaceRibbonPages','settings.ribbonChoose','常驻页面 侧边栏 Rail ribbon pinned pages 导航页'],
]);
add('tasks','prefs.taskList',undefined,[['quantityTodoIcon','settings.quantityIcon','进度 数量 图标 quantity progress icon']]);
add('tasks','prefs.mail',undefined,[
  ['mail.enabled','reminder.smtpEnable','邮件提醒 发送 邮箱 email SMTP','mail'],
  ['mail.systemNotificationsEnabled','reminder.globalSystem','系统通知 Windows notification','mail'],
  ['mail.smtp.provider','reminder.provider','发件设置 连接 测试 验证邮箱 QQ 163 126 custom SMTP provider','protected'],
  ['mail.smtp.from','reminder.sender','邮箱 address','protected'],
  ['mail.credential','reminder.credential','授权码 密码 password credential','info'],
  ['mail.smtp.host','reminder.smtpHost','高级 SMTP 发件服务器 server','protected'],
  ['mail.smtp.port','reminder.smtpPort','高级 SMTP','protected'],
  ['mail.smtp.username','reminder.smtpUsername','高级 SMTP','protected'],
  ['mail.smtp.security','reminder.connectionSecurity','高级 SMTP SSL STARTTLS','protected'],
  ['mail.personalRecipient','reminder.defaultRecipient','delivery','protected'],
  ['mail.selfSenderName','reminder.selfSenderName','delivery','mail'],
  ['mail.otherSenderName','reminder.otherSenderName','delivery','mail'],
  ['mail.contacts','reminder.manageContacts','联系人 姓名 邮箱 新增收件人 contact name email','protected'],
  ['mail.subjectTemplate','reminder.defaultSubject','邮件模板 样例 template subject preview','mail'],
  ['mail.template','reminder.defaultBody','邮件模板 样例 变量 预览 template example preview body','mail'],
]);
add('calendar','navigation.calendar',undefined,[
  ['calendarMonthShowKeyEvents','calendar.keyEvents','日程 重点筛选 highlights schedule'],
  ['calendarProjectDeadlinesEnabled','calendar.projectDeadline','截止日期 due date deadline'],
  ['calendarHideOtherRecipients','calendar.hideOtherReminders','收件人 recipients'],
]);
add('calendar','navigation.calendar','prefs.review',[
  ['calendarReviewDisplayLayers','prefs.review','已完成要事 项目待办 普通 未完成 关键事件 review completed unfinished layers'],
]);
add('calendar','navigation.calendar','prefs.calendarColors',
  Object.entries(calendarLabels).map(([id,label])=>['calendarColors.'+id,label,'颜色 色彩 calendar color']));
add('calendar','navigation.planner',undefined,[['plannerColumnWidth','settings.dateWidth','规划 列宽 planner column width']]);
add('calendar','navigation.planner','prefs.planner',
  Object.entries(weekdays).map(([id,label])=>['plannerCapacityByWeekday.'+id,label,'每日容量 分钟 daily capacity minutes']));
add('projects','prefs.notes',undefined,[
  ['projectFolder','settings.projectFolder','项目目录 项目笔记 保存位置 project folder location','protected'],
  ['projectCoverImageFolder','settings.projectCoverFolder','图片 cover images','protected'],
]);
add('projects','prefs.cards',undefined,[
  ['projectOverviewLayout','settings.projectOverviewLayout','重点展示 临期优先 卡片式 项目清单 截止日期 deadlines due soon cards project list featured'],
  ['projectPriority','projects.priority','重点展示 自定义项目优先 临期优先 置顶 手动排序 自选 项目优先级 featured projects priority pin custom due soon'],
  ['projectTone','projects.pageColors','项目色调 默认色调 跟随主题色 自定义颜色 图表 趋势折线 柱形图 热力图 进度条 chart color theme accent custom palette heatmap progress'],
  ['projectContextFontSize','settings.projectFontSize'],['projectGridAutoColumns','settings.autoProjectColumns'],
  ['projectGridDensity','settings.projectColumns','列数 每行卡片数 columns'],
]);
add('habits','prefs.tracking',undefined,[['habitAllowBackfill','settings.habitBackfill','补记 历史打卡 自由打卡 backfill past entries']]);
add('focus','prefs.generalFocus',undefined,[
  ['smartFocusEnabled','prefs.smart','smart focus 分心 应用识别','focus'],
  ['focusJournalRule.when','diary.writeSettings','选择 从不 自动写入 专注历史 journal daily notes automatically','focus'],
  ['globalFocusShortcut','settings.focusShortcut','全局快捷键 hotkey global shortcut','shortcut'],
]);
add('focus','prefs.generalFocus','prefs.journal',[
  ['focusJournalRule.sources','prefs.journalSources','日记来源 待办 项目 每周重点 自由专注 automatic sources','focus'],
  ['focusJournalRule.minSeconds','diary.threshold','自动写入 时长门槛 threshold','focus'],
  ['focusJournalRule.excludeInterrupted','diary.exclude','自动写入 排除中断 skip interrupted','focus'],
  ['focusJournalRule.interruptions','diary.interruptions','总时长 逐次明细 暂停 中断记录 interruption details','focus'],
  ['focusJournalRule.format','diary.format','简洁 分段 详细 journal format','focus'],
  ['focusJournalRule.heading','diary.heading','日记标题 写入位置 heading','focus'],
  ['focusJournalRule.includeNote','diary.includeNote','附加内容 心得 reflection','focus'],
  ['focusJournalRule.includeRounds','diary.includeRounds','附加内容 轮次 rounds','focus'],
  ['focusJournalRule.includePauses','diary.includePauses','附加内容 手动暂停 pauses','focus'],
  ['focusJournalRule.includeBreaks','diary.includeBreaks','附加内容 休息 breaks','focus'],
  ['journalPreview','diary.preview','日记预览 写入位置 journal preview','info'],
]);
add('focus','prefs.personal','prefs.timer',[
  ['focusIconMode','settings.timerIcon','计时器 图标 project icon'],['focusIconImage','settings.defaultIcon','上传图片 image upload'],
  ['focusFontCjk','settings.bodyFont','计时字体 中文 font'],['focusFontNumeric','settings.numberFont','计时字体 英文 font'],
  ['focusCompactWidth','settings.timerWidth'],['focusSidebarHeight','settings.timerHeight'],
]);
add('focus','prefs.personal','prefs.orb',[
  ['focusOrbSize','settings.ringSize','悬浮球大小 floating timer orb'],['focusOrbFollowTheme','settings.useThemeColor','跟随主题 orb theme'],
  ...Object.entries(orbLabels).map(([id,label]): Row=>['focusOrbAppearance.'+id,label,'悬浮球 高级外观 orb appearance']),
]);
add('focus','prefs.smart','prefs.appRules',[
  ['smartFocusGraceMs','settings.gracePeriod','宽限时间 切换应用后等待 grace period','focus'],
  ['smartFocusCatalog','prefs.registry','进程注册表 应用识别 已注册应用 访问网站 进程名 域名 允许 禁止 添加 注册 app registry process rules websites','protected'],
  ['defaultRules','settings.defaultRules','白名单 黑名单 严格 宽松 allow deny list','protected'],
  ['templates','settings.templates','专注策略 模板 归档 strategy templates archive','protected'],
]);
add('focus','prefs.smart','prefs.browser',[
  ['smartFocusBrowserKey','settings.browserSettings','浏览器配对 扩展 安装 授权 连接 测试 密钥 Chrome Edge pairing extension browser connection','protected'],
]);
add('flashnote','prefs.capture',undefined,[
  ['flashnoteEnabled','settings.enableCapture','quick capture flashnote'],['globalFlashnoteShortcut','settings.globalCaptureShortcut','快捷键 hotkey shortcut','shortcut'],
]);
add('flashnote','prefs.destination','settings.journalCapture',[
  ['flashnoteFilename','settings.captureFilename','日记 格式 快速记录 file name'],
  ['flashnoteHeadings','settings.captureHeading','闪念段落标题 heading'],['flashnoteTimeStyle','settings.captureTimeFormat','时间戳 timestamp'],
  ['capturePreview','settings.captureDestination','预览 日记目录 journal preview','info'],
]);
add('flashnote','settings.captureAppearance','settings.captureAppearance',[
  ['flashnoteDisplayName','settings.captureName'],['quickCaptureIdentityMode','settings.captureIcon','图片 自定义 image icon'],
]);
add('appearance','prefs.interface',undefined,[
  ['homepageFontSize','settings.fontSize'],['interfaceDensity','settings.cardSpacing','布局 间距 密度 density spacing'],
  ['showScrollbars','settings.showScrollbars','滑动条 隐藏滚动条 scroll bar hide scrollbar'],
]);
add('appearance','prefs.interface','settings.fonts',WORKSPACE_FONT_FIELDS.map(([id,label])=>[id,label,'字体 typeface font']));
add('appearance','prefs.interface','prefs.titleHelp',[
  ['headerKicker','settings.subtitle'],['titlePrimary','settings.title','工作台标题 title branding'],['brandingMode','settings.illustration','品牌 插图 图片 banner image'],
]);
add('appearance','prefs.interface','settings.workspaceColors',[
  ['railFillColor','settings.railColor','Rail 侧边栏 fill color'],['recordZeroColor','settings.zeroColor'],
  ['lightSurfaceColors.canvas','prefs.lightCanvas'],['lightSurfaceColors.surface','prefs.lightSurface'],['lightSurfaceColors.secondary','prefs.lightSecondary'],
]);
add('appearance','prefs.navigation',undefined,[
  ['openWhenEmpty','settings.openWhenEmpty','空白标签 常驻 empty tab'],
  ['startupOpenMode','settings.startupMode','启动方式 启动时打开方式 startup tabs'],['manualOpenMode','settings.manualMode','打开方式 manual tabs'],
]);
add('appearance','prefs.navigation','prefs.order',[['workspacePageOrder','settings.pageOrder','导航页 排序 拖动 order navigation']]);
add('appearance','settings.animations',undefined,[
  ['progressAnimationEnabled','settings.animateFeedback','动效 feedback animation'],['progressAnimationDuration','settings.progressAnimationDuration'],
]);
add('appearance','prefs.advanced','prefs.chartAppearance',statisticsFields.map(({key,label}) =>
  [key,label,'统计 趋势图 折线 圆点 节点 线条 图表 statistics trend line chart dot markers']));
add('data','prefs.journalPath',undefined,[
  ['diaryLocation','settings.journalFolder','日记目录 日记文件夹 根目录 绑定 Obsidian journal daily notes folder vault root','protected'],
  ['diaryTemplatePath','settings.newJournalTemplate','日记模板 template','protected'],
]);
add('data','writing.group',undefined,[
  ['noteIncludePaste','writing.includePaste','笔记 字数 统计 输入 粘贴 记录 notes writing statistics pasted characters'],
]);
add('data','settings.backupRestore',undefined,[
  ['workspaceData','settings.workspaceData','本地数据 安全 同步 换机 异步 设备 交接码 .smart-workspace storage sync transfer devices handoff offline','info'],['fullBackup','settings.fullBackup','备份 恢复 restore backups','info'],
]);
add('data','settings.activity','prefs.activity',[
  ['interactionTraceEnabled','settings.localActivity','日志 统计 privacy trace'],['activity','settings.recentActivity','行为分析 统计 history statistics','info'],
]);
export const directory: readonly Preference[] = entries;
export const preferences = new Map(directory.map(row => [row.id, row]));

export function searchTerms(row: Preference): string[] {
  const terms: string[] = [...messages[row.name],row.aliases,row.id];
  for (const key of [pages[row.page][0], row.group, row.fold]) if (key) terms.push(...messages[key]);
  return terms;
}
export function searchPreferences(query: string): Preference[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  const ranked: Array<{ item: Preference; rank: number }> = [];
  for (const item of directory) {
    const [zh,en,aliases,...path] = searchTerms(item);
    const label = (zh+' '+en).toLowerCase();
    const terms = [label,aliases,...path].join(' ').toLowerCase();
    if (!words.every(word=>terms.includes(word))) continue;
    const rank = words.every(word=>label.includes(word)) ? 0 : words.some(word=>aliases.toLowerCase().includes(word)) ? 1 : 2;
    ranked.push({ item, rank });
  }
  return ranked.sort((a,b)=>a.rank-b.rank).map(hit=>hit.item);
}


type Settings = SmartHomepageSettings;
export function desktopPreferenceDefaults(locale: string): Settings {
  const language = desktopLanguage(locale);
  const fresh = desktopDefaults(language);
  const localeIndex = language === 'en' ? 1 : 0;
  return {
    ...DEFAULT_SETTINGS, ...WORKSPACE_FONT_DEFAULTS,
    ...fresh.activeWorkspaceAppearance, ...fresh.focusSettingsFallback.settings,
    headerKicker:messages['navigation.workspace'][localeIndex], flashnoteDisplayName:messages['flashnote.defaultName'][localeIndex],
    uiLanguage:language, diaryLocation:'obsidian', diaryFolder:'',
    startupOpenMode:'keep', manualOpenMode:'keep', workspaceRibbonMode:'single', focusJournalMode:'off',
  };
}

export type PreferenceValues = Record<string, unknown>;
export function preferenceValues(s: Settings, mail: Partial<ReminderSettings> = {}, connected = false): PreferenceValues {
  const result: PreferenceValues = {};
  const values = { ...DEFAULT_REMINDER_SETTINGS, ...mail };
  const rule = journalRule(s);
  const days = plannerCapacityDays(s.plannerCapacityByWeekday,s.plannerCapacityDays);
  // Build only the searchable summaries. Never index secrets, resource identities, contacts or images.
  for (const {id,owner} of directory) {
    if (owner === 'info' || owner === 'protected') continue;
    const [key, sub] = id.split('.');
    if (key === 'focusJournalRule') result[id] = rule[sub as keyof typeof rule];
    else if (key === 'mail') result[id] = values[sub as keyof ReminderSettings];
    else if (key === 'plannerCapacityByWeekday') {
      const day = sub as PlannerWeekdayKey;
      result[id] = [days.includes(day),s.plannerCapacityByWeekday[day]];
    } else if (key === 'focusOrbAppearance') result[id] = s.focusOrbAppearance[sub as keyof typeof s.focusOrbAppearance];
    else if (key === 'calendarColors') result[id] = s.calendarColors[sub as keyof typeof s.calendarColors];
    else if (key === 'lightSurfaceColors') result[id] = s.lightSurfaceColors[sub as keyof typeof s.lightSurfaceColors];
    else result[id] = s[key as keyof Settings];
  }
  for (const key of ['projectFolder','projectCoverImageFolder','diaryTemplatePath'] as const) result[key]=s[key];
  // Older headings are aliases used to find existing entries. Only the active heading is a setting.
  result.flashnoteHeadings = s.flashnoteHeadings[0];
  result.workspaceUiFontFamily = workspaceUiFont(s);
  // A dormant custom swatch does not count as an active override in Modified.
  if (s.projectTone?.mode === 'default') result.projectTone = DEFAULT_SETTINGS.projectTone;
  result.workspacePageOrder = orderedWorkspacePages(s.workspacePageOrder).map(p=>p.id);
  result.calendarReviewDisplayLayers = workspaceReviewLayers(s.calendarReviewDisplayLayers).sort();
  result.titlePrimary = [s.titlePrimary,s.titleSecondary].filter(Boolean).join(' ');
  result.focusIconImage = !!s.focusIconImage;
  result.globalFocusShortcut = [s.globalFocusShortcutEnabled,s.globalFocusShortcut];
  result.globalFlashnoteShortcut = [s.globalFlashnoteShortcutEnabled,s.globalFlashnoteShortcut];
  result.diaryLocation = s.diaryLocation === 'custom' ? s.diaryFolder : s.diaryLocation;
  result.smartFocusBrowserKey = !!s.smartFocusBrowserKey;
  result.smartFocusCatalog = s.smartFocusCatalog.resources.length;
  result.templates = s.smartFocusCatalog.templates.length;
  result.defaultRules = [s.smartFocusCatalog.defaultDecision ?? 'deny', (s.smartFocusCatalog.defaultRules?.length ?? 0) +
    s.smartFocusAllowedApps.length + s.smartFocusDeniedApps.length + s.smartFocusAllowedSites.length + s.smartFocusDeniedSites.length];
  result['mail.connected'] = connected;
  result['mail.contacts'] = values.contacts.length;
  result['mail.personalRecipient'] = !!(values.personalRecipient || values.defaultRecipients.length);
  for (const [key, value] of Object.entries(values.smtp))
    result['mail.smtp.'+key] = ['from','username','host'].includes(key) ? !!value : value;
  return result;
}

export function prerequisite(row: Preference, values: PreferenceValues): string | undefined {
  const id = row.id;
  if (id === 'workspaceRibbonPages' && values.workspaceRibbonMode !== 'custom') return 'workspaceRibbonMode';
  if (id === 'projectPriority' && values.projectOverviewLayout !== 'focus') return 'projectOverviewLayout';
  if ((id === 'projectGridDensity' || id === 'projectGridAutoColumns') && values.projectOverviewLayout !== 'cards')
    return 'projectOverviewLayout';
  if (id === 'projectGridDensity' && values.projectGridAutoColumns) return 'projectGridAutoColumns';
  if (id === 'progressAnimationDuration' && !values.progressAnimationEnabled) return 'progressAnimationEnabled';
  if (id === 'startupOpenMode' && !values.openOnStartup && !values.openWhenEmpty) return 'openOnStartup';
  if (row.group === 'prefs.smart' && !values.smartFocusEnabled) return 'smartFocusEnabled';
  if (row.fold === 'prefs.journal' && (values['focusJournalRule.when'] === 'never' ||
      values['focusJournalRule.when'] !== 'auto' && ['focusJournalRule.excludeInterrupted','focusJournalRule.minSeconds','focusJournalRule.sources'].includes(id)))
    return 'focusJournalRule.when';
  if (row.page === 'flashnote' && id !== 'flashnoteEnabled' && !values.flashnoteEnabled) return 'flashnoteEnabled';
  if (id.startsWith('mail.') && !['mail.enabled','mail.systemNotificationsEnabled'].includes(id)) {
    if (!values['mail.enabled']) return 'mail.enabled';
    if (!id.startsWith('mail.smtp.') && id !== 'mail.credential' && !values['mail.connected']) return 'mail.smtp.provider';
  }
  return undefined;
}

export function modifiedPreferences(values: PreferenceValues, defaults: PreferenceValues) {
  return directory.filter(({id,owner}) => {
    if (owner === 'info') return false;
    // Either built-in display label may have been saved before a language switch.
    // Never apply this equivalence to headings, filenames or other write targets.
    if (id === 'headerKicker' || id === 'flashnoteDisplayName') {
      const labels = messages[id === 'headerKicker' ? 'navigation.workspace' : 'flashnote.defaultName'];
      if (labels.some(label => values[id] === label)) return false;
    }
    return JSON.stringify(values[id]) !== JSON.stringify(defaults[id]);
  });
}

export function preferenceReset(items: readonly Preference[], defaults: Settings, current: Settings = defaults) {
  const workspace: ActiveWorkspaceSettingsPatch = {};
  const focus: SmartFocusProductPatch = {};
  const mail: Partial<ReminderSettings> = {};
  const shortcuts: string[] = [];
  for (const {id,owner} of items) {
    if (owner==='info' || owner==='protected') continue;
    const [key,sub] = id.split('.');
    if (owner === 'shortcut') shortcuts.push(id);
    else if (owner === 'focus') {
      if (key === 'focusJournalRule') {
        focus.focusJournalMode = 'off';
        focus.focusJournalRule ??= journalRule(current);
        Object.assign(focus.focusJournalRule,{[sub]:Reflect.get(journalRule(defaults),sub) as unknown});
      } else Object.assign(focus,{[key]:defaults[key as keyof Settings]});
    } else if (owner === 'mail') {
      Object.assign(mail,{[sub]:DEFAULT_REMINDER_SETTINGS[sub as keyof ReminderSettings]});
    } else if (key === 'plannerCapacityByWeekday') {
      const day=sub as PlannerWeekdayKey;
      workspace.plannerCapacityByWeekday ??= {};
      workspace.plannerCapacityByWeekday[day]=defaults.plannerCapacityByWeekday[day];
      workspace.plannerCapacityDays=(workspace.plannerCapacityDays ??
        plannerCapacityDays(current.plannerCapacityByWeekday,current.plannerCapacityDays)).filter(d=>d!==day);
    } else if (key==='flashnoteHeadings') {
      workspace.flashnoteHeadings=[...new Set([...defaults.flashnoteHeadings,...current.flashnoteHeadings])];
    } else if (key === 'focusOrbAppearance' || key === 'lightSurfaceColors' || key === 'calendarColors') {
      Object.assign(workspace,{[key]:{...workspace[key], [sub]:Reflect.get(defaults[key],sub) as unknown}});
    } else if (key === 'workspaceUiFontFamily') workspace.workspaceUiFontFamily = workspaceUiFont(defaults);
    else {
      Object.assign(workspace,{[key]:defaults[key as keyof Settings]});
      if (key === 'workspaceRibbonMode') workspace.workspaceRibbonEnabled = defaults.workspaceRibbonEnabled;
      if (key === 'titlePrimary') workspace.titleSecondary = defaults.titleSecondary;
      if (key === 'progressAnimationEnabled') workspace.feedbackAnimation = defaults.feedbackAnimation;
    }
  }
  return { workspace, focus, mail, shortcuts };
}
