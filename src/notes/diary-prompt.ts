import type { App } from 'obsidian';
import { journalRule } from '../focus/journal-rule';
import { t } from '../i18n/messages';
import type { SmartHomepageSettings as Settings } from '../settings/model';
import type { DiaryWriteRequest } from '../focus/types';
import { diaryChoice, previewDiary, type DiaryChoice, type DiaryFeature, type DiaryPreview, type RememberDiary } from './diary-write';

export interface DiaryInput extends DiaryChoice { revision: number; reflection: string; }
export interface DiaryResult {
  revision: number;
  token?: string;
  text: string;
  sections?: { line: number; text: string }[];
}
export interface DiaryOffer {
  choice: DiaryChoice;
  required: boolean;
  automatic: boolean;
  needsConfirmation: boolean;
  initial?: DiaryResult;
  labels: Record<'also'|'auto'|'skip'|'host'|'custom'|'root'|'folder'|'location'|'choose'|'busy'|'refresh'|'pending', string>;
}

/** A renderer may select a destination, but cannot supply a write request or a note body. */
export class DiaryPrompt {
  private last?: { token: string; preview: DiaryPreview; input: DiaryInput; settingsKey: string };
  private generation = 0;
  constructor(private app: App, private readSettings: () => Settings, private feature: DiaryFeature, private at: Date,
    private entry: (reflection: string) => string, private remember: RememberDiary) {}

  // The user can change settings from another window while a card is open.
  // Do not let its old picker silently rebind the directory or reinstate auto mode.
  private settingsKey(settings: Settings): string {
    const rule = this.feature === 'focus' ? journalRule(settings) : undefined;
    if (rule?.when === 'never') throw new Error(t('diary.changed'));
    return JSON.stringify([diaryChoice(settings), settings.diaryConfirmation?.target,
      settings.diaryConfirmation?.[this.feature], settings.diaryTemplatePath, settings.flashnoteFilename,
      rule ?? [settings.flashnoteHeadings[0], settings.flashnoteTimeStyle]]);
  }

  async offer(automatic = false): Promise<DiaryOffer> {
    const choice = diaryChoice(this.readSettings());
    const required = this.feature === 'flashnote';
    const initial = required || automatic ? await this.preview({ ...choice, reflection: '', revision: 0 }) : undefined;
    const confirmed = !!initial?.token && this.last?.preview.confirmed === true;
    return { choice, required, automatic: automatic && confirmed, needsConfirmation: automatic && !confirmed,
      initial: required || confirmed ? initial : undefined,
      labels: { also:t('diary.also'), auto:t('diary.auto'), skip:t('diary.autoSkip'), host:t('diary.host'),
        custom:t('diary.custom'), root:t('diary.root'), folder:t('settings.journalFolder'), location:t('diary.location'),
        choose:t('diary.section'), busy:t('diary.busy'), refresh:t('diary.refresh'), pending:t('diary.autoPending') } };
  }

  get confirmed(): boolean { return this.last?.preview.confirmed === true; }

  async preview(input: DiaryInput): Promise<DiaryResult> {
    const generation = ++this.generation;
    this.last = undefined;
    const revision = input.revision;
    try {
      const settings = this.readSettings();
      const settingsKey = this.settingsKey(settings);
      const preview = await previewDiary(this.app, settings, this.feature, this.at, input, this.entry(input.reflection));
      if (generation !== this.generation) return { revision, text: '' };
      const { request, path, heading, newFolder, create, templatePath, sections } = preview;
      const text = [path + ' → ' + (request?.heading ?? heading),
        [newFolder ? t('diary.newFolder') + ' ' + newFolder : '', create ? t('diary.file') : '',
          templatePath ? t('diary.template') + ' ' + templatePath : '', !sections.length ? t('diary.newHeading') : '']
          .filter(Boolean).join(' · '),
        request ? request.entry : t('diary.section')].filter(Boolean).join('\n');
      const token = request ? crypto.randomUUID() : undefined;
      if (token) this.last = { token, preview, input: { ...input }, settingsKey };
      return { revision, text, token, sections: sections.length > 1 ? sections.map(s =>
        ({ line: s.line, text: t('diary.line', { n: s.line + 1 }) + ' · ' + s.text.trim() })) : undefined };
    } catch (error) {
      return { revision, text: error instanceof Error && !/Invalid |JSON|Unexpected token/.test(error.message)
        ? error.message : t('diary.invalid') };
    }
  }

  async confirm(token: string, reflection: string): Promise<DiaryWriteRequest> {
    const last = this.last;
    if (!last || last.token !== token || !last.preview.request) throw new Error(t('diary.unconfirmed'));
    const settings = this.readSettings();
    if (this.settingsKey(settings) !== last.settingsKey) throw new Error(t('diary.changed'));
    const verified = await previewDiary(this.app, settings, this.feature, this.at, last.input, this.entry(reflection));
    if (this.last !== last || this.settingsKey(this.readSettings()) !== last.settingsKey ||
        !verified.request || JSON.stringify(verified.request) !== JSON.stringify(last.preview.request) ||
        verified.preferences.diaryConfirmation.target !== last.preview.preferences.diaryConfirmation.target)
      throw new Error(t('diary.changed'));
    if (!verified.confirmed) await this.remember(verified.preferences);
    return verified.request;
  }
}
