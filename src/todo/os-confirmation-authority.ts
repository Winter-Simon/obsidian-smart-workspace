import { access, mkdir, open, readFile, readdir, realpath, rename, rmdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { canonical } from './model';
import { advanceAuthority, authorityStateWire, sealAuthorityState, trustConflict, validateAuthorityIdentity, validateAuthorityState,
  type TodoAuthorityIdentity, type TodoAuthorityState, type TodoConfirmationAuthority, type TodoConfirmationEvidence, type TodoTrustBinding } from './confirmation-authority';

function overlaps(a: string, b: string): boolean { const rel = relative(a, b); return !rel || !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`); }
async function separate(data: string, directory: string, exists: boolean): Promise<void> {
  const source = await realpath(data), target = exists ? await realpath(directory) : join(await realpath(dirname(directory)), basename(directory));
  if (overlaps(source, target) || overlaps(target, source)) trustConflict('authority directory must be outside the data directory');
}
async function syncedWrite(path: string, raw: string): Promise<void> {
  const handle = await open(path, 'wx');
  try { await handle.writeFile(raw, 'utf8'); await handle.sync(); } finally { await handle.close(); }
}
/** Explicit OS reference backend. File fsync + atomic rename + read-back are
 * process-crash tools, not proof of independent media, directory fsync or power
 * loss safety. No real Vault path is inferred and no backend is auto-enabled. */
export class OsTodoConfirmationAuthority implements TodoConfirmationAuthority {
  readonly identity: TodoAuthorityIdentity;
  private dataDirectory: string;
  private directory: string;
  get localDirectory(): string { return this.directory; }
  get localDataDirectory(): string { return this.dataDirectory; }
  constructor(dataDirectory: string, directory: string, pinnedIdentity: TodoAuthorityIdentity) {
    validateAuthorityIdentity(pinnedIdentity);
    this.identity = JSON.parse(canonical(pinnedIdentity)) as TodoAuthorityIdentity;
    this.dataDirectory = resolve(dataDirectory); this.directory = resolve(directory);
  }
  private async readState(ownLock = false): Promise<TodoAuthorityState> {
    await separate(this.dataDirectory, this.directory, true);
    const names = await readdir(this.directory, { withFileTypes: true });
    if (names.some(item => item.name !== 'identity.json' && item.name !== 'state.json' && !(ownLock && item.name === 'write.lock' && item.isDirectory())))
      trustConflict('external conflict, interrupted write, or locked authority');
    if (await readFile(join(this.directory, 'identity.json'), 'utf8') !== canonical(this.identity)) trustConflict('pinned external identity changed');
    const raw = await readFile(join(this.directory, 'state.json'), 'utf8');
    let state: TodoAuthorityState;
    try { state = JSON.parse(raw) as TodoAuthorityState; } catch { trustConflict('corrupt external state'); }
    validateAuthorityState(this.identity, state);
    if (raw !== authorityStateWire(state)) trustConflict('noncanonical external state');
    return state;
  }
  read(): Promise<TodoAuthorityState> { return this.readState(); }
  reserve(expected: string, evidence: TodoConfirmationEvidence): Promise<TodoAuthorityState> { return this.update(expected, evidence, 'reserve'); }
  confirm(expected: string, evidence: TodoConfirmationEvidence): Promise<TodoAuthorityState> { return this.update(expected, evidence, 'confirm'); }
  private async update(expected: string, evidence: TodoConfirmationEvidence, kind: 'reserve' | 'confirm'): Promise<TodoAuthorityState> {
    await separate(this.dataDirectory, this.directory, true);
    const lock = join(this.directory, 'write.lock');
    // mkdir is exclusive across cooperating OS processes. A stale lock is not
    // expired or stolen; manual independent verification is required.
    await mkdir(lock);
    try {
      const current = await this.readState(true), next = advanceAuthority(this.identity, current, expected, evidence, kind);
      const raw = authorityStateWire(next), temporary = join(this.directory, `write-${randomUUID()}.tmp`);
      await syncedWrite(temporary, raw);
      await rename(temporary, join(this.directory, 'state.json'));
      if (await readFile(join(this.directory, 'state.json'), 'utf8') !== raw) trustConflict('external write acknowledgement unknown');
      return next;
    } finally { await rmdir(lock); }
  }
}
/** Explicit empty authority creation only. Never repairs or adopts an existing
 * state. The caller pins the returned identity outside the Todo failure domain. */
export async function provisionOsTodoAuthority(options: {
  dataDirectory: string; directory: string; dataFailureDomainId: string; failureDomainId: string; binding: TodoTrustBinding;
  confirmationScope?: 'single-machine';
}): Promise<OsTodoConfirmationAuthority> {
  const sameDomain = options.dataFailureDomainId === options.failureDomainId;
  if (!options.dataFailureDomainId || sameDomain !== (options.confirmationScope === 'single-machine'))
    trustConflict('confirmation scope does not match the storage domains');
  const data = resolve(options.dataDirectory), directory = resolve(options.directory);
  await separate(data, directory, false);
  const identity: TodoAuthorityIdentity = { version: 1, authorityId: randomUUID(), failureDomainId: options.failureDomainId, binding: options.binding };
  validateAuthorityIdentity(identity);
  // A nonempty or previously provisioned directory is never overwritten.
  try { await access(directory); trustConflict('authority provisioning requires a new empty location'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await mkdir(directory);
  await syncedWrite(join(directory, 'identity.json'), canonical(identity));
  await syncedWrite(join(directory, 'state.json'), canonical(sealAuthorityState(identity, 0, [], null)));
  const authority = new OsTodoConfirmationAuthority(data, directory, identity);
  await authority.read(); return authority;
}
