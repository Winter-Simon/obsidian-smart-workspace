import { isRendererRecord } from "../utils/desktop-runtime";
import type { DataAdapter } from 'obsidian';
import { createHash, randomUUID } from 'node:crypto';
import { canonical, type JsonValue } from './model';
import { makeEvidenceFrame, type EvidenceJournal } from './evidence-journal';
import { readEvidenceInParallel } from './evidence-io';
import { TodoConflictError, TodoStore, todoCommandIdentity, type TodoAppendOptions, type TodoCommandLog } from './store';
import { trustConflict, validateAuthorityIdentity, validateAuthorityState,
  type TodoAuthorityIdentity, type TodoAuthorityState, type TodoConfirmationEvidence, type TodoTrustBinding, type TodoTrustConfiguration } from './confirmation-authority';

/** Explicitly constructed only; importing this module never accesses a Vault. */
export type TodoFileAdapter = Pick<DataAdapter, 'exists' | 'read' | 'write' | 'mkdir' | 'list' | 'rename'> & {
  /** The pinned local test-Vault reader can sustain a larger read queue. */
  readonly localEvidenceReads?: true;
  journal?: EvidenceJournal;
  /** Enumerate a validated two-level evidence tree. File bytes are still read separately. */
  listEvidenceFiles?(root: string): Promise<string[]>;
};
import { TODO_DATA_ROOT } from './storage-paths';
export { TODO_DATA_ROOT };
/** localEvidenceOnly is for explicitly bounded format/legacy empty probes;
 * it cannot satisfy the F4/P2-G confirmed-data durability requirement. */
export type TodoFileLogOptions = TodoTrustConfiguration | { localEvidenceOnly: true };
type JsonObject = { [key: string]: JsonValue };
export interface TodoSourceFingerprint { path: string; sha256: string; bytes: number; }
export interface TodoGenerationInput {
  generationId: string;
  mappingVersion: string;
  seed: readonly string[];
  aliases: JsonObject;
  sources: readonly TodoSourceFingerprint[];
}
interface Member { sha256: string; bytes: number; }
type MemberName = 'seed' | 'aliases' | 'sources';
interface Manifest {
  version: 1;
  generationId: string;
  mappingVersion: string;
  sourceSetHash: string;
  members: Record<MemberName, Member>;
}
/** Byte-presence evidence only. The referenced command remains the sole business fact. */
interface CommandWitness {
  version: 1; generationId: string; manifestSha256: string;
  eventId: string; commandSha256: string; bytes: number;
}
/** Separate immutable acknowledgement evidence; never contains Todo business state. */
interface CommandAnchor {
  version: 1; generationId: string; manifestSha256: string; eventId: string;
  commandSha256: string; commandBytes: number; witnessSha256: string; witnessBytes: number;
}
interface CommandInfo { eventId: string; eventHash: string; sha256: string; bytes: number; }
interface WitnessInfo { witness: CommandWitness; eventHash: string; sha256: string; bytes: number; }
interface AnchorInfo { anchor: CommandAnchor; eventHash: string; sha256: string; }
const hash = (raw: string): string => createHash('sha256').update(raw).digest('hex');
const bytes = (raw: string): number => Buffer.byteLength(raw, 'utf8');
const hex = /^[a-f0-9]{64}$/;
const memberNames: MemberName[] = ['seed', 'aliases', 'sources'];
function conflict(message: string): never { throw new TodoConflictError(message); }
function generationId(value: string): void {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value))
    conflict('Invalid Todo generation ID');
}
function mappingVersion(value: string): void {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(value)) conflict('Invalid Todo mapping version');
}
function sourceFingerprints(value: unknown): asserts value is TodoSourceFingerprint[] {
  if (!Array.isArray(value)) conflict('Invalid Todo source fingerprints');
  const seen = new Set<string>();
  for (const source of value) {
    if (!isRendererRecord(source) || typeof source.path !== 'string' || !source.path || source.path.includes('\\') ||
        source.path.startsWith('/') || source.path.includes(':') || source.path.split('/').some((part: string) => !part || part === '.' || part === '..') ||
        typeof source.sha256 !== "string" || !hex.test(source.sha256) || typeof source.bytes !== "number" || !Number.isSafeInteger(source.bytes) || source.bytes < 0 || seen.has(source.path) ||
        canonical(source) !== canonical({ path: source.path, sha256: source.sha256, bytes: source.bytes }))
      conflict('Invalid or duplicate Todo source fingerprint');
    seen.add(source.path);
  }
}
function aliasesObject(value: unknown): asserts value is JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) conflict('Invalid Todo alias member');
  canonical(value); // Plain JSON only; migration semantics are validated by the future mapper.
}
async function list(adapter: TodoFileAdapter, path: string): Promise<{ files: string[]; folders: string[] }> {
  const result = await adapter.list(path);
  for (const entry of [...result.files, ...result.folders]) {
    const name = entry.slice(path.length + 1);
    if (!entry.startsWith(`${path}/`) || !name || /[\\/:]/.test(name) || name === '.' || name === '..')
      conflict('Todo adapter returned an unsafe path');
  }
  if (new Set([...result.files, ...result.folders]).size !== result.files.length + result.folders.length)
    conflict('Todo adapter returned duplicate paths');
  return { files: [...result.files].sort(), folders: [...result.folders].sort() };
}
async function addressedFiles(adapter: TodoFileAdapter, kind: 'commands' | 'witnesses' | 'anchors'): Promise<string[]> {
  const root = `${TODO_DATA_ROOT}/${kind}`, label = kind === 'commands' ? 'command' : kind === 'witnesses' ? 'witness' : 'anchor';
  if (!await adapter.exists(root)) return [];
  if (adapter.listEvidenceFiles) {
    const files = await adapter.listEvidenceFiles(root);
    const suffix = /^[a-f0-9]{64}\/[a-f0-9]{64}\.json$/;
    if (files.some(file => !file.startsWith(root + '/') || !suffix.test(file.slice(root.length + 1)))
      || new Set(files).size !== files.length) conflict(`Unexpected Todo ${label} file or sync conflict`);
    return files.sort();
  }
  const entries = await list(adapter, root);
  if (entries.files.length) conflict(`Unexpected Todo ${label} file`);
  const groups = await readEvidenceInParallel(entries.folders, async folder => {
    if (!hex.test(folder.slice(root.length + 1))) conflict(`Unexpected Todo ${label} directory`);
    const entries = await list(adapter, folder);
    if (entries.folders.length) conflict(`Unexpected nested Todo ${label} directory`);
    for (const file of entries.files)
      if (!/^[a-f0-9]{64}\.json$/.test(file.slice(folder.length + 1))) conflict(`Unexpected Todo ${label} file or sync conflict`);
    return entries.files;
  });
  return groups.flat();
}
async function directories(adapter: TodoFileAdapter, path: string): Promise<void> {
  if (await adapter.exists(path)) return;
  const boundary = path.lastIndexOf('/');
  if (boundary >= 0) await directories(adapter, path.slice(0, boundary));
  try { await adapter.mkdir(path); }
  catch (error) { if (!await adapter.exists(path)) throw error; }
}
/** Hash-addressed destinations: simultaneous different payloads cannot replace each other. */
async function publish(adapter: TodoFileAdapter, path: string, raw: string): Promise<void> {
  const checkExisting = async (): Promise<boolean> => {
    if (!await adapter.exists(path)) return false;
    if (await adapter.read(path) !== raw) conflict('Immutable Todo file differs from its expected content');
    return true;
  };
  if (await checkExisting()) return;
  await directories(adapter, path.slice(0, path.lastIndexOf('/')));
  await directories(adapter, `${TODO_DATA_ROOT}/pending`);
  const temporary = `${TODO_DATA_ROOT}/pending/${randomUUID()}.tmp`;
  await adapter.write(temporary, raw);
  if (await adapter.read(temporary) !== raw) conflict('Todo staged file read-back failed');
  if (!await checkExisting()) {
    try { await adapter.rename(temporary, path); }
    catch (error) {
      // Another publisher may have installed the identical hash-addressed file
      // after our existence check. Accept only a verified identical destination.
      if (!['EEXIST', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '') || !await checkExisting()) throw error;
    }
  }
  if (!await checkExisting()) conflict('Todo published file read-back failed');
}
async function committed(adapter: TodoFileAdapter): Promise<{ folder: string; file: string }[]> {
  const root = `${TODO_DATA_ROOT}/generations`;
  if (!await adapter.exists(root)) return [];
  const entries = await list(adapter, root), found: { folder: string; file: string }[] = [];
  if (entries.files.length) conflict('Unexpected Todo generation file');
  for (const folder of entries.folders) {
    generationId(folder.slice(root.length + 1));
    const members = await list(adapter, folder);
    if (members.folders.length || members.files.some(file => !/^(seed|aliases|sources|complete)-[a-f0-9]{64}\.json$/.test(file.slice(folder.length + 1))))
      conflict('Unexpected Todo generation member or sync conflict');
    for (const file of members.files) if (file.slice(folder.length + 1).startsWith('complete-')) found.push({ folder, file });
  }
  if (found.length > 1) conflict('Conflicting Todo generations or completion manifests');
  return found;
}
async function loadGeneration(adapter: TodoFileAdapter, id: string): Promise<{ seed: string[]; manifest: Manifest; raw: string }> {
  generationId(id);
  const found = await committed(adapter), folder = `${TODO_DATA_ROOT}/generations/${id}`;
  if (found.length !== 1 || found[0].folder !== folder) conflict('Todo generation incomplete or unavailable');
  const raw = await adapter.read(found[0].file);
  if (found[0].file !== `${folder}/complete-${hash(raw)}.json`) conflict('Todo manifest checksum mismatch');
  const manifest = JSON.parse(raw) as Manifest;
  if (!manifest || manifest.version !== 1 || manifest.generationId !== id || !manifest.members || !hex.test(manifest.sourceSetHash))
    conflict('Invalid Todo generation manifest');
  mappingVersion(manifest.mappingVersion);
  const members = {} as Record<MemberName, Member>;
  const payloads = {} as Record<MemberName, unknown>;
  await readEvidenceInParallel(memberNames, async name => {
    const member = manifest.members[name];
    if (!member || !hex.test(member.sha256) || !Number.isSafeInteger(member.bytes) || member.bytes < 0 ||
        canonical(member) !== canonical({ sha256: member.sha256, bytes: member.bytes })) conflict('Invalid Todo manifest member');
    members[name] = member;
    const memberRaw = await adapter.read(`${folder}/${name}-${member.sha256}.json`);
    if (hash(memberRaw) !== member.sha256 || bytes(memberRaw) !== member.bytes) conflict('Todo generation member checksum/size mismatch');
    payloads[name] = JSON.parse(memberRaw);
  });
  if (raw !== canonical({ version: 1, generationId: id, mappingVersion: manifest.mappingVersion, sourceSetHash: manifest.sourceSetHash, members }))
    conflict('Unsupported Todo manifest fields or encoding');
  sourceFingerprints(payloads.sources); aliasesObject(payloads.aliases);
  if (manifest.sourceSetHash !== hash(canonical(payloads.sources))) conflict('Todo source set hash mismatch');
  if (!Array.isArray(payloads.seed) || payloads.seed.some(raw => typeof raw !== 'string')) conflict('Invalid Todo generation seed');
  return { seed: payloads.seed as string[], manifest, raw };
}
/** Validates a complete seed before publishing the final completion manifest. No activation pointer. */
export async function publishTodoGeneration(adapter: TodoFileAdapter, input: TodoGenerationInput): Promise<void> {
  input = JSON.parse(canonical(input)) as TodoGenerationInput;
  generationId(input.generationId); mappingVersion(input.mappingVersion);
  sourceFingerprints(input.sources); aliasesObject(input.aliases);
  const seed = [...input.seed];
  await new TodoStore({ readAll: async () => seed, append: async () => conflict('Read-only Todo seed') }).refresh();
  const payloads: Record<MemberName, string> = { seed: canonical(seed), aliases: canonical(input.aliases), sources: canonical(input.sources) };
  const members = {} as Record<MemberName, Member>;
  for (const name of memberNames) members[name] = { sha256: hash(payloads[name]), bytes: bytes(payloads[name]) };
  const manifest: Manifest = { version: 1, generationId: input.generationId, mappingVersion: input.mappingVersion,
    sourceSetHash: hash(payloads.sources), members };
  const raw = canonical(manifest), folder = `${TODO_DATA_ROOT}/generations/${input.generationId}`;
  const found = await committed(adapter);
  for (const kind of ['commands', 'witnesses', 'anchors']) if (!found.length && await adapter.exists(`${TODO_DATA_ROOT}/${kind}`)) {
    const orphaned = await list(adapter, `${TODO_DATA_ROOT}/${kind}`);
    if (orphaned.files.length || orphaned.folders.length) conflict(`Unbound Todo ${kind} exist without a committed generation`);
  }
  if (found.length && (found[0].file !== `${folder}/complete-${hash(raw)}.json` || await adapter.read(found[0].file) !== raw))
    conflict('Conflicting Todo generation plan');
  for (const name of memberNames) await publish(adapter, `${folder}/${name}-${members[name].sha256}.json`, payloads[name]);
  await publish(adapter, `${folder}/complete-${hash(raw)}.json`, raw);
  await loadGeneration(adapter, input.generationId);
}

/** Bootstrap trust only for an explicitly verified fresh-empty generation.
 * Reader/open paths must never provision a missing authority. */
export async function emptyTodoTrustBinding(adapter: TodoFileAdapter, id: string, storeId: string): Promise<TodoTrustBinding> {
  if (!storeId) trustConflict('store identity required');
  const bundle = await loadGeneration(adapter, id);
  if (bundle.manifest.mappingVersion !== 'fresh-empty-v1' || bundle.seed.length ||
    bundle.manifest.members.aliases.sha256 !== hash(canonical({})) || bundle.manifest.members.sources.sha256 !== hash(canonical([])))
    trustConflict('only a verified fresh-empty generation can establish trust');
  for (const kind of ['commands', 'witnesses', 'anchors'] as const)
    if ((await addressedFiles(adapter, kind)).length) trustConflict('cannot bootstrap trust over existing command evidence');
  return { storeId, generationId: id, manifestSha256: hash(bundle.raw) };
}

function confirmationWire(id: string, manifestSha256: string, eventId: string, content: string) {
  const witness: CommandWitness = { version: 1, generationId: id, manifestSha256, eventId, commandSha256: hash(content), bytes: bytes(content) };
  const witnessRaw = canonical(witness);
  const anchor: CommandAnchor = { version: 1, generationId: id, manifestSha256, eventId, commandSha256: witness.commandSha256,
    commandBytes: witness.bytes, witnessSha256: hash(witnessRaw), witnessBytes: bytes(witnessRaw) };
  const anchorRaw = canonical(anchor);
  const evidence: TodoConfirmationEvidence = { eventId, commandSha256: witness.commandSha256, commandBytes: witness.bytes,
    witnessSha256: anchor.witnessSha256, witnessBytes: anchor.witnessBytes, anchorSha256: hash(anchorRaw), anchorBytes: bytes(anchorRaw) };
  return { witnessRaw, anchorRaw, evidence };
}
function matchesEvidence(actual: TodoConfirmationEvidence | undefined, expected: TodoConfirmationEvidence): boolean {
  return actual !== undefined &&
    actual.eventId === expected.eventId &&
    actual.commandSha256 === expected.commandSha256 && actual.commandBytes === expected.commandBytes &&
    actual.witnessSha256 === expected.witnessSha256 && actual.witnessBytes === expected.witnessBytes &&
    actual.anchorSha256 === expected.anchorSha256 && actual.anchorBytes === expected.anchorBytes;
}

/** Reads current disk bytes every time; only byte-identical validation metadata is reused. No event subscription. */
export class TodoFileLog implements TodoCommandLog {
  private adapter: TodoFileAdapter;
  private generationId: string;
  private verifiedManifest: string | null = null;
  private verifiedWitnesses = new Set<string>();
  private verifiedAnchors = new Set<string>();
  private commandInfo = new Map<string, CommandInfo>();
  private witnessInfo = new Map<string, WitnessInfo>();
  private anchorInfo = new Map<string, AnchorInfo>();
  private trust?: TodoTrustConfiguration;
  private trustIdentity?: TodoAuthorityIdentity;
  private diskEvidence = new Map<string, TodoConfirmationEvidence>();
  private ownReservations = new Map<string, TodoConfirmationEvidence>();
  private publishedAppends = new Map<string, { content: string; commands: readonly string[] }>();
  private verifiedSnapshot: { commands: readonly string[]; revision: string } | null = null;
  private freshGeneration = false;
  private localEvidenceOnly = false;
  constructor(adapter: TodoFileAdapter, id: string, options?: TodoFileLogOptions) {
    generationId(id); this.adapter = adapter; this.generationId = id;
    if (options && 'localEvidenceOnly' in options) {
      if (options.localEvidenceOnly !== true || Object.keys(options).length !== 1) trustConflict('invalid local-evidence-only mode');
      this.localEvidenceOnly = true;
      return;
    }
    const trust = options;
    if (trust) {
      if (!trust.authority) trustConflict('independent authority configuration required');
      validateAuthorityIdentity(trust.authority.identity);
      this.trustIdentity = JSON.parse(canonical(trust.authority.identity)) as TodoAuthorityIdentity;
      const singleMachine = trust.confirmationScope === 'single-machine';
      const sameDomain = this.trustIdentity.failureDomainId === trust.dataFailureDomainId;
      if (singleMachine && (!trust.authority.localDirectory || !trust.authority.localDataDirectory))
        trustConflict('single-machine confirmation requires local storage locations');
      if (!trust.storeId || !trust.dataFailureDomainId || sameDomain !== singleMachine ||
        this.trustIdentity.binding.storeId !== trust.storeId || this.trustIdentity.binding.generationId !== id)
        trustConflict('independent pinned authority/store identity required');
      this.trust = { ...trust };
    }
  }
  confirmationPolicy(): 'independent-authority' | 'single-machine' | 'local-evidence-only' | 'unconfigured' {
    if (this.trust) return this.trust.confirmationScope ?? 'independent-authority';
    return this.localEvidenceOnly ? 'local-evidence-only' : 'unconfigured';
  }
  async readAll(): Promise<readonly string[]> {
    this.verifiedSnapshot = null;
    if (!this.trust && !this.localEvidenceOnly) trustConflict('independent authority configuration required');
    const commands = await this.readDisk();
    if (this.trust) {
      const state = await this.verifyTrust(commands);
      this.verifiedSnapshot = { commands, revision: state.revision };
    }
    return commands;
  }
  private async verifyTrust(commands: readonly string[], own?: TodoConfirmationEvidence): Promise<TodoAuthorityState> {
    const identity = this.trustIdentity!;
    if (!this.freshGeneration || identity.binding.manifestSha256 !== hash(this.verifiedManifest!)) trustConflict('generation binding changed');
    const state = await this.trust!.authority.read();
    validateAuthorityState(identity, state);
    const confirmed = new Map(state.confirmed.map(item => [item.eventId, item]));
    if (state.pending && (!own || canonical(state.pending) !== canonical(own))) trustConflict('confirmation status unknown; pending reservation');
    if (own && !confirmed.has(own.eventId) && (!state.pending || canonical(state.pending) !== canonical(own))) trustConflict('reservation no longer authoritative');
    for (const [eventId, expected] of confirmed) {
      if (!matchesEvidence(this.diskEvidence.get(eventId), expected))
        trustConflict(`confirmed command evidence missing or changed: ${eventId}`);
    }
    for (const raw of commands) {
      const eventId = this.commandInfo.get(raw)?.eventId ?? todoCommandIdentity(raw).eventId;
      if (!confirmed.has(eventId) && eventId !== own?.eventId) trustConflict(`external anchor behind or confirmation unknown: ${eventId}`);
    }
    return state;
  }
  private async readEvidenceSet() {
    const journal = this.adapter.journal;
    if (journal) {
      // No historical payload may be observed before all directories and the manifest finish.
      const [generation, loose, shards] = await Promise.allSettled([
        loadGeneration(this.adapter, this.generationId),
        readEvidenceInParallel(['commands', 'witnesses', 'anchors'] as const, kind => addressedFiles(this.adapter, kind)),
        journal.list(),
      ]);
      if (generation.status === 'rejected') throw generation.reason;
      if (loose.status === 'rejected') throw loose.reason;
      if (shards.status === 'rejected') throw shards.reason;
      if (loose.value.some(paths => paths.length)) conflict('Mixed loose and journal Todo evidence');
      const frames = [...await journal.read(shards.value)].sort((a,b) => a[0] < b[0] ? -1 : 1);
      const paths = ['commands','witnesses','anchors'].map((kind,i) => frames.map(f => `${TODO_DATA_ROOT}/${kind}/${f[0]}/${f[i+1]}.json`));
      return {bundle: generation.value, paths, contents: [...frames.map(f=>f[4]), ...frames.map(f=>f[5]), ...frames.map(f=>f[6])]};
    }
    const [generation, listing] = await Promise.allSettled([
      loadGeneration(this.adapter, this.generationId),
      readEvidenceInParallel(['commands', 'witnesses', 'anchors'] as const, kind => addressedFiles(this.adapter, kind)),
    ]);
    if (generation.status === 'rejected') throw generation.reason;
    if (listing.status === 'rejected') throw listing.reason;
    const [commandFiles, witnessFiles, anchorFiles] = listing.value;
    const files = [...commandFiles, ...witnessFiles, ...anchorFiles];
    const contents = await readEvidenceInParallel(files, file => this.adapter.read(file), this.adapter.localEvidenceReads ? 32 : 8);
    return {bundle:generation.value, paths:[commandFiles,witnessFiles,anchorFiles], contents};
  }
  private async readDisk(): Promise<readonly string[]> {
    const {bundle, paths:[commandFiles,witnessFiles,anchorFiles], contents} = await this.readEvidenceSet();
    this.freshGeneration = bundle.manifest.mappingVersion === 'fresh-empty-v1' && !bundle.seed.length &&
      bundle.manifest.members.aliases.sha256 === hash(canonical({})) && bundle.manifest.members.sources.sha256 === hash(canonical([]));
    if (this.verifiedManifest !== null && this.verifiedManifest !== bundle.raw) conflict('Previously verified Todo generation changed');
    const commands = new Map<string, string>(), commandInfo = new Map<string, CommandInfo>(), witnessInfo = new Map<string, WitnessInfo>();
    const anchorInfo = new Map<string, AnchorInfo>();
    const accept = (raw: string, path?: string): void => {
      let info = this.commandInfo.get(raw);
      if (!info) { const { eventId } = todoCommandIdentity(raw); info = { eventId, eventHash: hash(eventId), sha256: hash(raw), bytes: bytes(raw) }; }
      const { eventId } = info;
      if (path && path !== `${TODO_DATA_ROOT}/commands/${info.eventHash}/${info.sha256}.json`) conflict('Todo command filename/content identity mismatch');
      const previous = commands.get(eventId);
      if (previous !== undefined && previous !== raw) conflict('Duplicate immutable Todo command identity');
      commands.set(eventId, raw); commandInfo.set(raw, info);
    };
    for (const raw of bundle.seed) accept(raw);
    commandFiles.forEach((file, i) => accept(contents[i], file));
    const witnessRoot = `${TODO_DATA_ROOT}/witnesses`, witnessed = new Set<string>(), manifestSha256 = hash(bundle.raw);
    const witnessByEvent = new Map<string, string>();
    for (const [i, file] of witnessFiles.entries()) {
      const raw = contents[commandFiles.length + i]; let info = this.witnessInfo.get(raw);
      if (!info) {
        const witness = JSON.parse(raw) as CommandWitness;
        if (!witness || witness.version !== 1 || typeof witness.eventId !== 'string' || !witness.eventId || !hex.test(witness.commandSha256) ||
            !Number.isSafeInteger(witness.bytes) || witness.bytes < 0 || raw !== canonical({ version: 1, generationId: witness.generationId,
              manifestSha256: witness.manifestSha256, eventId: witness.eventId, commandSha256: witness.commandSha256, bytes: witness.bytes })) conflict('Invalid Todo command witness or generation binding');
        info = { witness, eventHash: hash(witness.eventId), sha256: hash(raw), bytes: bytes(raw) };
      }
      const { witness } = info;
      if (witness.generationId !== this.generationId || witness.manifestSha256 !== manifestSha256) conflict('Invalid Todo command witness or generation binding');
      if (file !== `${witnessRoot}/${info.eventHash}/${info.sha256}.json`) conflict('Todo witness filename/content identity mismatch');
      const command = commands.get(witness.eventId);
      if (command === undefined) conflict(`Todo witness command missing: ${witness.eventId}`);
      const target = commandInfo.get(command)!;
      if (target.sha256 !== witness.commandSha256 || target.bytes !== witness.bytes) conflict('Todo witness command checksum/size mismatch');
      witnessed.add(file); witnessInfo.set(raw, info);
      witnessByEvent.set(witness.eventId, raw);
    }
    const anchorRoot = `${TODO_DATA_ROOT}/anchors`, anchored = new Set<string>();
    const evidence = new Map<string, TodoConfirmationEvidence>();
    for (const [i, file] of anchorFiles.entries()) {
      const raw = contents[commandFiles.length + witnessFiles.length + i]; let info = this.anchorInfo.get(raw);
      if (!info) {
        const anchor = JSON.parse(raw) as CommandAnchor;
        if (!anchor || anchor.version !== 1 || typeof anchor.eventId !== 'string' || !anchor.eventId ||
            !hex.test(anchor.commandSha256) || !hex.test(anchor.witnessSha256) ||
            !Number.isSafeInteger(anchor.commandBytes) || anchor.commandBytes < 0 ||
            !Number.isSafeInteger(anchor.witnessBytes) || anchor.witnessBytes < 0 ||
            raw !== canonical({ version: 1, generationId: anchor.generationId, manifestSha256: anchor.manifestSha256,
              eventId: anchor.eventId, commandSha256: anchor.commandSha256, commandBytes: anchor.commandBytes,
              witnessSha256: anchor.witnessSha256, witnessBytes: anchor.witnessBytes }))
          conflict('Invalid Todo acknowledgement anchor');
        info = { anchor, eventHash: hash(anchor.eventId), sha256: hash(raw) };
      }
      const { anchor } = info;
      if (anchor.generationId !== this.generationId || anchor.manifestSha256 !== manifestSha256 ||
          file !== `${anchorRoot}/${info.eventHash}/${info.sha256}.json`) conflict('Todo acknowledgement anchor generation or filename mismatch');
      const command = commands.get(anchor.eventId);
      if (command === undefined) conflict(`Todo anchor command missing: ${anchor.eventId}`);
      const witness = witnessByEvent.get(anchor.eventId);
      if (witness === undefined) conflict(`Todo anchor witness missing: ${anchor.eventId}`);
      const target = commandInfo.get(command)!, source = witnessInfo.get(witness)!;
      if (target.sha256 !== anchor.commandSha256 || target.bytes !== anchor.commandBytes ||
          source.sha256 !== anchor.witnessSha256 || source.bytes !== anchor.witnessBytes)
        conflict('Todo anchor command/witness content mismatch');
      anchored.add(file); anchorInfo.set(raw, info);
      evidence.set(anchor.eventId, { eventId: anchor.eventId, commandSha256: anchor.commandSha256, commandBytes: anchor.commandBytes,
        witnessSha256: anchor.witnessSha256, witnessBytes: anchor.witnessBytes, anchorSha256: info.sha256, anchorBytes: bytes(raw) });
    }
    for (const file of this.verifiedWitnesses) if (!witnessed.has(file)) conflict('Previously verified Todo witness missing');
    for (const file of this.verifiedAnchors) if (!anchored.has(file)) conflict('Previously verified Todo anchor missing');
    this.verifiedManifest = bundle.raw;
    this.verifiedWitnesses = witnessed;
    this.verifiedAnchors = anchored;
    this.commandInfo = commandInfo; this.witnessInfo = witnessInfo; this.anchorInfo = anchorInfo;
    this.diskEvidence = evidence;
    return [...commands.values()];
  }
  async append(eventId: string, content: string): Promise<void> {
    await this.appendAndRead(eventId, content);
  }
  async appendAndRead(eventId: string, content: string, options?: TodoAppendOptions): Promise<readonly string[]> {
    if (todoCommandIdentity(content).eventId !== eventId) conflict('Todo append identity mismatch');
    if (!this.trust && !this.localEvidenceOnly) trustConflict('independent authority configuration required');
    // Reuse only an entirely verified input set at the same authoritative
    // revision. This is admission evidence, never the final acknowledgement:
    // readAll below still checks every current disk byte after publication.
    const snapshot = this.verifiedSnapshot;
    this.verifiedSnapshot = null;
    let current: readonly string[], state: TodoAuthorityState | null;
    const latest = this.trust ? await this.trust.authority.read() : null;
    if (latest) validateAuthorityState(this.trustIdentity!, latest);
    if (snapshot && latest && !latest.pending && latest.revision === snapshot.revision &&
        (options?.verifiedBase === undefined || options.verifiedBase === snapshot.commands)) {
      current = snapshot.commands; state = latest;
    } else {
      if (options?.verifiedBase) trustConflict('verified Todo admission base changed; retry from a fresh read');
      current = await this.readDisk();
      state = this.trust ? await this.verifyTrust(current) : null;
    }
    options?.assertAllowed?.(); // No write or authority reservation before the final business guard.
    const previous = current.find(raw => this.commandInfo.get(raw)!.eventId === eventId);
    if (previous !== undefined && previous !== content) conflict('Immutable Todo command ID reused');
    if (this.trust && state && previous === undefined) {
      const evidence = confirmationWire(this.generationId, hash(this.verifiedManifest!), eventId, content).evidence;
      const reserved = await this.trust.authority.reserve(state.revision, evidence);
      validateAuthorityState(this.trustIdentity!, reserved);
      if (canonical(reserved.pending) !== canonical(evidence)) trustConflict('external reservation acknowledgement unknown');
      this.ownReservations.set(eventId, evidence);
    }
    try {
      if (previous === undefined) {
        if (this.adapter.journal) {
          if (!this.trust || !this.ownReservations.has(eventId)) trustConflict('journal requires an owned reservation');
          const wire = confirmationWire(this.generationId, hash(this.verifiedManifest!), eventId, content);
          await this.adapter.journal.publish(makeEvidenceFrame(eventId, content, wire.witnessRaw, wire.anchorRaw));
        } else await publish(this.adapter, `${TODO_DATA_ROOT}/commands/${hash(eventId)}/${hash(content)}.json`, content);
        // Only this still-running append can reuse its verified input set and
        // publish() read-back. Public confirm/retry still scans current bytes.
        this.publishedAppends.set(eventId, { content, commands: current });
      }
      return await this.confirmAndRead(eventId, content);
    } finally { this.ownReservations.delete(eventId); this.publishedAppends.delete(eventId); }
  }
  async confirmAppend(eventId: string, content: string): Promise<void> {
    await this.confirmAndRead(eventId, content);
  }
  private async confirmAndRead(eventId: string, content: string): Promise<readonly string[]> {
    if (todoCommandIdentity(content).eventId !== eventId) conflict('Todo append identity mismatch');
    const publication = this.publishedAppends.get(eventId);
    const ownedPublication = publication?.content === content ? publication : undefined;
    if (this.trust) {
      const commands = ownedPublication ? [...ownedPublication.commands, content] : await this.readDisk();
      const own = this.ownReservations.get(eventId);
      const state = await this.verifyTrust(commands, own);
      if (!commands.includes(content)) conflict('Todo append read-back failed');
      if (state.confirmed.some(item => item.eventId === eventId)) return commands;
      if (!own) trustConflict('confirmation status unknown; explicit reservation owner unavailable');
      const wire = confirmationWire(this.generationId, hash(this.verifiedManifest!), eventId, content);
      if (canonical(wire.evidence) !== canonical(own)) trustConflict('reserved command changed');
      if (!this.adapter.journal) {
        await publish(this.adapter, `${TODO_DATA_ROOT}/witnesses/${hash(eventId)}/${hash(wire.witnessRaw)}.json`, wire.witnessRaw);
        await publish(this.adapter, `${TODO_DATA_ROOT}/anchors/${hash(eventId)}/${hash(wire.anchorRaw)}.json`, wire.anchorRaw);
      }
      // Full pre-confirmation verification also detects external byte changes
      // that did not advance the authority. Never confirm a damaged evidence set.
      const verified = await this.readDisk();
      const current = await this.verifyTrust(verified, own);
      if (!matchesEvidence(this.diskEvidence.get(eventId), own)) trustConflict('reserved command evidence incomplete');
      const confirmed = await this.trust.authority.confirm(current.revision, own);
      validateAuthorityState(this.trustIdentity!, confirmed);
      return this.readAll();
    }
    if (!ownedPublication && !(await this.readAll()).includes(content)) conflict('Todo append read-back failed');
    const witness: CommandWitness = { version: 1, generationId: this.generationId, manifestSha256: hash(this.verifiedManifest!),
      eventId, commandSha256: hash(content), bytes: bytes(content) };
    const raw = canonical(witness);
    await publish(this.adapter, `${TODO_DATA_ROOT}/witnesses/${hash(eventId)}/${hash(raw)}.json`, raw);
    // publish() already verifies the witness bytes; the final readAll verifies all three files atomically as a set.
    const anchor: CommandAnchor = { version: 1, generationId: this.generationId, manifestSha256: witness.manifestSha256,
      eventId, commandSha256: hash(content), commandBytes: bytes(content), witnessSha256: hash(raw), witnessBytes: bytes(raw) };
    const anchorRaw = canonical(anchor);
    await publish(this.adapter, `${TODO_DATA_ROOT}/anchors/${hash(eventId)}/${hash(anchorRaw)}.json`, anchorRaw);
    return this.readAll(); // Acknowledgement only after command, witness and anchor verify together.
  }
}
