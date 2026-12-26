import { validDiaryHeading } from '../settings/flashnote-rule';
import { uiLanguage } from '../i18n/language';
import type { FocusJournalMode, FocusSession, FocusSource } from './types';

export type JournalSource = FocusSource['kind'];
export interface FocusJournalRule {
  when: 'ask' | 'never' | 'auto';
  sources: JournalSource[];
  minSeconds: number;
  excludeInterrupted: boolean;
  interruptions: 'omit' | 'total' | 'each';
  format: Exclude<FocusJournalMode, 'off'>;
  heading: string;
  includeNote: boolean;
  includeRounds: boolean;
  includePauses: boolean;
  includeBreaks: boolean;
}
export const journalSources: JournalSource[] = ['todo', 'free', 'project', 'weekly-focus'];

interface JournalSettings {
  focusJournalMode?: FocusJournalMode;
  focusJournalRule?: Partial<FocusJournalRule>;
  flashnoteHeadings?: string[];
}
export function journalRule(settings: JournalSettings): FocusJournalRule {
  const old = settings.focusJournalMode;
  const value = settings.focusJournalRule ?? {};
  const format = value.format ?? old;
  // Only segmented was an implicit legacy default. Other enabled formats
  // preserve auto mode, still gated by a separate destination confirmation.
  const legacyAuto = !settings.focusJournalRule && (old === 'simple' || old === 'detailed');
  const legacyHeading = !settings.focusJournalRule && old && old !== 'off' ? settings.flashnoteHeadings?.[0] : undefined;
  const heading = value.heading ?? legacyHeading;
  const sources = value.sources;
  return {
    when: value.when === 'auto' || value.when === 'ask' || value.when === 'never' ? value.when
      : old === 'off' ? 'never' : legacyAuto ? 'auto' : 'ask',
    sources: Array.isArray(sources) ? journalSources.filter(kind => sources.includes(kind))
      : old && old !== 'off' ? [...journalSources] : ['todo', 'free'],
    minSeconds: Number.isSafeInteger(value.minSeconds) && value.minSeconds! > 0 ? value.minSeconds! : 0,
    excludeInterrupted: value.excludeInterrupted === true,
    interruptions: value.interruptions === 'total' || value.interruptions === 'each' ? value.interruptions : 'omit',
    format: format === 'segmented' || format === 'detailed' ? format : 'simple',
    heading: typeof heading === 'string' && validDiaryHeading(heading) ? heading : uiLanguage() === 'en' ? '## Focus' : '## 专注',
    includeNote: value.includeNote === true, includeRounds: value.includeRounds === true,
    includePauses: value.includePauses === true, includeBreaks: value.includeBreaks === true,
  };
}
export function noteWithReflection(note: string, reflection: string): string {
  const body = reflection.replace(/[\r\n]+/g, " ").trim();
  const line = (uiLanguage() === "en" ? "Reflection: " : "心得：") + body;
  return !body || note.split("\n").includes(line) ? note : [note, line].filter(Boolean).join("\n");
}

export function automaticJournal(session: FocusSession, rule: FocusJournalRule): boolean {
  return rule.when === 'auto' && session.status === 'completed' && session.endedAt !== null &&
    session.effectiveFocusSeconds >= Math.max(60, rule.minSeconds) && rule.sources.includes(session.source.kind) &&
    !(rule.excludeInterrupted && session.interruptions?.some(pause => pause.end > pause.start));
}
