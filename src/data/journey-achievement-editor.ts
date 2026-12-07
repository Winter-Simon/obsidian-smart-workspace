import { normalizePath, type App } from 'obsidian';
import { achievementImageResourcePath, vaultAchievementImages } from './achievement-image';
import { editOwnedAchievementCatalog } from './achievement-store-service';
import { readJourneyEventsReadOnly } from './journey-service';
import { findAchievementUnlockEvent } from '../feedback/achievements/engine';
import { supportsJourneyTracking } from '../feedback/achievements/journey-tracking';
import { honorAchievementDateError } from '../feedback/achievements/honor';
import type { AchievementCondition, AchievementDefinition } from '../feedback/achievements/types';
import type { V1JourneyProject } from '../feedback/journey-projection';
import type { SmartHomepageSettings } from '../settings/model';
import { formatDate } from '../utils/date';

type Settings = Pick<SmartHomepageSettings, 'journeyFilePath' | 'achievementDefinitionPath'>;
export type JourneyAchievementEdit =
  | { type: 'custom'; previous: AchievementDefinition | null; definition: AchievementDefinition }
  | { type: 'image'; id: string; imagePath: string }
  | { type: 'project-display'; id: string; title: string; description: string; imagePath: string };
export interface JourneyAchievementEditor {
  save(edit: JourneyAchievementEdit): Promise<void>;
  imagePaths(): readonly string[];
  imageResource(path: string): string;
}

/** The existing achievement catalog owns mutable definitions and presentation.
 * Journey/Project ledgers remain sources of recorded automatic facts. */
export function journeyAchievementEditor(app: App, settings: () => Settings,
  getProjects: () => readonly V1JourneyProject[], now: () => Date = () => new Date(),
): JourneyAchievementEditor {
  return {
    imagePaths: () => vaultAchievementImages(app).map(file => file.path).sort((a,b) => a.localeCompare(b, 'zh-CN')),
    imageResource: path => achievementImageResourcePath(app, path),
    async save(edit) {
      const config = settings();
      await editOwnedAchievementCatalog(app, config, async store => {
        const rawImage = (edit.type === 'custom' ? edit.definition.imagePath ?? '' : edit.imagePath).trim();
        const imagePath = rawImage ? normalizePath(rawImage) : '';
        if (edit.type === 'image') {
          if (!edit.id || ['__proto__', 'constructor', 'prototype'].includes(edit.id)) throw new Error('无效的勋章标识。');
          if (imagePath && !achievementImageResourcePath(app, imagePath)) throw new Error('请从库里选择一张存在的图片。');
          if (imagePath) store.imageOverrides[edit.id] = imagePath;
          else delete store.imageOverrides[edit.id];
          return;
        }
        if (edit.type === 'project-display') {
          if (!getProjects().some(project => edit.id === `project:${project.id}`)) throw new Error('无法确认对应项目。请刷新后重试。');
          if (imagePath && imagePath !== store.projectDisplayOverrides[edit.id]?.imagePath && !achievementImageResourcePath(app, imagePath))
            throw new Error('请从库里选择一张存在的图片。');
          const title = edit.title.trim(), description = edit.description.trim();
          if (title || description || imagePath) store.projectDisplayOverrides[edit.id] = { title, description, imagePath };
          else delete store.projectDisplayOverrides[edit.id];
          return;
        }
        const { previous, definition } = edit;
        const index = previous ? store.definitions.findIndex(item => item.id === previous.id) : -1;
        const fresh = store.definitions[index];
        if (previous && (!fresh || fresh.builtIn || JSON.stringify(fresh) !== JSON.stringify(previous)))
          throw new Error('此成就已在别处更改。请先保留当前草稿，再刷新并重新打开。');
        const oldImage = fresh ? (store.imageOverrides[fresh.id] ?? fresh.imagePath ?? '') : '';
        if (imagePath && imagePath !== oldImage && !achievementImageResourcePath(app, imagePath))
          throw new Error('请从库里选择一张存在的图片。');
        const title = definition.title.trim();
        if (!title) throw new Error('请输入成就名称。');
        const kind = fresh?.kind ?? definition.kind;
        if (!['tracked', 'honor'].includes(kind) || !['minor', 'major', 'landmark'].includes(definition.importance))
          throw new Error('无效的成就类型或级别。');
        const id = fresh?.id ?? (/^custom:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(definition.id)
          ? definition.id : `custom:${crypto.randomUUID()}`);
        const presentation = { title, description: definition.description.trim(), importance: definition.importance, imagePath };
        let next: AchievementDefinition;
        if (kind === 'honor') {
          const achievedAt = definition.achievedAt ?? '';
          const error = honorAchievementDateError(achievedAt, formatDate(now()));
          if (error) throw new Error(error);
          next = { ...fresh, ...presentation, id, kind, category: fresh?.category ?? 'custom', builtIn: false,
            achievedAt, sourcePath: definition.sourcePath?.trim() ?? '' };
        } else {
          let condition = fresh?.condition;
          if (!fresh || !sameCondition(condition, definition.condition)) {
            const projects = getProjects().map(project => ({ ...project, progress: 0, milestones: [] }));
            const events = fresh ? await readJourneyEventsReadOnly(app, config) : [];
            if (fresh && (fresh.archived || findAchievementUnlockEvent(fresh, { projects, decisions: [] }, events)))
              throw new Error('已经解锁的成就不能修改条件。请重新打开编辑器，仅修改展示信息。');
            if (fresh && (!condition || !supportsJourneyTracking(condition.type)))
              throw new Error('旧版追踪条件原样保留，只能修改展示信息。');
            const candidate = definition.condition;
            if (!candidate || !supportsJourneyTracking(candidate.type) || !Number.isSafeInteger(candidate.target) || candidate.target <= 0)
              throw new Error('请选择支持的条件，并填写大于 0 的整数目标值。');
            condition = { type: candidate.type, target: candidate.target, sourceId: '', sourcePath: '' };
          }
          next = { ...fresh, ...presentation, id, kind, category: fresh?.category ?? 'custom', builtIn: false, condition };
        }
        if (index >= 0) store.definitions[index] = next;
        else {
          const duplicate = store.definitions.find(item => item.id === id);
          if (duplicate) {
            if (JSON.stringify(duplicate) === JSON.stringify(next)) return;
            throw new Error('这项成就已保存。请刷新后编辑已保存的成就。');
          }
          store.definitions.push(next);
        }
        // A prior V1 image override takes precedence only until the owner changes the image again.
        delete store.imageOverrides[id];
      });
    },
  };
}

function sameCondition(a: AchievementCondition | undefined, b: AchievementCondition | undefined) {
  return a?.type === b?.type && a?.target === b?.target && a?.sourceId === b?.sourceId && a?.sourcePath === b?.sourcePath;
}
