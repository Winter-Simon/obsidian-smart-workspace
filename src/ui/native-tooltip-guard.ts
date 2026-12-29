import { createDetachedEl } from "./create-detached-el";
import type { Plugin } from 'obsidian';

/** Suppress redundant native and Obsidian action hints on SW-owned surfaces. */
const SW_CLASS_PREFIXES = ["smart-homepage-", "smart-workspace-", "sws-", "cm-project-note-"] as const;
const SW_ROOT_CLASSES = new Set(["smart-homepage-root", "smart-homepage-settings"]);
const ICON_HINT_SELECTOR = [
  '.sws-ribbon-nav',
  '.sws-icon-button',
  '.sws-setting-icon-button',
  '.sws-header-command',
  '.sws-p3-calendar-inspector-tab',
  '.sws-calendar-overview-more',
  '.sws-today-metric',
  '[data-sws-missing-image]',
].join(', ');
const CONTROL_SELECTOR = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="checkbox"], [tabindex]:not([tabindex="-1"])';

function hasSwClassToken(name: string): boolean {
  return SW_ROOT_CLASSES.has(name) || SW_CLASS_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function hasSwClassName(className: string): boolean {
  return className.split(/\s+/).some(hasSwClassToken);
}

function ownsElement(element: Element): boolean {
  for (let i = 0; i < element.classList.length; i++) {
    if (hasSwClassToken(element.classList.item(i) ?? "")) return true;
  }
  return false;
}

/** Walk ancestors rather than relying on broad prefix/substring CSS selectors. */
export function isSmartWorkspaceElement(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (ownsElement(node)) return true;
  }
  return false;
}

function removeNativeTitle(element: Element): void {
  if (!element.hasAttribute("title") || !isSmartWorkspaceElement(element)) return;
  const title = element.getAttribute("title")?.trim();
  // Preserve the name of a title-only keyboard/interactive control.
  if (title && element.matches(CONTROL_SELECTOR) && !element.hasAttribute("aria-label")
    && !element.hasAttribute("aria-labelledby") && !element.textContent?.trim()) {
    element.setAttribute("aria-label", title);
  }
  element.removeAttribute("title");
}

function cleanTitlesIn(root: Element): void {
  removeNativeTitle(root);
  root.querySelectorAll("[title]").forEach(removeNativeTitle);
}

/**
 * One initial scan, then only changed nodes/subtrees. No repeated body traversal.
 * The mutation observer catches dynamically assigned title/class; capture listeners
 * remove a title synchronously before a native hover/focus tooltip can appear.
 */
export function installNativeTooltipGuard(doc: Document): () => void {
  const body = doc.body;
  if (!body) return () => {};
  const ownedSelectors = SW_CLASS_PREFIXES.flatMap(prefix =>
    [`[class^="${prefix}"]`, `[class*=" ${prefix}"]`]).join(', ');
  const css = createDetachedEl(doc, 'style');
  css.textContent = `
    :is(${ownedSelectors})[aria-label],
    :is(${ownedSelectors}) [aria-label] {
      --no-tooltip: true;
    }
    .sws-delayed-icon-hint {
      position:fixed; z-index:100001; pointer-events:none; padding:5px 8px; border-radius:6px;
      background:var(--background-modifier-tooltip,#28272e); color:var(--text-on-accent,#fff);
      max-width:min(260px,calc(100vw - 16px)); font:12px/1.4 var(--font-interface,system-ui);
    }
  `;
  doc.head.append(css);
  cleanTitlesIn(body);

  const Observer = doc.defaultView?.MutationObserver ?? MutationObserver;
  const observer = new Observer((records) => {
    for (const record of records) {
      if (record.type === "childList") {
        for (let i = 0; i < record.addedNodes.length; i++) {
          const node = record.addedNodes.item(i);
          if (node?.nodeType === 1) cleanTitlesIn(node as Element);
        }
      } else if (record.target.nodeType === 1) {
        const element = record.target as Element;
        if (record.attributeName === "class" && ownsElement(element)
          && !hasSwClassName(record.oldValue ?? "")) {
          // A previously external subtree has just become an SW-owned surface.
          cleanTitlesIn(element);
        } else {
          removeNativeTitle(element);
        }
      }
    }
  });
  observer.observe(body, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["title", "class"],
    attributeOldValue: true
  });

  const onInteraction = (event: Event): void => {
    const target = event.target as Node | null;
    let node = target?.nodeType === 1 ? target as Element : null;
    while (node && node !== body) {
      removeNativeTitle(node);
      node = node.parentElement;
    }
    if (node === body) removeNativeTitle(body);
  };
  for (const type of ["pointerover", "mouseover", "focusin"]) {
    doc.addEventListener(type, onInteraction, true);
  }

  const win = doc.defaultView;
  let hintTarget: HTMLElement | null = null;
  let hint: HTMLElement | null = null;
  let hintTimer: number | undefined;
  const clearHint = () => {
    win?.clearTimeout(hintTimer);
    hintTimer = undefined;
    hintTarget = null;
    hint?.remove();
    hint = null;
  };
  const enterIcon = (event: PointerEvent) => {
    const target = (event.target as Element | null)?.closest?.<HTMLElement>(ICON_HINT_SELECTOR) ?? null;
    if (target === hintTarget) return;
    clearHint();
    if (!win || !target || event.pointerType === 'touch') return;
    // Counts and weighted progress need a separate explanation even when
    // the short caption is visible. Reuse the same delayed SW hint.
    if (target.textContent?.trim() && !target.matches('.sws-calendar-overview-more,.sws-today-metric')) return;
    hintTarget = target;
    hintTimer = win.setTimeout(() => {
      const name = target.getAttribute(target.hasAttribute('data-sws-missing-image') ? 'aria-description' : 'aria-label');
      if (!target.isConnected || !name || !target.getClientRects().length) return;
      const box = target.getBoundingClientRect();
      hint = createDetachedEl(doc, 'div');
      hint.className = 'sws-delayed-icon-hint';
      hint.setAttribute('aria-hidden', 'true');
      hint.textContent = name;
      body.append(hint);
      const { width, height } = hint.getBoundingClientRect();
      hint.style.left = Math.max(8, Math.min(box.left + (box.width - width) / 2, win.innerWidth - width - 8)) + 'px';
      hint.style.top = Math.max(8, box.bottom + height + 12 <= win.innerHeight ? box.bottom + 4 : box.top - height - 4) + 'px';
    }, 950);
  };
  const leaveIcon = (event: PointerEvent) => {
    if (!hintTarget?.contains(event.relatedTarget as Node | null)) clearHint();
  };
  doc.addEventListener('pointerover', enterIcon);
  doc.addEventListener('pointerout', leaveIcon);
  doc.addEventListener('pointerdown', clearHint, true);
  doc.addEventListener('scroll', clearHint, true);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    css.remove();
    clearHint();
    doc.removeEventListener('pointerover', enterIcon);
    doc.removeEventListener('pointerout', leaveIcon);
    doc.removeEventListener('pointerdown', clearHint, true);
    doc.removeEventListener('scroll', clearHint, true);
    for (const type of ["pointerover", "mouseover", "focusin"]) {
      doc.removeEventListener(type, onInteraction, true);
    }
  };
}

export function registerNativeTooltipGuards(plugin: Plugin): () => void {
  const { workspace } = plugin.app;
  const documents = new Map<Document, () => void>();
  const add = (doc: Document) => {
    if (!documents.has(doc)) documents.set(doc, installNativeTooltipGuard(doc));
  };
  add(workspace.containerEl.ownerDocument);
  workspace.iterateAllLeaves(leaf => add(leaf.view.containerEl.ownerDocument));
  const opened = workspace.on('window-open', (_owner, win) => add(win.document));
  const closed = workspace.on('window-close', (_owner, win) => {
    documents.get(win.document)?.();
    documents.delete(win.document);
  });
  const dispose = () => {
    if (!documents.size) return;
    workspace.offref(opened);
    workspace.offref(closed);
    for (const cleanup of documents.values()) cleanup();
    documents.clear();
  };
  plugin.register(dispose);
  return dispose;
}
