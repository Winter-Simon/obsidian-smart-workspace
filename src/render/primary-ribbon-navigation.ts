import { bindRibbonOrder } from './ribbon-order';
import { isRendererRecord } from "../utils/desktop-runtime";
import { PRIMARY_NAV_ITEMS, renderPrimaryNavIcon, type PrimaryNavItem } from './header';
import type { SmartHomepageSettings } from '../settings/model';
import { t, type MessageKey } from '../i18n/messages';

export type PrimaryWorkspaceLevel = PrimaryNavItem['id'];
export type WorkspaceDestination = PrimaryWorkspaceLevel | 'inbox' | 'habits';
type NavEntry<T extends string> = { id: T; label: string; icon: string };
export const WORKSPACE_PAGES: readonly NavEntry<WorkspaceDestination>[] = [
  { id: 'dispatch', label: '今日', icon: 'home' },
  { id: 'inbox', label: '待办', icon: 'inbox' },
  { id: 'week', label: '规划', icon: 'calendar-range' },
  { id: 'calendar', label: '日历', icon: 'calendar-days' },
  { id: 'projects', label: '项目', icon: 'folder-kanban' },
  { id: 'habits', label: '习惯', icon: 'sprout' },
  { id: 'statistics', label: '统计', icon: 'chart-no-axes-combined' },
];
type RibbonPreferences = Pick<SmartHomepageSettings, 'workspaceRibbonEnabled' | 'workspaceRibbonMode' | 'workspaceRibbonPages'>;

// Read the legacy switch before merging defaults. A missing switch means no preference.
export function ribbonPreferences(raw: Record<string, unknown>): RibbonPreferences {
  const mode = raw.workspaceRibbonMode;
  const workspaceRibbonMode = mode === 'single' || mode === 'all' || mode === 'custom' || mode === 'hidden'
    ? mode : raw.workspaceRibbonEnabled === true ? 'all' : raw.workspaceRibbonEnabled === false ? 'hidden' : 'single';
  const selected = new Set(Array.isArray(raw.workspaceRibbonPages) ? raw.workspaceRibbonPages : []);
  const pages = WORKSPACE_PAGES.filter(page => selected.has(page.id)).map(page => page.id);
  return { workspaceRibbonMode, workspaceRibbonEnabled: workspaceRibbonMode !== 'hidden',
    workspaceRibbonPages: pages.length ? pages : ['dispatch'] };
}

export function ribbonPages(settings: RibbonPreferences) {
  if (settings.workspaceRibbonMode === 'all') return WORKSPACE_PAGES;
  if (settings.workspaceRibbonMode !== 'custom') return [];
  return WORKSPACE_PAGES.filter(page => settings.workspaceRibbonPages.includes(page.id));
}

const pageLabelKeys: Partial<Record<WorkspaceDestination, MessageKey>> = {
  dispatch: 'navigation.today', inbox: 'navigation.tasks', week: 'navigation.planner',
  calendar: 'navigation.calendar', projects: 'navigation.projects', habits: 'navigation.habits',
  statistics: 'navigation.statistics',
};

export function workspacePageLabel(id: WorkspaceDestination, fallback: string): string {
  const key = pageLabelKeys[id];
  return key ? t(key) : fallback;
}

export function orderedWorkspacePages(order: unknown) {
  const saved: string[] = Array.isArray(order) ? order.filter((id: unknown): id is string => typeof id === "string") : [];
  const byId = new Map<string, NavEntry<WorkspaceDestination>>(WORKSPACE_PAGES.map(page => [page.id, page]));
  return [...new Set([...saved, ...byId.keys()])].flatMap(id => {
    const page = byId.get(id);
    return page ? [{ ...page, label: workspacePageLabel(page.id, page.label) }] : [];
  });
}

interface PrimaryRibbonHost<T extends string> {
  leftRibbon: unknown;
  registerCleanup(callback: () => void): void;
  addRibbonIcon(icon: string, title: string, action: () => void): HTMLElement;
  navigate(level: T): void | Promise<void>;
  prefetch(level: T): void | Promise<void>;
}

// The launcher is a native command, not a destination in the page navigation.
export function syncWorkspaceLauncher(
  host: Pick<PrimaryRibbonHost<WorkspaceDestination>, 'addRibbonIcon'> & { openWorkspace(): void },
  launcher: HTMLElement | undefined, mode: RibbonPreferences['workspaceRibbonMode'],
): HTMLElement | undefined {
  if (!launcher && mode === 'single') {
    // Keep the registered title stable so Obsidian remembers the user's ribbon order.
    launcher = host.addRibbonIcon('house', 'Smart WorkSpace', () => host.openWorkspace());
    launcher.setAttribute('aria-label', t('navigation.openWorkspace'));
    launcher.dataset.smartWorkspaceNav = 'workspace';
  }
  launcher?.classList.toggle('sws-navigation-disabled', mode !== 'single');
  return launcher;
}

/** Original Obsidian Ribbon projection. The Plugin owns addRibbonIcon cleanup;
 * the host owns routing and prefetch, never a second task/navigation Store. */
export function createPrimaryRibbonNavigation(host: PrimaryRibbonHost<PrimaryWorkspaceLevel>): Map<PrimaryWorkspaceLevel, HTMLElement> {
  const navigation = createRibbonEntries(host, PRIMARY_NAV_ITEMS);
  syncRibbonPageVisibility(navigation, PRIMARY_NAV_ITEMS);
  return navigation;
}

// Obsidian shares this container with all plugins. An sws-* class would also
// suppress native tooltips on every unrelated button in the ribbon.
const ribbonScrollAttribute = 'data-smart-workspace-ribbon-actions';
function ribbonContainers(navigation: ReadonlyMap<string, HTMLElement>) {
  return new Set([...navigation.values()].map(action => action.parentElement).filter(node => node?.matches('.side-dock-actions')));
}

export function syncRibbonPageVisibility<T extends WorkspaceDestination>(
  navigation: ReadonlyMap<T, HTMLElement>, pages: readonly NavEntry<T>[],
): void {
  const visible = new Set(pages.map(page => page.id));
  for (const [id, action] of navigation) action.classList.toggle('sws-navigation-disabled', !visible.has(id));
  for (const container of ribbonContainers(navigation)) container?.toggleAttribute(ribbonScrollAttribute, visible.size > 0);
}

export function createRibbonEntries<T extends WorkspaceDestination>(host: PrimaryRibbonHost<T>, itemsToRegister: readonly NavEntry<T>[]): Map<T, HTMLElement> {
  const navigation = new Map<T, HTMLElement>();
  itemsToRegister.forEach((item) => {
    const installedName = ({ journey: '成就', week: '规划表', inbox: '待办箱' } as Record<string, string>)[item.id] ?? item.label;
    const label = workspacePageLabel(item.id, item.id === 'inbox' ? '待办' : item.id === 'week' ? '规划' : installedName);
    // Plugin.addRibbonIcon derives the persisted ID from its title. Register
    // with the original name, then label only the native item owning this DOM.
    const action = host.addRibbonIcon(item.icon, `Smart WorkSpace · ${installedName}`, () => void host.navigate(item.id));
    const items = (host.leftRibbon as {items?: unknown} | undefined)?.items;
    if (Array.isArray(items)) {
      const owned = items.find((entry: unknown): entry is Record<string, unknown> => isRendererRecord(entry) && entry.buttonEl === action);
      if (owned && typeof owned.title === 'string') owned.title = label;
    }
    action.addClass("sws-ribbon-nav");
    action.setAttribute('aria-label', label);
    action.dataset.smartWorkspaceNav = item.id;
    action.empty();
    const icon = action.createSpan({ cls: "sws-primary-nav-icon", attr: { "aria-hidden": "true" } });
    renderPrimaryNavIcon(icon, item);
    icon.firstElementChild?.classList.add("svg-icon");
    action.addEventListener("pointerenter", () => void host.prefetch(item.id));
    action.addEventListener("focus", () => void host.prefetch(item.id));
    host.registerCleanup(bindRibbonOrder(action, host.leftRibbon));
    navigation.set(item.id, action);
  });
  const containers = ribbonContainers(navigation);
  host.registerCleanup(() => {
    for (const container of containers) container?.removeAttribute(ribbonScrollAttribute);
  });
  return navigation;
}

export function syncPrimaryRibbonNavigation<T extends string>(navigation: ReadonlyMap<T, HTMLElement>, level: T | null, railFillColor: string): void {
  for (const [id, action] of navigation) {
    const active = level === id;
    action.toggleClass("is-active", active);
    action.removeClass("is-pending");
    delete action.dataset.swsNavPending;
    action.setAttribute("aria-current", active ? "page" : "false");
    if (railFillColor) action.style.setProperty("--sws-rail-fill", railFillColor);
    else action.style.removeProperty("--sws-rail-fill");
  }
}

// Resolve only our registered buttons, at key time: native drag order and CSS
// order can both differ from registration order. A compact ribbon uses the header order instead.
export function cyclePrimaryRibbon<T extends string>(event: KeyboardEvent, root: HTMLElement | null, current: string,
  navigation: ReadonlyMap<T, HTMLElement>, navigate: (level: T) => void, menuOrder?: readonly T[]): void {
  if (!root?.isConnected || event.defaultPrevented || event.key !== 'Tab' ||
      event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const doc = root.ownerDocument, win = doc.defaultView;
  const target = event.composedPath()[0];
  if (!win || !(target instanceof win.Element) || (target !== doc.body && !root.contains(target))) return;
  if (target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],.cm-editor,.markdown-source-view,.modal-container,dialog,[role=dialog],.menu,[role=menu]')) return;
  if (Array.from(doc.querySelectorAll('.modal-container,dialog[open],[role=dialog],.menu,[role=menu],:popover-open')).some(el =>
      el.getClientRects().length && el.checkVisibility({checkVisibilityCSS: true}))) return;
  const visible = menuOrder ?? [...navigation].flatMap(([level, el]) => {
    if (el.ownerDocument !== doc || !el.isConnected || !el.closest('.workspace-ribbon') ||
        el.closest('[hidden],[inert],[aria-hidden=true]') || !el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) return [];
    const box = el.getBoundingClientRect();
    return box.width && box.height && box.right > 0 && box.left < win.innerWidth && box.bottom > 0 && box.top < win.innerHeight
      ? [{ level, el, box }] : [];
  }).sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left ||
    (a.el.compareDocumentPosition(b.el) & win.Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).map(item => item.level);
  const index = visible.findIndex(level => level === (current === 'dossiers' ? 'projects' : current));
  const next = index < 0 ? visible[event.shiftKey ? visible.length - 1 : 0]
    : visible[(index + (event.shiftKey ? -1 : 1) + visible.length) % visible.length];
  if (!next || next === current) return;
  event.preventDefault();
  event.stopPropagation();
  navigate(next);
}
