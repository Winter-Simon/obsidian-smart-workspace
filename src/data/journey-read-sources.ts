import type { App } from 'obsidian';
import type { V1JourneyProject } from '../feedback/journey-projection';
import type { JourneyEvent } from '../feedback/types';
import type { SmartHomepageSettings } from '../settings/model';
import { readAchievementCatalog, type AchievementCatalog } from './achievement-store-service';
import { journeyAchievementEditor, type JourneyAchievementEditor } from './journey-achievement-editor';
import { readJourneyEventsReadOnly } from './journey-service';

export interface JourneyReadSources {
  readEvents(): Promise<readonly JourneyEvent[]>;
  readCatalog(): Promise<AchievementCatalog>;
  getProjects(): readonly V1JourneyProject[];
  editor?: JourneyAchievementEditor;
}

/** Reading does not use the edit port, Project boot, migration, or unlock. */
export function journeyReadSources(app: App,
  settings: () => Pick<SmartHomepageSettings, 'journeyFilePath' | 'achievementDefinitionPath'>,
  getProjects: JourneyReadSources['getProjects'],
): JourneyReadSources {
  return {
    readEvents: () => readJourneyEventsReadOnly(app, settings()),
    readCatalog: () => readAchievementCatalog(app, settings()),
    getProjects,
    editor: journeyAchievementEditor(app, settings, getProjects),
  };
}
