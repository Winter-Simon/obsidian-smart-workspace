import { setIcon } from 'obsidian';
import type { ProjectItem } from '../data/projects';
import { t } from '../i18n/messages';
import { uiLanguage } from '../i18n/language';
import { PROJECT_PRIORITY_LIMIT, type ProjectPriority } from '../settings/model';
import { createButton, createIconButton } from '../ui/primitives';
import { getWorkspaceDisplayName } from '../utils/display';
import { normalizeProjectQuery, priorityProjects } from './project-overview';

/** Reorder visible choices without dropping hidden or filtered project IDs. */
export function bindPriorityDrag(parent: HTMLElement, ids: readonly string[], visible: readonly string[], commit: (ids: string[]) => void) {
  if (visible.length < 2) return;
  const rows = Array.from(parent.children) as HTMLElement[];
  let from = -1;
  const clear = () => {
    for (const row of rows) row.classList.remove('is-dragging-project', 'is-drop-project');
    from = -1;
  };
  rows.forEach((row, i) => {
    row.draggable = true;
    row.addEventListener('dragstart', event => {
      if (event.target !== row || !event.dataTransfer) { event.preventDefault(); return; }
      from = i;
      event.dataTransfer.effectAllowed = 'move';
      row.classList.add('is-dragging-project');
    });
    row.addEventListener('dragover', event => {
      if (from < 0 || from === i) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const target of rows) target.classList.toggle('is-drop-project', target === row);
    });
    row.addEventListener('dragleave', event => {
      if (!row.contains(event.relatedTarget as Node | null)) row.classList.remove('is-drop-project');
    });
    row.addEventListener('dragend', clear);
    row.addEventListener('drop', event => {
      if (from < 0 || from === i) return;
      event.preventDefault();
      event.stopPropagation();
      const order = [...visible];
      order.splice(i, 0, order.splice(from, 1)[0]);
      clear();
      let cursor = 0;
      commit(ids.map(id => visible.includes(id) ? order[cursor++] : id));
    });
  });
}

export function projectPriorityLabel(priority: ProjectPriority) {
  return priority.mode === 'custom' ? t('projects.priorityCount', { count: priority.ids.length }) : t('projects.priorityDue');
}

export function openProjectPriorityPicker(host: HTMLElement, anchor: HTMLElement, current: ProjectPriority,
  projects: ProjectItem[], save: (priority: ProjectPriority) => Promise<boolean>) {
    // Settings can live in a separate Obsidian window. Keep the dialog and focus in its own document.
    const dialog = host.createEl('dialog', { cls: 'sws-priority-modal', attr: { 'aria-label': t('projects.priority') } });
    const root = dialog.createDiv('sws-pr-content');
    const titleBar = root.createDiv('sws-pr-title');
    titleBar.createSpan({ text: t('projects.priority') });
    const close = () => dialog.close();
    createIconButton(titleBar, { label: t('create.cancel'), icon: 'x', onClick: close });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
    });
    dialog.addEventListener('cancel', event => { if (root.inert) event.preventDefault(); });
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      if (!root.inert) close();
    });
    const pool = priorityProjects(projects);
    const collator = new Intl.Collator(uiLanguage(), { numeric: true });
    const choices = [...pool].sort(([, a], [, b]) => collator.compare(a.name, b.name));
    const names = new Map<string, number>();
    const nameOf = (item: ProjectItem) => getWorkspaceDisplayName(item.name);
    for (const [, item] of choices) names.set(nameOf(item), (names.get(nameOf(item)) ?? 0) + 1);
    let mode = current.mode;
    const ids = current.ids.filter(id => pool.has(id));
    const modes = root.createDiv({ cls: 'sws-pr-modes', attr: { role: 'group', 'aria-label': t('projects.priority') } });
    const option = (value: ProjectPriority['mode'], text: string, icon: string) => {
      const button = createButton(modes, { text, onClick: () => {
        mode = value;
        refresh();
        if (mode === 'custom') search.focus();
      } });
      const symbol = button.createSpan();
      setIcon(symbol, icon);
      button.prepend(symbol);
      return button;
    };
    const due = option('due', t('projects.priorityDue'), 'calendar-clock');
    const custom = option('custom', t('projects.priorityCustom'), 'pin');
    const automatic = root.createDiv({ cls: 'sws-pr-auto', text: t('projects.priorityAutoRange') });
    const editor = root.createDiv('sws-pr-editor');
    const count = editor.createDiv({ cls: 'sws-pr-count', attr: { role: 'status' } });
    const selected = editor.createDiv('sws-pr-selected');
    const search = editor.createEl('input', { attr: { type: 'search', placeholder: t('projects.search'), 'aria-label': t('projects.search') } });
    const list = editor.createDiv('sws-pr-choices');
    const empty = list.createDiv({ cls: 'sws-pr-empty', text: t('projects.priorityNone') });
    const footer = root.createDiv('sws-pr-footer');
    createButton(footer, { text: t('create.cancel'), onClick: close });
    const commit = createButton(footer, { text: t('create.save'), className: 'sws-pr-save', onClick: async () => {
      const next = { mode, ids: mode === 'custom' ? [...ids] : current.ids };
      root.inert = true;
      try {
        if (await save(next)) close();
      } finally { root.inert = false; }
    } });

    function title(parent: HTMLElement, item: ProjectItem) {
      const name = nameOf(item);
      const copy = parent.createSpan('sws-pr-label');
      copy.createSpan({ text: name });
      if ((names.get(name) ?? 0) > 1) copy.createEl('small', { text: item.file.path });
      copy.title = item.file.path;
    }
    const candidates = choices.map(([id, item]) => {
      const button = createButton(list, { text: '', label: t('projects.priorityAdd', { name: nameOf(item) }), onClick: () => {
        if (ids.length >= PROJECT_PRIORITY_LIMIT || ids.includes(id)) return;
        ids.push(id);
        search.value = '';
        refresh();
        if (search.hidden) commit.focus({ preventScroll: true });
        else search.focus({ preventScroll: true });
      } });
      setIcon(button.createSpan(), item.cover.icon || 'folder-kanban');
      title(button, item);
      setIcon(button.createSpan(), 'plus');
      return { button, id, key: normalizeProjectQuery([item.name, item.type, item.description, item.file.path].join(' ')) };
    });
    function filter() {
      const query = normalizeProjectQuery(search.value);
      let found = false;
      for (const { button, id, key } of candidates) {
        button.hidden = ids.includes(id) || !key.includes(query);
        button.disabled = ids.length === PROJECT_PRIORITY_LIMIT;
        if (!button.hidden) found = true;
      }
      empty.hidden = found || (ids.length > 0 && ids.length === pool.size);
      if (!found) empty.setText(t(query ? 'projects.empty' : 'projects.priorityNone'));
    }
    function refresh() {
      due.setAttribute('aria-pressed', String(mode === 'due'));
      custom.setAttribute('aria-pressed', String(mode === 'custom'));
      automatic.hidden = mode !== 'due';
      editor.hidden = mode !== 'custom';
      commit.disabled = mode === 'custom' && !ids.length;
      if (editor.hidden) return;
      search.hidden = !pool.size || ids.length === pool.size || ids.length >= PROJECT_PRIORITY_LIMIT;
      list.hidden = ids.length > 0 && search.hidden;
      count.setText(t('projects.prioritySelected', { count: ids.length, limit: PROJECT_PRIORITY_LIMIT }));
      selected.empty();
      ids.forEach((id, index) => {
        const item = pool.get(id)!;
        const row = selected.createDiv('sws-pr-row');
        row.createSpan({ cls: 'sws-pr-index', text: String(index + 1) });
        title(row, item);
        const move = (delta: number, icon: string, label: string) => {
          const dest = index + delta;
          const action = createIconButton(row, { icon, label, disabled: dest < 0 || dest >= ids.length, onClick: () => {
            ids.splice(index, 1);
            if (delta) ids.splice(dest, 0, id);
            refresh();
            const target = selected.children[Math.min(dest, ids.length - 1)];
            (target?.querySelector<HTMLButtonElement>('button[data-move="' + delta + '"]:enabled') ??
              target?.querySelector<HTMLButtonElement>('button:enabled') ?? search).focus({ preventScroll: true });
          } });
          action.dataset.move = String(delta);
          action.title = label;
        };
        move(-1, 'chevron-up', t('settings.moveUp') + ' · ' + nameOf(item));
        move(1, 'chevron-down', t('settings.moveDown') + ' · ' + nameOf(item));
        move(0, 'x', t('projects.priorityRemove', { name: nameOf(item) }));
      });
      bindPriorityDrag(selected, ids, ids, order => {
        ids.splice(0, ids.length, ...order);
        refresh();
      });
      filter();
    }
    search.addEventListener('input', filter);
    search.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault();
        const first = list.querySelector<HTMLButtonElement>('button:enabled:not([hidden])');
        if (event.key === 'Enter') first?.click();
        else first?.focus();
      }
    });
    refresh();
    dialog.showModal();
    (mode === 'due' ? due : search.hidden ? custom : search).focus();
}
