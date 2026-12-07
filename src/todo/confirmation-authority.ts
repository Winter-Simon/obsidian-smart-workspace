import { isRendererRecord } from "../utils/desktop-runtime";
import { createHash } from 'node:crypto';
import { canonical } from './model';
import { TodoConflictError } from './transactions';

/** Physical evidence only: never Todo titles, projections, or a second owner. */
export interface TodoConfirmationEvidence {
  eventId: string; commandSha256: string; commandBytes: number;
  witnessSha256: string; witnessBytes: number; anchorSha256: string; anchorBytes: number;
}
export interface TodoTrustBinding { storeId: string; generationId: string; manifestSha256: string; }
export interface TodoAuthorityIdentity {
  version: 1; authorityId: string; failureDomainId: string; binding: TodoTrustBinding;
}
export interface TodoAuthorityState {
  version: 1; identitySha256: string; sequence: number;
  confirmed: TodoConfirmationEvidence[]; pending: TodoConfirmationEvidence | null; revision: string;
}
/** Implementations must provide atomic, durable compare-and-set and an
 * independently protected, non-rollback read. Unavailable/unknown is an error.
 * Single-machine confirmation uses the same CAS protocol with a local
 * recovery scope. It cannot detect loss or rollback of the entire machine. */
export interface TodoConfirmationAuthority {
  readonly identity: TodoAuthorityIdentity;
  /** Optional OS locator for overlap protection; never proof of independence. */
  readonly localDirectory?: string;
  readonly localDataDirectory?: string;
  read(): Promise<TodoAuthorityState>;
  reserve(expectedRevision: string, evidence: TodoConfirmationEvidence): Promise<TodoAuthorityState>;
  confirm(expectedRevision: string, evidence: TodoConfirmationEvidence): Promise<TodoAuthorityState>;
}
export interface TodoTrustConfiguration {
  storeId: string; dataFailureDomainId: string; authority: TodoConfirmationAuthority;
  confirmationScope?: 'single-machine';
}
export const confirmationHash = (raw: string): string => createHash('sha256').update(raw).digest('hex');
const hex = /^[a-f0-9]{64}$/;
const evidenceKeys = new Set(['eventId', 'commandSha256', 'commandBytes', 'witnessSha256', 'witnessBytes', 'anchorSha256', 'anchorBytes']);
const stateKeys = new Set(['version', 'identitySha256', 'sequence', 'confirmed', 'pending', 'revision']);

// The wire has fixed keys. Native JSON stringification of this sorted shape
// emits the existing canonical bytes without recursively sorting thousands of
// identical evidence key sets on every authority read/reserve/confirm.
function orderedEvidence(value: TodoConfirmationEvidence) {
  const { anchorBytes, anchorSha256, commandBytes, commandSha256, eventId, witnessBytes, witnessSha256 } = value;
  return { anchorBytes, anchorSha256, commandBytes, commandSha256, eventId, witnessBytes, witnessSha256 };
}
function authorityBody(state: Omit<TodoAuthorityState, 'revision'>) {
  return { confirmed: state.confirmed.map(orderedEvidence), identitySha256: state.identitySha256,
    pending: state.pending === null ? null : orderedEvidence(state.pending), sequence: state.sequence, version: state.version };
}
/** The caller must validate the parsed authority before checking its canonical bytes. */
export function authorityStateWire(state: TodoAuthorityState): string {
  const { confirmed, identitySha256, pending, sequence, version } = authorityBody(state);
  return JSON.stringify({ confirmed, identitySha256, pending, revision: state.revision, sequence, version });
}

function hasExactKeys(value: object, expected: ReadonlySet<string>): boolean {
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  const keys = Object.keys(value);
  return keys.length === expected.size && keys.every(key => expected.has(key));
}
export function trustConflict(message: string): never { throw new TodoConflictError(`Todo confirmation authority: ${message}`); }
export function validateAuthorityIdentity(identity: unknown): asserts identity is TodoAuthorityIdentity {
  if (!isRendererRecord(identity) || identity.version !== 1 || typeof identity.authorityId !== 'string' || !identity.authorityId ||
    typeof identity.failureDomainId !== 'string' || !identity.failureDomainId || !isRendererRecord(identity.binding) ||
    typeof identity.binding.storeId !== 'string' || !identity.binding.storeId ||
    typeof identity.binding.generationId !== 'string' || !identity.binding.generationId || typeof identity.binding.manifestSha256 !== "string" || !hex.test(identity.binding.manifestSha256) ||
    canonical(identity) !== canonical({ version: 1, authorityId: identity.authorityId, failureDomainId: identity.failureDomainId,
      binding: { storeId: identity.binding.storeId, generationId: identity.binding.generationId, manifestSha256: identity.binding.manifestSha256 } }))
    trustConflict('invalid pinned identity');
}
export function validateConfirmationEvidence(value: TodoConfirmationEvidence): void {
  if (!value || !hasExactKeys(value, evidenceKeys) || typeof value.eventId !== 'string' || !value.eventId ||
    ![value.commandSha256, value.witnessSha256, value.anchorSha256].every(item => typeof item === 'string' && hex.test(item)) ||
    ![value.commandBytes, value.witnessBytes, value.anchorBytes].every(item => Number.isSafeInteger(item) && item >= 0))
    trustConflict('invalid command evidence');
}
export function sealAuthorityState(identity: TodoAuthorityIdentity, sequence: number,
  confirmed: TodoConfirmationEvidence[], pending: TodoConfirmationEvidence | null): TodoAuthorityState {
  const body = { version: 1 as const, identitySha256: confirmationHash(canonical(identity)), sequence,
    confirmed: [...confirmed].sort((a, b) => a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0), pending };
  return { ...body, revision: confirmationHash(JSON.stringify(authorityBody(body))) };
}
export function validateAuthorityState(identity: TodoAuthorityIdentity, state: TodoAuthorityState): void {
  validateAuthorityIdentity(identity);
  if (!state || !hasExactKeys(state, stateKeys) || state.version !== 1 || state.identitySha256 !== confirmationHash(canonical(identity)) ||
    !Number.isSafeInteger(state.sequence) || state.sequence < 0 || !Array.isArray(state.confirmed) ||
    typeof state.revision !== 'string' || !hex.test(state.revision)) trustConflict('invalid or unbound state');
  if (state.pending !== null) validateConfirmationEvidence(state.pending);
  let previousId = '';
  for (const evidence of state.confirmed) {
    validateConfirmationEvidence(evidence);
    if (evidence.eventId <= previousId || evidence.eventId === state.pending?.eventId)
      trustConflict('conflicting, rolled back, or corrupt state');
    previousId = evidence.eventId;
  }
  const { revision, ...body } = state;
  if (state.sequence !== state.confirmed.length * 2 + (state.pending ? 1 : 0) ||
    revision !== confirmationHash(JSON.stringify(authorityBody(body))))
    trustConflict('conflicting, rolled back, or corrupt state');
}
export function advanceAuthority(identity: TodoAuthorityIdentity, current: TodoAuthorityState,
  expectedRevision: string, evidence: TodoConfirmationEvidence, kind: 'reserve' | 'confirm'): TodoAuthorityState {
  validateAuthorityState(identity, current); validateConfirmationEvidence(evidence);
  if (current.revision !== expectedRevision) trustConflict('concurrent revision changed');
  if (kind === 'reserve') {
    if (current.pending) trustConflict('confirmation status unknown; pending reservation');
    if (current.confirmed.some(item => item.eventId === evidence.eventId)) trustConflict('command already confirmed');
    return sealAuthorityState(identity, current.sequence + 1, current.confirmed, evidence);
  }
  if (!current.pending || canonical(current.pending) !== canonical(evidence)) trustConflict('confirmation reservation mismatch');
  return sealAuthorityState(identity, current.sequence + 1, [...current.confirmed, evidence], null);
}
