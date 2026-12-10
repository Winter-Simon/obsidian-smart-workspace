export const UI_LANGUAGES = { 'zh-CN': '简体中文', en: 'English' } as const;
export type UiLanguage = keyof typeof UI_LANGUAGES;
export const DEFAULT_UI_LANGUAGE: UiLanguage = 'zh-CN';

export function isUiLanguage(value: unknown): value is UiLanguage {
  return value === 'zh-CN' || value === 'en';
}

// The standalone workspace and its embedded Focus runtime share one bundle.
let language: UiLanguage = DEFAULT_UI_LANGUAGE;
export function setUiLanguage(value: unknown): void {
  language = isUiLanguage(value) ? value : DEFAULT_UI_LANGUAGE;
}
export function uiLanguage(): UiLanguage { return language; }

export function uiDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  return date.toLocaleDateString(language, options);
}
export function uiNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(language, options);
}
