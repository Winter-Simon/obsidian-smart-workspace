import { uiLanguage, type UiLanguage } from '../i18n/language';

/** Elapsed time. Timer dials, clock times and chart scales have different semantics. */
export function formatFocusDuration(seconds: number, language: UiLanguage = uiLanguage()): string {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(value / 3600), m = Math.floor(value / 60) % 60, s = value % 60;
  const en = language === 'en';
  return [h ? h + (en ? 'h' : ' 小时') : '', m ? m + (en ? 'm' : s ? ' 分' : ' 分钟') : '',
    s || !value ? s + (en ? 's' : ' 秒') : ''].filter(Boolean).join(' ');
}
