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
  const brand = header.querySelector<HTMLElement>('.smart-homepage-identity')!;
  function closeTools() {
    tools.classList.remove('is-open');
    tools.style.removeProperty('left');
    tools.style.removeProperty('top');
    more.setAttribute('aria-expanded', 'false');
    tools.inert = group.classList.contains('is-tools-folded');
  }
  function positionTools() {
    const bounds = more.getBoundingClientRect();
    const viewport = doc.documentElement.clientWidth;
    tools.style.left = Math.max(6, Math.min(bounds.left, viewport - tools.getBoundingClientRect().width - 6)) + 'px';
    tools.style.top = bounds.bottom + 3 + 'px';
  }
  function fitTools() {
    if (tools.classList.contains('is-open')) { positionTools(); return; }
    // Measure the leading controls in their original toolbar. Keeping the nodes in
    // place preserves their event handlers, focus and popup anchors across routes.
    const leading = context.querySelector<HTMLElement>(
      '.sws-project-v3-unified-header > .sws-project-v3-identity, .sws-header-calendar-navigation, .sws-sr-switch:first-child, .sws-hb-nav, .sws-page-context:not(.is-today-summary) > .sws-page-context-subtitle');
    const picker = trigger.getBoundingClientRect();
    const masthead = brand.querySelector('.sws-masthead-brand')?.getBoundingClientRect();
    const brandEnd = Math.min(brand.getBoundingClientRect().right, masthead?.right ?? 0);
    const projectTitle = context.querySelector<HTMLElement>('.sws-project-title-stack');
    if (leading?.contains(projectTitle ?? null) && projectTitle) {
      const reserved = leading.getBoundingClientRect().right - context.getBoundingClientRect().left
        - projectTitle.getBoundingClientRect().width;
      const limit = Math.max(80, Math.floor(picker.left - brandEnd - reserved - 12)) + 'px';
      if (context.style.getPropertyValue('--sws-project-title-limit') !== limit)
        context.style.setProperty('--sws-project-title-limit', limit);
    }
    const rect = context.getBoundingClientRect();
    const lead = leading?.getBoundingClientRect();
    const start = lead ? picker.left - 6 - (lead.right - rect.left) : picker.right + 6;
    const offset = (start - picker.left) + 'px';
    const folded = rect.width > 0 &&
      (start < brandEnd + 4 || start + rect.width > actions.getBoundingClientRect().left - 4);
    if (group.style.getPropertyValue('--sws-tools-offset') !== offset) group.style.setProperty('--sws-tools-offset', offset);
    group.classList.toggle('is-tools-folded', folded);
    more.hidden = !folded;
    tools.inert = folded;
  }
  const observer = new ResizeObserver(fitTools);
  for (const element of [header, context, actions, trigger, brand]) observer.observe(element);
  function syncContext() {
    context.classList.toggle('sws-empty-tools', !context.querySelector(':scope > :not(.sws-page-context-glyph,.sws-page-context-title):not(:empty)'));
    context.classList.toggle('sws-project-heading', !!context.querySelector(':scope > .sws-project-masthead-identity'));
    fitTools();
  }
  syncContext();
  const changes = new MutationObserver(syncContext);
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
    if (event.key === 'Escape' && !event.defaultPrevented && tools.classList.contains('is-open') &&
      !doc.querySelector('.menu,.modal-container,.sws-shared-date-picker')) {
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
    menu?.hide(); closeTools(); observer.disconnect(); changes.disconnect();
    doc.removeEventListener('pointerdown', outside); doc.removeEventListener('keydown', escape);
    header.classList.remove('sws-has-page-picker');
    context.classList.remove('sws-empty-tools', 'sws-project-heading');
    context.style.removeProperty('--sws-project-title-limit');
    header.insertBefore(context, group); group.remove();
  } };
}
