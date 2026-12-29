import { uiDate, uiLanguage } from '../i18n/language';
import { PROJECT_OVERVIEW_LAYOUTS, type OverviewPreferences } from '../settings/model';
import { bindPriorityDrag, openProjectPriorityPicker, projectPriorityLabel } from './project-priority-picker';
import { createDetachedEl } from '../ui/create-detached-el';
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { overviewOption, overviewPopup } from './project-overview-popup';
import { applyProjectTone, openProjectTone, projectToneLabel } from './project-tone';
import { matchesFilter, overviewGroups, overviewRows, progressRing, projectAutoColumns, running, selectOverview,
  type OverviewRow, type OverviewState } from './project-overview';
export { projectAutoColumns } from './project-overview';
import { t } from "../i18n/messages";
import { renderProjectImage } from './project-cover-image';
import { displayCardTitle } from "./project-card-title";
import { Notice, setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { NumericMetricEvaluation, NumericMetricRecord } from "../data/project-metrics";
import type { ProjectItem } from "../data/projects";
import type { ProjectWorkspaceData } from "../data/workspace";
import { addDateOnlyDays, formatDate, todayDateOnly } from "../utils/date";
import { formatMetricNumber, formatMetricTarget, formatMetricValue } from "../data/project-metric-presentation";
import { getWorkspaceDisplayName } from "../utils/display";
import { projectRecentActivityLabel } from "../data/project-detail";
import { createButton, createIconButton, createToolbar, createWorkspaceHeader } from "../ui/primitives";

export interface ProjectWorkspaceRenderOptions {
  readOnly?: boolean;
  createProject?: () => void;
  chooseFolder?: () => void;
  saveOverview?: (patch: Partial<OverviewPreferences>) => Promise<void>;
  mountOverviewTools?: (toolbar: HTMLElement) => void;
  saveDisplay?: () => void;
  bindOverview?: (update: (next: OverviewPreferences) => void) => void;
  deadlineWriter?: (project: ProjectItem) => DeadlineWriter | undefined;
  trackProjectWrite?: (write: Promise<void>) => void;
  continuation?: (parent:HTMLElement,project:ProjectItem)=>void;
  onOpenProject?: (project: ProjectItem) => void;
  onEditCover?: (project: ProjectItem) => void;
  onOpenMetric?: (project: ProjectItem, metricId: string) => void;
  statisticLinks?: (project: ProjectItem) => readonly { id: string; name: string; text: string }[];
  progressLabel?: (project: ProjectItem) => string | null;
  progressNote?: (project: ProjectItem) => string | null;
  progressCoverage?: (project: ProjectItem) => number | null;
}

export function renderProjectWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectWorkspaceData, options: ProjectWorkspaceRenderOptions = {}): () => void {
  const workspace = parent.createDiv("sws-project-workspace");
  if (!options.mountOverviewTools) createWorkspaceHeader(workspace, {
    title: t("navigation.projects"),
    description: t("projects.description"),
    className: "sws-project-workspace-head"
  });
  if (data.projects.length === 0 && options.createProject) {
    const empty = workspace.createDiv('sws-project-first');
    const path = plugin.settings.projectFolder.trim();
    const action = path ? options.createProject : options.chooseFolder;
    if (action) {
      const button = createButton(empty, {
        text: t(path ? 'projects.create' : 'projects.chooseRoot'), className: 'sws-project-first-action mod-cta', onClick: action,
      });
      const icon = button.createSpan({ attr: { 'aria-hidden': 'true' } });
      setIcon(icon, path ? 'plus' : 'folder-open');
      button.prepend(icon);
    }
    if (path) {
      const destination = empty.createDiv('sws-project-first-location');
      setIcon(destination.createSpan({ attr: { 'aria-hidden': 'true' } }), 'folder');
      destination.createSpan({ text: t('projects.emptyLocation', { path }) });
    }
    return () => {};
  }
  const state: OverviewState = plugin.projectUi;
  state.folded ??= new Set();
  const folded = state.folded;
  const filters = { active: t('projects.active'), overdue: t('projects.overdue'), completed: t('projects.completed'),
    abolished: t('projects.cancelled'), ...(options.readOnly ? { archived: t('projects.archived'), deleted: t('projects.deleted') } : {}),
    all: t('projects.all') };
  const sortNames = { name: t('projects.name'), due: t('projects.dueDate'), progress: t('projects.progressHeading') };
  const columnNames = { name: t('projects.shortName'), due: t('projects.shortDue'), progress: t('projects.shortProgress') };
  const sortKeys = ['name', 'due', 'progress'] as const;
  type SortKey = typeof sortKeys[number];
  if (!Object.hasOwn(filters, state.filter)) state.filter = 'active';
  if (!Object.hasOwn(sortNames, state.sort)) state.sort = 'due';
  const settings = { ...plugin.settings };
  if (!options.bindOverview) applyProjectTone(workspace, settings.projectTone);
  const doc = workspace.ownerDocument;
  const win = doc.defaultView!;
  const controls = createToolbar(workspace, { label: t('projects.toolbar'), className: 'sws-ov-toolbar' });
  const filter = createButton(controls, { text: '', className: 'sws-ov-filter' });
  setIcon(filter.createSpan(), 'funnel');
  const filterLabel = filter.createSpan('sws-ov-filter-label');
  const total = filter.createSpan('sws-ov-count');
  const searchButton = createIconButton(controls, { label: t('projects.search'), icon: 'search', className: 'sws-ov-search',
    onClick: () => showSearch(searchBar.hidden) });
  searchButton.title = t('projects.search') + '  /';
  const view = createIconButton(controls, { icon: 'sliders-horizontal', label: t('projects.settings'), className: 'sws-project-view-settings' });
  if (!options.readOnly) createButton(controls, { text: t('projects.create'), className: 'mod-cta', onClick: () => plugin.openProjectCreateModal() });
  options.mountOverviewTools?.(controls);

  const searchBar = workspace.createDiv('sws-ov-search-row');
  const find = searchBar.createDiv('sws-ov-find');
  setIcon(find.createSpan(), 'search');
  const search = find.createEl('input', { attr: { type: 'search', placeholder: t('projects.search'), 'aria-label': t('projects.search') } });
  search.value = state.search;
  function searchChanged() {
    state.search = search.value;
    folded.clear();
    paint(true);
  }
  function clearQuery() { search.value = ''; searchChanged(); search.focus(); }
  const clear = createIconButton(find, { label: t('projects.clearSearch'), icon: 'x', onClick: clearQuery });
  const hits = searchBar.createSpan('sws-ov-count');
  createButton(searchBar, { text: t('create.cancel'), onClick: () => showSearch(false) });
  function showSearch(open: boolean, focus = true) {
    searchBar.hidden = !open;
    searchButton.setAttribute('aria-expanded', String(open));
    if (!focus) return;
    if (open) search.focus();
    else {
      if (state.search) { search.value = ''; searchChanged(); }
      searchButton.focus({ preventScroll: true });
    }
  }
  showSearch(!!state.search, false);
  const deck = workspace.createDiv('sws-project-card-grid sws-ov-deck');
  const announce = workspace.createSpan({ cls: 'sws-ov-announce', attr: { role: 'status', 'aria-live': 'polite' } });
  const scope = new AbortController();
  const collator = new Intl.Collator(uiLanguage(), { numeric: true });
  let rows = overviewRows(data.projects);
  const cache = new Map<OverviewRow, HTMLElement>();
  let picker: SharedDatePickerHandle | undefined;
  const openDate = (anchor: HTMLButtonElement, row: OverviewRow, save: DeadlineWriter) => {
    picker?.dispose();
    const { dueDate, startDate } = row.project;
    const currentDate = dueDate ? formatDate(dueDate) : null;
    picker = openSharedDatePicker({ anchor, currentDate, minDate: startDate ? formatDate(startDate) : undefined,
      surface: 'flat', dateInputLabel: t('projects.dueDate'), clearLabel: dueDate ? undefined : false,
      onClose: () => { picker = undefined; },
      onConfirm: next => {
        if (currentDate === next) return;
        anchor.disabled = true;
        const operation = save(next);
        options.trackProjectWrite?.(operation);
        void operation.catch(() => new Notice(t('projects.deadlineError'))).finally(() => { anchor.disabled = false; });
      } });
  };

  overviewPopup(filter, workspace, menu => {
    for (const [key, label] of Object.entries(filters)) {
      const option = overviewOption(menu, label, () => {
        state.filter = key;
        state.dueOnly = false;
        folded.clear();
        paint();
      }, undefined, key === state.filter && !state.dueOnly);
      option.dataset.filter = key;
      option.createSpan({ cls: 'sws-ov-count', text: String(rows.filter(r => matchesFilter(r.project, key, r.days)).length) });
      if (key === 'active') {
        const urgent = overviewOption(menu, t('projects.urgent'), () => {
          state.filter = 'active';
          state.dueOnly = true;
          folded.clear();
          paint();
        }, 'clock', !!state.dueOnly);
        urgent.dataset.filter = 'urgent';
        urgent.title = t('projects.onlySoon');
        urgent.createSpan({ cls: 'sws-ov-count', text: String(rows.filter(r => r.soon).length) });
      }
    }
  }, { start: true });
  const directions = { name: [t('projects.ascending'), t('projects.descending')],
    due: [t('projects.nearest'), t('projects.farthest')], progress: [t('projects.highFirst'), t('projects.lowFirst')] };
  function sortOptions(menu: HTMLElement) {
    for (const key of ['due', 'progress', 'name'] as const) {
      overviewOption(menu, sortNames[key], () => { state.sort = key; state.reverse = false; paint(); },
        { due: 'calendar', progress: 'chart-column', name: 'a-large-small' }[key], key === state.sort).dataset.sort = key;
    }
    menu.createDiv('sws-ov-rule');
    directions[state.sort as SortKey].forEach((label, i) =>
      overviewOption(menu, label, () => { state.reverse = !!i; paint(); }, undefined, !!state.reverse === !!i));
  }
  function resize(width: number) {
    if (settings.projectOverviewLayout !== 'cards') return;
    const available = projectAutoColumns(width);
    const count = settings.projectGridAutoColumns ? available : Math.min(available, settings.projectGridDensity);
    if (deck.dataset.effectiveColumns === String(count)) return;
    deck.dataset.effectiveColumns = String(count);
    deck.style.setProperty('--sws-project-columns', String(count));
  }
  const observer = new win.ResizeObserver(entries => {
    if (!workspace.isConnected) { observer.disconnect(); return; }
    resize(entries[0].contentRect.width);
  });
  observer.observe(deck);
  function update(next: OverviewPreferences) {
    const changed = settings.projectOverviewLayout !== next.projectOverviewLayout ||
      (next.projectOverviewLayout === 'focus' && JSON.stringify(settings.projectPriority) !== JSON.stringify(next.projectPriority));
    settings.projectOverviewLayout = next.projectOverviewLayout;
    settings.projectPriority = next.projectPriority;
    settings.projectTone = next.projectTone;
    if (!options.bindOverview) applyProjectTone(workspace, settings.projectTone);
    settings.projectGridAutoColumns = next.projectGridAutoColumns;
    settings.projectGridDensity = next.projectGridDensity;
    if (changed) { cache.clear(); paint(); }
    resize(deck.clientWidth);
  }
  options.bindOverview?.(update);
  async function savePreferences(patch: Partial<OverviewPreferences>) {
    try {
      if (options.saveOverview) await options.saveOverview(patch);
      else if (!options.readOnly) {
        const previous = Object.fromEntries(Object.keys(patch).map(key => [key, settings[key as keyof OverviewPreferences]]));
        Object.assign(plugin.settings, patch);
        try { await plugin.saveSettings(); }
        catch (error) { Object.assign(plugin.settings, previous); throw error; }
        update(plugin.settings);
      }
      else return false;
      return true;
    } catch { new Notice(t('projects.viewSavedError')); return false; }
  }
  function choosePriority() {
    openProjectPriorityPicker(workspace, view, settings.projectPriority, data.projects,
      projectPriority => savePreferences({ projectPriority }));
  }
  const layouts = {
    focus: [t('projects.focusLayout'), 'panel-top'], cards: [t('projects.cardLayout'), 'layout-grid'], list: [t('projects.listLayout'), 'list'],
  };
  function columnOptions(menu: HTMLElement) {
    const choices = menu.createDiv('sws-ov-choices');
    const capacity = projectAutoColumns(deck.clientWidth);
    for (const count of [0, 2, 3, 4, 5, 6] as const) {
      const selected = (settings.projectGridAutoColumns ? 0 : settings.projectGridDensity) === count;
      const option = overviewOption(choices, count ? String(count) : t('projects.auto'), () => {
        if (!selected) void savePreferences(count ? { projectGridAutoColumns: false, projectGridDensity: count } : { projectGridAutoColumns: true });
      }, undefined, selected);
      option.dataset.columns = String(count);
      if (count > capacity) option.title = t('projects.wider');
    }
  }
  function settingsMenu(menu: HTMLElement) {
    const submenu = (name: 'columns' | 'sort', text: string, value: string, render: (container: HTMLElement) => void) => {
      const button = createButton(menu, { text, onClick: () => {
        menu.replaceChildren();
        const back = createButton(menu, { text: t('projects.settings'), onClick: () => {
          menu.replaceChildren();
          settingsMenu(menu);
          menu.querySelector<HTMLButtonElement>('[data-sub="' + name + '"]')?.focus();
        } });
        back.dataset.ovBack = '';
        const arrow = back.createSpan();
        setIcon(arrow, 'chevron-left');
        back.prepend(arrow);
        menu.createDiv({ cls: 'sws-ov-caption', text });
        render(menu);
        menu.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
      } });
      button.dataset.sub = name;
      const symbol = button.createSpan();
      setIcon(symbol, name === 'columns' ? 'columns-3' : 'arrow-down-wide-narrow');
      button.prepend(symbol);
      button.createSpan({ cls: 'sws-ov-subvalue', text: value });
      setIcon(button.createSpan(), 'chevron-right');
    };
    menu.createDiv({ cls: 'sws-ov-caption', text: t('settings.projectOverviewLayout') });
    const layout = settings.projectOverviewLayout;
    for (const key of PROJECT_OVERVIEW_LAYOUTS) {
      const [label, icon] = layouts[key];
      overviewOption(menu, label, () => {
        if (key !== layout) void savePreferences({ projectOverviewLayout: key });
      }, icon, key === layout).dataset.layout = key;
    }
    if (layout !== 'list') {
      menu.createDiv('sws-ov-rule');
      if (layout === 'focus' && (options.saveOverview || !options.readOnly)) {
        const priority = overviewOption(menu, t('projects.priority'), choosePriority, 'pin');
        priority.dataset.sub = 'priority';
        priority.createSpan({ cls: 'sws-ov-subvalue', text: projectPriorityLabel(settings.projectPriority) });
        setIcon(priority.createSpan(), 'chevron-right');
      }
      if (layout === 'cards') submenu('columns', t('projects.perRow'),
        settings.projectGridAutoColumns ? t('projects.auto') : String(settings.projectGridDensity), columnOptions);
      submenu('sort', t(layout === 'focus' ? 'projects.groupOrder' : 'projects.sort'),
        sortNames[state.sort as SortKey] + ((state.sort === 'progress') !== !!state.reverse ? ' ↓' : ' ↑'), sortOptions);
    }
    menu.createDiv('sws-ov-rule');
    if (options.saveOverview || !options.readOnly) {
      const colors = overviewOption(menu, t('projects.pageColors'), () =>
        openProjectTone(workspace, view, settings.projectTone, projectTone => savePreferences({ projectTone })), 'palette');
      colors.dataset.sub = 'tone';
      colors.createSpan({ cls: 'sws-ov-subvalue', text: projectToneLabel(settings.projectTone) });
      setIcon(colors.createSpan(), 'chevron-right');
    }
    const toggle = (key: 'compact' | 'absoluteDates' | 'showIds', label: string, icon: string) => {
      overviewOption(menu, label, () => {
        state[key] = !state[key];
        options.saveDisplay?.();
        if (key === 'absoluteDates') cache.clear();
        paint();
      }, icon, key === 'absoluteDates' ? !state[key] : !!state[key]).dataset.display = key;
    };
    toggle('compact', t('projects.compact'), 'list');
    toggle('absoluteDates', t('projects.relativeDates'), 'clock');
    toggle('showIds', t('projects.showIds'), 'a-large-small');
  }
  overviewPopup(view, workspace, settingsMenu);

  function listHeader() {
    const head = deck.createDiv('sws-ov-columns');
    for (const key of sortKeys) {
      const selected = state.sort === key;
      const desc = (key === 'progress') !== !!state.reverse;
      const button = createButton(head, { text: columnNames[key], pressed: selected, onClick: () => {
        state.reverse = selected && !state.reverse;
        state.sort = key;
        paint();
        deck.querySelector<HTMLButtonElement>('[data-column="' + key + '"]')?.focus({ preventScroll: true });
      } });
      button.dataset.column = key;
      if (selected) button.setAttribute('aria-label', sortNames[key] + ' · ' + t(desc ? 'projects.descending' : 'projects.ascending'));
      setIcon(button.createSpan(), selected && desc ? 'arrow-down' : 'arrow-up');
    }
  }
  function append(parent: HTMLElement, row: OverviewRow, kind: Variant) {
    let card = cache.get(row);
    if (kind === 'featured' || !card?.hasClass('is-' + kind)) {
      card = renderProjectCard(plugin, workspace, row, kind, options, openDate, !!state.absoluteDates);
      cache.set(row, card);
    }
    card.hidden = false;
    parent.append(card);
  }
  function group(key: 'next' | 'past' | 'later', title: string, items: OverviewRow[]) {
    if (!items.length) return;
    const block = deck.createEl('section', { cls: 'sws-ov-group' });
    block.dataset.section = key;
    const heading = block.createEl('h2');
    const toggle = createButton(heading, { text: '', onClick: () => {
      if (folded.has(key)) folded.delete(key); else folded.add(key);
      apply();
    } });
    toggle.dataset.group = key;
    setIcon(toggle.createSpan(), 'chevron-down');
    toggle.createSpan({ text: title });
    toggle.createSpan({ cls: 'sws-ov-count', text: String(items.length) });
    const stack = block.createDiv('sws-ov-stack');
    function apply() {
      stack.hidden = folded.has(key);
      toggle.setAttribute('aria-expanded', String(!stack.hidden));
      if (!stack.hidden && !stack.childElementCount) items.forEach(row => append(stack, row, key === 'later' ? 'shelf' : 'follow'));
    }
    apply();
  }
  // Text searches keep the same ordering. Reuse the connected headings and
  // matching cards instead of invalidating every project and its SVG on each key.
  let searchable = false;
  function refine(visible: OverviewRow[]) {
    const reselect = deck.querySelector<HTMLElement>('.sws-ov-reselect');
    if (reselect) reselect.hidden = !!state.search;
    const selected = new Set(visible);
    for (const [row, el] of cache) {
      const hidden = !selected.has(row);
      if (el.hidden !== hidden) el.hidden = hidden;
    }
    for (const group of Array.from(deck.querySelectorAll<HTMLElement>('.sws-ov-group, .sws-ov-priority'))) {
      const matches = group.querySelectorAll('article:not([hidden])').length;
      if (group.hidden !== !matches) group.hidden = !matches;
      if (group.hasClass('sws-ov-priority')) group.dataset.count = String(matches);
      const count = group.querySelector('.sws-ov-count');
      if (count && count.textContent !== String(matches)) count.setText(String(matches));
      const toggle = group.querySelector('button[data-group]');
      if (toggle?.getAttribute('aria-expanded') === 'false') {
        toggle.setAttribute('aria-expanded', 'true');
        group.querySelector<HTMLElement>('.sws-ov-stack')!.hidden = false;
      }
    }
  }
  function paint(searchOnly = false) {
    picker?.dispose();
    workspace.querySelector<HTMLElement>(':popover-open')?.hidePopover();
    const layout = settings.projectOverviewLayout;
    const { visible, count, soon } = selectOverview(rows, state, collator);
    hits.setText(state.search ? t('projects.hits', { count: visible.length }) : '');
    clear.hidden = !state.search;
    announce.setText(t('projects.shown', { count: visible.length }));
    if (searchOnly && searchable && visible.length) {
      refine(visible);
      return;
    }
    // A search can promote a third near-term project from Up next into a lead slot.
    searchable = !state.search && !!visible.length && !folded.size &&
      (layout !== 'focus' || settings.projectPriority.mode === 'custom' ||
        visible.filter(r => r.soon && r.days !== null && r.days >= 0).length <= 2);
    const selection = state.dueOnly ? t('projects.urgent') : filters[state.filter as keyof typeof filters] ?? filters.active;
    filterLabel.setText(selection);
    total.setText(String(state.dueOnly ? soon : count));
    filter.setAttribute('aria-label', selection + ' ' + total.textContent);
    filter.title = t('projects.status') + ' · ' + selection;
    filter.classList.toggle('is-filtered', !!state.dueOnly || state.filter !== 'active');
    view.title = t('projects.settings') + ' · ' + layouts[layout][0];
    deck.classList.toggle('is-compact', !!state.compact);
    deck.classList.toggle('show-ids', !!state.showIds);
    deck.dataset.layout = layout;
    deck.replaceChildren();
    if (!visible.length) {
      const empty = deck.createDiv({ text: t(state.dueOnly && !state.search ? 'projects.noneSoon' : 'projects.empty'), cls: 'sws-project-first' });
      createButton(empty, { text: t('projects.clearFilters'), onClick: () => {
        state.filter = 'all'; state.dueOnly = false; search.value = ''; searchChanged();
      } });
    } else if (layout === 'focus') {
      const { featured, next, past, later } = overviewGroups(visible, settings.projectPriority);
      const custom = settings.projectPriority.mode === 'custom';
      if (featured.length) {
        const top = deck.createEl('section', { cls: 'sws-ov-priority', attr: { 'aria-label': t(custom ? 'projects.priority' : 'projects.soon') } });
        top.dataset.count = String(featured.length);
        featured.forEach(row => append(top, row, 'featured'));
        if (custom && (options.saveOverview || !options.readOnly)) {
          bindPriorityDrag(top, settings.projectPriority.ids, featured.map(row => row.project.stableId), ids => {
            void savePreferences({ projectPriority: { mode: 'custom', ids } });
          });
        }
      } else if (custom && !state.search && !state.dueOnly && state.filter === 'active' && (options.saveOverview || !options.readOnly)) {
        createButton(deck, { text: t('projects.priorityChoose'), className: 'sws-ov-reselect', onClick: choosePriority });
      }
      group('next', t(state.filter === 'active' ? 'projects.next' : 'projects.dated'), next);
      group('past', t('projects.past'), past);
      group('later', t('projects.undated'), later);
    } else {
      if (layout === 'list') listHeader();
      visible.forEach(row => append(deck, row, layout === 'cards' ? 'tile' : 'record'));
    }
  }

  search.addEventListener('input', searchChanged);
  search.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      showSearch(false);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      deck.querySelector<HTMLButtonElement>('article:not([hidden], [hidden] *) button.sws-project-card-title')?.click();
    }
  });
  doc.addEventListener('keydown', event => {
    if (event.key !== '/' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented ||
        !workspace.offsetWidth || doc.querySelector('.modal, :popover-open, .menu') ||
        (event.target as Element)?.closest('input,textarea,select,[contenteditable],.workspace-leaf:not(.mod-active)')) return;
    if (!workspace.closest('.workspace-leaf.mod-active') && !workspace.contains(doc.activeElement)) return;
    event.preventDefault();
    showSearch(true);
    search.select();
  }, { signal: scope.signal });
  let day = todayDateOnly();
  let timer: number;
  function checkDay() {
    win.clearTimeout(timer);
    const now = new Date();
    if (todayDateOnly(now) !== day) {
      day = todayDateOnly(now);
      rows = overviewRows(data.projects, now);
      cache.clear();
      paint();
    }
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = win.setTimeout(checkDay, day === todayDateOnly(now) ? next.getTime() - now.getTime() + 50 : 1000);
  }
  win.addEventListener('focus', checkDay, { signal: scope.signal });
  doc.addEventListener('visibilitychange', checkDay, { signal: scope.signal });
  paint();
  resize(deck.clientWidth);
  checkDay();
  return () => {
    controls.remove();
    scope.abort();
    observer.disconnect();
    win.clearTimeout(timer);
    picker?.dispose();
    workspace.querySelector<HTMLElement>(':popover-open')?.hidePopover();
    cache.clear();
  };
}

type Variant = 'featured' | 'follow' | 'shelf' | 'tile' | 'record';
type DeadlineWriter = (next: string | null) => Promise<void>;

function countdown(days: number): string {
  if (days === 0) return t('projects.todayDeadline');
  if (days === 1) return t('projects.tomorrowDeadline');
  if (days === -1) return t('projects.lateOne');
  return t(days < 0 ? 'projects.late' : 'projects.left', { days: Math.abs(days) });
}

function stateLabel(project: ProjectItem) {
  if (project.retention === 'archived') return t('projects.archived');
  if (project.retention === 'deleted') return t('projects.deleted');
  if (project.completed) return project.completedAt ? t('projects.closedDate', { date: project.completedAt }) : t('projects.closed');
  if (project.abolished) return t('projects.abolished');
  if (project.lifecycleState === 'pending') return t('projects.pendingCompletion');
  if (project.status === '维持中') return t('projects.maintaining');
  const source = project.sourceStatus ?? project.status;
  if (source === '暂停') return t('projects.pausedState');
  if (source === '未开始') return t('projects.newState');
  return running(project) ? '' : t('projects.unknownState');
}

function renderProjectCard(plugin: SmartHomepagePlugin, workspace: HTMLElement, row: OverviewRow, kind: Variant,
  options: ProjectWorkspaceRenderOptions, openDate: (anchor: HTMLButtonElement, row: OverviewRow, save: DeadlineWriter) => void, absoluteDates: boolean) {
  const { project, days, soon } = row;
  const card = createDetachedEl(workspace.ownerDocument, 'article');
  card.className = 'sws-project-card sws-ov-item is-' + kind + ' is-' + project.lifecycleState;
  card.dataset.projectPath = project.file.path;
  const top = card.createDiv('sws-ov-name');
  const editCover = options.onEditCover ?? (!options.readOnly ? (p: ProjectItem) => { void plugin.openProjectCoverEditor(p); } : undefined);
  const coverClass = 'sws-project-cover is-' + (project.cover.tone ?? 'theme');
  const cover = editCover ? createButton(top, { className: coverClass, text: '', label: t('projects.changeCover', { name: project.name }),
    onClick: () => editCover(project) }) : top.createDiv(coverClass);
  if (project.cover.kind === 'image' && project.cover.path) {
    renderProjectImage(cover, plugin.app.vault, project.cover.path);
  } else setIcon(cover, project.cover.icon || 'folder-kanban');

  const heading = top.createDiv('sws-ov-heading');
  const displayName = getWorkspaceDisplayName(project.name);
  const openProject = () => {
    if (options.onOpenProject) options.onOpenProject(project);
    else void plugin.openDossier('项目', project.file, [project.name], '总览');
  };
  const detail = createButton(heading, { text: '', label: t('projects.open', { name: displayName }),
    className: 'sws-project-card-title', onClick: openProject });
  displayCardTitle(detail, displayName);
  detail.title = displayName;
  const status = stateLabel(project);
  if (status) heading.createSpan({ cls: 'sws-ov-state', text: status, attr: { title: status } });
  card.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element)?.closest('button,a,input,select,textarea,summary,[contenteditable],[role=link],[role=button],[tabindex],.sws-project-cover')) return;
    const selection = card.ownerDocument.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(card, true)) return;
    openProject();
  });
  const write = options.deadlineWriter?.(project);
  const dateHost = kind === 'featured' ? top : card;
  const when = write ? dateHost.createEl('button', { cls: 'sws-ov-when', attr: { type: 'button' } }) : dateHost.createSpan('sws-ov-when');
  if (write && when.instanceOf(HTMLButtonElement)) when.addEventListener('click', () => openDate(when, row, write));
  const dated = project.dueDate;
  const relative = days !== null && running(project) ? countdown(days) : '';
  const tooltip = dated ? [t('projects.dueOn', { date: formatDate(dated) }), relative].filter(Boolean).join(' · ')
    : t(write ? 'projects.addDate' : 'projects.undated');
  when.title = tooltip;
  when.setAttribute('aria-label', displayName + ' · ' + tooltip);
  const late = soon && days !== null && days < 0;
  when.classList.toggle('is-late', late);
  if (dated && days !== null) {
    if (soon && !absoluteDates && (kind !== 'follow' || late)) {
      const text = kind === 'follow' ? days === -1 ? t('projects.oneDay') : t('projects.days', { days: -days }) : relative;
      when.createSpan({ cls: 'sws-ov-left', text });
    } else {
      when.createSpan({ cls: 'sws-ov-day', text: uiDate(dated, { month: 'short', day: 'numeric' }) });
    }
  } else {
    top.addClass('is-undated');
    when.addClass('no-date');
    if (write) setIcon(when.createSpan(), 'calendar-plus');
  }

  const progress = project.overallProgress;
  const coverage = options.progressCoverage?.(project) ?? null;
  const label = options.progressLabel?.(project) ?? (progress === null ? t('projects.noProgress') : Math.round(progress) + '%');
  const note = options.progressNote?.(project);
  const delta = projectProgressDeltaPresentation(project.progressDeltaFromYesterday);
  const summary = [t(coverage !== null && coverage < 100 ? 'projects.evaluatedProgress' : 'projects.overallProgress'), label,
    coverage !== null ? t('projects.coverage', { coverage }) : '', note, delta?.title].filter(Boolean).join(' · ');
  card.classList.toggle('is-unset', progress === null);
  if (progress !== null) {
    const value = Math.max(0, Math.min(100, Math.round(progress)));
    const meter = card.createDiv({ cls: 'sws-ov-meter', attr: { title: summary, 'aria-label': summary,
      role: 'progressbar', 'aria-valuenow': String(value) } });
    if (kind === 'featured') cover.append(progressRing(card.ownerDocument, value, true));
    if (kind === 'record') meter.append(progressRing(card.ownerDocument, value, false));
    if (kind === 'tile') {
      const track = meter.createSpan('sws-ov-track');
      track.classList.toggle('is-full', value === 100);
      track.createSpan().style.setProperty('--ov-progress', value + '%');
    }
    const percent = meter.createSpan('sws-ov-percent');
    if (kind === 'featured' && label.endsWith('%')) {
      percent.setText(label.slice(0, -1));
      percent.createEl('small', { text: '%' });
    } else percent.setText(label);
  }
  const more = createIconButton(card, { className: 'sws-ov-more', icon: 'ellipsis', label: displayName + ' · ' + t('projects.moreActions') });
  overviewPopup(more, workspace, panel => {
    panel.createDiv({ text: displayName, cls: 'sws-ov-fullname' });
    panel.createDiv({ text: summary, cls: 'sws-ov-summary' });
    options.continuation?.(panel.createDiv('sws-project-continuation'), project);
    panel.createDiv('sws-ov-rule');
    overviewOption(panel, t('projects.details'), openProject, 'folder-open');
    if (editCover) overviewOption(panel, t('projects.editCover'), () => editCover(project), 'image');
    if (write) overviewOption(panel, t('projects.dueDate'), () => when.click(), 'calendar');
    if (!options.readOnly && project.lifecycleState === 'pending')
      overviewOption(panel, t('projects.confirmClose'), () => plugin.confirmProjectCompletion(project), 'check');
    for (const item of options.statisticLinks?.(project) ?? []) {
      overviewOption(panel, item.name + ' · ' + item.text, () => options.onOpenMetric?.(project, item.id), 'chart-column')
        .setAttribute('aria-label', t('projects.openMetricData', { name: item.name }));
    }
    if (!options.continuation) {
      const featured = project.featuredMetricIds.map(id => project.metricEvaluations.find(e => e.metric.id === id))
        .filter((e): e is NumericMetricEvaluation => !!e);
      featured.forEach(e => renderFeaturedMetric(plugin, panel, project, e, options));
      if (!options.readOnly && !featured.length)
        overviewOption(panel, t('projects.addMetric'), () => { void plugin.openDossier('项目', project.file, [project.name], '数据'); }, 'plus');
      const recent = projectRecentActivityLabel(project);
      if (project.description) panel.createDiv({ text: project.description });
      if (recent) panel.createDiv({ text: t('projects.recent', { recent }) });
    }
  }, { detail: true });
  return card;
}

function renderFeaturedMetric(plugin: SmartHomepagePlugin, parent: HTMLElement, project: ProjectItem, evaluation: NumericMetricEvaluation, options: ProjectWorkspaceRenderOptions): void {
  const metric = parent.createDiv("sws-project-featured-metric");
  metric.setAttr("role", "link");
  metric.setAttr("tabindex", "0");
  metric.setAttr("aria-label", t("projects.openMetric", { name: evaluation.metric.name }));
  const openMetric = () => {
    if (options.onOpenMetric) options.onOpenMetric(project, evaluation.metric.id);
    else void plugin.openDossierMetricData(project.file, evaluation.metric.id, [project.name]);
  };
  metric.addEventListener("click", openMetric);
  metric.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openMetric();
  });
  const label = metric.createDiv("sws-project-featured-label");
  label.createSpan({ text: evaluation.metric.name });
  if (!options.readOnly && evaluation.metric.focusAutoTrack) {
    const start = createIconButton(label, {
      icon: "play", label: t("projects.focusMetric"),
      className: "sws-project-featured-focus-start"
    });
    start.addEventListener("click", (event) => {
      event.stopPropagation();
      plugin.openFocusLauncher({
        kind: "project", projectId: project.stableId,
        metricId: evaluation.metric.id, projectNameSnapshot: project.name
      }, evaluation.metric.name);
    });
    start.addEventListener("keydown", (event) => event.stopPropagation());
  }
  if (isCumulativeMetric(evaluation)) {
    renderCumulativeFeaturedMetric(metric, evaluation);
    return;
  }
  const reading = metric.createDiv("sws-project-featured-reading");
  const latest = latestRawMetricRecord(evaluation.records, evaluation.metric.id, todayDateOnly());
  const cumulative = evaluation.metric.dataKind === "record"
    && evaluation.metric.aggregate === "sum"
    && evaluation.metric.window.kind === "all-history"
    && evaluation.metric.baseline !== null;
  reading.createEl("strong", {
    text: cumulative
      ? formatMetricValue(evaluation.value ?? evaluation.metric.baseline!, evaluation.metric.unit)
      : latest === null ? t("projects.noRecords") : formatMetricValue(latest.value, evaluation.metric.unit)
  });
  reading.createSpan({ text: evaluation.metric.target === null ? t("projects.noTarget") : formatMetricTarget(evaluation.metric), cls: "smart-homepage-muted" });
  if (evaluation.metric.needsBaselineConfirmation) reading.createSpan({ text: t("projects.confirmBaseline"), cls: "is-provisional" });
  renderFiveDayTrend(metric, evaluation);
}

function isCumulativeMetric(evaluation: NumericMetricEvaluation): boolean {
  const { metric } = evaluation;
  return metric.dataKind === "record" && metric.aggregate === "sum" && metric.window.kind === "all-history"
    && metric.baseline !== null && metric.target !== null;
}

function renderCumulativeFeaturedMetric(parent: HTMLElement, evaluation: NumericMetricEvaluation): void {
  const { metric } = evaluation;
  const current = evaluation.value ?? metric.baseline!;
  const target = metric.target!;
  const unit = metric.unit.trim() ? ` ${metric.unit.trim()}` : "";
  const reading = parent.createDiv("sws-project-featured-reading sws-project-cumulative-reading");
  reading.createEl("strong", { text: `${formatMetricNumber(current)} / ${formatMetricNumber(target)}${unit}` });
  reading.createSpan({ text: `${Math.round(evaluation.contribution ?? 0)}%`, cls: "smart-homepage-muted" });
  const progress = parent.createDiv("sws-project-cumulative-progress");
  const track = progress.createDiv("sws-project-cumulative-progress-track");
  track.createDiv("sws-project-cumulative-progress-fill").style.width = `${Math.max(0, Math.min(100, evaluation.contribution ?? 0))}%`;
  track.setAttr("aria-label", t("projects.metricProgress", { percent: Math.round(evaluation.contribution ?? 0) }));
  renderCumulativeDeltaTrend(parent, evaluation);
}

export function rawDeltaMetricSeries(records: NumericMetricRecord[], metricId: string, today = todayDateOnly()): Array<{ date: string; value: number | null }> {
  return Array.from({ length: 5 }, (_, index) => addDateOnlyDays(today, index - 4)!).filter((date): date is string => Boolean(date)).map((date) => {
    const matching = records.filter((record) => record.metricId === metricId && record.date === date);
    return { date, value: matching.length ? matching.reduce((sum, record) => sum + record.value, 0) : null };
  });
}

function renderCumulativeDeltaTrend(parent: HTMLElement, evaluation: NumericMetricEvaluation): void {
  const trend = parent.createDiv("sws-project-cumulative-trend");
  trend.createSpan({ text: t("projects.fiveDayDelta"), cls: "smart-homepage-muted" });
  const bars = trend.createDiv("sws-project-cumulative-trend-bars");
  const points = rawDeltaMetricSeries(evaluation.records, evaluation.metric.id);
  const values = points.map((point) => point.value).filter((value): value is number => value !== null);
  const max = Math.max(1, ...values.map((value) => Math.abs(value)));
  points.forEach((point) => {
    const slot = bars.createSpan({ cls: `sws-project-cumulative-trend-slot${point.value === null ? " is-missing" : ""}` });
    slot.setAttr("title", `${point.date} · ${point.value === null ? t("projects.noDelta") : formatMetricValue(point.value, evaluation.metric.unit)}`);
    if (point.value !== null) slot.style.setProperty("--sws-cumulative-delta-scale", String(Math.max(0.16, Math.abs(point.value) / max)));
  });
}

export function latestRawMetricRecord(records: NumericMetricRecord[], metricId: string, today = todayDateOnly()): NumericMetricRecord | null {
  return records.filter((record) => record.metricId === metricId && record.date <= today)
    .sort((left, right) => right.date.localeCompare(left.date) || (right.line ?? 0) - (left.line ?? 0))[0] ?? null;
}

export function rawFiveDayMetricSeries(records: NumericMetricRecord[], metricId: string, today = todayDateOnly()): Array<{ date: string; value: number | null }> {
  return Array.from({ length: 5 }, (_, index) => addDateOnlyDays(today, index - 4)!).filter(Boolean).map((date) => ({
    date,
    value: records.filter((record) => record.metricId === metricId && record.date === date).at(-1)?.value ?? null
  }));
}

function renderFiveDayTrend(parent: HTMLElement, evaluation: NumericMetricEvaluation): void {
  const today = todayDateOnly();
  const points = rawFiveDayMetricSeries(evaluation.records, evaluation.metric.id, today);
  const values = points.map((point) => point.value).filter((value): value is number => value !== null);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 0;
  const trend = parent.createDiv("sws-project-five-day-trend");
  points.forEach((point, index) => {
    const slot = trend.createDiv(`sws-project-trend-slot${index === 4 ? " is-today" : ""}${point.value === null ? " is-missing" : ""}`);
    slot.setAttr("title", `${point.date} · ${point.value === null ? t("projects.noRecord") : formatMetricValue(point.value, evaluation.metric.unit)}`);
    const normalized = point.value === null ? 0 : max === min ? 56 : 18 + (point.value - min) / (max - min) * 70;
    slot.createDiv("sws-project-trend-mark").style.height = `${normalized}%`;
    if (index === 4) slot.createSpan({ text: t("projects.today") });
  });
}

export function projectProgressDeltaPresentation(delta: number | null | undefined): { text: string; className: "is-up" | "is-down"; title: string } | null {
  if (delta === null || delta === undefined || !Number.isFinite(delta) || Math.abs(delta) < 0.05) return null;
  const rounded = Math.round(Math.abs(delta) * 10) / 10;
  if (rounded === 0) return null;
  const magnitude = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const up = delta > 0;
  return {
    text: `${up ? "+" : "−"}${magnitude}%`,
    className: up ? "is-up" : "is-down",
    title: `较昨日${up ? t("projects.growth") : t("projects.decline")} ${magnitude} 个百分点`
  };
}
