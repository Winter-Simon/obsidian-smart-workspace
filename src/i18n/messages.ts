import { uiLanguage } from './language';
import { messages } from './catalog';

export type MessageKey = keyof typeof messages;
type Parameters = Readonly<Record<string, string | number>>;

export function localizeDefaultText(key: MessageKey, value: string): string {
  return value === messages[key][0] ? t(key) : value;
}

export function t(key: MessageKey, parameters?: Parameters): string {
  const message = messages[key][uiLanguage() === 'en' ? 1 : 0] as string;
  if (!parameters) return message;
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(parameters, name) ? String(parameters[name]) : placeholder);
}
