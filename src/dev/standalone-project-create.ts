import { t } from '../i18n/messages';
import type { App, TFile } from 'obsidian';
import { projectCreateMarkdown, type ProjectCreateDraft } from '../data/project-create';
import { createProjectStableId } from '../data/project-identity';
import { legacyDailyTodoFenceEnabled } from '../data/daily-todo-fence';
import { checkFolders, checkTarget, contextMarkdown, contextFilename, createVerifiedNote, validateNotePath } from '../data/project-context-files';

/** Publish the project identity last. On any failure preserve, never recursively roll back. */
export async function createStandaloneProject(app: App, root: string, value: ProjectCreateDraft): Promise<TFile> {
  if (!legacyDailyTodoFenceEnabled(app.vault.adapter)) throw Error(t('projects.createUnavailable'));
  const parent = value.folder ? root + '/' + value.folder : root;
  if (value.name.includes('/')) throw Error(t('projects.invalidName'));
  const folder = parent + '/' + value.name;
  validateNotePath(folder);
  await checkFolders(app,parent,true);
  await checkTarget(app,folder);
  await app.vault.createFolder(folder);
  try {
    const stem = folder + '/' + value.name;
    const id = createProjectStableId();
    await createVerifiedNote(app,folder + '/' + contextFilename(value.name),contextMarkdown(id));
    return await createVerifiedNote(app,stem + '.md',projectCreateMarkdown(value,id));
  } catch (e) {
    throw Error(t('projects.createPartial', { folder, error: String(e) }));
  }
}
