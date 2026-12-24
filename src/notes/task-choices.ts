import type { TodoStore } from '../todo/store';
import { formatDate, formatTime } from '../utils/date';
import { t } from '../i18n/messages';
import { fileName, noteLinks } from './links';

type ClipContext = {
  path: string;
  active?: string;
  related: ReadonlySet<string>;
  recent: readonly string[];
  today: string;
  projects: ReadonlyMap<string, string>;
};

const groups = ['focus', 'linked', 'recent', 'today', 'all'] as const;
export type ClipChoice = {
  id: string;
  title: string;
  project: string;
  source: string;
  date: string | null;
  time: string;
  completed: boolean;
  group: typeof groups[number];
  rank: number;
  terms: string[];
};

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim();

/** Take one lightweight snapshot per invocation. Search never reads notes or the Todo log. */
export function clipChoices(store: Pick<TodoStore, 'visitRoots'>, context: ClipContext): ClipChoice[] {
  const items: ClipChoice[] = [];
  store.visitRoots(todo => {
    if (todo.deleted) return;
    const id = todo.todoId;
    const source = todo.compatibility.noteLinksV1 ? noteLinks(todo).source?.path : undefined;
    const project = todo.projectId ? context.projects.get(todo.projectId) || t('notes.unknown') : t('tasks.noProject');
    const finished = todo.completed && todo.completedAt ? new Date(todo.completedAt) : null;
    const date = finished ? formatDate(finished) : todo.scheduledDate;
    const time = finished ? formatTime(finished) : '';
    const recent = context.recent.indexOf(id);
    const group = id === context.active ? 'focus'
      : source === context.path || context.related.has(id) ? 'linked'
      : recent !== -1 ? 'recent'
      : date === context.today ? 'today' : 'all';
    const rank = group === 'linked' ? Number(source !== context.path) : group === 'recent' ? recent : 0;
    const terms = [normalize(todo.title), normalize(project)];
    if (todo.completed) terms.push(normalize(t('notes.done')));
    if (date) terms.push(date);
    items.push({ id, title: todo.title, project, source: source ? fileName(source) : '',
      completed: todo.completed, date, time, group, rank, terms });
  });
  return items.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || a.rank - b.rank ||
    Number(a.completed) - Number(b.completed) || (a.completed
      ? ((b.date ?? '') + b.time).localeCompare((a.date ?? '') + a.time) : 0));
}

function cost(value: string, token: string): number {
  if (value === token) return 0;
  if (value.startsWith(token)) return 1;
  if (value.includes(token)) return 2;
  // Keep fuzzy keyboard lookup, but prefer literal matches in the title or project.
  let start = 0;
  for (const ch of token) {
    const at = value.indexOf(ch, start);
    if (at < 0) return Infinity;
    start = at + ch.length;
  }
  return 5;
}

export function searchClipChoices(choices: ClipChoice[], query: string): ClipChoice[] {
  const text = normalize(query);
  if (!text) return choices;
  const words = text.split(/\s+/);
  const matches: { item: ClipChoice; score: number }[] = [];
  for (const item of choices) {
    let score = 0;
    for (const word of words) {
      let best = Infinity;
      for (const term of item.terms) {
        best = Math.min(best, cost(term, word));
        if (!best) break;
      }
      score += best;
      if (!Number.isFinite(score)) break;
    }
    if (Number.isFinite(score)) matches.push({ item, score });
  }
  return matches.sort((a, b) => a.score - b.score).map(match => match.item);
}
