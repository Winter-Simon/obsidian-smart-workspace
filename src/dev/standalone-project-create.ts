import { t } from '../i18n/messages';
import { type App, TFile, type TFolder } from 'obsidian';
import { projectCreateMarkdown, type ProjectCreateDraft } from '../data/project-create';
import { createProjectStableId } from '../data/project-identity';
import { legacyDailyTodoFenceEnabled } from '../data/daily-todo-fence';
import { checkFolders, checkTarget, createVerifiedNote, validateNotePath } from '../data/project-context-files';

/** Kept only by the open dialog, never inferred from a matching folder name. */
export interface ProjectCreationAttempt {
  failed?: { directory: TFolder; path: string; id: string; raw: string };
}

/** Only publish the main note. A read-back failure may mean it already exists. */
export async function createStandaloneProject(app: App, root: string, value: ProjectCreateDraft,
  attempt: ProjectCreationAttempt = {}): Promise<TFile> {
  if (!legacyDailyTodoFenceEnabled(app.vault.adapter)) throw Error(t('projects.createUnavailable'));
  const parent = value.folder ? root + '/' + value.folder : root;
  if (value.name.includes('/')) throw Error(t('projects.invalidName'));
  const folder = parent + '/' + value.name;
  validateNotePath(folder);
  const path = folder + '/' + value.name + '.md';
  validateNotePath(path);
  const previous = attempt.failed;
  const retry = previous && previous.path === path && previous.directory.path === folder &&
    app.vault.getAbstractFileByPath(folder) === previous.directory ? previous : undefined;
  const id = retry?.id ?? createProjectStableId();
  const raw = projectCreateMarkdown(value, id);
  let directory: TFolder;
  if (retry) {
    await checkFolders(app, folder);
    const existing = app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile && existing.path === path && raw === retry.raw) {
      await checkTarget(app, path, true);
      if (await app.vault.read(existing) !== raw) throw Error(t('projectNotes.createNotVerified', { path }));
      attempt.failed = undefined;
      return existing;
    }
    const entries = await app.vault.adapter.list(folder);
    if (existing || entries.files.length || entries.folders.length || retry.directory.children.length)
      throw Error(t('projectNotes.duplicatePath', { path: folder }));
    directory = retry.directory;
  } else {
    await checkFolders(app, parent, true);
    await checkTarget(app, folder);
    directory = await app.vault.createFolder(folder);
  }
  try {
    const file = await createVerifiedNote(app, path, raw);
    attempt.failed = undefined;
    return file;
  } catch (e) {
    attempt.failed = { directory, path, id, raw };
    throw Error(t('projects.createPartial', { folder, error: String(e) }));
  }
}
