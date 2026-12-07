import { createHash } from "node:crypto";
import type { DataAdapter } from "obsidian";

export interface LegacySourceFingerprint { readonly path: string; readonly sha256: string; readonly bytes: number; }
export type LegacySourceReader = Pick<DataAdapter, "exists" | "read">;
function assertPath(path: string): void {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes(":")
    || path.split("/").some(part => !part || part === "." || part === ".."))
    throw new Error("Unsafe legacy source path; cutover blocked");
}
export async function snapshotKnownLegacySources(adapter: LegacySourceReader, paths: readonly string[]): Promise<LegacySourceFingerprint[]> {
  if (!paths.length || new Set(paths).size !== paths.length) throw new Error("Unknown or duplicate legacy source inventory; cutover blocked");
  const results: LegacySourceFingerprint[] = [];
  for (const path of paths) {
    assertPath(path);
    if (!await adapter.exists(path)) throw new Error("Known legacy source missing; cutover blocked: " + path);
    const raw = await adapter.read(path);
    results.push({ path, sha256: createHash("sha256").update(raw).digest("hex"), bytes: Buffer.byteLength(raw) });
  }
  return results;
}
/** Known-source change detector, never a proof that an uncooperative writer is absent. */
export async function assertKnownLegacySourcesUnchanged(
  adapter: LegacySourceReader, previous: readonly LegacySourceFingerprint[]
): Promise<void> {
  if (!previous.length || new Set(previous.map(item => item.path)).size !== previous.length)
    throw new Error("Incomplete legacy source evidence; cutover blocked");
  const current = await snapshotKnownLegacySources(adapter, previous.map(item => item.path));
  for (let i = 0; i < previous.length; i++) {
    if (previous[i].sha256 !== current[i].sha256 || previous[i].bytes !== current[i].bytes)
      throw new Error("Legacy source changed outside controlled writer; cutover blocked: " + current[i].path);
  }
}

/** Operator-provided coordination has to be completed outside the plugin.
 * A lease/confirmation cannot prevent a pre-upgrade, unaware process from writing. */
export interface LegacyExternalWriterSafety {
  readonly knownSources: readonly LegacySourceFingerprint[];
  readonly expiresAtEpochMs: number;
  /** Must reject if other instances/devices/sync clients cannot be quiesced. */
  assertOtherWritersStopped(): Promise<void>;
}
export async function assertLegacyExternalSafety(adapter: LegacySourceReader, safety: LegacyExternalWriterSafety | undefined): Promise<void> {
  if (!safety || !Number.isSafeInteger(safety.expiresAtEpochMs)
    || safety.expiresAtEpochMs <= Date.now()) throw new Error("Missing or expired external writer authorization; cutover blocked");
  if (typeof safety.assertOtherWritersStopped !== "function")
    throw new Error("Missing external writer coordination; cutover blocked");
  await safety.assertOtherWritersStopped();
  await assertKnownLegacySourcesUnchanged(adapter, safety.knownSources);
  if (safety.expiresAtEpochMs <= Date.now()) throw new Error("Expired external writer authorization; cutover blocked");
}
