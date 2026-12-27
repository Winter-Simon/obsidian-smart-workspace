import { Menu, setIcon } from 'obsidian';
import { WORKSPACE_PAGES, orderedWorkspacePages, workspacePageLabel, type WorkspaceDestination } from './primary-ribbon-navigation';
import { t } from '../i18n/messages';

const pages = WORKSPACE_PAGES.map(page => ({
  ...page,
  icon: page.id === 'dispatch' ? 'sun' : page.icon,
}));

export function mountHeaderPagePicker(header: HTMLElement, initial: WorkspaceDestination,
  navigate: (page: WorkspaceDestination) => void, readOrder: () => readonly string[] = () => []) {
  header.classList.add('sws-has-page-picker');
  const group = header.createDiv('sws-header-page-group');
  const context = header.querySelector<HTMLElement>('.sws-page-context')!;
  const doc = header.ownerDocument;
  const trigger = group.createEl('button', { cls: 'sws-header-page-picker',
    attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' } });
  const pill = trigger.createSpan({ cls: 'sws-picker-pill' });
  const glyph = pill.createSpan({ cls: 'sws-picker-glyph', attr: { 'aria-hidden': 'true' } });
  const name = pill.createSpan({ cls: 'sws-picker-name' });
  setIcon(pill.createSpan({ cls: 'sws-picker-chevron', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
  const more = group.createEl('button', {cls: 'sws-header-tools-toggle', attr: {
    type: 'button', 'aria-label': t('navigation.showTools'), 'aria-expanded': 'false',
  }});
  setIcon(more, 'sliders-horizontal');
  const tools = group.createDiv('sws-header-tool-slot');
  tools.append(context);
  const actions = header.querySelector<HTMLElement>('.sws-header-actions')!;
  const commands = actions.createEl('button', {
    cls: 'sws-header-command sws-calendar-more-actions',
    attr: { type: 'button', title: t('navigation.moreActions'), 'aria-label': t('navigation.moreActions'),
      'aria-haspopup': 'menu', 'aria-expanded': 'false' },
  });
  setIcon(commands, 'ellipsis');
  let commandMenu: Menu | undefined;
  commands.onclick = () => {
    if (commandMenu) { commandMenu.hide(); return; }
    closeTools();
    const popup = commandMenu = new Menu();
    for (const action of Array.from(actions.querySelectorAll<HTMLButtonElement>('button:not(.sws-calendar-more-actions)'))) {
      const label = action.getAttribute('aria-label') || action.title || action.textContent;
      if (!label || action.hidden) continue;
      popup.addItem(item => item.setTitle(label).setDisabled(action.disabled).onClick(() => action.click()));
    }
    popup.onHide(() => { commandMenu = undefined; commands.setAttribute('aria-expanded', 'false'); });
    const rect = commands.getBoundingClientRect();
    commands.setAttribute('aria-expanded', 'true');
    popup.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, doc);
  };
  const brand = header.querySelector<HTMLElement>('.smart-homepage-identity')!;
  const wordmark = brand.querySelector<HTMLElement>('.sws-app-wordmark');
  const brandTitle = brand.querySelector<HTMLElement>('.sws-app-header-title');
  let pickerShift = 0;
  function setLength(element: HTMLElement, property: string, length: number) {
    const value = length + 'px';
    if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
  }
  function closeTools() {
    tools.classList.remove('is-open');
    tools.style.removeProperty('left');
    tools.style.removeProperty('max-width');
    more.setAttribute('aria-expanded', 'false');
    tools.inert = group.classList.contains('is-tools-folded');
  }
  function positionTools() {
    const pane = header.getBoundingClientRect();
    const left = Math.max(0, pane.left) + 6;
    const right = Math.min(doc.documentElement.clientWidth, pane.right) - 6;
    const scale = header.offsetWidth ? pane.width / header.offsetWidth : 1;
    tools.style.maxWidth = Math.max(0, (right - left) / scale) + 'px';
    const anchor = more.getBoundingClientRect().left;
    const panelLeft = Math.max(left, Math.min(anchor, right - tools.getBoundingClientRect().width));
    tools.style.left = (panelLeft - group.getBoundingClientRect().left) / scale + 'px';
  }
  function fitTools() {
    const wasOpen = tools.classList.contains('is-open');
    // Measure the original single-row toolbar even while its popover is open.
    if (wasOpen) tools.classList.remove('is-open');
    const leading = context.querySelector<HTMLElement>(
      '.sws-project-v3-unified-header > .sws-project-v3-identity, .sws-header-calendar-navigation, .sws-sr-switch:first-child, .sws-hb-nav, ' +
      '.is-today-summary > .sws-focus-header-total, .sws-page-context:not(.is-today-summary) > .sws-page-context-subtitle');
    const slot = group.getBoundingClientRect();
    const picker = pill.getBoundingClientRect();
    const scale = group.offsetWidth ? slot.width / group.offsetWidth : 1;
    if (!scale || !slot.width) {
      if (wasOpen) tools.classList.add('is-open');
      return;
    }
    const calendar = !!context.querySelector('.sws-header-calendar-navigation');
    const width = header.getBoundingClientRect().width / scale;
    // On a very narrow split the full command row would clip the wordmark.
    header.classList.toggle('sws-calendar-reduce-actions', width < (calendar ? 850 : 395));
    header.classList.toggle('sws-calendar-reduce-views', calendar && width < 620);
    const stacked = calendar && width < 500;
    header.classList.toggle('sws-calendar-stack-nav', stacked);
    const gap = 6 * scale;
    const edgeGap = 4 * scale;
    setLength(group, '--sws-tools-gap', (picker.width + 2 * gap) / scale);
    setLength(group, '--sws-toggle-offset', (picker.right + gap - slot.left) / scale);

    const brandStart = brand.getBoundingClientRect().left;
    const textEnd = Math.max(brandStart, wordmark?.getBoundingClientRect().right ?? brandStart,
      brandTitle?.getBoundingClientRect().right ?? brandStart);
    const actionsStart = actions.getBoundingClientRect().left;
    const today = context.classList.contains('is-today-summary');
    const habits = context.classList.contains('is-habits-context');
    const dates = context.querySelector<HTMLElement>('.sws-sr-controls');
    const stats = !!dates;
    const overview = context.querySelector<HTMLElement>('.sws-ov-toolbar');
    const centered = today || habits || stats || !!overview;
    if (overview) {
      const room = width - (picker.width + gap + 2 * edgeGap) / scale;
      setLength(overview, '--sws-ov-room', Math.max(0, room));
      overview.classList.toggle('is-narrow', room < 200);
      const label = overview.querySelector<HTMLElement>('.sws-ov-filter-label');
      overview.classList.remove('is-icon-only');
      if (label && label.scrollWidth > label.clientWidth + 1) overview.classList.add('is-icon-only');
    }
    if (stats) setLength(header, '--sws-stats-width', width);
    const center = picker.left - pickerShift * scale;
    const midpoint = center + picker.width / 2;
    // Keep both summary tracks the same width. Optional artwork can shrink
    // before the picker moves or a label collides with the command buttons.
    const available = (centered
      ? 2 * Math.min(midpoint - textEnd, actionsStart - midpoint)
      : actionsStart - textEnd) - 2 * edgeGap;
    const measure = () => {
      const rect = context.getBoundingClientRect();
      const lead = leading?.getBoundingClientRect();
      const before = lead?.width ? lead.right - rect.left + gap : -picker.width - gap;
      return { before, after: rect.width ? Math.max(picker.width, rect.width - before) : picker.width };
    };

    context.style.removeProperty('--sws-project-title-limit');
    context.classList.remove('is-compact-summary');
    let { before, after } = measure();
    const compact = today && Math.max(0, before) + after > available;
    if (compact) {
      context.classList.add('is-compact-summary');
      ({ before, after } = measure());
    }
    const projectTitle = context.querySelector<HTMLElement>('.sws-project-title-stack');
    if (projectTitle && before + after > available) {
      const titleWidth = projectTitle.getBoundingClientRect().width / scale;
      const limit = Math.max(80, Math.floor(titleWidth - (before + after - available) / scale));
      if (limit < titleWidth) {
        setLength(context, '--sws-project-title-limit', limit);
        ({ before, after } = measure());
      }
    }

    if (stacked) { before = 0; after = picker.width; }
    // Keep the navigation target centered. Use intrinsic control widths so
    // moving the tools down cannot change the breakpoint on the next resize.
    const flank = Math.max(leading?.getBoundingClientRect().width ?? 0, dates?.getBoundingClientRect().width ?? 0);
    const separate = (habits || stats) && (2 * (flank + gap + picker.width / 2) > available || (stats && width < 702));
    header.classList.toggle('sws-header-secondary-row', separate);
    // The project picker and filter move together. Keep the full first row for
    // the brand and global actions, independent of the selected filter's width.
    const projectRow = !!overview && (after > available || width <= 520);
    header.classList.toggle('sws-ov-header-wrap', projectRow);
    if (separate) { before = 0; after = picker.width; }
    const folded = !calendar && !habits && !stats && !overview && context.getBoundingClientRect().width > 0 && Math.max(0, before) + after > available;
    const rowBefore = folded ? 0 : Math.max(0, before);
    const rowAfter = folded ? picker.width + gap + 28 * scale : after;
    if (!centered) {
      brand.classList.remove('sws-compact-brand');
      brand.style.removeProperty('--sws-brand-width');
    }
    const min = centered ? center : brand.getBoundingClientRect().right + edgeGap + rowBefore;
    const max = actionsStart - edgeGap - rowAfter;
    const pickerLeft = overview ? center - (rowAfter - picker.width) / 2 :
      habits || stats ? center : Math.min(Math.max(center, min), max);
    pickerShift = (pickerLeft - center) / scale;
    setLength(group, '--sws-picker-shift', pickerShift);
    setLength(group, '--sws-tools-offset', (picker.left - before - slot.left) / scale);
    const brandEnd = (projectRow ? actionsStart : pickerLeft - rowBefore) - edgeGap;
    // Do not bring the illustration back as the summary folds. Its minimum
    // slot accounts for the 14px gap and a 30px image.
    if (centered) brand.classList.toggle('sws-compact-brand', compact || (projectRow && width < 520) || brandEnd - textEnd < 44 * scale);
    setLength(brand, '--sws-brand-width', Math.max(0, (brandEnd - brandStart) / scale));
    group.classList.toggle('is-tools-folded', folded);
    more.hidden = !folded;
    if (wasOpen && folded) {
      tools.classList.add('is-open');
      positionTools();
    } else {
      const restoreFocus = wasOpen && tools.contains(doc.activeElement);
      closeTools();
      if (restoreFocus) trigger.focus();
    }
  }
  const observer = new ResizeObserver(fitTools);
  for (const element of [header, context, actions, pill, brand]) observer.observe(element);
  if (wordmark) observer.observe(wordmark);
  if (brandTitle) observer.observe(brandTitle);
  function syncContext() {
    context.classList.toggle('sws-empty-tools', !context.querySelector(':scope > :not(.sws-page-context-glyph,.sws-page-context-title):not(:empty)'));
    context.classList.toggle('sws-project-heading', !!context.querySelector(':scope > .sws-project-masthead-identity'));
    fitTools();
  }
  syncContext();
  // During a brush the label can change every frame. Its intrinsic size,
  // not each text mutation, determines whether the controls need another row.
  const changes = new MutationObserver(records => {
    if (records.every(record => (record.target.parentElement?.closest('.sws-sr-dates')))) return;
    syncContext();
  });
  changes.observe(context, {childList: true, subtree: true, characterData: true});
  more.onclick = () => {
    if (tools.classList.contains('is-open')) { closeTools(); return; }
    tools.classList.add('is-open');
    tools.inert = false;
    positionTools();
    more.setAttribute('aria-expanded', 'true');
  };
  const outside = (event: PointerEvent) => {
    const target = event.target as Element;
    if (tools.classList.contains('is-open') && !group.contains(target) &&
      !target.closest('.menu,.modal-container,[role="dialog"],[popover],.sws-shared-date-picker')) closeTools();
  };
  const escape = (event: KeyboardEvent) => {
    // Obsidian may consume the first Escape while the toggle still has
    // focus. Only that button can dismiss its own tray after a handled key.
    if (event.key === 'Escape' && (!event.defaultPrevented || event.target === more) &&
      tools.classList.contains('is-open') && !doc.querySelector('.menu,.modal-container,.sws-shared-date-picker,dialog[open],:popover-open')) {
      closeTools(); more.focus();
    }
  };
  doc.addEventListener('pointerdown', outside);
  doc.addEventListener('keydown', escape);
  fitTools();
  let selected: WorkspaceDestination;
  let menu: Menu | undefined;
  function select(id: WorkspaceDestination) {
    const page = pages.find(item => item.id === id);
    if (!page || id === selected) return;
    menu?.hide();
    closeTools();
    selected = id;
    glyph.replaceChildren();
    setIcon(glyph, page.icon);
    const label = workspacePageLabel(page.id, page.label);
    name.textContent = label;
    fitTools();
    trigger.setAttribute('aria-label', t('navigation.switchPage', { page: label }));
  }
  // Obsidian dismisses an outside menu on mousedown, before the button's click.
  // Remember whether this specific press began on an already-open picker.
  let closingPress = false;
  trigger.onpointerdown = event => { closingPress = event.button === 0 && Boolean(menu); };
  trigger.onpointercancel = () => { closingPress = false; };
  trigger.onclick = event => {
    const dismiss = event.detail > 0 && closingPress;
    closingPress = false;
    closeTools();
    if (dismiss || menu) { menu?.hide(); return; }
    const popup = new Menu();
    menu = popup;
    for (const page of orderedWorkspacePages(readOrder())) {
      popup.addItem(item => item.setTitle(page.label).setIcon(page.id === 'dispatch' ? 'sun' : page.icon)
        .setChecked(selected === page.id).onClick(() => navigate(page.id)));
    }
    popup.onHide(() => {
      if (menu !== popup) return;
      menu = undefined;
      trigger.setAttribute('aria-expanded', 'false');
    });
    const bounds = trigger.getBoundingClientRect();
    trigger.setAttribute('aria-expanded', 'true');
    popup.showAtPosition({ x: bounds.left, y: bounds.bottom + 3 }, trigger.ownerDocument);
  };
  select(initial);
  return { select, dispose() {
    menu?.hide(); commandMenu?.hide(); commands.remove();
    header.classList.remove('sws-calendar-reduce-actions', 'sws-calendar-reduce-views', 'sws-calendar-stack-nav', 'sws-header-secondary-row', 'sws-ov-header-wrap');
    closeTools(); observer.disconnect(); changes.disconnect();
    doc.removeEventListener('pointerdown', outside); doc.removeEventListener('keydown', escape);
    header.classList.remove('sws-has-page-picker');
    context.classList.remove('sws-empty-tools', 'sws-project-heading');
    context.style.removeProperty('--sws-project-title-limit');
    brand.classList.remove('sws-compact-brand');
    brand.style.removeProperty('--sws-brand-width');
    header.insertBefore(context, group); group.remove();
  } };
}
