import { createDetachedEl } from "../ui/create-detached-el";
/** SW-041: one compact N / M unit editor shared by root and child Todo rows.
 * Only the caller owns the metric/Todo facts and persistence. */
export interface TodoInlineQuantityState {
  current: number;
  target: number;
  unit: string;
  readonly?: boolean;
  revision: string[];
  save(value: number, revision: string[]): Promise<unknown>;
}

export function mountTodoInlineQuantity(parent: HTMLElement, compact = parent.matches('.sws-r1-today-card')): {
  element: HTMLSpanElement;
  input: HTMLInputElement;
  update(state: TodoInlineQuantityState | null): void;
  dispose(): void;
} {
  const doc = parent.ownerDocument;
  const element = createDetachedEl(doc, 'span');
  element.className = 'sws-p3-inline-quantity';
  element.setAttribute('data-sws-no-drag', '');
  const input = createDetachedEl(doc, 'input');
  input.type = 'number';
  input.min = '0';
  input.step = '1';
  input.inputMode = 'numeric';
  input.className = 'sws-p3-inline-quantity-input';
  input.setAttribute('aria-label', '当前完成量');
  input.setAttribute('data-sws-no-drag', '');
  const suffix = createDetachedEl(doc, 'span');
  suffix.className = 'sws-p3-inline-quantity-target';
  suffix.setAttribute('aria-hidden', 'true');
  const slash = createDetachedEl(doc, 'span'); slash.className = 'sws-p3-inline-quantity-slash'; slash.textContent = '/';
  const goal = createDetachedEl(doc, 'span'); goal.className = 'sws-p3-inline-quantity-goal';
  const unit = createDetachedEl(doc, 'span'); unit.className = 'sws-p3-inline-quantity-unit';
  suffix.append(slash, goal, unit);
  // Root cards have a text-only resting face, with an independent editor.
  const rootCard = compact;
  const field = createDetachedEl(doc, 'span'); field.className = 'sws-progress-value-field';
  const display = createDetachedEl(doc, 'span'); display.className = 'sws-progress-value-display';
  display.setAttribute('aria-hidden','true');
  if(rootCard){field.append(display,input);element.append(field,suffix);}
  else element.append(input,suffix);
  const refreshDisplay = () => { if(rootCard) display.textContent=input.value; };
  parent.append(element);
  let state: TodoInlineQuantityState | null = null;
  let startedHeads: string[] | null = null;
  let changed = false, pending = false, failed = false, composing = false, disposed = false;
  let draftGeneration = 0;
  const reset = () => {
    if (!state) return;
    input.value = String(state.current);
    refreshDisplay();
    startedHeads = [...state.revision];
    changed = failed = false;
    input.removeAttribute('aria-invalid');
    element.classList.remove('is-unsaved');
  };
  const save = async () => {
    if (!state || pending || disposed || composing || !changed || state.readonly) return;
    const raw = input.value.trim(), next = Number(raw);
    if (!raw || !Number.isSafeInteger(next) || next < 0) {
      failed = true;
      input.setAttribute('aria-invalid', 'true');
      element.classList.add('is-unsaved');
      return;
    }
    if (next === state.current) { reset(); return; }
    const generation = draftGeneration;
    const capturedHeads = [...(startedHeads ?? state.revision)];
    const submittedState = state;
    pending = true;
    element.classList.add('is-saving');
    try {
      await submittedState.save(next, capturedHeads);
      if (generation === draftGeneration) {
        changed = failed = false;
        input.removeAttribute('aria-invalid');
        element.classList.remove('is-unsaved');
      }
    } catch {
      // Retain what was typed for correction/retry; the command failure is
      // also exposed by the shared Presenter, never silently discarded.
      failed = true;
      input.setAttribute('aria-invalid', 'true');
      element.classList.add('is-unsaved');
    } finally {
      pending = false;
      element.classList.remove('is-saving');
      if (!failed && !changed) reset();
    }
  };
  const resizeDraft = () => element.style.setProperty('--sws-progress-edit-width', Math.min(120,Math.max(84,24+input.value.length*10))+'px');
  // The entire progress rail, including the target and invisible perimeter, edits the current value.
  element.addEventListener('pointerdown', event => {
    if (rootCard && state && !state.readonly && event.button===0 && (event.target!==input || doc.activeElement!==input)) {
      event.preventDefault(); event.stopPropagation();
      if(doc.activeElement!==input){input.focus({preventScroll:true}); input.select();}
    }
  });
  element.addEventListener('click', event => event.stopPropagation());
  // A readonly title or drag surface may prevent the browser's default focus
  // transfer. Explicitly leave a compact editor on a different pointer target.
  const leaveOnOutsidePointer = (event: PointerEvent) => {
    if (doc.activeElement === input && event.button === 0 && !event.composedPath().includes(element)) input.blur();
  };
  input.addEventListener('focus', () => doc.addEventListener('pointerdown', leaveOnOutsidePointer, true));
  input.addEventListener('blur', () => doc.removeEventListener('pointerdown', leaveOnOutsidePointer, true));
  input.addEventListener('focus', () => { if (!changed && state) startedHeads = [...state.revision]; resizeDraft(); if (!input.readOnly) input.select(); });
  input.addEventListener('input', () => {
    if (!changed && state) startedHeads = [...state.revision];
    changed = true; failed = false; draftGeneration++; resizeDraft(); refreshDisplay();
    input.removeAttribute('aria-invalid'); element.classList.remove('is-unsaved');
  });
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('keydown', event => {
    if (composing || event.isComposing || event.key === 'Process') return;
    if (event.key === 'Escape') {
      event.stopPropagation(); event.preventDefault();
      draftGeneration++; reset(); input.blur();
    } else if (event.key === 'Enter') {
      event.stopPropagation(); event.preventDefault(); input.blur();
    }
  });
  input.addEventListener('blur', () => { void save(); });
  element.hidden = true;
  return { element, input, update(next) {
    if (!next && doc.activeElement === input) input.blur();
    state = next;
    element.hidden = !next;
    if (!next) return;
    input.readOnly = Boolean(next.readonly);
    element.classList.toggle('is-editable', !next.readonly);
    goal.textContent = ` ${next.target}`;
    unit.textContent = ` ${next.unit}`;
    suffix.title = `${next.target} ${next.unit}`;
    input.setAttribute('aria-label', `当前完成量，目标 ${next.target} ${next.unit}`);
    element.classList.toggle('is-met', next.current >= next.target);
    if (!changed && !pending && doc.activeElement !== input) reset();
  }, dispose() {
    if (doc.activeElement === input) input.blur();
    disposed = true;
    doc.removeEventListener('pointerdown', leaveOnOutsidePointer, true);
    element.remove();
  } };
}
