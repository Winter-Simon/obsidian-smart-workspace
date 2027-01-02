import { canonical } from '../../todo/model';
import {
  validateHabitSnapshot, emptyHabitSnapshot, habitRevisionOn,
  type HabitSnapshot, type HabitDefinition, type HabitRecord, type HabitRevision,
} from '../../habits/model';
import { addDateOnlyDays, parseDateOnly } from '../../utils/date';
import { decodeWritingHistory, type WritingHistory } from '../../notes/writing-history';
import { HABITS, WRITING, SETTINGS } from '../format';
import { validateSettings } from '../settings';
import { type Conflict, type Entry, requireValid, includes } from './protocol';
import type { Decisions, Fact } from './decisions';
import { checkJournalEdit, projectJournals } from './journals';
import { projectFocus } from './focus';

export type FileEdit = {
  path: string;
  before: string | undefined;
  after: string;
  row: Entry;
  unresolved?: boolean;
  noteIds?: string[];
};
const reading = (value: unknown) =>
  value == null ? '清空 / Clear' : typeof value === 'string' ? value : canonical(value);
const habit = (raw?: string) =>
  raw === undefined ? emptyHabitSnapshot() : validateHabitSnapshot(JSON.parse(raw));
const record = (h: HabitSnapshot['records'][number]) => canonical([h.habitId, h.date]);

// At most one fully checked input per cumulative document per replay. A
// branch must present the identical original bytes to reuse its predecessor.
export type CheckedDocuments = {
  habits?: { raw: string; value: HabitSnapshot };
  writing?: { raw: string; value: WritingHistory };
};

// Editing another row or preference must never implicitly vote on a question
// that was still open when the form was saved.
export function checkFileEdit(
  path: string,
  before: string | undefined,
  after: string,
  issues: Conflict[],
  checked?: CheckedDocuments,
  preview = false
) {
  const blocked = new Set(issues.map((c) => c.scope));
  checkJournalEdit(path, after, issues);
  requireValid(!blocked.has('file/' + path), 'review');
  const check = <T>(name: string, a: T[], b: T[], key: (item: T) => string) => {
    if (!blocked.size) return;
    const old = new Map(a.map((v) => [key(v), v])),
      next = new Map(b.map((v) => [key(v), v]));
    for (const id of new Set([...old.keys(), ...next.keys()]))
      if (blocked.has(name + '/' + id))
        requireValid(canonical(old.get(id) ?? null) === canonical(next.get(id) ?? null), 'review');
  };
  if (path === HABITS) {
    const a = checked?.habits && checked.habits.raw === before ? checked.habits.value : habit(before),
      b = habit(after);
    requireValid(b.revision === a.revision + 1);
    check('habit/day', a.records, b.records, record);
    check('habit/rule', a.definitions, b.definitions, (d) => d.habitId);
    if (checked) checked.habits = { raw: after, value: b };
  } else if (path === SETTINGS) {
    check('settings', settings(before), settings(after), (s) => canonical([s.group, s.key]));
  } else if (path === WRITING) {
    const prior =
      checked?.writing && checked.writing.raw === before
        ? checked.writing.value
        : before
          ? decodeWritingHistory(before)
          : undefined;
    const next = decodeWritingHistory(after);
    requireValid(!prior || prior.from === next.from);
    for (const [i, n] of (prior?.files ?? []).entries()) {
      const value = next.files[i];
      requireValid(value && (!n.removed || value.removed));
      for (const [day, [typed, pasted]] of Object.entries(n.days)) {
        const pair = value.days[day];
        requireValid(pair && pair[0] >= typed && pair[1] >= pasted);
      }
      // A disputed live row is provisional. Until the user chooses an
      // owner, even typing alone must not attach new counts to that row.
      // Earlier previews did publish such rows, so still admit their history.
      if (!preview && !n.removed && blocked.has('writing/owner/' + n.path))
        requireValid(canonical(n.days) === canonical(value.days), 'review');
      if (n.path !== value.path || n.removed !== value.removed)
        requireValid(
          !issues.some(
            (c) =>
              c.scope.startsWith('writing/') && (c.subjects.includes(n.path) || c.subjects.includes(value.path))
          ),
          'review'
        );
    }
    if (checked) checked.writing = { raw: after, value: next };
    return next;
  }
}

function table<T>(
  name: string,
  values: T[],
  changes: FileEdit[],
  read: (s: string | undefined) => T[],
  identity: (x: T) => string,
  description: (x: T) => string,
  label: (x: T) => string,
  votes: Decisions
) {
  const result = new Map(values.map((x) => [identity(x), x]));
  const edits = new Map<string, Fact<T | null>[]>();
  for (const { before, after, row } of changes) {
    const prior = new Map(read(before).map((x) => [identity(x), x]));
    const now = new Map(read(after).map((x) => [identity(x), x]));
    for (const key of new Set([...prior.keys(), ...now.keys()])) {
      const value = now.get(key) ?? null;
      if (canonical(value) === canonical(prior.get(key) ?? null)) continue;
      const facts = edits.get(key) ?? [];
      facts.push({ row, value, label: value === null ? reading(null) : label(value) });
      edits.set(key, facts);
    }
  }
  for (const [key, facts] of edits) {
    const sample = facts.find((f) => f.value !== null)?.value ?? result.get(key);
    const answer = votes.resolve(name + '/' + key, sample ? description(sample) : key, facts);
    if (answer.selected?.value != null) result.set(key, answer.selected.value);
    else if (answer.selected) result.delete(key);
    else if (!result.has(key) && sample) result.set(key, sample);
  }
  return [...result.values()];
}

type CheckIn = { item: HabitRecord; revision: HabitRevision };
const sameRule = (a: HabitRevision, b: HabitRevision) =>
  canonical({ ...a, from: b.from }) === canonical(b);

// Keep the rule the writer actually used. In particular, equal numbers in
// different units are not equal votes. Changing a definition alone is never
// a new vote on all of its old check-ins.
function habitDays(base: HabitSnapshot, changes: FileEdit[], definitions: HabitDefinition[], votes: Decisions, preview: boolean) {
  const annotate = (snapshot: HabitSnapshot) => {
    const byId = new Map(snapshot.definitions.map((d) => [d.habitId, d]));
    return new Map(snapshot.records.map((item) => [
      record(item), { item, revision: habitRevisionOn(byId.get(item.habitId)!, item.date)! },
    ]));
  };
  const result = annotate(base);
  const edits = new Map<string, Fact<CheckIn | null>[]>();
  for (const { before, after, row } of changes) {
    const prior = new Map(habit(before).records.map((d) => [record(d), d.value]));
    const next = annotate(habit(after));
    for (const key of new Set([...prior.keys(), ...next.keys()])) {
      const value = next.get(key) ?? null;
      if (value?.item.value === prior.get(key)) continue;
      const facts = edits.get(key) ?? [];
      facts.push({ row, value, label: value ? String(value.item.value) : reading(null) });
      edits.set(key, facts);
    }
  }
  const byId = new Map(definitions.map((d) => [d.habitId, d]));
  for (const [key, facts] of edits) {
    const sample = facts.find((f) => f.value)?.value ?? result.get(key);
    const def = sample && byId.get(sample.item.habitId);
    const goals = new Set(facts.flatMap((f) => f.value ? [canonical(f.value.revision.goal)] : []));
    if (!preview && goals.size > 1) {
      const targets = new Map<string, Set<number>>();
      for (const fact of facts) {
        const goal = fact.value?.revision.goal;
        if (goal?.kind === 'quantity') {
          const values = targets.get(goal.unit) ?? new Set<number>();
          targets.set(goal.unit, values.add(goal.target));
        }
      }
      for (const fact of facts) {
        const goal = fact.value?.revision.goal;
        if (goal?.kind === 'boolean') fact.label += ' (✓)';
        if (goal?.kind === 'quantity') {
          if (targets.get(goal.unit)!.size > 1) fact.label += ' / ' + goal.target;
          fact.label += ' ' + goal.unit;
        }
      }
    }
    const answer = votes.resolve(
      'habit/day/' + key, sample && def ? def.name + ' · ' + sample.item.date : key, facts, [],
      (v) => v && (preview ? v.item : [v.item.value, v.revision.goal])
    );
    if (answer.selected?.value) result.set(key, answer.selected.value);
    else result.delete(key);
  }
  // Match HabitStore.nextRevisionDate without shifting a recurrence anchor
  // or overwriting a later revision. Only protected dates get an override.
  if (preview) return [...result.values()].map((d) => d.item);
  const overrides = new Map<HabitDefinition, Map<string, HabitRevision>>();
  for (const { item, revision } of result.values()) {
    const def = byId.get(item.habitId);
    requireValid(def);
    const current = habitRevisionOn(def, item.date);
    if (current && sameRule(current, revision)) continue;
    const dates = overrides.get(def) ?? new Map(def.revisions.map((r) => [r.from, r]));
    dates.set(item.date, { ...revision, from: item.date });
    const next = addDateOnlyDays(item.date, 1);
    if (current && next && parseDateOnly(next) && !dates.has(next)) dates.set(next, { ...current, from: next });
    overrides.set(def, dates);
  }
  for (const [def, dates] of overrides) {
    // Coalesce adjacent overrides, retaining any original revision boundary.
    const original = new Set(def.revisions.map((r) => r.from));
    def.revisions = [...dates.values()]
      .sort((a, b) => (a.from < b.from ? -1 : 1))
      .filter((r, i, list) => i === 0 || original.has(r.from) || !sameRule(r, list[i - 1]));
  }
  return [...result.values()].map((d) => d.item);
}

function mergeHabits(initial: string | undefined, changes: FileEdit[], votes: Decisions, preview: boolean) {
  const base = habit(initial);
  const definitions = table<HabitSnapshot['definitions'][number]>(
    'habit/rule',
    base.definitions,
    changes,
    (r) => habit(r).definitions,
    (d) => d.habitId,
    (d) => d.name,
    reading,
    votes
  );
  const records = habitDays(base, changes, definitions, votes, preview);
  return JSON.stringify(
    validateHabitSnapshot({
      schemaVersion: 1,
      revision: base.revision + changes.length,
      definitions,
      records,
    })
  );
}

type Note = WritingHistory['files'][number];
// The safe incremental case has no path, generation, date-key or ordering
// changes. If any of them differ, the complete identity-aware fold is used.
export function addWritingCounts(current: string, before: string, after: string): string | undefined {
  const total = decodeWritingHistory(current),
    prior = decodeWritingHistory(before),
    next = decodeWritingHistory(after);
  if (
    prior.files.length !== next.files.length ||
    prior.files.length !== total.files.length ||
    total.from > prior.from ||
    JSON.stringify(total) !== current
  )
    return;
  for (const [i, n] of next.files.entries()) {
    const prev = prior.files[i],
      target = total.files[i];
    if (
      n.path !== prev.path ||
      n.path !== target.path ||
      n.removed !== prev.removed ||
      n.removed !== target.removed
    )
      return;
    if (Object.keys(n.days).length !== Object.keys(prev.days).length) return;
    for (const [day, pair] of Object.entries(n.days)) {
      const old = prev.days[day],
        count = target.days[day];
      if (!old || !count) return;
      for (const j of [0, 1]) {
        if (count[j] < old[j]) return;
        count[j] += pair[j] - old[j];
        requireValid(Number.isSafeInteger(count[j]));
      }
    }
  }
  return JSON.stringify(total);
}
// WritingStore appends rows and never reorders or removes old ones. Extend
// the identity list from the editor's observed view, not the receiver's order.
// Two offline first edits of the same path refer to the same generation.
export function writingIds(previous: string[], raw?: string | WritingHistory): string[] {
  if (!raw) return [];
  const files = (typeof raw === 'string' ? decodeWritingHistory(raw) : raw).files;
  requireValid(files.length >= previous.length);
  if (files.length === previous.length) return previous;
  const result = previous.slice(),
    used = new Set(previous);
  for (let i = previous.length; i < files.length; i++) {
    let version = 0,
      id: string;
    do {
      id = canonical([files[i].path, version++]);
    } while (used.has(id));
    result.push(id);
    used.add(id);
  }
  return result;
}
function mergeWriting(initial: string | undefined, changes: FileEdit[], votes: Decisions) {
  const seed = initial ? decodeWritingHistory(initial) : undefined;
  const base = seed ?? { version: 1, from: decodeWritingHistory(changes[0].after).from, files: [] };
  const notes = new Map<string, Note>();
  const names = new Map<string, Fact<{ path: string; removed: boolean }>[]>();
  const seedIds = writingIds([], initial);
  const origins = new Map<string, string>();
  for (const [i, n] of base.files.entries()) {
    const key = seedIds[i];
    notes.set(key, n);
    origins.set(key, n.path);
  }
  for (const { row, before, after, noteIds } of changes) {
    const previous = before ? decodeWritingHistory(before) : undefined;
    const next = decodeWritingHistory(after);
    requireValid(next.files.length >= (previous?.files.length ?? 0));
    if (next.from < base.from) base.from = next.from;
    for (const [i, n] of next.files.entries()) {
      const prev = previous?.files[i];
      if (prev && canonical(prev) === canonical(n)) continue;
      const id = noteIds?.[i];
      requireValid(id);
      if (!origins.has(id)) origins.set(id, n.path);
      const note = notes.get(id) ?? { path: n.path, removed: n.removed, days: {} };
      notes.set(id, note);
      if (!prev || prev.path !== n.path || prev.removed !== n.removed) {
        const facts = names.get(id) ?? [];
        facts.push({
          row,
          value: { path: n.path, removed: n.removed },
          label: n.removed ? '− ' + n.path : n.path,
        });
        names.set(id, facts);
      }
      for (const day of new Set([...Object.keys(n.days), ...Object.keys(prev?.days ?? {})])) {
        const now = n.days[day],
          prior = prev?.days[day] ?? [0, 0];
        requireValid(now && now[0] >= prior[0] && now[1] >= prior[1]);
        const count = note.days[day] ?? [0, 0];
        for (const j of [0, 1]) {
          count[j] += now[j] - prior[j];
          requireValid(Number.isSafeInteger(count[j]) && count[j] >= 0);
        }
        note.days[day] = count;
      }
    }
  }
  const claims = new Map<string, Fact<string>[]>();
  for (const [key, facts] of names) {
    const note = notes.get(key)!;
    const answer = votes.resolve('writing/path/' + key, note.path, facts, [
      note.path,
      ...facts.map((f) => f.value.path),
    ]);
    if (answer.selected) Object.assign(note, answer.selected.value);
    if (!note.removed && answer.selected) {
      const list = claims.get(note.path) ?? [];
      list.push({ row: answer.selected.row, value: key, label: origins.get(key)! + ' → ' + note.path });
      claims.set(note.path, list);
    }
  }
  const live = new Set<string>();
  for (const [key, note] of notes) {
    if (note.removed || claims.get(note.path)?.some((f) => f.value === key)) continue;
    live.add(note.path);
  }
  for (const [path, list] of claims) {
    const scope = 'writing/owner/' + path;
    const rejected = votes.rejected(scope);
    const active = list.filter((f) => !rejected.has(f.row.digest));
    const answer = votes.resolve(scope, path, active, [path]);
    const owner = live.has(path) ? undefined : (answer.selected ?? active[0])?.value;
    for (const fact of list) if (fact.value !== owner) notes.get(fact.value)!.removed = true;
  }
  const raw = JSON.stringify({ ...base, files: [...notes.values()] });
  decodeWritingHistory(raw);
  return { raw, noteIds: [...notes.keys()] };
}

type Setting = { group: string; key: string; value: unknown };
function settings(raw?: string): Setting[] {
  if (!raw) return [];
  validateSettings(raw);
  const obj = JSON.parse(raw);
  const result: Setting[] = [];
  for (const [group, values] of Object.entries({ paths: obj.paths, ...obj.reminders })) {
    for (const [key, value] of Object.entries(values as object)) result.push({ group, key, value });
  }
  return result;
}
function mergeSettings(initial: string | undefined, changes: FileEdit[], votes: Decisions) {
  const values = table(
    'settings',
    settings(initial),
    changes,
    settings,
    (item) => canonical([item.group, item.key]),
    (item) => item.group + ' · ' + item.key,
    (item) => reading(item.value),
    votes
  );
  const fields: Record<string, Record<string, unknown>> = {
    paths: {},
    overrides: {},
    deliveries: {},
    systemDeliveries: {},
  };
  for (const item of values) {
    requireValid(
      Object.hasOwn(fields, item.group) && !['__proto__', 'constructor', 'prototype'].includes(item.key)
    );
    fields[item.group][item.key] = item.value;
  }
  const { paths, ...reminders } = fields;
  const raw = canonical({ version: 1, paths, reminders });
  validateSettings(raw);
  return raw;
}

export function mergeFiles(root: Map<string, string>, docs: FileEdit[], votes: Decisions, preview = false) {
  const files = new Map(root),
    groups = new Map<string, FileEdit[]>();
  let noteIds = writingIds([], root.get(WRITING));
  for (const edit of docs) {
    const list = groups.get(edit.path) ?? [];
    list.push(edit);
    groups.set(edit.path, list);
  }
  for (const [path, changes] of groups) {
    const last = changes[changes.length - 1],
      initial = root.get(path);
    // A later preview rename may have saved a whole document containing a
    // reinterpreted check-in. Rebuild such histories from the actual edits.
    const rebuildDays = !preview && path === HABITS && !last.row.change.projection &&
      Object.keys(last.row.seen).length > 1;
    if (!rebuildDays && !last.unresolved && changes.every((c) => c === last || includes(last.row.seen, c.row))) {
      files.set(path, last.after);
      if (path === WRITING) noteIds = last.noteIds!;
    } else if (path === HABITS) files.set(path, mergeHabits(initial, changes, votes, preview));
    else if (path === WRITING) {
      const merged = mergeWriting(initial, changes, votes);
      files.set(path, merged.raw);
      noteIds = merged.noteIds;
    } else if (path === SETTINGS) files.set(path, mergeSettings(initial, changes, votes));
    else {
      const facts = changes.map((c) => ({ row: c.row, value: c.after, label: c.after }));
      const answer = votes.resolve('file/' + path, path, facts);
      if (answer.selected) files.set(path, answer.selected.value);
      else if (!initial) files.set(path, facts[0].value);
    }
  }
  projectJournals(root, files, docs, votes);
  projectFocus(files, docs, votes);
  return { files, noteIds };
}
