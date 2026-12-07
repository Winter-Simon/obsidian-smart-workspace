import { setIcon } from "obsidian";

export function createProjectDataDialog(host: HTMLElement, size?: "wide") {
  const dialog = host.createEl("dialog", { cls: "sws-project-data-dialog" + (size ? " is-" + size : "") });
  const header = dialog.createDiv("sws-project-data-dialog-header");
  const title = header.createEl("h2");
  const close = header.createEl("button", { cls: "sws-project-data-tool", attr: { type: "button", "aria-label": "关闭", title: "关闭" } });
  setIcon(close, "x");
  const body = dialog.createDiv("sws-project-data-dialog-body");
  let anchor: HTMLElement | null = null;
  let fallback: HTMLElement | undefined;
  const dismiss = () => dialog.close();
  close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", event => { if (close.disabled) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    const returnTo = anchor?.isConnected ? anchor : fallback;
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  });
  return {
    dialog, body, title, close: dismiss,
    setBusy(busy: boolean) { close.disabled = busy; },
    open(heading: string, trigger: HTMLElement, focus?: HTMLElement, returnFallback?: HTMLElement) {
      title.setText(heading);
      dialog.setAttribute("aria-label", heading);
      anchor = trigger;
      fallback = returnFallback;
      if (!dialog.open) dialog.showModal();
      (focus ?? close).focus({ preventScroll: true });
    },
  };
}

/** A top-layer popover anchored to a quiet action. Opening it never participates in layout. */
export function createProjectDataPopover(host: HTMLElement, className: string, minWidth = 160) {
  host.closest('.sws-rule-field-value')?.classList.add('has-choice');
  const root = host.createDiv('sws-project-data-choice');
  const trigger = root.createEl('button', { cls: 'sws-project-choice-trigger', attr: { type: 'button', 'aria-expanded': 'false' } });
  const caption = trigger.createSpan();
  setIcon(trigger.createSpan('sws-project-choice-chevron'), 'chevron-down');
  const panel = root.createDiv({ cls: `sws-project-popover ${className}`, attr: { popover: 'auto' } });
  const open = () => panel.matches(':popover-open');
  const close = (restoreFocus = false) => {
    if (open()) panel.hidePopover();
    if (restoreFocus) trigger.focus({ preventScroll: true });
  };
  const position = () => {
    if (!open()) return;
    const anchor = trigger.getBoundingClientRect();
    const { clientWidth: width, clientHeight: height } = host.ownerDocument.documentElement;
    const gutter = 8, gap = 4;
    const below = height - anchor.bottom - gap - gutter;
    const above = anchor.top - gap - gutter;
    const panelWidth = Math.max(0, Math.min(width - gutter * 2, Math.max(minWidth, anchor.width)));
    panel.style.width = `${panelWidth}px`;
    // Short choice lists should show every option when the viewport allows it.
    // Keep the old cap for richer popovers (e.g. extra rule configuration).
    panel.style.removeProperty("max-height");
    panel.classList.add("sws-measure-choice-height");
    const naturalHeight = panel.getBoundingClientRect().height;
    panel.classList.remove("sws-measure-choice-height");
    const preferredHeight = panel.classList.contains('sws-project-choice-options') ? naturalHeight : Math.min(252, naturalHeight);
    const placeAbove = below < preferredHeight && above > below;
    const available = Math.max(0, placeAbove ? above : below);
    panel.style.maxHeight = available >= preferredHeight && preferredHeight === naturalHeight
      ? 'none' : `${Math.floor(Math.min(preferredHeight, available))}px`;
    const inlineStart = root.closest('.sws-rule-field-value') && !root.closest('.sws-project-setup-dialog') ? anchor.right - panelWidth : anchor.left;
    const x = Math.max(gutter, Math.min(inlineStart, width - gutter - panelWidth));
    const y = placeAbove ? anchor.top - gap - panel.getBoundingClientRect().height : anchor.bottom + gap;
    panel.style.left = `${x}px`;
    panel.style.top = `${Math.max(gutter, y)}px`;
  };
  // Associate the invoker with the native auto popover: outside clicks dismiss,
  // clicking the same invoker toggles rather than light-dismissing then reopening.
  trigger.popoverTargetElement = panel;
  panel.addEventListener('toggle', () => {
    if (!open()) return;
    position();
    (panel.querySelector<HTMLElement>('[aria-pressed="true"]') ?? panel.querySelector<HTMLElement>('button, input'))?.focus({ preventScroll: true });
  });
  panel.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(open())));
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !open()) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  const dialog = host.closest('dialog');
  dialog?.addEventListener('close', () => close());
  dialog?.addEventListener('scroll', () => close());
  return { root, trigger, caption, panel, close };
}

export const projectJudgmentOptions = [['>=', '大于等于'], ['<=', '小于等于']] as const;
const legacyJudgmentLabels: Readonly<Record<string, string>> = { '>': '大于（旧规则）', '<': '小于（旧规则）', '=': '等于（旧规则）' };

/** Legacy values stay readable and survive unrelated edits, but are not new choices. */
export function createProjectDataChoice(host: HTMLElement, label: string, choices: readonly (readonly [string, string])[], legacyLabels?: Readonly<Record<string, string>>) {
  const { root, trigger, caption, panel, close } = createProjectDataPopover(host, 'sws-project-choice-options');
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', label);
  const buttons = new Map<string, HTMLButtonElement>();
  let value = choices[0]?.[0] ?? '';
  const sync = () => {
    const text = choices.find(([key]) => key === value)?.[1] ?? legacyLabels?.[value] ?? '';
    caption.setText(text);
    trigger.setAttribute('aria-label', `${label} · ${text}`);
    for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === value));
  };
  for (const [key, text] of choices) {
    const button = panel.createEl('button', { text, attr: { type: 'button' } });
    buttons.set(key, button);
    setIcon(button.createSpan('sws-project-choice-tick'), 'check');
    button.addEventListener('click', () => {
      value = key;
      close(true);
      sync();
      root.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  panel.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...buttons.values()];
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(event.target as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length;
    items[next].focus();
  });
  sync();
  return {
    root,
    get value() { return value; },
    set value(next: string) { value = buttons.has(next) || (legacyLabels && Object.hasOwn(legacyLabels, next)) ? next : choices[0]?.[0] ?? ''; close(); sync(); },
    set disabled(next: boolean) { trigger.disabled = next; if (next) close(); },
    addEventListener(type: 'change', listener: () => void) { root.addEventListener(type, listener); },
  };
}

export function createProjectJudgment(host: HTMLElement) {
  return createProjectDataChoice(host, '判定', projectJudgmentOptions, legacyJudgmentLabels);
}

/** Metadata is edited where it is read, rather than in a grid of input boxes. */
export function createProjectProperty(host: HTMLElement, title: string) {
  const row = host.createDiv('sws-rule-field');
  row.createSpan({ cls: 'sws-rule-field-label', text: title });
  return row.createDiv('sws-rule-field-value');
}
