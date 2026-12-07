import type { App, TFile } from 'obsidian';
import { projectCreateMarkdown, type ProjectCreateDraft } from '../data/project-create';
import { createProjectStableId } from '../data/project-identity';
import { legacyDailyTodoFenceEnabled } from '../data/daily-todo-fence';
import { checkFolders, checkTarget, contextMarkdown, contextFilename, createVerifiedNote, validateNotePath } from '../data/project-context-files';

/** Publish the project identity last. On any failure preserve, never recursively roll back. */
export async function createStandaloneProject(app: App, root: string, value: ProjectCreateDraft): Promise<TFile> {
  if (!legacyDailyTodoFenceEnabled(app.vault.adapter)) throw Error('项目只读兼容保护尚未就绪。');
  const parent = value.folder ? root + '/' + value.folder : root;
  if (value.name.includes('/')) throw Error('项目名称不能包含目录分隔符。');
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
    throw Error('创建未完成，已保留现场，请检查 ' + folder + '，不会覆盖重试：' + String(e));
  }
}
