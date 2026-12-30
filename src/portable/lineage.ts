import { isTodoArchive } from '../todo/archive';
import { PortableError, workspaceId, type Projection } from './format';
import type { NamedPart, NamedManifest } from './json-store';

// Evidence is bounded independently of time. A writer that relinquishes
// the workspace leaves its exact last tip here, even when no recent commits
// remain. A silent reader outside the proof window must fail closed.
export const RECENT_TIPS = 192;
const WRITERS = 32;
const V2_BRIDGE = 384;
export type Proof = {
  writer: string;
  handoffs: [string, string][];
  importedTips: string[];
  retired: NamedPart[];
  importedCommands: string | null;
};
export const retiredPath = /^history\/(todos|daily|revisions|legacy)-[1-9]\d{0,14}-[1-9]\d{0,14}\.jsonl$/;
const hex = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const list = (items: string[], limit: number) =>
  Array.isArray(items) &&
  items.length > 0 &&
  items.length <= limit &&
  items.every(hex) &&
  new Set(items).size === items.length;
export function validateProof(proof: Proof, recent: string[], names: Set<string>): void {
  const invalid = () => {
    throw new PortableError('invalid');
  };
  if (
    !proof ||
    Object.keys(proof).length !== 5 ||
    (proof.importedCommands !== null && !hex(proof.importedCommands)) ||
    !list(recent, RECENT_TIPS) ||
    !list(proof.importedTips, V2_BRIDGE) ||
    !Array.isArray(proof.handoffs) ||
    proof.handoffs.length > WRITERS ||
    !Array.isArray(proof.retired)
  )
    invalid();
  workspaceId(proof.writer);
  const seen = new Set<string>();
  for (const pair of proof.handoffs) {
    if (!Array.isArray(pair) || pair.length !== 2 || seen.has(pair[0]) || !hex(pair[1])) invalid();
    workspaceId(pair[0]);
    seen.add(pair[0]);
  }
  for (const part of proof.retired) {
    if (
      !part ||
      Object.keys(part).length !== 3 ||
      typeof part.path !== 'string' ||
      (!retiredPath.test(part.path) && !isTodoArchive(part.path)) ||
      names.has(part.path) ||
      !Number.isSafeInteger(part.bytes) ||
      part.bytes < 1 ||
      !hex(part.sha256)
    )
      invalid();
    names.add(part.path);
  }
}

export function advanceProof(old: NamedManifest, writer: string, state: Projection, retired: NamedPart[]): Proof {
  workspaceId(writer);
  const prior = old.proof;
  if (!prior) {
    const tips = [...state.revisions];
    const importedTips = tips.length <= V2_BRIDGE ? tips : [tips[0], ...tips.slice(1 - V2_BRIDGE)];
    return { writer, handoffs: [], importedTips, retired, importedCommands: null };
  }
  if (writer === prior.writer && !retired.length) return prior;
  const handoffs = new Map(prior.handoffs);
  if (writer !== prior.writer) {
    handoffs.delete(prior.writer);
    handoffs.set(prior.writer, old.tip);
  }
  return { ...prior, writer, handoffs: [...handoffs].slice(-WRITERS), retired: prior.retired.concat(retired) };
}

export function knownTips(manifest: NamedManifest): Set<string> {
  const { proof, recent, tip } = manifest;
  if (!proof) throw new PortableError('invalid');
  return new Set([...proof.importedTips, ...proof.handoffs.map(([, t]) => t), ...recent, tip]);
}
