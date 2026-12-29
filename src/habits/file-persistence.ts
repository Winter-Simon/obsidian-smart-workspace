import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateHabitSnapshot, type HabitSnapshot } from './model';
import type { HabitPersistence } from './store';

const legacyNamespace = '.sws-habits-v1';
function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === 'ENOENT'; }
async function statOrNull(path: string) {
  try { return await lstat(path); } catch (error) { if (missing(error)) return null; throw error; }
}
function equivalentPath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** Habit snapshots share the workspace data directory.
 * Atomic replace under an exclusive OS lock; unknown/corrupt data never becomes empty.
 * A crash-retained lock intentionally blocks further writes until reviewed. */
export class HabitFilePersistence implements HabitPersistence {
  private readonly root: string;
  private migration?: Promise<void>;
  constructor(verifiedEnvironmentRoot: string) {
    if (!verifiedEnvironmentRoot) throw new Error('习惯存储缺少已验证环境');
    this.root = resolve(verifiedEnvironmentRoot);
  }
  private async checkedDirectory(path: string, create = false): Promise<string | null> {
    let stat = await statOrNull(path);
    if (!stat && create) {
      try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error; }
      stat = await statOrNull(path);
    }
    if (!stat) return null;
    if (!stat.isDirectory() || stat.isSymbolicLink() || !equivalentPath(await realpath(path), path)) throw new Error('习惯存储目录不安全');
    return path;
  }
  private async directory(create: boolean): Promise<string | null> {
    if (!await this.checkedDirectory(this.root)) throw new Error('习惯存储环境不存在');
    const legacy = join(this.root, legacyNamespace);
    const old = await this.checkedDirectory(legacy);
    const parent = await this.checkedDirectory(join(this.root, '.smart-workspace'), create || !!old);
    if (!parent) return null;
    const target = join(parent, 'habits');
    if (old) {
      this.migration ??= this.moveLegacyDirectory(legacy, target).finally(() => { this.migration = undefined; });
      await this.migration;
    }
    return this.checkedDirectory(target, create);
  }
  private async moveLegacyDirectory(legacy: string, target: string): Promise<void> {
    let lockPath = join(legacy, 'write.lock');
    let lock;
    try { lock = await open(lockPath, 'wx'); }
    catch (error) {
      if (missing(error) && await this.checkedDirectory(target)) return;
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('旧习惯档案正被占用，请稍后重试');
      throw error;
    }
    try {
      // Windows must release the handle before moving its containing directory.
      await lock.close();
      if (await this.checkedDirectory(target)) throw new Error('新旧习惯目录同时存在，请核对两份档案后再继续');
      if ((await readdir(legacy)).some(name => name !== 'habits.json' && name !== 'write.lock'))
        throw new Error('旧习惯目录包含额外文件，请检查后再迁移');
      await this.readSnapshot(legacy);
      await rename(legacy, target);
      lockPath = join(target, 'write.lock');
    } finally { await unlink(lockPath); }
  }
  private async readSnapshot(directory: string): Promise<HabitSnapshot | null> {
    const path = join(directory, 'habits.json');
    const stat = await statOrNull(path);
    if (!stat) return null;
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('习惯存储文件不安全');
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path));
    return validateHabitSnapshot(JSON.parse(raw));
  }
  async read(): Promise<HabitSnapshot | null> {
    const directory = await this.directory(false);
    return directory ? this.readSnapshot(directory) : null;
  }
  /** A failed workspace open must not acquire a lock or migrate either copy. */
  async inspect(): Promise<HabitSnapshot | null> {
    if (!await this.checkedDirectory(this.root)) throw new Error('习惯存储环境不存在');
    const legacy = await this.checkedDirectory(join(this.root, legacyNamespace));
    const parent = await this.checkedDirectory(join(this.root, '.smart-workspace'));
    const current = parent && await this.checkedDirectory(join(parent, 'habits'));
    if (legacy && current) throw new Error('新旧习惯目录同时存在，请核对两份档案后再继续');
    const directory = current ?? legacy;
    return directory ? this.readSnapshot(directory) : null;
  }
  async compareAndWrite(expectedRevision: number, next: HabitSnapshot): Promise<void> {
    const snapshot = validateHabitSnapshot(next);
    if (snapshot.revision !== expectedRevision + 1) throw new Error('习惯版本不连续');
    const directory = (await this.directory(true))!;
    const lockPath = join(directory, 'write.lock');
    let lock;
    try { lock = await open(lockPath, 'wx'); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') throw new Error('习惯写入正被占用，或上次写入未正常结束；请保留档案并检查'); throw error; }
    const temp = join(directory, 'pending-' + randomUUID() + '.json');
    let tempCreated = false;
    try {
      const previous = await this.readSnapshot(directory);
      if ((previous?.revision ?? 0) !== expectedRevision) throw new Error('习惯档案已变化，请重新读取后重试');
      const handle = await open(temp, 'wx'); tempCreated = true;
      try { await handle.writeFile(JSON.stringify(snapshot) + '\n', 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temp, join(directory, 'habits.json')); tempCreated = false;
    } finally {
      try { if (tempCreated) await unlink(temp); }
      finally { try { await lock.close(); } finally { await unlink(lockPath); } }
    }
  }
}
