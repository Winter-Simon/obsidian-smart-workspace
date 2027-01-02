import { type TodoBase } from '../../todo/checkpoint';
import { canonical } from '../../todo/model';
import { allNodes, pathToNode } from '../../todo/domain';
import { orderKey, orderScopeId } from '../../todo/order';
import { seriesVersion } from '../../todo/series';
import { projectReplicaCommand, rememberReplica, type SealedCommand } from '../../todo/store';
import { primaryScope, type TodoState } from '../../todo/transactions';
import { concurrent, includes, requireValid, type Conflict } from './protocol';
import type { Decisions, Fact } from './decisions';
import type { TodoEdit } from './derive';
import { findTimeBlockConflicts, type TimeBlockPlacement } from '../../todo/time-block';

type Request = SealedCommand['request'];
type Cell = { key: string; value: unknown; label: string; field?: string; rank?: number };
const day = (d: string | null) => d ?? 'Unscheduled / 未安排';
const title = (event: SealedCommand) =>
  event.after?.title ?? event.before?.title ?? event.todoId ?? event.request.kind;
const display = (v: unknown) => (typeof v === 'string' ? v : canonical(v));
const schedule = 'schedule';
const rootKey = (id: string) => 'todo/' + id + '/';

function changedFields(event: SealedCommand) {
  const r = event.request;
  if (r.kind !== 'patch' && r.kind !== 'edit-child') return [];
  const before =
    r.kind === 'edit-child' && event.before ? pathToNode(event.before, r.targetId).at(-1) : event.before;
  return Object.entries(r.patch).filter(
    ([field, v]) => canonical(before?.[field as keyof NonNullable<typeof before>] ?? null) !== canonical(v)
  );
}

function cells(e: SealedCommand, businessDay?: string): Cell[] {
  const r = e.request;
  const prefix = e.todoId ? rootKey(e.todoId) : '';
  const cell = (field: string, value: unknown, label = display(value)): Cell => ({
    key: prefix + field,
    value,
    label,
  });
  switch (r.kind) {
    case 'patch':
    case 'edit-child':
      return changedFields(e).map(([field, value]) =>
        field === 'scheduledDate'
          ? {
              ...cell(
                schedule,
                {
                  date: value,
                  block: e.timeBlock?.after
                    ? [e.timeBlock.after.startMinute, e.timeBlock.after.endMinute, e.timeBlock.after.timeZone]
                    : null,
                  placement: null,
                },
                day(value as string | null)
              ),
              field,
            }
          : {
              ...cell(
                field === 'weight'
                  ? 'weight/' + (r.kind === 'edit-child' ? r.targetId : r.todoId)
                  : (r.kind === 'edit-child' ? r.targetId + '/' : '') + field,
                value
              ),
              field,
            }
      );
    case 'schedule':
    case 'arrange':
    case 'set-time-block':
    case 'clear-time-block': {
      const date = e.after?.scheduledDate ?? null;
      const block = e.timeBlock?.after;
      const mins = (n: number) =>
        String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
      const value = {
        date,
        block: block ? [block.startMinute, block.endMinute, block.timeZone] : null,
        placement: r.kind === 'arrange' ? (r.placement ?? null) : null,
      };
      return [
        cell(
          schedule,
          value,
          day(date) +
            (block ? ' ' + mins(block.startMinute) + '–' + mins(block.endMinute) + ' ' + block.timeZone : '')
        ),
      ];
    }
    case 'complete':
    case 'cancel-completion':
    case 'quantity': {
      const positive = r.kind === 'complete' && r.completed;
      const value =
        r.kind === 'quantity'
          ? {
              kind: r.kind,
              current: r.current,
              on: r.on ?? businessDay ?? r.at.slice(0, 10),
              minutes: r.manualActualMinutes ?? null,
            }
          : {
              completed: positive,
              day: positive ? (r.on ?? businessDay ?? r.at.slice(0, 10)) : null,
              minutes: r.kind === 'complete' ? (r.manualActualMinutes ?? null) : null,
            };
      return [{ ...cell('result/' + r.targetId, value), rank: Date.parse(r.at) }];
    }
    case 'create':
    case 'project-create':
      return [cell('birth', r.input, r.input.title)];
    case 'add-child':
      return [cell('child/' + r.child.todoId, r.child, r.child.title)];
    case 'remove-child':
    case 'restore-child':
      return [cell('child/' + r.targetId, r.kind)];
    case 'reorder-children':
      return [cell('children/' + r.parentId, r.ids)];
    case 'project-transfer':
    case 'project-undo-transfer':
      return [cell('projectId', r.kind === 'project-transfer' ? r.targetProjectId : r.toProjectId)];
    case 'reorder':
    case 'project-reorder':
    case 'reorder-unscheduled':
      return [cell('list/' + primaryScope(r), r.ids)];
    case 'materialize':
      return [cell('instance', e.after?.occurrence ?? null)];
    case 'metric-observe': {
      const item = r.observation,
        target = item.correctsObservationId ?? item.retractsObservationId;
      return [
        cell('metric/' + r.metricId + (target ? '/correction/' + target : '/sample/' + item.observationId), item),
      ];
    }
    case 'metric-create':
    case 'metric-revise':
      return [cell('metric/' + r.definition.metricId + '/rule/' + r.definition.ruleRevision, r.definition)];
    case 'create-series':
    case 'revise-series':
      return [cell('repeat/' + primaryScope(r), e.series?.after ?? null)];
    case 'delete':
    case 'restore':
      return [cell('existence', r.kind)];
    case 'weight':
      return [cell('weight/' + r.targetId, r.weight)];
    case 'skip':
      return [cell('skip', r.on)];
    case 'smart-focus-resource-cleanup':
      return [cell('cleanup/' + r.resourceId, r)];
  }
}

export function checkTodoEdit(event: SealedCommand, conflicts: Conflict[], preview = false) {
  const keys = new Set(cells(event).map((x) => x.key));
  for (const c of conflicts) {
    const r = event.request;
    if (r.kind === 'materialize' && c.scope === 'repeat/series:' + r.seriesId) requireValid(false, 'review');
    if (
      (r.kind === 'metric-revise' || r.kind === 'metric-observe') &&
      c.scope.startsWith('metric/' + r.metricId + '/rule/')
    )
      requireValid(false, 'review');
    if (
      keys.has(c.scope) ||
      (event.todoId &&
        c.subjects.includes(event.todoId) &&
        (event.request.kind === 'delete' ||
          c.scope.endsWith('/delete-edit') ||
          (!preview && c.scope.endsWith('/reminderAt') && event.before?.scheduledDate !== event.after?.scheduledDate) ||
          (c.scope.endsWith('/reminder-date') &&
            (keys.has(rootKey(event.todoId) + schedule) || keys.has(rootKey(event.todoId) + 'reminderAt'))) ||
          (c.scope.startsWith('overlap/') && keys.has(rootKey(event.todoId) + schedule))))
    )
      requireValid(false, 'review');
  }
}

// Reapply a move to the memberships that survived. Preserve slots of items
// that did not exist in the source list instead of dropping them on reorder.
function refreshRequest(r: Request, state: TodoState): Request {
  const heads = (scope: string) => state.heads.get(scope) ?? [];
  const project = (id: string) => heads(orderScopeId({ project: id }));
  const reorder = (current: string[], requested: string[]) => {
    const known = new Set(requested),
      members = new Set(current);
    const keep = requested.filter((id) => members.has(id));
    let i = 0;
    return current.map((id) => (known.has(id) ? keep[i++] : id));
  };
  if (r.kind === 'reorder-children') {
    const root = state.todos.get(r.todoId);
    const current = root && pathToNode(root, r.parentId).at(-1);
    return current
      ? {
          ...r,
          ids: reorder(
            current.children.map((c) => c.todoId),
            r.ids
          ),
        }
      : r;
  }
  if (r.kind === 'project-create') return { ...r, projectOrderRevision: project(r.projectId) };
  if (r.kind === 'project-transfer' || r.kind === 'project-undo-transfer') {
    const from = r.kind === 'project-transfer' ? r.sourceProjectId : r.toProjectId;
    const to = r.kind === 'project-transfer' ? r.targetProjectId : r.fromProjectId;
    const adjusted = {
      ...r,
      sourceOrderRevision: project(from),
      targetOrderRevision: project(to),
      todoRevision: heads('todo:' + r.todoId),
    };
    if (adjusted.kind === 'project-transfer') {
      const list = state.orders.get(orderKey({ project: from })) ?? [],
        i = list.indexOf(r.todoId);
      adjusted.sourceBeforeId = list[i - 1] ?? null;
      adjusted.sourceAfterId = list[i + 1] ?? null;
    }
    return adjusted;
  }
  if (r.kind === 'reorder' || r.kind === 'project-reorder' || r.kind === 'reorder-unscheduled') {
    const scope =
      r.kind === 'project-reorder'
        ? { project: r.projectId }
        : r.kind === 'reorder'
          ? { date: r.date }
          : { date: null, projectId: r.projectId };
    const current = state.orders.get(orderKey(scope)) ?? [];
    const ids = reorder(current, r.ids);
    return r.kind === 'project-reorder' ? { ...r, ids, expectedRevision: project(r.projectId) } : { ...r, ids };
  }
  return r;
}

// A move normally carries the reminder to the scheduled day. Coordinate
// that implicit write with an explicit reminder without changing the date,
// placement or time block of the move itself.
function reminderPlan(subject: string, move: TodoEdit, manual: TodoEdit, votes: Decisions) {
  if (!concurrent(move.row, manual.row)) return;
  const date = move.event.after!.scheduledDate;
  const value = manual.event.after!.reminderAt;
  if (!value) return;
  const original = manual.event.before!;
  const priorDay = original.reminderAt.slice(0, 10);
  const sameDay = priorDay === original.scheduledDate && value.slice(0, 10) === priorDay;
  if (date && (!sameDay || value.startsWith(date))) return { value };
  // The editor stores a complete timestamp, not whether the user intended
  // to follow a move. Both choices must retain the explicitly edited clock.
  const moved = date ? date + value.slice(10) : null;
  const answer = votes.resolve(
    rootKey(subject) + 'reminder-date',
    title(manual.event) + ' · reminder-date',
    [
      { row: move.row, value: moved, label: day(moved) },
      { row: manual.row, value, label: value },
    ],
    [subject]
  );
  if (date) return { value: answer.selected?.value ?? value };
  // Removing a date requires a cleared reminder. Hold both effects until
  // one is chosen, while retaining other fields in either patch.
  return { omitMove: answer.selected?.value !== null, omitReminder: !answer.selected?.value };
}

function pairedRemovals(edits: TodoEdit[], skip: Set<string>) {
  const restored = new Map<string, TodoEdit>();
  const removals = edits.filter(({ event: { request } }) => request.kind === 'delete' || request.kind === 'remove-child');
  for (const undo of edits) {
    const r = undo.event.request;
    if (r.kind !== 'restore' && r.kind !== 'restore-child') continue;
    const linked = removals.find(({ event }) => r.kind === 'restore-child'
      ? r.removedBy === event.eventId
      : event.request.kind === 'delete' && undo.event.parents.includes(event.eventId));
    if (!linked) continue; // A tombstone can also come from the seed.
    const id = linked.event.eventId;
    if (!restored.has(id) || !skip.has(undo.row.digest)) restored.set(id, undo);
    // Two PCs can remove the same item and then agree on one tombstone.
    // Restoring that tombstone also supersedes the duplicate it observed.
    for (const other of removals) {
      const action = other.event.request;
      if (r.kind === 'restore' ? action.kind !== 'delete' :
        action.kind !== 'remove-child' || action.targetId !== r.targetId) continue;
      if (includes(undo.row.seen, other.row) && concurrent(other.row, linked.row) && !restored.has(other.event.eventId))
        skip.add(other.row.digest);
    }
  }
  return restored;
}

const changedDate = (event: SealedCommand) =>
  (event.request.kind === 'schedule' || event.request.kind === 'arrange' || event.request.kind === 'patch') &&
  !!event.before && !!event.after && event.before.scheduledDate !== event.after.scheduledDate;

// Replay earlier decisions even when a subsequent edit has replaced one
// of the two contenders. An old date removal must not reappear, nor should
// a dismissed reminder be carried forward when the task is scheduled again.
function reviewedReminders(
  subject: string,
  edits: TodoEdit[],
  votes: Decisions,
  omitDate: (edit: TodoEdit) => void,
  ignore: (id: string, field: string) => void,
  reminders: Map<string, string>
) {
  const moves = edits.filter(({ event, row }) =>
    changedDate(event) && (event.after!.scheduledDate === null || !row.change.projection)
  );
  if (!moves.length) return;
  const dates = votes.reviewed(rootKey(subject) + 'reminder-date');
  for (const move of moves) {
    if (move.event.after!.scheduledDate !== null) continue;
    if (dates.rejected.has(move.row.digest)) omitDate(move);
    if (dates.accepted.has(move.row.digest)) {
      for (const edit of edits)
        if (dates.rejected.has(edit.row.digest) && concurrent(move.row, edit.row))
          ignore(edit.row.digest, 'reminderAt');
    }
  }
  // The original preview allowed a date change while two reminders were
  // still awaiting review. A later explicit choice owns its full timestamp.
  if (!moves.some((move) => !move.row.change.projection)) return;
  const times = votes.reviewed(rootKey(subject) + 'reminderAt');
  for (const [id, choice] of times.accepted) {
    if (!choice.change.projection) continue;
    const manual = edits.find((e) => e.row.digest === id);
    const value = manual?.event.after?.reminderAt;
    if (!manual || !value) continue;
    for (const move of moves) {
      if (move.row.change.projection || !includes(choice.seen, move.row) || !includes(move.row.seen, manual.row)) continue;
      if (move.event.after!.scheduledDate === null) omitDate(move);
      else reminders.set(move.row.digest, value);
    }
  }
}

export function mergeTodos(root: TodoBase, changes: TodoEdit[], votes: Decisions, preview = false) {
  const groups = new Map<string, Fact<Cell>[]>();
  const subjects = new Map<string, TodoEdit[]>();
  const skip = new Set<string>(),
    unschedule = new Set<string>();
  const ignored = new Map<string, Set<string>>();
  const ignore = (id: string, field: string) => {
    const fields = ignored.get(id) ?? new Set<string>();
    fields.add(field);
    ignored.set(id, fields);
  };
  const idToEvent = new Map<string, SealedCommand>();
  const metricNames = new Map<string, string>();
  for (const edit of changes) {
    const { event, row } = edit;
    if (edit.rule) metricNames.set(row.digest, edit.rule.name);
    idToEvent.set(row.digest, event);
    if (event.todoId) {
      const list = subjects.get(event.todoId) ?? [];
      list.push(edit);
      subjects.set(event.todoId, list);
    }
    for (const value of cells(event, row.change.kind === 'todo' ? row.change.day : undefined)) {
      const facts = groups.get(value.key) ?? [];
      facts.push({ row, value, label: value.label });
      groups.set(value.key, facts);
    }
  }
  // A date removal made possible by clearing a reminder depends on that
  // clear. When a peer contests it, offer the combined action just once.
  const clears = new Map<string, string>();
  if (!preview) for (const { row, event } of changes) {
    if (!event.todoId || !event.before?.scheduledDate || event.after?.scheduledDate !== null) continue;
    const facts = groups.get(rootKey(event.todoId) + 'reminderAt');
    if (!facts) continue;
    const offline = facts.filter((fact) => concurrent(fact.row, row));
    if (!offline.length) continue;
    // A peer may have edited its reminder several times before reconnecting.
    // Its intermediate timestamps cannot veto an accepted date removal.
    for (const draft of offline)
      if (offline.some((later) => includes(later.row.seen, draft.row))) ignore(draft.row.digest, 'reminderAt');
    if (!offline.some((fact) => fact.value.value)) continue;
    const prior = facts.filter((fact) => includes(row.seen, fact.row)).at(-1);
    if (prior?.value.value === '') {
      clears.set(row.digest, prior.row.digest);
      prior.label = day(null);
    }
  }
  for (const [scope, facts] of groups) {
    if (facts.length === 1) continue;
    const e = idToEvent.get(facts[0].row.digest)!;
    const label =
      (metricNames.get(facts[0].row.digest) ??
        e.metric?.after.definition.name ??
        e.series?.after.template?.title ??
        title(e)) +
      ' · ' +
      scope.split('/').slice(2).join('/');
    const answer = votes.resolve(
      scope,
      label,
      facts,
      e.todoId ? [e.todoId] : [],
      (v) => v.value,
      (v) => v.rank ?? 0
    );
    let hidden = false;
    for (const fact of facts)
      if (answer.omitted.has(fact.row.digest)) {
        const id = fact.row.digest;
        if (answer.contested && !hidden && scope.endsWith('/schedule')) {
          unschedule.add(id);
          hidden = true;
        } else if (fact.value.field) ignore(id, fact.value.field);
        else skip.add(id);
      }
  }
  const deferred = new Map<string, number>();
  const reminders = new Map<string, string>();
  const order = new Map(changes.map((e, i) => [e.row.digest, i]));
  const omitDate = ({ row, event }: TodoEdit) => {
    if (event.request.kind === 'patch') ignore(row.digest, 'scheduledDate');
    else skip.add(row.digest);
  };
  for (const [subject, edits] of subjects) {
    if (!preview && votes.decisions.length)
      reviewedReminders(subject, edits, votes, omitDate, ignore, reminders);
    let move: TodoEdit | undefined, manual: TodoEdit | undefined;
    for (const edit of edits) {
      const { event, row } = edit, r = event.request;
      if (skip.has(row.digest) || !event.before || !event.after) continue;
      const fields = ignored.get(row.digest);
      const clear = clears.get(row.digest);
      if (clear && ignored.get(clear)?.has('reminderAt')) omitDate(edit);
      else if (changedDate(event) && !fields?.has('scheduledDate') && !unschedule.has(row.digest)) move = edit;
      if (
        r.kind === 'patch' && r.patch.reminderAt !== undefined &&
        r.patch.reminderAt !== event.before.reminderAt && !fields?.has('reminderAt')
      ) manual = edit;
    }
    if (!preview && move) {
      const clear = clears.get(move.row.digest);
      const plan = !clear && manual ? reminderPlan(subject, move, manual, votes) : undefined;
      if (manual && plan?.value !== undefined) {
        // Apply it on whichever event projects second. Earlier origins are
        // still verified against their own unmodified before/after pair.
        const last = order.get(move.row.digest)! > order.get(manual.row.digest)! ? move : manual;
        reminders.set(last.row.digest, plan.value);
      }
      if (plan?.omitMove) omitDate(move);
      if (manual && plan?.omitReminder) ignore(manual.row.digest, 'reminderAt');
    }
    // An undo identifies the removal it observed. Project the two together:
    // an offline edit must neither target a temporary tombstone nor make us
    // omit the removal and then try to restore a live item. Origin validation
    // has already checked both commands, including child ownership and order.
    const restored = preview ? new Map<string, TodoEdit>() : pairedRemovals(edits, skip);
    for (const deletion of edits) {
      const remove = deletion.event.request;
      if (remove.kind === 'delete' || remove.kind === 'remove-child') {
        const undo = restored.get(deletion.event.eventId);
        if (undo) {
          if (skip.has(undo.row.digest)) skip.add(deletion.row.digest);
          else deferred.set(deletion.row.digest, order.get(undo.row.digest)! - 0.25);
          continue;
        }
      }
      if (remove.kind !== 'remove-child' || skip.has(deletion.row.digest) || !deletion.event.before) continue;
      const node = pathToNode(deletion.event.before, remove.targetId).at(-1);
      if (!node) continue;
      const subtree = new Set(allNodes(node).map((x) => x.todoId));
      const affected = edits.filter(({ row, event }) => {
        const r = event.request;
        if (!concurrent(row, deletion.row) || skip.has(row.digest)) return false;
        if (r.kind === 'remove-child' && r.targetId === remove.targetId) return false;
        return (
          ('targetId' in r && subtree.has(r.targetId)) ||
          ('parentId' in r && subtree.has(r.parentId)) ||
          (r.kind === 'reorder-children' && r.ids.includes(node.todoId))
        );
      });
      if (!affected.length) continue;
      const result = votes.resolve(
        rootKey(subject) + 'child/' + node.todoId + '/delete-edit',
        node.title,
        [
          { row: deletion.row, value: 'delete', label: 'Delete / 删除' },
          ...affected.map(({ row }) => ({ row, value: 'keep', label: 'Keep edits / 保留修改' })),
        ],
        [subject, node.todoId]
      );
      if (result.selected?.value === 'delete') {
        let after = order.get(deletion.row.digest)!;
        for (const e of affected) after = Math.max(after, order.get(e.row.digest)!);
        deferred.set(deletion.row.digest, after + 0.25);
      } else skip.add(deletion.row.digest);
    }
    const del = edits.filter(
      (e) => e.event.request.kind === 'delete' && !skip.has(e.row.digest) && !restored.has(e.event.eventId)
    );
    if (!del.length) continue;
    const affected = edits.filter(
      (e) =>
        e.event.request.kind !== 'delete' &&
        e.event.request.kind !== 'restore' &&
        del.some((d) => concurrent(d.row, e.row))
    );
    if (!affected.length) continue;
    const relevant = del.filter((d) => affected.some((e) => concurrent(d.row, e.row)));
    const answers = votes.resolve(
      rootKey(subject) + 'delete-edit',
      title(relevant[0].event),
      [
        ...relevant.map(({ row }) => ({ row, value: 'delete', label: 'Delete / 删除' })),
        ...affected.map(({ row }) => ({ row, value: 'keep', label: 'Keep edits / 保留修改' })),
      ],
      [subject]
    );
    if (answers.selected?.value === 'delete') {
      // A tombstone must retain a concurrent child and all ownership evidence.
      // Project the delete after the edits, before any later explicit restore.
      for (const d of relevant)
        deferred.set(
          d.row.digest,
          Math.max(order.get(d.row.digest)!, ...affected.map((e) => order.get(e.row.digest)!)) + 0.5
        );
    } else for (const d of relevant) skip.add(d.row.digest);
  }
  let base = root;
  const rank = (edit: TodoEdit) => deferred.get(edit.row.digest) ?? order.get(edit.row.digest)!;
  const replay = deferred.size ? changes.slice().sort((a, b) => rank(a) - rank(b)) : changes;
  const blockOrigins = new Map<string, TodoEdit>();
  for (const { event, row, rule, receipt } of replay) {
    let request = event.request;
    if (request.kind === 'metric-observe' || request.kind === 'metric-revise') {
      const current = base.state.metrics.get(request.metricId),
        source = rule ?? event.metric?.before?.definition;
      const item = request.kind === 'metric-observe' ? request.observation : undefined;
      const target = item?.correctsObservationId ?? item?.retractsObservationId;
      // A later correction or sample may depend on a still disputed branch.
      // Keep it there until the matching rule and parent are effective.
      if (
        current &&
        source &&
        (source.ruleRevision > current.definition.ruleRevision ||
          (source.ruleRevision === current.definition.ruleRevision &&
            canonical(source) !== canonical(current.definition)) ||
          (target && !current.observations.some((o) => o.observationId === target)))
      )
        skip.add(row.digest);
    }
    if (skip.has(row.digest)) {
      if (event.series && base.state.series.has(event.series.seriesId)) {
        const versions = new Map(base.state.seriesVersions);
        versions.set(seriesVersion(event.series.after), event.series.after);
        base = { ...base, state: { ...base.state, seriesVersions: versions } };
      }
      base = rememberReplica(base, event, receipt);
      continue;
    }
    const fields = ignored.get(row.digest);
    if (request.kind === 'patch' || request.kind === 'edit-child') {
      const patch = Object.fromEntries(changedFields(event).filter(([key]) => !fields?.has(key)));
      if (!Object.keys(patch).length && !unschedule.has(row.digest)) {
        base = rememberReplica(base, event);
        continue;
      }
      request = { ...request, patch };
    }
    if (unschedule.has(row.digest) && event.todoId) {
      const current = base.state.todos.get(event.todoId);
      const patch = request.kind === 'patch' ? { ...request.patch } : {};
      if (!current?.occurrence && !current?.reminderAt && !patch.reminderAt) patch.scheduledDate = null;
      else delete patch.scheduledDate;
      if (!Object.keys(patch).length) {
        base = rememberReplica(base, event);
        continue;
      }
      request = { kind: 'patch', todoId: event.todoId, patch };
    }
    base = projectReplicaCommand(base, event, refreshRequest(request, base.state), false, receipt, reminders.get(row.digest));
    if (event.timeBlock) blockOrigins.set(event.timeBlock.todoId, { event, row });
  }
  return reconcileBlocks(base, blockOrigins, votes);
}

// Calendar reservations are exclusive even when the affected tasks differ.
// The Todo and its day remain available while the competing times are held.
function reconcileBlocks(base: TodoBase, origins: Map<string, TodoEdit>, votes: Decisions): TodoBase {
  if (!origins.size) return base;
  const state = base.state,
    placements: TimeBlockPlacement[] = [];
  const omit = new Set<string>();
  const rejected = votes.rejectedFor('overlap/');
  for (const block of state.timeBlocks.values()) {
    const origin = origins.get(block.todoId);
    if (origin && rejected.has(origin.row.digest)) {
      omit.add(block.todoId);
      continue;
    }
    const task = state.todos.get(block.todoId);
    if (task?.scheduledDate && !task.deleted) placements.push({ date: task.scheduledDate, block });
  }
  for (const { todoIds } of findTimeBlockConflicts(placements)) {
    const ids = [...todoIds].sort();
    const a = origins.get(ids[0]),
      b = origins.get(ids[1]);
    if (!a || !b) continue;
    const facts = [a, b].map(({ row }, i) => {
      const id = ids[i],
        task = state.todos.get(id)!,
        block = state.timeBlocks.get(id)!;
      const time = (m: number) =>
        String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      return {
        row,
        value: id,
        label:
          task.title +
          ' · ' +
          task.scheduledDate +
          ' ' +
          time(block.startMinute) +
          '–' +
          time(block.endMinute) +
          ' ' +
          block.timeZone,
      };
    });
    const choice = votes.resolve('overlap/' + canonical(ids), '时间重叠 / Overlapping times', facts, ids);
    for (const id of ids) if (id !== choice.selected?.value) omit.add(id);
  }
  if (!omit.size) return base;
  const timeBlocks = new Map(state.timeBlocks);
  for (const id of omit) timeBlocks.delete(id);
  return { ...base, state: { ...state, timeBlocks } };
}
