import type { ProjectItem } from '../data/projects';
import type { ProjectWorkspaceNode } from '../data/workspace';
import type { ProjectPriority } from '../settings/model';
import { bindProjectMetadata } from '../todo/project-metadata-adapter';
import { normalizeProjectStatus } from '../data/status';
import { propertyText } from '../utils/property-text';
import { daysBetween, parseDate } from '../utils/date';

export interface OverviewState {
  search: string;
  filter: string;
  sort: string;
  reverse?: boolean;
  dueOnly?: boolean;
  folded?: Set<string>;
  compact?: boolean;
  showIds?: boolean;
  absoluteDates?: boolean;
}

/** Only project note properties affect this overlay. Keep history, progress and
 * the dossier's live objects under their original owners. */
export function noteOverviewChanges(project: ProjectItem, fields: Record<string, unknown>) {
  if (!project.hasPersistentId || propertyText(fields['项目ID'] ?? fields.id).trim() !== project.stableId || !fields['项目类型']) return;
  const next: Partial<ProjectItem> = {};
  const due = parseDate(fields['计划日期']);
  const start = parseDate(fields['起始日期']);
  if (due?.getTime() !== project.dueDate?.getTime()) next.dueDate = due;
  if (start?.getTime() !== project.startDate?.getTime()) next.startDate = start;
  const retention = fields['项目保留状态'];
  const retained = retention === 'archived' || retention === 'deleted' ? retention : 'active';
  if (retained !== (project.retention ?? 'active')) next.retention = retained;
  const source = normalizeProjectStatus(propertyText(fields['状态']), fields['完成情况']);
  if (source !== (project.sourceStatus ?? project.status)) {
    next.sourceStatus = source;
    next.abolished = source === '废止';
    next.completed = source === '已完成' || (!!project.historicalCompletionDate && !fields['项目重新打开时间']);
    if (next.completed) next.completedAt = propertyText(fields['结项日期'] ?? fields.completedAt) || project.historicalCompletionDate;
    if ((project.completed || project.abolished) && !next.completed && !next.abolished) {
      next.lifecycleState = project.completionEligible ? 'pending' : 'running';
      next.status = source;
    }
  }
  return Object.keys(next).length ? next : undefined;
}

export function running(project: ProjectItem): boolean {
  return (!project.retention || project.retention === 'active') && !project.completed && !project.abolished
    && project.lifecycleState === 'running' && project.status === '进行中' && (project.sourceStatus ?? project.status) === '进行中';
}

export function matchesFilter(project: ProjectItem, filter: string, days: number | null): boolean {
  if (filter === 'all') return true;
  if (filter === 'archived' || filter === 'deleted') return project.retention === filter;
  if (project.retention && project.retention !== 'active') return false;
  if (filter === 'completed') return project.completed;
  if (filter === 'abolished') return project.abolished;
  if (project.completed || project.abolished) return false;
  // Preserve the explicit overdue filter, including paused projects. Only running
  // projects qualify for emphasis. Other unfinished states remain accessible.
  return filter !== 'overdue' || (days !== null && days < 0);
}

export interface OverviewRow {
  project: ProjectItem;
  priorityId?: string;
  lineage: string[];
  days: number | null;
  soon: boolean;
  searchable: string;
}
export const normalizeProjectQuery = (text: string) => text.toLowerCase().replace(/[\s·._-]/g, '');

/** Resolve identities before filtering, so a search cannot disambiguate a duplicate ID. */
export function priorityProjects(projects: readonly ProjectItem[]) {
  const eligible = new Map<string, ProjectItem>();
  for (const { projectId, metadata } of bindProjectMetadata(projects)) {
    if (projectId && matchesFilter(metadata, 'active', null)) eligible.set(projectId, metadata);
  }
  return eligible;
}

export function overviewRows(tree: ProjectWorkspaceNode[], today = new Date()): OverviewRow[] {
  const seen = new Set<string>();
  const rows: OverviewRow[] = [];
  function visit(nodes: ProjectWorkspaceNode[], lineage: string[]) {
    for (const { project, children } of nodes) {
      // Historical IDs may collide. A source path, including its folder, identifies a row.
      const path = project.file.path;
      if (!seen.has(path)) {
        seen.add(path);
        const days = project.dueDate ? daysBetween(today, project.dueDate) : null;
        rows.push({ project, lineage, days, soon: days !== null && days <= 3 && running(project),
          searchable: normalizeProjectQuery([project.name, project.description, project.type].join(' ')) });
      }
      if (children.length) visit(children, [...lineage, project.name]);
    }
  }
  visit(tree, []);
  const eligible = priorityProjects(rows.map(row => row.project));
  for (const row of rows) {
    if (eligible.get(row.project.stableId) === row.project) row.priorityId = row.project.stableId;
  }
  return rows;
}

export function selectOverview(rows: OverviewRow[], state: OverviewState, collator: Intl.Collator) {
  const query = normalizeProjectQuery(state.search);
  const base = rows.filter(row => matchesFilter(row.project, state.filter, row.days));
  const near = base.filter(row => row.soon);
  const visible = (state.dueOnly ? near : base).filter(row => row.searchable.includes(query));
  visible.sort((a, b) => {
    const left = a.project, right = b.project;
    let difference = 0;
    if (state.sort === 'progress') {
      if ((left.overallProgress === null) !== (right.overallProgress === null)) return left.overallProgress === null ? 1 : -1;
      difference = (right.overallProgress ?? 0) - (left.overallProgress ?? 0);
    } else if (state.sort === 'due') {
      if ((a.days === null) !== (b.days === null)) return a.days === null ? 1 : -1;
      difference = (a.days ?? 0) - (b.days ?? 0);
    } else difference = collator.compare(left.name, right.name);
    return (state.reverse ? -difference : difference) || collator.compare(left.name, right.name);
  });
  return { visible, count: base.length, soon: near.length };
}

/** Auto can promote the next due match. Manual slots always follow the saved order. */
export function overviewGroups(visible: OverviewRow[], priority?: ProjectPriority) {
  const featured: OverviewRow[] = [], next: OverviewRow[] = [], past: OverviewRow[] = [], later: OverviewRow[] = [];
  const custom = priority?.mode === 'custom';
  if (custom) {
    for (const id of priority.ids) {
      const row = visible.find(item => item.priorityId === id);
      if (row && !featured.includes(row)) featured.push(row);
    }
  }
  for (const row of visible) {
    if (custom && featured.includes(row)) continue;
    if (row.days === null) later.push(row);
    else if (row.soon && row.days < 0) past.push(row);
    else if (!custom && row.soon && featured.length < 2) featured.push(row);
    else next.push(row);
  }
  return { featured, next, past, later };
}

export function projectAutoColumns(width: number): number {
  if (!Number.isFinite(width) || width < 397) return 1;
  if (width < 604) return 2;
  if (width < 837) return 3;
  return Math.min(6, Math.floor((width + 12) / 212));
}

/** pathLength=100. The two round caps occupy part of the requested angle. */
export function progressRing(doc: Document, value: number, large: boolean) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'sws-ov-ring');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 100 100');
  const width = large ? 100 * 5 / 58 : 100 * 3.7 / 22;
  const radius = 49 - width / 2;
  function arc(cls: string) {
    const circle = doc.createElementNS(ns, 'circle');
    circle.setAttribute('class', cls);
    circle.setAttribute('cx', '50');
    circle.setAttribute('cy', '50');
    circle.setAttribute('r', String(radius));
    circle.setAttribute('stroke-width', String(width));
    circle.setAttribute('pathLength', '100');
    svg.append(circle);
    return circle;
  }
  arc('sws-ov-base');
  const fraction = Math.min(100, Math.max(0, value));
  if (!fraction) return svg;
  const colored = arc('sws-ov-value');
  colored.setAttribute('stroke-linecap', 'round');
  if (fraction < 100) {
    const ends = 100 * Math.asin(width / (2 * radius)) / Math.PI;
    const length = Math.max(0.01, fraction - ends);
    colored.setAttribute('stroke-dasharray', length + ' 100');
    colored.setAttribute('transform', 'rotate(' + (-90 + 1.8 * (fraction - length)) + ' 50 50)');
  }
  return svg;
}
