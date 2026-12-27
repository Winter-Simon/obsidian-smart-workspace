import { registerTaskRename, deferCardDetails, keepRenameTarget, editTaskTitle, isTitleTarget, type TaskTitleEditor } from './task-title-editor';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';

const SVG_NS = 'http://www.w3.org/2000/svg';
function createCompletionMark(button: HTMLButtonElement): void {
  const doc = button.ownerDocument;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.classList.add('sws-completion-mark');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('aria-hidden', 'true');

  const pulse = doc.createElementNS(SVG_NS, 'circle');
  pulse.classList.add('sws-completion-pulse-ring');
  pulse.setAttribute('cx', '16'); pulse.setAttribute('cy', '16'); pulse.setAttribute('r', '14.5');

  const face = doc.createElementNS(SVG_NS, 'circle');
  face.classList.add('sws-completion-face');
  face.setAttribute('cx', '16'); face.setAttribute('cy', '16'); face.setAttribute('r', '11.25');

  const check = doc.createElementNS(SVG_NS, 'path');
  check.classList.add('sws-completion-check');
  check.setAttribute('d', 'M10.2 16.1 L14.2 20.1 L21.8 12.1');

  svg.append(pulse, face, check);
  button.replaceChildren(svg);
  button.parentElement?.classList.add('has-completion-control');
  button.classList.add('sws-completion-control', 'sws-completion-no-transition');
  doc.defaultView?.requestAnimationFrame(() => button.classList.remove('sws-completion-no-transition'));
}

/** The original V1 card's visual skeleton, shared by both domain adapters.
 * Owns no task state, source identity, writer, selection or persistence. */
export function createTodayTaskCardElements(parent: HTMLElement) {
  const doc = parent.ownerDocument;
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, host: HTMLElement, cls: string): HTMLElementTagNameMap[K] => {
    const node = createDetachedEl(doc, tag); node.className = cls; host.append(node); return node;
  };
  const row = element('div', parent, 'sws-r1-task-row sws-r1-today-card');
  const check = element('button', row, 'sws-r1-task-check'); check.type = 'button';
  const body = element('button', row, 'sws-r1-task-select sws-r1-card-body'); body.type = 'button';
  const titleLine = element('span', body, 'sws-r1-card-title-line');
  const title = element('span', titleLine, 'sws-r1-card-title');
  const meta = element('span', body, 'sws-r1-card-meta');
  const actions = element('div', row, 'sws-r1-card-actions');
  return { row, check, body, titleLine, title, meta, actions };
}
/** Shared action bridge for Today/Project TaskCard adapters.
 * Owns listeners + accessible projection only. No selection store, Todo writer,
 * revision, optimistic transaction or Project-specific navigation state.
 */
export interface TodayTaskCardBehaviorState {
  title: string;
  completed: boolean;
  important: boolean;
  selected: boolean;
  pending: boolean;
}
export interface TodayTaskCardBehaviorCallbacks {
  onSelect(id: string): void;
  onRename?(title:string): void;
  canRename?(): boolean;
  movesList?(): boolean;
  openingInspector?(): { layout: HTMLElement; restore(): boolean } | undefined;
  onToggle(id: string): void;
  /** Share the mark independently of Today/Inbox list exit animations. */
  completionMark?: 'today';
  completionFeedbackEnabled?(): boolean;
  onCompletionSettled?(): void;
}
export interface TodayTaskCardBehavior {
  readonly holdingCompletion: boolean;
  cancelCompletionFeedback(): void;
  update(state: TodayTaskCardBehaviorState): void;
  dispose(): void;
}
export function bindTodayTaskCardBehavior(
  parts: Pick<ReturnType<typeof createTodayTaskCardElements>, 'row' | 'check' | 'body' | 'title'>,
  taskId: string,
  callbacks: TodayTaskCardBehaviorCallbacks
): TodayTaskCardBehavior {
  const doc = parts.row.ownerDocument;
  const win = doc.defaultView;
  const host = parts.row.parentElement as HTMLElement;
  const isTodayFeedbackRoute = () => callbacks.completionFeedbackEnabled?.() === true;
  const reducedMotion = () => win?.matchMedia('(prefers-reduced-motion: reduce)').matches ?? false;
  let customControlActive = false;
  let previousCompleted: boolean | null = null;
  let exit: Animation | null = null;
  let recovery: Animation | null = null;

  const cancelRecovery = () => {
    const animation = recovery;
    recovery = null;
    host.classList.remove('is-completion-recovering');
    animation?.cancel();
  };
  const holdingCompletion = () => exit !== null;
  const clearFeedback = () => {
    const animation = exit;
    exit = null;
    host.classList.remove('is-completion-exiting');
    parts.row.classList.remove('is-completion-feedback');
    parts.check.classList.remove('is-completion-feedback');
    animation?.cancel();
    cancelRecovery();
  };

  const reverseExit = () => {
    // A real inverse intent or rollback interrupts the original exit. Sample
    // its current geometry before cancellation, then restore the same node.
    if (!exit) return;
    const before = host.getBoundingClientRect().height;
    const opacity = win?.getComputedStyle(host).opacity ?? '1';
    const margin = win?.getComputedStyle(host).marginBottom ?? '0px';
    clearFeedback();
    const fullHeight = host.getBoundingClientRect().height;
    if (reducedMotion() || fullHeight <= 0 || Math.abs(fullHeight - before) < 1) return;
    host.classList.add('is-completion-recovering');
    try {
      const animation = host.animate([
        { height: `${before}px`, opacity, marginBottom: margin },
        { height: `${fullHeight}px`, opacity: 1, marginBottom: win?.getComputedStyle(host).marginBottom ?? '0px' },
      ], { duration: 140, easing: 'cubic-bezier(.25,.65,.35,1)', fill: 'both' });
      recovery = animation;
      animation.onfinish = () => { if (recovery === animation) cancelRecovery(); };
    } catch { cancelRecovery(); }
  };

  // Retain the one real card in the active flow until this exit ends.
  // Height changes move its actual siblings continuously, without a ghost,
  // fixed-position copy, or a second FLIP pass over already moved rows.
  const startExit = () => {
    if (reducedMotion() || !isTodayFeedbackRoute() ||
        !host.isConnected || !host.parentElement?.classList.contains('sws-p3-active')) return;
    const before = host.getBoundingClientRect().height;
    const beforeOpacity = win?.getComputedStyle(host).opacity ?? '1';
    const beforeMargin = win?.getComputedStyle(host).marginBottom ?? '0px';
    cancelRecovery();
    const height = host.getBoundingClientRect().height;
    if (height <= 0 || typeof host.animate !== 'function') return;
    const gap = host.nextElementSibling || host.previousElementSibling
      ? parseFloat(win?.getComputedStyle(host.parentElement).rowGap ?? '0') || 0 : 0;
    const margin = parseFloat(win?.getComputedStyle(host).marginBottom ?? '0') || 0;
    host.classList.add('is-completion-exiting');
    parts.row.classList.add('is-completion-feedback');
    parts.check.classList.add('is-completion-feedback');
    try {
      const animation = host.animate([
        // Keep geometry stable while the mark draws; visual feedback starts immediately.
        { height: `${before}px`, marginBottom: beforeMargin, opacity: beforeOpacity, offset: 0 },
        { height: `${height}px`, marginBottom: `${margin}px`, opacity: 1, offset: 100 / 420 },
        { height: `${height}px`, marginBottom: `${margin}px`, opacity: 1, offset: 200 / 420, easing: 'cubic-bezier(.25,.65,.35,1)' },
        { height: '0px', marginBottom: `${-gap}px`, opacity: 0, offset: 1 },
      ], { duration: 420, easing: 'linear', fill: 'both' });
      exit = animation;
      animation.onfinish = () => {
        if (exit !== animation) return;
        exit = null;
        // Reconcile while the collapsed effect still applies, then remove
        // the effect before the browser can paint the completed destination.
        try { callbacks.onCompletionSettled?.(); }
        finally {
          host.classList.remove('is-completion-exiting');
          parts.row.classList.remove('is-completion-feedback');
          parts.check.classList.remove('is-completion-feedback');
          animation.cancel();
        }
      };
    } catch {
      clearFeedback();
    }
  };

  const {row,body,title} = parts;
  let editor: TaskTitleEditor | undefined;
  let pending: (()=>void) | undefined;
  const canEdit = () => !!callbacks.onRename && !editor && (callbacks.canRename?.() ?? true);
  // Only the active press uses this hit test. Release, cancellation and
  // dragging off the card can end :active without a document listener.
  const press = (event: PointerEvent) => {
    row.classList.toggle('is-card-target', !editor && isTitleTarget(event, body));
  };
  const select = (event: MouseEvent) => {
    if (!isTitleTarget(event,body) || event.detail > 1 || editor) return;
    const open = () => { pending=undefined; callbacks.onSelect(taskId); };
    pending?.();
    const editable = event.detail && canEdit();
    const opening = editable && callbacks.openingInspector?.();
    if (opening) {
      pending = keepRenameTarget(opening.layout, event, () => {
        if (canEdit() && row.isConnected && opening.restore()) edit(event);
      });
      callbacks.onSelect(taskId);
    } else if (editable && callbacks.movesList?.()) pending=deferCardDetails(row,event,open);
    else open();
  };
  const edit = (event?: MouseEvent) => {
    if (!canEdit() || (event && !isTitleTarget(event,body))) return;
    event?.stopPropagation();
    pending?.();
    pending=undefined;
    editor=editTaskTitle({row,button:body,title,event,finish(value) {
      editor=undefined;
      if(value && canEdit()) callbacks.onRename?.(value);
    }});
  };
  if (callbacks.onRename) registerTaskRename(body, edit);
  const focus = () => row.classList.toggle('is-title-focused',body.matches(':focus-visible'));
  const blur = () => row.classList.remove('is-title-focused');
  row.addEventListener('pointerdown',press,true);
  row.addEventListener('click',select);
  row.addEventListener('dblclick',edit);
  body.addEventListener('focus',focus);
  body.addEventListener('blur',blur);
  const toggle = () => callbacks.onToggle(taskId);
  parts.check.addEventListener('click', toggle);
  return {
    get holdingCompletion() { return holdingCompletion(); },
    cancelCompletionFeedback: clearFeedback,
    update(state) {
      const enabled = isTodayFeedbackRoute();
      if (!enabled || reducedMotion() && (exit || recovery)) clearFeedback();
      else if (!state.completed && exit) reverseExit();
      // The Presenter has already accepted the local intent into its optimistic
      // projection. Animate this one edge, not the eventual disk receipt.
      // A failed write projects incomplete again and cancels/restores the card.
      if (enabled && previousCompleted === false && state.completed) startExit();
      const visualCompleted = state.completed;
      parts.row.classList.toggle('is-selected', state.selected);
      parts.row.classList.toggle('is-complete', visualCompleted);
      parts.row.classList.toggle('is-important', state.important);
      parts.row.classList.toggle('is-pending', state.pending);
      if (state.pending) parts.check.setAttribute('aria-busy', 'true');
      else parts.check.removeAttribute('aria-busy');
      const completeLabel = visualCompleted ? t('tasks.reopen', { task: state.title }) : t('tasks.complete', { task: state.title });
      parts.check.setAttribute('aria-label', completeLabel);
      parts.check.setAttribute('aria-pressed', String(visualCompleted));
      if (callbacks.completionMark === 'today' || enabled) {
        if (!customControlActive) {
          createCompletionMark(parts.check);
          customControlActive = true;
        }
        parts.check.classList.toggle('is-complete', visualCompleted);
      } else {
        if (customControlActive) {
          parts.row.classList.remove('has-completion-control');
          parts.check.classList.remove('sws-completion-control', 'sws-completion-no-transition',
            'is-complete', 'is-completion-feedback');
          customControlActive = false;
        }
        setIcon(parts.check, state.completed ? 'check-square' : 'square');
      }
      if (parts.title.textContent !== state.title) parts.title.textContent = state.title;
      parts.body.setAttribute('aria-label', t('tasks.viewNamed', { task: state.title }));
      parts.body.title = state.title;

      previousCompleted = state.completed;
    },
    dispose() {
      pending?.();
      editor?.dispose();
      row.removeEventListener('pointerdown',press,true);
      row.removeEventListener('click',select);
      row.removeEventListener('dblclick',edit);
      body.removeEventListener('focus',focus);
      body.removeEventListener('blur',blur);
      parts.check.removeEventListener('click', toggle);
      clearFeedback();
    },
  };
}
