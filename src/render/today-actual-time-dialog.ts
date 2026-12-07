import { createDetachedEl } from "../ui/create-detached-el";
export type ManualActualTimeResult = { kind: 'manual'; minutes: number } | { kind: 'skip' } | { kind: 'cancel' };
export type FocusUnavailableResult = 'retry' | 'continue' | 'cancel';

export interface ActualTimeDialogController {
  askManual(title: string, estimatedMinutes: number): Promise<ManualActualTimeResult>;
  askFocusUnavailable(status: 'loading' | 'error', message?: string): Promise<FocusUnavailableResult>;
  dispose(): void;
}

const style = `
.sws-actual-time-dialog{box-sizing:border-box;width:min(420px,calc(100vw - 32px));margin:auto;padding:0;border:1px solid var(--background-modifier-border,#e4e4e8);border-radius:12px;background:var(--background-primary,#fff)!important;color:var(--text-normal,#24242a);box-shadow:0 18px 54px rgba(20,20,28,.22);font:inherit;opacity:1!important}
.sws-actual-time-dialog::backdrop{background:rgba(20,22,28,.34)}
.sws-actual-time-dialog__body{padding:22px 24px 14px}.sws-actual-time-dialog h3{margin:0 0 8px;font-size:16px}.sws-actual-time-dialog p{margin:0 0 14px;color:var(--text-muted,#686872);font-size:13px;line-height:1.65}
.sws-actual-time-dialog label{display:grid;gap:6px;font-size:12px;color:var(--text-muted,#686872)}.sws-actual-time-dialog input{box-sizing:border-box;width:100%;height:38px;border:1px solid var(--background-modifier-border,#ddd);border-radius:8px;padding:6px 10px;background:var(--background-primary,#fff)!important;color:var(--text-normal,#222);font:inherit;opacity:1!important}
.sws-actual-time-dialog__actions{display:flex;justify-content:flex-end;gap:8px;padding:12px 24px 20px}.sws-actual-time-dialog button{min-height:30px;padding:4px 10px;border:1px solid var(--background-modifier-border,#ddd);border-radius:6px;background:var(--background-secondary,#f5f5f7)!important;color:var(--text-normal,#24242a);font:inherit;font-size:var(--font-ui-small,13px);box-shadow:none;cursor:pointer;opacity:1!important}.sws-actual-time-dialog button.mod-cta{border-color:var(--interactive-accent,#7164b3);background:var(--interactive-accent,#7164b3)!important;color:var(--text-on-accent,#fff)}
`;

export function mountActualTimeDialog(parent: HTMLElement): ActualTimeDialogController {
  const doc = parent.ownerDocument;
  const css = createDetachedEl(doc, 'style'); css.textContent = style; parent.append(css);
  let disposed = false;
  let active: { dialog: HTMLDialogElement; cancel(): void } | null = null;
  const create = <T>(cancelValue: T, build: (dialog: HTMLDialogElement, body: HTMLElement, actions: HTMLElement, finish: (value: T) => void) => void): Promise<T> => {
    if (disposed) return Promise.resolve(cancelValue);
    active?.cancel();
    const dialog = createDetachedEl(doc, 'dialog'); dialog.className = 'sws-actual-time-dialog';
    const body = createDetachedEl(doc, 'div'); body.className = 'sws-actual-time-dialog__body';
    const actions = createDetachedEl(doc, 'div'); actions.className = 'sws-actual-time-dialog__actions';
    dialog.append(body, actions); parent.append(dialog);
    const previous = doc.activeElement instanceof doc.defaultView!.HTMLElement ? doc.activeElement : null;
    return new Promise<T>(resolve => {
      let settled = false;
      const finish = (value: T) => {
        if (settled) return; settled = true;
        if (active?.dialog === dialog) active = null;
        if (dialog.open) dialog.close(); dialog.remove();
        if (previous?.isConnected) previous.focus({ preventScroll: true });
        resolve(value);
      };
      active = { dialog, cancel: () => finish(cancelValue) };
      build(dialog, body, actions, finish);
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(cancelValue); });
      dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault(); event.stopPropagation(); finish(cancelValue);
        }
      });
      try { dialog.showModal(); }
      catch { finish(cancelValue); }
    });
  };
  const button = (host: HTMLElement, text: string, action: () => void, primary = false) => {
    const item = createDetachedEl(doc, 'button'); item.type = 'button'; item.textContent = text;
    if (primary) item.className = 'mod-cta'; item.addEventListener('click', action); host.append(item); return item;
  };
  return {
    askManual(title, estimatedMinutes) {
      return create<ManualActualTimeResult>({ kind: 'cancel' }, (_dialog, body, actions, finish) => {
        const heading = createDetachedEl(doc, 'h3'); heading.textContent = '记录实际用时';
        const copy = createDetachedEl(doc, 'p'); copy.textContent = `「${title}」预计 ${estimatedMinutes} 分钟。可输入本次实际用时，也可跳过。`;
        const label = createDetachedEl(doc, 'label'); label.textContent = '实际分钟数';
        const input = createDetachedEl(doc, 'input'); input.type = 'number'; input.min = '1'; input.max = '10080'; input.step = '1'; input.placeholder = '例如 35'; label.append(input);
        body.append(heading, copy, label);
        button(actions, '取消', () => finish({ kind: 'cancel' }));
        button(actions, '跳过', () => finish({ kind: 'skip' }));
        const save = button(actions, '完成', () => {
          const minutes = input.valueAsNumber;
          if (!Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 10080) {
            input.setCustomValidity('请输入 1 至 10080 的整数分钟'); input.reportValidity(); return;
          }
          input.setCustomValidity(''); finish({ kind: 'manual', minutes });
        }, true);
        input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); save.click(); } });
        input.addEventListener('input', () => input.setCustomValidity(''));
        input.focus({ preventScroll: true });
      });
    },
    askFocusUnavailable(status, message) {
      return create<FocusUnavailableResult>('cancel', (_dialog, body, actions, finish) => {
        const heading = createDetachedEl(doc, 'h3'); heading.textContent = status === 'loading' ? '正在读取专注记录' : '专注记录暂不可用';
        const copy = createDetachedEl(doc, 'p'); copy.textContent = status === 'loading'
          ? '尚不能确认是否已有 Focus 实际用时。可重试，或不记录实际用时并完成。'
          : `${message || '读取失败'}。可重试，或不记录实际用时并完成。`;
        body.append(heading, copy);
        button(actions, '取消', () => finish('cancel'));
        button(actions, '不记录实际用时并完成', () => finish('continue'));
        const retry = button(actions, '重试', () => finish('retry'), true); retry.focus({ preventScroll: true });
      });
    },
    dispose() { disposed = true; active?.cancel(); css.remove(); }
  };
}
