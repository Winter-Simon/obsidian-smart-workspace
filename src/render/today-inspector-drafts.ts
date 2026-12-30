import { t } from '../i18n/messages';

export type DescriptionControl = Pick<HTMLTextAreaElement, 'value' | 'setAttribute' | 'addEventListener' | 'removeEventListener'>;
/** Shared Inspector description draft lifecycle. UI intent only; caller owns canonical
 * revisions, commands, persistence and any retained failed-command retry. */
export interface InspectorDescriptionDraftSnapshot {
  value: string;
  dirty: boolean;
  error: boolean;
  baseHeads: readonly string[];
  /** Last rejected write value, retained across ItemView remounts for verified recovery. */
  failedValue?: string;
}
export interface InspectorDescriptionDraftPort {
  confirmed(taskId: string): string | null;
  revision(taskId: string): readonly string[];
  write(taskId: string, value: string, heads: readonly string[]): Promise<{ eventId: string }>;
  /** The failed command MUST be retried before writing a newer draft. */
  failed(taskId: string): { commandId: string; value: string } | null;
  retry(commandId: string): Promise<{ eventId: string }>;
}
export interface InspectorDescriptionBinding {
  update(confirmed: string): void;
  flush(): Promise<void>;
  dispose(): void;
}
export interface InspectorDescriptionDraftSession {
  bind(taskId: string, textarea: DescriptionControl, status: HTMLElement, retry: HTMLButtonElement,
    onChange?: () => void): InspectorDescriptionBinding;
  snapshot(): ReadonlyArray<readonly [string, InspectorDescriptionDraftSnapshot]>;
  discard(taskId: string): void;
  flush(taskId?: string): Promise<void>;
  visitUnconfirmed(visit: (taskId: string, value: string) => void): void;
  dispose(): void;
}
interface RecordState {
  id: string;
  value: string;
  dirty: boolean;
  error: boolean;
  baseHeads: string[];
  saving: boolean;
  composing: boolean;
  timer?: number;
  pending?: Promise<void>;
  failedValue?: string;
  binding?: { textarea: DescriptionControl; status: HTMLElement; retry: HTMLButtonElement; onChange?: () => void; dispose?: () => void };
}
export function createInspectorDescriptionDraftSession(
  port: InspectorDescriptionDraftPort,
  initial: ReadonlyArray<readonly [string, InspectorDescriptionDraftSnapshot]> = [],
  debounceMs = 300
): InspectorDescriptionDraftSession {
  const records = new Map<string, RecordState>();
  let disposed = false;
  for (const [key, snapshot] of initial) {
    if (!key.endsWith('/description')) continue;
    const id = key.slice(0, -'/description'.length);
    records.set(id, { id, value: snapshot.value, dirty: snapshot.dirty,
      error: snapshot.error, baseHeads: [...snapshot.baseHeads], failedValue: snapshot.failedValue,
      saving: false, composing: false });
  }
  const cancelTimer = (record: RecordState) => {
    if (record.timer !== undefined) { window.clearTimeout(record.timer); record.timer = undefined; }
  };
  const paint = (record: RecordState) => {
    const binding = record.binding;
    if (!binding) return;
    binding.textarea.setAttribute('aria-invalid', String(record.error));
    // Deployment reads the same live editor state for Today and embedded
    // Project workbenches; this projection stores no additional draft value.
    binding.textarea.setAttribute('data-sws-draft-state', record.dirty || record.error || record.saving ? 'dirty' : 'clean');
    binding.status.textContent = record.error ? t('notes.saveError') : '';
    binding.retry.hidden = !record.error;
    binding.retry.disabled = record.saving;
  };
  // A generic Presenter retry can succeed without invoking the Inspector-local
  // retry button. Reconcile only against a newly confirmed canonical revision
  // containing the exact failed value; disappearance of failed(id) alone is NOT
  // evidence of persistence (it might have been discarded or lost).
  const reconcile = (record: RecordState): boolean => {
    if (!record.error || record.pending || record.failedValue === undefined || port.failed(record.id)) return false;
    const confirmed = port.confirmed(record.id), heads = [...port.revision(record.id)];
    if (confirmed !== record.failedValue || heads.length === record.baseHeads.length &&
        heads.every((head, i) => head === record.baseHeads[i])) return false;
    record.baseHeads = heads;
    record.dirty = record.value !== confirmed;
    record.error = false;
    record.failedValue = undefined;
    paint(record);
    return true;
  };
  const save = (record: RecordState, retryFailed = false): Promise<void> => {
    reconcile(record);
    cancelTimer(record);
    if (disposed || record.composing || !record.dirty) return record.pending ?? Promise.resolve();
    if (record.pending) return record.pending;
    const failed = port.failed(record.id);
    if ((record.error || failed) && !retryFailed) {
      if (failed) record.failedValue = failed.value;
      record.error = true; paint(record); return Promise.resolve();
    }
    if (!record.error && !failed && record.failedValue === undefined && record.value === port.confirmed(record.id)) {
      const heads = port.revision(record.id);
      if (heads.length === record.baseHeads.length && heads.every((head, i) => head === record.baseHeads[i])) {
        record.dirty = false;
        paint(record);
        return Promise.resolve();
      }
    }
    const value = failed?.value ?? record.value;
    if (failed) record.failedValue = failed.value;
    record.saving = true; paint(record);
    // Defer the port call, so synchronous errors still complete through the same lifecycle.
    const pending = Promise.resolve().then(() =>
      failed ? port.retry(failed.commandId) : port.write(record.id, value, [...record.baseHeads])
    ).then(receipt => {
      if (!receipt || typeof receipt.eventId !== 'string' || !receipt.eventId)
        throw Error('Description write has no confirmed receipt');
      record.baseHeads = [receipt.eventId];
      if (record.value === value) record.dirty = false;
      record.error = false;
      record.failedValue = undefined;
    }).catch(() => {
      // The user-visible draft remains untouched even when the Writer rejects.
      record.failedValue = port.failed(record.id)?.value ?? value;
      record.error = true;
    }).finally(() => {
      record.saving = false; record.pending = undefined; paint(record);
      // An edit made while a prior value was pending must be saved after the receipt.
      if (!disposed && record.dirty && !record.error && !record.composing)
        void save(record);
    });
    record.pending = pending;
    return pending;
  };
  const schedule = (record: RecordState) => {
    cancelTimer(record);
    if (disposed || record.error || record.composing || record.pending) return;
    record.timer = window.setTimeout(() => { record.timer = undefined; void save(record); }, debounceMs);
  };
  return {
    bind(id, textarea, status, retry, onChange) {
      if (disposed) throw Error('Inspector draft session disposed');
      const current = port.confirmed(id);
      const record = records.get(id) ?? { id, value: current ?? '', dirty: false, error: false,
        baseHeads: [...port.revision(id)], saving: false, composing: false };
      records.set(id, record);
      if (record.binding) throw Error('A description editor is already bound to this task');
      const recovered = reconcile(record);
      record.binding = { textarea, status, retry, onChange };
      textarea.value = record.value; paint(record);
      if (recovered && record.dirty) schedule(record);
      const onInput = () => {
        if (disposed) return;
        reconcile(record);
        if (!record.dirty && !record.pending && !record.error) record.baseHeads = [...port.revision(id)];
        record.value = textarea.value; record.dirty = true;
        // Never bypass a retained failed canonical command with a fresh patch.
        const failed = port.failed(id);
        if (failed) { record.error = true; record.failedValue = failed.value; }
        paint(record); schedule(record); onChange?.();
      };
      const onStart = () => { record.composing = true; cancelTimer(record); };
      const onEnd = () => { record.composing = false; schedule(record); };
      const onBlur = () => { if (!record.composing) void save(record); };
      const onKey = (event: KeyboardEvent) => {
        if (record.composing || event.isComposing || event.key === 'Process') return;
        if (event.key !== 'Escape') return;
        event.preventDefault(); event.stopPropagation();
        if (record.saving || record.error || port.failed(id)) return;
        cancelTimer(record);
        const confirmed = port.confirmed(id);
        if (confirmed === null) return;
        record.value = confirmed; record.dirty = false;
        record.baseHeads = [...port.revision(id)];
        textarea.value = confirmed; paint(record); onChange?.();
      };
      const onRetry = () => { if (!disposed && !record.saving) void save(record, true); };
      textarea.addEventListener('input', onInput);
      textarea.addEventListener('compositionstart', onStart);
      textarea.addEventListener('compositionend', onEnd);
      textarea.addEventListener('blur', onBlur);
      textarea.addEventListener('keydown', onKey);
      retry.addEventListener('click', onRetry);
      let detached = false;
      const detach = () => {
        if (detached) return;
        detached = true;
        textarea.removeEventListener('input', onInput);
        textarea.removeEventListener('compositionstart', onStart);
        textarea.removeEventListener('compositionend', onEnd);
        textarea.removeEventListener('blur', onBlur);
        textarea.removeEventListener('keydown', onKey);
        retry.removeEventListener('click', onRetry);
        record.binding = undefined;
        record.composing = false;
        // Switching Inspector must not drop a pending local edit.
        if (!disposed) void save(record);
        else cancelTimer(record);
      };
      record.binding.dispose = detach;
      return {
        update(confirmed) {
          if (detached || disposed) return;
          const recovered = reconcile(record);
          if (recovered && record.dirty && !record.composing) schedule(record);
          if (!record.dirty && !record.saving && !record.error) {
            record.value = confirmed;
            record.baseHeads = [...port.revision(id)];
            if (textarea.value !== confirmed) { textarea.value = confirmed; onChange?.(); }
          }
          paint(record);
        },
        flush: () => save(record),
        dispose: detach,
      };
    },
    snapshot() {
      return [...records].map(([id, record]) => [`${id}/description`, {
        value: record.value, dirty: record.dirty, error: record.error, baseHeads: [...record.baseHeads],
        ...(record.failedValue === undefined ? {} : { failedValue: record.failedValue })
      }] as const);
    },
    discard(id) {
      const record = records.get(id);
      if (!record || record.pending) return;
      cancelTimer(record);
      const confirmed = port.confirmed(id);
      if (confirmed === null) return;
      record.value = confirmed; record.dirty = false; record.error = false;
      record.failedValue = undefined;
      record.baseHeads = [...port.revision(id)];
      if (record.binding) { record.binding.textarea.value = confirmed; record.binding.onChange?.(); }
      paint(record);
    },
    visitUnconfirmed(visit) {
      for (const record of records.values()) {
        if (record.dirty || record.error || record.saving) visit(record.id, record.value);
      }
    },
    async flush(taskId) {
      if (disposed) throw Error('Inspector draft session disposed');
      for (let pass = 0; pass < 3; pass++) {
        const targets = taskId === undefined ? [...records.values()] : records.has(taskId) ? [records.get(taskId)!] : [];
        if (targets.some(record => record.composing)) break;
        await Promise.all(targets.map(record => save(record)));
        if (targets.every(record => !record.dirty && !record.saving && !record.error)) return;
      }
      throw Error('Unsubmitted editor draft retained; close acknowledgement refused');
    },
    dispose() {
      disposed = true;
      for (const record of records.values()) {
        record.binding?.dispose?.();
        cancelTimer(record);
        record.binding = undefined;
      }
    },
  };
}
