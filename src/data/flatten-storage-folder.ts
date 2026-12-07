import { isRendererRecord } from "../utils/desktop-runtime";
import { lstat, readdir, rename, rmdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

async function directory(path: string): Promise<boolean> {
  const stat = await lstat(path).catch((error: unknown) => {
    if (isRendererRecord(error) && error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (stat && !stat.isDirectory()) throw Error('Unexpected or linked storage path: ' + path);
  return Boolean(stat);
}

const running = new Map<string, Promise<void>>();

/** Promote the owned directory by rename. The sibling staging name allows a
 * restart after either rename or after removing the empty outer directory. */
export function flattenStorageFolder(root: string, name: string, child: string,
  verify: (source: string) => Promise<void>): Promise<void> {
  const base = resolve(root, '.smart-workspace'), target = join(base, name);
  const active = running.get(target);
  if (active) return active;
  const migrate = async () => {
    if (!await directory(base)) return;
    const stage = join(dirname(target), '.' + name + '-flattening');
    const targetExists = await directory(target);
    const nested = join(target, child);
    const hasNested = targetExists && await directory(nested);
    const hasStage = await directory(stage);
    if (!hasNested && !hasStage) return;
    const siblings = targetExists ? await readdir(target) : [];
    if (hasNested && !hasStage && siblings.length > 1 && !(await readdir(nested)).length) {
      await verify(target);
      await rmdir(nested);
      return;
    }
    if ((hasStage && hasNested) || siblings.some(entry => entry !== child))
      throw Error('Conflicting storage paths in ' + target);
    await verify(hasNested ? nested : stage);
    if (hasNested) await rename(nested, stage);
    if (targetExists) await rmdir(target);
    await rename(stage, target);
  };
  const pending = migrate().finally(() => running.delete(target));
  running.set(target, pending);
  return pending;
}
