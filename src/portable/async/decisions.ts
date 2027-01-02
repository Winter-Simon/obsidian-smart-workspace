import { canonical } from '../../todo/model';
import { digest, includes, requireValid, type Conflict, type Entry } from './protocol';

export type Fact<T> = { row: Entry; value: T; label: string };
export type Resolution<T> = { selected?: Fact<T>; omitted: Set<string>; contested: boolean };
export const refId = (scope: string, refs: string[]) => digest([scope, refs]);
export function decide(conflicts: Conflict[], row: Entry) {
  const c = row.change;
  requireValid(c.kind === 'decision');
  const problem = conflicts.find((d) => d.id === c.conflict);
  requireValid(
    problem &&
      problem.candidates.some((x) => x.id === c.selected) &&
      canonical(problem.candidates.map((x) => x.id).sort()) === canonical(c.refs),
    'changed'
  );
  return problem.scope;
}

// Explicit decisions replace exactly their observed alternatives. Keep the
// selected origin so a later third alternative won't revive a rejected one.
export class Decisions {
  readonly conflicts: Conflict[] = [];
  constructor(
    readonly decisions: readonly Entry[],
    private scopes: Map<string, string>
  ) {}
  rejectedFor(prefix: string) {
    const scopes = new Set(this.decisions.map((row) => this.scopes.get(row.digest)!));
    const rejected = new Set<string>();
    for (const scope of scopes)
      if (scope.startsWith(prefix)) for (const id of this.rejected(scope)) rejected.add(id);
    return rejected;
  }
  // Some alternatives disappear from the current candidates when the
  // winner is edited later. A previously dismissed claim stays dismissed.
  // Parallel opposite choices leave both origins alive for another review.
  rejected(scope: string) {
    return this.reviewed(scope).rejected;
  }
  reviewed(scope: string) {
    const origins = new Map<string, string>(),
      active = new Map<string, Entry>(),
      rejected = new Set<string>();
    for (const row of this.decisions) {
      const c = row.change;
      if (c.kind !== 'decision' || this.scopes.get(row.digest) !== scope) continue;
      for (const id of c.refs) {
        active.delete(id);
        rejected.add(origins.get(id) ?? id);
      }
      origins.set(row.digest, origins.get(c.selected) ?? c.selected);
      active.set(row.digest, row);
    }
    const accepted = new Map<string, Entry>();
    for (const [id, row] of active) {
      const origin = origins.get(id)!;
      rejected.delete(origin);
      accepted.set(origin, row);
    }
    return { rejected, accepted };
  }
  resolve<T>(
    scope: string,
    label: string,
    facts: Fact<T>[],
    subjects: string[] = [],
    compare: (value: T) => unknown = (x) => x,
    rank?: (value: T) => number
  ): Resolution<T> {
    const omitted = new Set<string>();
    if (!facts.length) return { omitted, contested: false };
    const votes = new Map(facts.map((f) => [f.row.digest, { ...f, source: f }]));
    const retire = new Set<string>();
    // A late third device can have been absent at the time of the decision.
    for (const row of this.decisions) {
      const c = row.change;
      if (c.kind !== 'decision' || !c.refs.every((id) => votes.has(id)) || refId(scope, c.refs) !== c.conflict)
        continue;
      const winner = votes.get(c.selected);
      requireValid(winner && c.refs.every((id) => votes.has(id) && includes(row.seen, votes.get(id)!.row)));
      for (const id of c.refs) retire.add(votes.get(id)!.source.row.digest);
      votes.set(row.digest, { ...winner, row });
    }
    const heads: Array<Fact<T> & { source: Fact<T> }> = [];
    // A reservation made while an older block was held for review does
    // not supersede the other task's time. Only an actual choice can.
    const supersedes = (a: Entry, b: Entry) =>
      (!scope.startsWith('overlap/') || a.change.kind === 'decision') && includes(a.seen, b);
    for (const vote of votes.values()) {
      if (heads.some((v) => supersedes(v.row, vote.row))) continue;
      for (let i = heads.length - 1; i >= 0; i--) if (supersedes(vote.row, heads[i].row)) heads.splice(i, 1);
      heads.push(vote);
    }
    heads.sort((a, b) => (a.row.digest < b.row.digest ? -1 : 1));
    const distinct = new Set(heads.map((f) => canonical(compare(f.value))));
    const contested = distinct.size > 1;
    for (const id of retire) omitted.add(id);
    for (const h of heads) omitted.add(h.source.row.digest);
    if (contested) {
      const refs = heads.map((f) => f.row.digest);
      this.conflicts.push({
        id: refId(scope, refs),
        scope,
        label,
        subjects,
        candidates: heads.map((v) => ({ id: v.row.digest, source: v.row.actor, value: v.label })),
      });
      return { omitted, contested };
    }
    if (rank) heads.sort((a, b) => rank(a.value) - rank(b.value));
    const selected = heads[0].source;
    omitted.delete(selected.row.digest);
    return { selected, omitted, contested };
  }
}
