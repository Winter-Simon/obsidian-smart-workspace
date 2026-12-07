import type { SmartHomepageSettings } from './model';

export const WORKSPACE_FONT_DEFAULTS = {
  homepageFontFamily: 'obsidian', smartTitleFontFamily: '', smartWordmarkFontFamily: '', progressRingFontFamily: '',
} as const;

export const WORKSPACE_FONT_FIELDS = [
  ['workspaceUiFontFamily', '工作台字体', '正文、列表、按钮和设置。留空跟随 Obsidian。'],
  ['smartTitleFontFamily', '标题字体', '工作区和项目标题。留空使用工作台字体。'],
  ['smartWordmarkFontFamily', '品牌字标字体', 'Smart WorkSpace 字标。留空使用工作台字体。'],
  ['progressRingFontFamily', '数字与进度字体', '序号、计数和进度。留空使用工作台字体。'],
] as const;

export function workspaceUiFont(settings: Partial<SmartHomepageSettings>): string {
  if (settings.workspaceUiFontFamily !== undefined) return settings.workspaceUiFontFamily;
  return settings.homepageFontFamily === 'wenkai' ? '"SmartLXGWWenKai", "LXGW WenKai"' : '';
}

export function applyWorkspaceTypography(el: HTMLElement, settings: Partial<SmartHomepageSettings>): void {
  const theme = 'var(--font-interface, system-ui)';
  const body = 'var(--sws-font-body)';
  const family = (value: string | undefined, fallback: string) => value?.trim() ? `${value.trim()}, ${fallback}` : fallback;
  el.style.setProperty('--sws-font-body', family(workspaceUiFont(settings), theme));
  el.style.setProperty('--sws-v1-ui-font', body);
  el.style.setProperty('--smart-title-font', family(settings.smartTitleFontFamily, body));
  el.style.setProperty('--sws-font-display', 'var(--smart-title-font)');
  el.style.setProperty('--sws-wordmark-font', family(settings.smartWordmarkFontFamily, body));
  el.style.setProperty('--sws-font-numeric', family(settings.progressRingFontFamily, body));
  el.style.setProperty('--smart-ring-font', 'var(--sws-font-numeric)');
  if (settings.projectContextFontSize !== undefined) el.style.setProperty('--sws-context-font-size', `${settings.projectContextFontSize}px`);
  if (settings.homepageFontSize !== undefined) el.style.setProperty('--smart-base-font-size', `${settings.homepageFontSize}px`);
}
