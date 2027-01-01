import { type TodoBase } from '../../todo/checkpoint';
import { canonical } from '../../todo/model';
import { allNodes, pathToNode } from '../../todo/domain';
import { orderKey, orderScopeId } from '../../todo/order';
import { seriesVersion } from '../../todo/series';
import { projectReplicaCommand, rememberReplica, type SealedCommand } from '../../todo/store';
import { primaryScope, type TodoState } from '../../todo/transactions';
import { concurrent, requireValid, type Conflict } from './protocol';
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

export function checkTodoEdit(event: SealedCommand, conflicts: Conflict[]) {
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

export function mergeTodos(root: TodoBase, changes: TodoEdit[], votes: Decisions) {
  const groups = new Map<string, Fact<Cell>[]>();
  const subjects = new Map<string, TodoEdit[]>();
  const skip = new Set<string>(),
    unschedule = new Set<string>();
  const ignored = new Map<string, Set<string>>();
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
        } else if (fact.value.field) {
          const fields = ignored.get(id) ?? new Set<string>();
          fields.add(fact.value.field);
          ignored.set(id, fields);
        } else skip.add(id);
      }
  }
  const deferred = new Map<string, number>();
  const order = new Map(changes.map((e, i) => [e.row.digest, i]));
  for (const [subject, edits] of subjects) {
    for (const deletion of edits) {
      const remove = deletion.event.request;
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
    const del = edits.filter((e) => e.event.request.kind === 'delete' && !skip.has(e.row.digest));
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
    base = projectReplicaCommand(base, event, refreshRequest(request, base.state), false, receipt);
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
