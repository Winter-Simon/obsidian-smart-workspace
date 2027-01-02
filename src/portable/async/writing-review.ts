import { decodeWritingHistory } from '../../notes/writing-history';
import { canonical } from '../../todo/model';
import { hash, WRITING } from '../format';
import { checkFileEdit, writingIds } from './files';
import type { Conflict } from './protocol';

export type PendingWriting = {
  from: string | null;
  content: string;
  review?: { before: string; ids: string[]; owners: string[] };
};

// Only disputed paths need a second local snapshot. No note text is stored.
export function writingReview(base: string | undefined, ids: string[], conflicts: Conflict[]) {
  if (!base || !conflicts.some((c) => c.scope.startsWith('writing/'))) return;
  const owners = conflicts.filter((c) => c.scope.startsWith('writing/owner/')).flatMap((c) => c.subjects);
  return { before: base, ids: writingIds(ids, base), owners };
}

// Reapply only the local moves and positive deltas to the chosen ownership.
// Never replace the incoming history with the old provisional snapshot. If
// a path has been reused or the generation is missing, keep a recovery copy.
export function rebaseWriting(old: PendingWriting, base: string, ids: string[]): string | undefined {
  const review = old.review;
  if (!review || hash(review.before) !== old.from) return;
  const before = decodeWritingHistory(review.before);
  const pending = checkFileEdit(WRITING, review.before, old.content, [])!;
  const current = decodeWritingHistory(base);
  const live = new Map(current.files.flatMap((file, i) => file.removed ? [] : [[file.path, i] as const]));
  const keys = writingIds(ids, current);
  const byId = new Map(keys.map((id, i) => [id, i]));
  if (review.ids.length !== before.files.length || new Set(review.ids).size !== review.ids.length) return;
  for (const [i, next] of pending.files.entries()) {
    const prior = before.files[i];
    if (!prior) {
      current.files.push(next);
      continue;
    }
    if (canonical(prior) === canonical(next)) continue;
    const owner = review.owners.includes(prior.path);
    const index = owner ? live.get(prior.path) : byId.get(review.ids[i]);
    if (index === undefined || prior.removed) return;
    // A new document reusing the name is not a candidate in this review.
    if (owner && before.files[review.ids.indexOf(keys[index])]?.path !== prior.path) return;
    const target = current.files[index];
    if (!target || target.removed) return;
    if (prior.path !== next.path) target.path = next.path;
    target.removed = next.removed;
    for (const [date, counts] of Object.entries(next.days)) {
      const original = prior.days[date] ?? [0, 0];
      if (counts[0] === original[0] && counts[1] === original[1]) continue;
      const totals = target.days[date] ??= [0, 0];
      for (const n of [0, 1]) totals[n] += counts[n] - original[n];
    }
  }
  const content = JSON.stringify(current);
  try {
    checkFileEdit(WRITING, base, content, []);
    return content;
  } catch {
    // Includes a newly occupied destination, a changed epoch, or overflow.
    return;
  }
}
