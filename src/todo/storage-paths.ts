import { isRendererRecord } from "../utils/desktop-runtime";
import { lstat, mkdir, readdir, rename, rmdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { flattenStorageFolder } from '../data/flatten-storage-folder';

export const LEGACY_TODO_DATA_ROOT = 'Smart WorkSpace Data/todos/v1';
export const TODO_DATA_ROOT = '.smart-workspace/todos';
export const VERSIONED_TODO_DATA_ROOT = TODO_DATA_ROOT + '/v1';
export const TODO_CUTOVER_MARKER = '.smart-workspace/cutover/legacy-todo-retired-v1.json';
export const OLD_CUTOVER_MARKER = 'Smart WorkSpace Data/cutover/legacy-todo-retired-v1.json';

async function checkedMember(root: string, relative: string, file = false): Promise<boolean> {
  const parts = relative.split('/');
  let path = root;
  for (const [index, part] of parts.entries()) {
    path = join(path, part);
    const stat = await lstat(path).catch((error: unknown) => {
      if (isRendererRecord(error) && error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!stat) return false;
    const valid = file && index === parts.length - 1 ? stat.isFile() : stat.isDirectory();
    if (!valid)
      throw Error('Unexpected or linked Todo storage path: ' + relative);
  }
  return true;
}

/** Move the two owned entries on the same volume. Either rename may already have
 * completed on a previous startup. Never merge two histories or remove user files. */
export async function migrateTodoPaths(root: string, verifyBinding: () => Promise<string>): Promise<void> {
  await flattenStorageFolder(root, 'todos', 'v1', async source => {
    if (await checkedMember(root, LEGACY_TODO_DATA_ROOT) && (await readdir(join(root, LEGACY_TODO_DATA_ROOT))).length)
      throw Error('Conflicting Todo storage paths');
    const generation = await verifyBinding();
    const data = relative(root, source).split(sep).join('/');
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(generation) || !await checkedMember(root, data + '/generations/' + generation))
      throw Error('Missing bound Todo generation');
  });
  if (!await checkedMember(root, 'Smart WorkSpace Data')) return;
  const moves = [
    { from: LEGACY_TODO_DATA_ROOT, to: TODO_DATA_ROOT, file: false },
    { from: OLD_CUTOVER_MARKER, to: TODO_CUTOVER_MARKER, file: true },
  ];
  const pending = [];
  let emptyOldStore = false;
  for (const move of moves) {
    if (!await checkedMember(root, move.from, move.file)) continue;
    if (await checkedMember(root, move.to, move.file)) {
      if (!move.file && !(await readdir(join(root, move.from))).length) {
        emptyOldStore = true;
        continue;
      }
      throw Error('Conflicting Todo storage paths: ' + move.from + ' and ' + move.to);
    }
    pending.push(move);
  }
  if (!pending.length && !await checkedMember(root, TODO_DATA_ROOT)) return;
  if (pending.length || emptyOldStore) {
    const generation = await verifyBinding();
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(generation)) throw Error('Invalid Todo generation');
    const data = pending.some(move => move.from === LEGACY_TODO_DATA_ROOT) ? LEGACY_TODO_DATA_ROOT : TODO_DATA_ROOT;
    if (!await checkedMember(root, data + '/generations/' + generation)) throw Error('Missing bound Todo generation');
    if (emptyOldStore) await rmdir(join(root, LEGACY_TODO_DATA_ROOT));
    for (const move of pending) {
      await mkdir(dirname(join(root, move.to)), { recursive: true });
      if (await checkedMember(root, move.to, move.file)) throw Error('Todo destination appeared during migration');
      await rename(join(root, move.from), join(root, move.to));
    }
  }
  for (const parent of ['Smart WorkSpace Data/todos', 'Smart WorkSpace Data/cutover', 'Smart WorkSpace Data']) {
    if (!await checkedMember(root, parent)) continue;
    await rmdir(join(root, parent)).catch((error: unknown) => {
      if (!isRendererRecord(error) || typeof error.code !== 'string' || !['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(error.code)) throw error;
    });
  }
}
