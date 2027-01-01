import { focusTimeSegments } from '../../focus/history-time';
import type { FocusPause, FocusSession, FocusSegment } from '../../focus/types';
import { canonical } from '../../todo/model';
import { SESSIONS } from '../format';
import type { FileEdit } from './files';
import type { Decisions } from './decisions';
import { concurrent, type Entry } from './protocol';

type Origin = { row: Entry; path: string; session: FocusSession };
function spans(s: FocusSession) {
  const result: FocusPause[] = [];
  for (const seg of focusTimeSegments(s)) {
    if (seg.kind !== 'focus') continue;
    let start = seg.startedAt;
    for (const p of [...seg.pauses].sort((a, b) => a.start - b.start)) {
      const end = Math.min(seg.endedAt, p.start);
      if (end > start) result.push({ start, end });
      start = Math.max(start, p.end);
    }
    if (start < seg.endedAt) result.push({ start, end: seg.endedAt });
  }
  return result;
}

// Only remove the contested portion from this disposable projection. The
// archived sessions retain their original times, pauses and source links.
function withExclusions(s: FocusSession, exclude: FocusPause[]): FocusSession {
  let removed = 0;
  const segments: FocusSegment[] = focusTimeSegments(s).map((seg, i) => {
    const old = s.segments[i] ?? { ...seg, plannedSeconds: null, actualSeconds: s.effectiveFocusSeconds };
    if (seg.kind !== 'focus') return old;
    const extra = exclude
      .map((p) => ({ start: Math.max(p.start, seg.startedAt), end: Math.min(p.end, seg.endedAt) }))
      .filter((p) => p.end > p.start);
    const seconds = extra.reduce((n, p) => n + (p.end - p.start) / 1000, 0);
    removed += seconds;
    return {
      ...old,
      pauses: old.pauses.concat(extra).sort((a, b) => a.start - b.start),
      actualSeconds: Math.max(0, old.actualSeconds - seconds),
    };
  });
  return { ...s, segments, effectiveFocusSeconds: Math.max(0, s.effectiveFocusSeconds - removed) };
}

export function projectFocus(files: Map<string, string>, docs: FileEdit[], votes: Decisions) {
  const origins = new Map<string, Origin>();
  for (const { row, path } of docs) {
    if (!path.startsWith(SESSIONS + '/')) continue;
    const raw = files.get(path);
    if (!raw) continue;
    const session = JSON.parse(raw).session as FocusSession | undefined;
    if (session?.status === 'completed') origins.set(session.id, { row, path, session });
  }
  if (origins.size < 2) return;
  const edges: { id: string; at: number; add: boolean }[] = [];
  for (const [id, o] of origins)
    for (const span of spans(o.session)) {
      edges.push({ id, at: span.start, add: true }, { id, at: span.end, add: false });
    }
  edges.sort((a, b) => a.at - b.at || Number(a.add) - Number(b.add));
  const live = new Set<string>(),
    groups = new Map<string, FocusPause[]>();
  let start = 0;
  for (const edge of edges) {
    if (edge.at > start && live.size > 1) {
      const key = canonical([...live].sort()),
        group = groups.get(key) ?? [];
      group.push({ start, end: edge.at });
      groups.set(key, group);
    }
    if (edge.add) live.add(edge.id);
    else live.delete(edge.id);
    start = edge.at;
  }
  const excluded = new Map<string, FocusPause[]>();
  for (const [ids, intervals] of groups) {
    const involved = (JSON.parse(ids) as string[]).map((id) => origins.get(id)!);
    if (!involved.every((a) => involved.every((b) => a === b || concurrent(a.row, b.row)))) continue;
    const seconds = intervals.reduce((s, p) => s + (p.end - p.start) / 1000, 0);
    const result = votes.resolve(
      'focus/' + ids,
      '专注重叠 / Focus overlap · ' + seconds + ' s',
      involved.map((o) => ({
        row: o.row,
        value: o.session.id,
        label: o.session.subject + ' · ' + new Date(o.session.startedAt).toISOString(),
      })),
      involved.map((o) => o.path)
    );
    for (const o of involved)
      if (result.selected?.value !== o.session.id)
        excluded.set(o.path, [...(excluded.get(o.path) ?? []), ...intervals]);
  }
  for (const [path, skip] of excluded) {
    const value = JSON.parse(files.get(path)!);
    files.set(path, JSON.stringify({ ...value, session: withExclusions(value.session, skip) }));
  }
}
