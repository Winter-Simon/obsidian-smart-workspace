import type { Workspace, WorkspaceLeaf } from 'obsidian';
import { journalRule } from '../focus/journal-rule';
import { isUiLanguage, type UiLanguage } from '../i18n/language';

/** Obsidian stops iterating if the callback returns a truthy value (such as Array.push's length). */
export function mainWorkspaceLeaves(workspace: Pick<Workspace, 'iterateRootLeaves'>): WorkspaceLeaf[] {
  const leaves: WorkspaceLeaf[] = [];
  workspace.iterateRootLeaves(leaf => { leaves.push(leaf); });
  return leaves;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Run before the Todo environment creates its binding or any SW directory.
 * Ordinary Markdown and the host's daily notes configuration are not evidence of prior use. */
export async function desktopStartup(raw: unknown, adapter: { exists(path: string): Promise<boolean> },
  configDir: string, pluginId: string, locale: string): Promise<{
    fresh: boolean; data: Record<string, unknown>; language: UiLanguage;
  }> {
  const data = record(raw);
  const appearance = record(data.activeWorkspaceAppearance);
  const language = isUiLanguage(appearance.uiLanguage) ? appearance.uiLanguage : desktopLanguage(locale);
  if (Object.keys(data).length) return { fresh: false, data, language };
  const paths = [
    `${configDir}/plugins/${pluginId}/environment.json`, `${configDir}/plugins/smart-workspace/data.json`,
    '.smart-workspace/todos', '.smart-workspace/focus', '.smart-workspace/habits', '.smart-workspace/device-state',
    '.smart-workspace/projects', '.smart-workspace/thoughts', '.smart-workspace/sync',
  ];
  if ((await Promise.all(paths.map(path => adapter.exists(path)))).some(Boolean))
    return { fresh: false, data, language };
  return { fresh: true, language, data: desktopDefaults(language) };
}

export function desktopLanguage(locale: string): UiLanguage {
  return /^zh(?:[-_](?:cn|hans|sg))?(?:[-_]cn)?$/i.test(locale) ? 'zh-CN' : 'en';
}

/** The comparison baseline is exactly the initial desktop payload, including opt-ins. */
export function desktopDefaults(language: UiLanguage) {
  return {
    activeWorkspaceAppearance: {
      flashnoteHeadings: language === 'en' ? ['# Quick capture'] : ['# 闪念', '# 3 浮记', '# 2 浮记', '# 4 浮记'],
      workspaceRibbonMode: 'single',
      diaryLocation: 'obsidian', diaryTemplatePath: '', openOnStartup: false, openWhenEmpty: false, startupOpenMode: 'keep', manualOpenMode: 'keep' },
    focusSettingsFallback: { settings: {
      // Older readers see "off". Newer versions use the explicit rule.
      focusJournalMode: 'off', focusJournalRule: { ...journalRule({}), heading: language === 'en' ? '## Focus' : '## 专注' },
      globalFocusShortcutEnabled: false, globalFlashnoteShortcutEnabled: false, globalThoughtShortcutEnabled: false,
    } },
  };
}
