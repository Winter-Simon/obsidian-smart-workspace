import { randomUUID } from 'node:crypto';
import { close, closeSync, fsync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFile, writeFileSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, unlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const writeAsync = promisify(writeFile);
const syncAsync = promisify(fsync);
const closeAsync = promisify(close);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function changed() { return Error('Note input history has changed on disk'); }

/** Only the local, verified desktop vault is supported. Never truncate the
 * last confirmed counters, including when a renderer reload interrupts I/O. */
export class WritingFile {
  private readonly folder: string;
  private readonly path: string;
  private saved?: string;
  private generation = 0;
  private stage?: string;

  constructor(verifiedRoot: string) {
    if (!verifiedRoot) throw Error('Missing local vault');
    this.folder = resolve(verifiedRoot, '.smart-workspace');
    this.path = join(this.folder, 'writing.json');
  }

  private async checkFolder() {
    if (!(await lstat(this.folder)).isDirectory() || relative(this.folder, await realpath(this.folder))) throw changed();
  }

  private async read() {
    await this.checkFolder();
    try {
      if (!(await lstat(this.path)).isFile()) throw changed();
      return utf8.decode(await readFile(this.path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }

  async loadOrCreate(initial: string): Promise<string> {
    try { await mkdir(this.folder); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    this.saved = await this.read();
    if (this.saved === undefined) await this.write(initial);
    return this.saved ?? initial;
  }

  private temp() { return join(this.folder, '.writing-' + randomUUID() + '.tmp'); }

  async write(next: string) {
    const generation = this.generation;
    await this.checkFolder();
    if (generation !== this.generation) return;
    if (this.stage) throw Error('Note input history save already in progress');
    const temp = this.temp();
    // Reserve the name and record ownership in the same turn. If pagehide
    // interrupts any later await, it knows precisely which file to discard.
    const file = openSync(temp, 'wx');
    this.stage = temp;
    try {
      try { await writeAsync(file, next, 'utf8'); await syncAsync(file); }
      finally { await closeAsync(file); }
      if (this.stage !== temp) return;
      if (utf8.decode(await readFile(temp)) !== next) throw Error('Incomplete note input history');
      const current = await this.read();
      if (this.stage !== temp) return;
      if (current !== this.saved) throw changed();
      renameSync(temp, this.path);
      this.stage = undefined;
      this.saved = next;
      this.generation++;
    } catch (error) {
      // The newest snapshot may already be durable and this temporary file
      // removed while we were waiting for the OS to finish a read or write.
      if (this.stage !== temp) return;
      this.stage = undefined;
      await unlink(temp);
      throw error;
    }
  }

  /** No async work can be relied on once pagehide starts. Only pending counts
   * take this path. Ordinary saves and normal app quit stage asynchronously. */
  writeOnPageHide(next: string) {
    if (!lstatSync(this.folder).isDirectory() || relative(this.folder, realpathSync.native(this.folder)) ||
        !lstatSync(this.path).isFile()) throw changed();
    if (next !== this.saved) this.replaceSync(next);
    this.generation++;
    if (this.stage) {
      const temp = this.stage;
      this.stage = undefined;
      unlinkSync(temp);
    }
  }

  private replaceSync(next: string) {
    const temp = this.temp();
    const file = openSync(temp, 'wx');
    let published = false;
    try {
      try { writeFileSync(file, next, 'utf8'); fsyncSync(file); }
      finally { closeSync(file); }
      if (utf8.decode(readFileSync(temp)) !== next || utf8.decode(readFileSync(this.path)) !== this.saved) throw changed();
      renameSync(temp, this.path);
      published = true;
      this.saved = next;
    } finally { if (!published) unlinkSync(temp); }
  }
}
