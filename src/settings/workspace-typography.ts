import type { SmartHomepageSettings } from './model';

export const SYSTEM_UI_FONT_STACK = '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif';

export const WORKSPACE_FONT_DEFAULTS = {
  homepageFontFamily: 'sp', smartTitleFontFamily: '', smartWordmarkFontFamily: '', progressRingFontFamily: '',
} as const;

export const WORKSPACE_FONT_FIELDS = [
  ['workspaceUiFontFamily', 'settings.font.workspace', '正文、列表、按钮和设置。留空跟随 Obsidian。'],
  ['smartTitleFontFamily', 'settings.font.title', '工作区和项目标题。留空使用工作台字体。'],
  ['smartWordmarkFontFamily', 'settings.font.wordmark', 'Smart WorkSpace 字标。留空使用工作台字体。'],
  ['progressRingFontFamily', 'settings.font.progress', '序号、计数和进度。留空使用工作台字体。'],
] as const;

export function workspaceUiFont(settings: Partial<SmartHomepageSettings>): string {
  if (settings.workspaceUiFontFamily !== undefined) return settings.workspaceUiFontFamily;
  if ((settings.homepageFontFamily ?? WORKSPACE_FONT_DEFAULTS.homepageFontFamily) === 'sp') return SYSTEM_UI_FONT_STACK;
  return settings.homepageFontFamily === 'wenkai' ? '"SmartLXGWWenKai", "LXGW WenKai"' : '';
}

function fontStack(value: string | undefined, fallback: string): string {
  return value?.trim() ? `${value.trim()}, ${fallback}` : fallback;
}

function bodyStack(settings: Partial<SmartHomepageSettings>): string {
  // With a custom Latin face, missing glyphs should use the system fallback,
  // not an unrelated decorative face from the host's interface stack.
  const value = workspaceUiFont(settings).trim();
  if (!value) return 'var(--font-interface, system-ui)';
  return value === SYSTEM_UI_FONT_STACK ? value : fontStack(value, 'system-ui, sans-serif');
}

// Detached dialogs cannot inherit from a workspace leaf. Publish only private
// SW variables on their document, never a font or a theme override on body.
export function syncDialogFonts(doc: Document, settings?: Partial<SmartHomepageSettings>): void {
  const style = doc.body?.style;
  if (!style) return;
  const body = 'var(--sws-modal-font-body)';
  const fonts = {
    '--sws-modal-font-body': settings && bodyStack(settings),
    '--sws-modal-font-title': settings && fontStack(settings.smartTitleFontFamily, body),
    '--sws-modal-font-numeric': settings && fontStack(settings.progressRingFontFamily, body),
  };
  for (const [name, value] of Object.entries(fonts)) {
    if (value) style.setProperty(name, value);
    else style.removeProperty(name);
  }
}

export function applyWorkspaceTypography(el: HTMLElement, settings: Partial<SmartHomepageSettings>): void {
  const body = 'var(--sws-font-body)';
  el.classList.toggle('sws-system-typography', workspaceUiFont(settings) === SYSTEM_UI_FONT_STACK);
  el.setCssProps({
    '--sws-font-body': bodyStack(settings),
    '--sws-v1-ui-font': body,
    '--smart-title-font': fontStack(settings.smartTitleFontFamily, body),
    '--sws-font-display': 'var(--smart-title-font)',
    '--sws-wordmark-font': fontStack(settings.smartWordmarkFontFamily, body),
    '--sws-font-numeric': fontStack(settings.progressRingFontFamily, body),
    '--smart-ring-font': 'var(--sws-font-numeric)'
  });
  if (settings.projectContextFontSize !== undefined) el.style.setProperty('--sws-context-font-size', `${settings.projectContextFontSize}px`);
  if (settings.homepageFontSize !== undefined) el.style.setProperty('--smart-base-font-size', `${settings.homepageFontSize}px`);
}
