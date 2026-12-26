import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
/** Shared Task estimate control. UI state only; TodoStore remains the single fact owner. */
export interface TaskEstimatePickerOptions {
  value: number | null;
  onCommit(minutes: number | null): void;
  onDismiss?(): void;
  formatTriggerLabel?(minutes: number | null): string;
  compactWithin?: HTMLElement;
}
export interface TaskEstimatePickerController {
  open(): void;
  update(minutes: number | null): void;
  dispose(retainView?: boolean): void;
}

const style = `
/* Visual isolation: Obsidian themes may apply heavy button/input defaults. */
.sws-today-clock-anchor { display:inline-flex; align-items:center; max-width:100%; }
.sws-today-clock-anchor > button.sws-today-clock-toggle {
  display:inline-flex; align-items:center; justify-content:flex-end; gap:7px; min-width:0; height:31px; min-height:31px;
  box-sizing:border-box; padding:3px 8px; border:0; border-radius:6px;
  background:transparent; box-shadow:none; background-image:none;
  color:var(--text-muted,#777580); cursor:pointer; font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;
  font-size:12px; font-weight:520; line-height:20px; white-space:nowrap;
}
.sws-today-clock-toggle:hover,.sws-today-clock-toggle[aria-expanded="true"] {
  color:var(--text-normal,#33323b); background:var(--background-modifier-hover,#f5f4f8);
}
.sws-today-clock-toggle svg { display:block; width:15px; height:15px; flex:none; stroke:currentColor; }
.sws-today-clock-toggle .sws-today-clock-chevron { width:13px; height:13px; color:#b7b3bf; transition:transform .16s; }
.sws-today-clock-toggle[aria-expanded="true"] .sws-today-clock-chevron { transform:rotate(180deg); }
.sws-today-clock-toggle.is-unset { color:var(--text-muted,#8d8b95); }
.sws-today-clock-picker {
  box-sizing:border-box; z-index:100000; position:fixed; width:292px; max-width:calc(100vw - 16px);
  padding:13px 14px 11px; border:1px solid #eae8ef; border-radius:10px;
  background:#fff !important; background-image:none !important; opacity:1 !important;
  backdrop-filter:none !important; color:#2c2937;
  box-shadow:0 12px 38px rgba(30,25,52,.11),0 2px 8px rgba(30,25,52,.035);
  font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif !important; font-size:12px;
  font-weight:400; line-height:1.35; letter-spacing:0; isolation:isolate;
}
.sws-today-clock-picker[hidden] { display:none !important; }
.sws-today-clock-picker button {
  all:unset; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center;
  cursor:pointer; font-family:inherit !important; font-weight:inherit; line-height:1; text-align:center;
}
.sws-today-clock-picker input {
  box-sizing:border-box; font-family:inherit !important; box-shadow:none !important;
  background-image:none !important; line-height:1.3;
}
.sws-today-clock-toggle:focus-visible, .sws-today-clock-picker button:focus-visible,
.sws-today-clock-picker input:focus-visible { outline:2px solid #8c81d6 !important; outline-offset:2px; }
.sws-today-clock-head { display:flex; align-items:center; justify-content:space-between; min-height:23px; margin-bottom:6px; }
.sws-today-clock-title { font-size:12px; font-weight:600; letter-spacing:.015em; }
.sws-today-clock-dismiss { width:22px; height:22px; border-radius:5px !important;
  color:#92909c !important; font-size:18px !important; background:transparent !important; }
.sws-today-clock-dismiss:hover { color:#403e49 !important; background:#f5f4f8 !important; }
.sws-today-clock-step { width:27px; height:27px; border-radius:7px !important;
  background:transparent !important; color:#7f7b8e !important; font-size:19px !important; }
.sws-today-clock-step:hover { background:#f3f1f7 !important; color:#393441 !important; }
.sws-today-clock-shortcuts { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:4px; margin-bottom:9px; }
.sws-today-clock-shortcuts button { min-width:0; height:28px; border:0 !important; border-radius:6px !important;
  background:transparent !important; color:#6f6b78 !important; font-size:11px !important;
  font-variant-numeric:tabular-nums; }
.sws-today-clock-shortcuts button:hover { background:#f4f2f8 !important; }
.sws-today-clock-shortcuts button.is-selected { background:#f0edf9 !important; color:#6e5cb0 !important; font-weight:600; }
.sws-today-clock-footer { display:flex; align-items:center; justify-content:space-between; gap:8px;
  padding-top:9px; border-top:1px solid #f1eff4; }
.sws-today-clock-clear { flex:none; padding:6px 0 !important; font-size:11px !important;
  color:#a09ca7 !important; background:transparent !important; }
.sws-today-clock-clear:hover { color:#736a91 !important; }
.sws-today-clock-custom { display:flex; align-items:center; justify-content:flex-end; gap:6px; min-width:0; margin:0; }
.sws-today-clock-custom-label { position:absolute; width:1px; height:1px; overflow:hidden;
  clip:rect(0,0,0,0); white-space:nowrap; }
.sws-today-clock-custom input { box-sizing:border-box; width:62px; height:29px; min-width:0;
  border:1px solid #e9e6ef !important; border-radius:6px; padding:4px 5px;
  background:#fff !important; color:#3a3742 !important; font-size:11px !important; text-align:center; }
.sws-today-clock-custom input:hover { border-color:#c6bedc !important; }
.sws-today-clock-custom input:focus { border-color:#a9a0d0 !important; }
.sws-today-clock-custom input:focus-visible { outline:none !important; box-shadow:0 0 0 2px rgba(116,105,184,.13) !important; }
.sws-today-clock-apply { height:29px; padding:0 10px !important; border:0 !important;
  border-radius:6px !important; background:#7469b8 !important; color:#fff !important;
  font-size:11px !important; font-weight:500 !important; }
.sws-today-clock-apply:hover { background:#6459a8 !important; }
.theme-dark .sws-today-clock-picker { background:#24242b !important; border-color:#42404d; color:#efedf4; }
.theme-dark .sws-today-clock-dismiss { color:#9c98a7 !important; }
.theme-dark .sws-today-clock-dismiss:hover,.theme-dark .sws-today-clock-step:hover { background:#363440 !important; color:#ebe6f3 !important; }
.theme-dark .sws-today-clock-step { color:#aaa5b6 !important; }
.theme-dark .sws-today-clock-shortcuts button { color:#bcb7c8 !important; }
.theme-dark .sws-today-clock-shortcuts button:hover { background:#34323e !important; }
.theme-dark .sws-today-clock-shortcuts button.is-selected { background:#403954 !important; color:#e1d8f9 !important; }
.theme-dark .sws-today-clock-footer { border-color:#3b3945; }
.theme-dark .sws-today-clock-custom input { background:#2c2a34 !important; color:#efedf4 !important; border-color:#4c4758 !important; }

.sws-today-clock-picker { padding:13px 14px 11px; }
.sws-today-clock-head { margin-bottom:12px; min-height:18px; }
.sws-today-clock-sub { font-size:10px; color:#aaa7b2; }
.sws-today-clock-status { font-size:10.5px; color:#aaa7b2; }
.sws-today-clock-shortcuts { gap:5px; margin-bottom:12px; }
.sws-today-clock-shortcuts button { height:35px !important; min-height:35px !important; background:#f6f6f8 !important; border-radius:7px !important; font-size:12px !important; font-weight:550; }
/* A2 typography is intentionally independent of Obsidian themes. */
.sws-today-clock-picker :is(button,input,.sws-today-clock-title,.sws-today-clock-sub,.sws-today-clock-custom-label,.sws-today-clock-status) {
  font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif !important;
  font-variant-numeric:tabular-nums;
}
.sws-today-clock-shortcuts button { line-height:35px !important; letter-spacing:0 !important; text-shadow:none !important; }
.sws-today-clock-title { font-size:12px !important; font-weight:640 !important; line-height:18px !important; }
.sws-today-clock-sub { font-size:10px !important; line-height:16px !important; }
.sws-today-clock-shortcuts button.is-selected { background:#ece8f8 !important; color:#6554a6 !important; box-shadow:inset 0 0 0 1px rgba(129,113,197,.13); }
.sws-today-clock-custom { padding-top:11px; border-top:1px solid #eeedf1; gap:7px; }
.sws-today-clock-custom-label { position:static; width:auto; height:auto; overflow:visible; clip:auto; margin-right:auto; font-size:11px; color:#9694a0; }
.sws-today-clock-custom input { width:70px; height:31px !important; min-height:31px !important; padding:0 8px; font-size:12px !important; }
.sws-today-clock-apply { height:31px !important; min-height:31px !important; padding:0 11px !important; }
.sws-today-clock-footer { margin-top:9px; padding-top:0; border:0; min-height:23px; }
.sws-today-clock-picker .sws-today-clock-clear { min-height:24px; padding:4px 7px !important; border-radius:5px; font-size:10.5px !important; box-shadow:none; }
.sws-today-clock-picker .sws-today-clock-clear:hover { background:var(--background-modifier-hover,#f5f4f8); }
.theme-dark .sws-today-clock-shortcuts button { background:#34333c !important; }
.theme-dark .sws-today-clock-custom { border-color:#41404a; }

.sws-today-clock-picker.is-compact {
  padding:10px 12px; border-radius:8px; border-color:var(--background-modifier-border,#eae8ef);
  background:var(--background-primary,#fff) !important; color:var(--text-normal,#2c2937);
  box-shadow:0 6px 20px rgba(0,0,0,.12);
}
.sws-today-clock-picker.is-compact :is(button,input,.sws-today-clock-title,.sws-today-clock-sub,.sws-today-clock-custom-label) {
  font-family:var(--sws-estimate-font,inherit) !important;
  font-size:var(--sws-estimate-size,12px) !important;
  font-weight:400 !important;
}
.sws-today-clock-picker.is-compact .sws-today-clock-head { gap:6px; flex-wrap:wrap; margin-bottom:8px; }
.sws-today-clock-picker.is-compact .sws-today-clock-head-actions { display:flex; align-items:center; gap:6px; }
.sws-today-clock-picker.is-compact .sws-today-clock-sub,
.sws-today-clock-picker.is-compact .sws-today-clock-custom-label { color:var(--text-muted,#777580); }
.sws-today-clock-picker.is-compact .sws-today-clock-shortcuts { gap:4px; margin-bottom:8px; }
.sws-today-clock-picker.is-compact .sws-today-clock-shortcuts button {
  height:29px !important; min-height:29px !important; line-height:1 !important;
  background:var(--background-secondary,#f5f4f8) !important; color:var(--text-normal,#2c2937) !important;
}
.sws-today-clock-picker.is-compact .sws-today-clock-shortcuts button:hover {
  background:var(--background-modifier-hover,#ece8f8) !important;
}
.sws-today-clock-picker.is-compact .sws-today-clock-shortcuts button.is-selected {
  color:var(--text-accent,#6554a6) !important; box-shadow:inset 0 0 0 1px currentColor;
}
.sws-today-clock-picker.is-compact .sws-today-clock-custom {
  display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:6px; padding:0; border:0;
}
.sws-today-clock-picker.is-compact .sws-today-clock-custom input {
  width:100%; background:var(--background-primary,#fff) !important; color:var(--text-normal,#2c2937) !important;
  border-color:var(--background-modifier-border,#e9e6ef) !important;
}
.sws-today-clock-picker.is-compact :is(button.sws-today-clock-apply,button.sws-today-clock-clear) {
  padding:0 6px !important; border-radius:6px; color:var(--text-accent,#6554a6) !important;
  background:transparent !important;
}
.sws-today-clock-picker.is-compact :is(button.sws-today-clock-apply,button.sws-today-clock-clear):hover {
  background:var(--background-modifier-hover,#ece8f8) !important;
}
.sws-today-clock-picker button[hidden] { display:none !important; }
.sws-today-clock-head-actions{display:flex;align-items:center;gap:6px;margin-inline-start:auto}
.sws-today-clock-picker .sws-today-clock-unit{font-weight:550!important;color:var(--text-muted,#777580)!important;min-width:34px;min-height:24px;border-radius:5px!important;font-variant-numeric:tabular-nums}
.sws-today-clock-unit:hover{background:var(--background-modifier-hover,#f5f4f8)!important}
.sws-today-clock-picker :is(.sws-today-clock-apply,.sws-today-clock-clear){width:28px;min-width:28px;padding:0!important;color:var(--text-muted,#777580)!important;background:transparent!important}
.sws-today-clock-picker :is(.sws-today-clock-apply,.sws-today-clock-clear) svg{width:16px;height:16px;flex:none}
.sws-today-clock-picker .sws-today-clock-apply{color:var(--text-accent,#6554a6)!important}
.sws-today-clock-picker .sws-today-clock-clear:hover{color:var(--text-normal,#33323b)!important}
.sws-today-clock-units{display:inline-flex;align-items:center;gap:2px}
.sws-today-clock-picker .sws-today-clock-unit.is-selected{background:color-mix(in srgb,var(--interactive-accent,#897bc7) 14%,transparent)!important;color:var(--text-normal,#33323b)!important}
.sws-today-clock-picker:is(.is-compact,:not(.is-compact)) .sws-today-clock-shortcuts button{border:0!important;background:transparent!important;box-shadow:none!important;color:var(--text-normal,#33323b)!important}
.sws-today-clock-picker:is(.is-compact,:not(.is-compact)) .sws-today-clock-shortcuts button:hover{background:var(--background-modifier-hover,#f4f2f8)!important}
.sws-today-clock-picker:is(.is-compact,:not(.is-compact)) .sws-today-clock-shortcuts button.is-selected{background:color-mix(in srgb,var(--interactive-accent,#897bc7) 18%,transparent)!important;color:var(--text-accent,#6554a6)!important;box-shadow:none!important}
.sws-today-clock-picker.is-compact button.sws-today-clock-clear{color:var(--text-muted,#777580)!important}
`;

export function mountTaskEstimatePicker(parent: HTMLElement, options: TaskEstimatePickerOptions): TaskEstimatePickerController {
  const doc = parent.ownerDocument, win = doc.defaultView!;
  const css = createDetachedEl(doc, 'style'); css.textContent = style; parent.append(css);
  const boundary = options.compactWithin;
  const compact = boundary !== undefined;
  let boundaryObserver: ResizeObserver | undefined;
  let minutes = options.value, draft = minutes, disposed = false, opened = false;
  let unit: "min" | "h" = minutes !== null && minutes >= 60 && minutes % 30 === 0 ? "h" : "min";
  const anchor = createDetachedEl(doc, 'div'); anchor.className = 'sws-today-clock-anchor'; parent.append(anchor);
  const toggle = createDetachedEl(doc, 'button'); toggle.type = 'button'; toggle.className = 'sws-today-clock-toggle';
  toggle.setAttribute('aria-label', t('estimate.time')); toggle.setAttribute('aria-expanded', 'false');
  anchor.append(toggle);
  const svgNS = 'http://www.w3.org/2000/svg';
  const symbol = doc.createElementNS(svgNS, 'svg');
  symbol.setAttribute('viewBox', '0 0 24 24'); symbol.setAttribute('fill', 'none');
  symbol.setAttribute('stroke', 'currentColor'); symbol.setAttribute('stroke-width', '1.7');
  symbol.setAttribute('stroke-linecap', 'round'); symbol.setAttribute('stroke-linejoin', 'round');
  symbol.setAttribute('aria-hidden', 'true');
  const ring = doc.createElementNS(svgNS, 'circle'); ring.setAttribute('cx', '12'); ring.setAttribute('cy', '12'); ring.setAttribute('r', '9');
  const hands = doc.createElementNS(svgNS, 'path'); hands.setAttribute('d', 'M12 7v5l3.5 2');
  symbol.append(ring, hands);
  const label = createDetachedEl(doc, 'span');
  const chevron = doc.createElementNS(svgNS, 'svg'); chevron.classList.add('sws-today-clock-chevron');
  chevron.setAttribute('viewBox', '0 0 24 24'); chevron.setAttribute('fill', 'none');
  chevron.setAttribute('stroke', 'currentColor'); chevron.setAttribute('stroke-width', '1.65');
  chevron.setAttribute('stroke-linecap', 'round'); chevron.setAttribute('stroke-linejoin', 'round');
  chevron.setAttribute('aria-hidden', 'true');
  const chevronPath = doc.createElementNS(svgNS, 'path'); chevronPath.setAttribute('d', 'm6 9 6 6 6-6');
  chevron.append(chevronPath); toggle.append(symbol, label, chevron);
  const popup = createDetachedEl(doc, 'div'); popup.className = 'sws-today-clock-picker';
  popup.classList.toggle('is-compact', compact);
  popup.setAttribute('role', 'dialog'); popup.setAttribute('aria-label', t('estimate.picker'));
  toggle.setAttribute('aria-haspopup', 'dialog');
  popup.hidden = true; doc.body.append(popup);
  const head = createDetachedEl(doc, 'div'); head.className = 'sws-today-clock-head';
  const makeButton = (host: HTMLElement, cls: string, text: string, name: string, callback: () => void) => {
    const button = createDetachedEl(doc, 'button'); button.type = 'button'; button.className = cls;
    button.textContent = text; button.setAttribute('aria-label', name); button.addEventListener('click', callback);
    host.append(button); return button;
  };
  const close = (restoreFocus = false, dismiss = true) => {
    if (!opened) return;
    opened = false; popup.hidden = true; toggle.setAttribute('aria-expanded', 'false');
    boundaryObserver?.disconnect();
    doc.removeEventListener('pointerdown', outside, true);
    doc.removeEventListener('keydown', onKeydown, true);
    win.removeEventListener('resize', position); win.removeEventListener('scroll', position, true);
    draft = minutes;
    if (restoreFocus && toggle.isConnected) toggle.focus({ preventScroll:true });
    if (dismiss) options.onDismiss?.();
  };
  const headingActions = createDetachedEl(doc, 'span'); headingActions.className = 'sws-today-clock-head-actions';
  const unitGroup=createDetachedEl(doc, 'div'); unitGroup.className='sws-today-clock-units'; unitGroup.setAttribute('role','group'); unitGroup.setAttribute('aria-label',t('estimate.unit')); head.append(unitGroup);
  const selectUnit = (next: 'min'|'h') => {
    if (unit===next) return;
    if ((input.value !== '' || input.validity.badInput) && draft === null) { input.setCustomValidity(t('estimate.invalid')); input.reportValidity(); return; }
    unit = next;
    renderUnits(); renderDraft(); position();
  };
  const minuteButton=makeButton(unitGroup,'sws-today-clock-unit','min',t('estimate.switchMinutes'),()=>selectUnit('min'));
  const hourButton=makeButton(unitGroup,'sws-today-clock-unit','h',t('estimate.switchHours'),()=>selectUnit('h'));
  head.append(headingActions);
  const shortcuts = createDetachedEl(doc, 'div'); shortcuts.className = 'sws-today-clock-shortcuts';
  const presets = new Map<number, HTMLButtonElement>();

  const custom = createDetachedEl(doc, 'form'); custom.className = 'sws-today-clock-custom';
  const customLabel = createDetachedEl(doc, 'label'); customLabel.className = 'sws-today-clock-custom-label';
  customLabel.textContent = 'or';
  const input = createDetachedEl(doc, 'input'); input.type = 'number'; input.min = '1'; input.max = '10080'; input.step = '1';
  input.setAttribute('aria-label',t('estimate.customMinutes'));
  if (!compact) input.placeholder = t('estimate.minutes');
  customLabel.htmlFor = 'sws-estimate-'+Math.random().toString(36).slice(2); input.id = customLabel.htmlFor;
  const apply = createDetachedEl(doc, 'button'); apply.type = 'submit'; apply.className = 'sws-today-clock-apply';
  apply.setAttribute('aria-label', t('estimate.confirm')); apply.title = t('estimate.confirmShort');
  custom.append(customLabel,input,apply);
  const footer = createDetachedEl(doc, 'div'); footer.className = 'sws-today-clock-footer';
  const clear = makeButton(headingActions, 'sws-today-clock-clear', '', t('estimate.clear'), () => commit(null));
  clear.title = t('estimate.clear');
  const glyph = (button: HTMLButtonElement, paths: string[]) => {
    const svg=doc.createElementNS(svgNS,'svg');
    for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
    for(const d of paths){const path=doc.createElementNS(svgNS,'path');path.setAttribute('d',d);svg.append(path)}button.append(svg);
  };
  glyph(clear,['M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6','M10 10v6M14 10v6']);
  glyph(apply,['m5 12 4 4L19 6']);
  const status = createDetachedEl(doc, 'span'); status.className = 'sws-today-clock-status'; footer.append(status);
  popup.append(head,shortcuts,custom);
  if (!compact) popup.append(footer);
  function parseDraft(): number | null {
    if (!input.value.trim()) return null;
    const value = Number(input.value) * (unit === 'h' ? 60 : 1), rounded = Math.round(value);
    return Number.isFinite(value) && Math.abs(value-rounded)<0.000001 && rounded>=1 && rounded<=10080 ? rounded : null;
  }
  function renderUnits() {
    for(const [button,value] of [[minuteButton,'min'],[hourButton,'h']] as const){button.classList.toggle('is-selected',unit===value);button.setAttribute('aria-pressed',String(unit===value));}
    input.min=unit==='min'?'1':String(1/60); input.max=unit==='min'?'10080':'168'; input.step=unit==='min'?'1':'any';
    input.setAttribute('aria-label',unit==='min'?t('estimate.customMinutes'):t('estimate.customHours')); input.placeholder=unit;
    input.value=draft===null?'':String(unit==='min'?draft:draft/60);input.setCustomValidity('');
    shortcuts.replaceChildren(); presets.clear();
    for(const n of unit==='min'?[20,30,45,60,90]:[1,1.5,2,2.5,3]){
      const value=unit==='min'?n:n*60;
      presets.set(value,makeButton(shortcuts,'',String(n),t(unit === 'min' ? 'estimate.presetMinutes' : 'estimate.presetHours', { count: n }),()=>commit(value)));
    }
  }
  function renderDraft() {
    if (!compact) status.textContent = draft === null ? t('estimate.presetHelp') : t('estimate.current', { count: draft });
    clear.hidden = minutes === null;
    for (const [n,button] of presets) {
      button.classList.toggle('is-selected',draft === n);
      button.setAttribute('aria-pressed',String(draft === n));
    }
  }
  function updateText() {
    label.textContent = options.formatTriggerLabel?.(minutes) ?? (minutes === null ? t('planner.noEstimate') : minutes+'min');
    toggle.classList.toggle('is-unset',minutes===null);
    if (!opened) draft = minutes;
    renderDraft();
  }
  function commit(next: number | null) {
    if (next === minutes) { close(true); return; }
    minutes = next;
    close(true, false); updateText(); options.onCommit(next);
  }
  function position() {
    if (!opened) return;
    const rect = toggle.getBoundingClientRect();
    const pane = boundary?.getBoundingClientRect();
    const leftLimit = Math.max(0,pane?.left ?? 0)+8;
    const rightLimit = Math.min(win.innerWidth,pane?.right ?? win.innerWidth)-8;
    const width = Math.max(0,Math.min(compact ? 256 : 292,rightLimit-leftLimit));
    const left = Math.max(leftLimit,Math.min(rightLimit-width,rect.right-width));
    popup.style.width = width+'px';
    popup.style.maxHeight = Math.max(0,win.innerHeight-16)+'px';
    const height = Math.min(popup.scrollHeight,Math.max(0,win.innerHeight-16));
    const above=rect.top-8, below=win.innerHeight-rect.bottom-8;
    const useAbove=above>=height+8 || (below<height+8 && above>=below);
    const proposed=useAbove?rect.top-height-8:rect.bottom+8;
    popup.style.left = left+'px';
    popup.style.top = Math.max(8,Math.min(win.innerHeight-height-8,proposed))+'px';
  }
  function outside(event: PointerEvent) {
    if (event.target instanceof win.Node && (popup.contains(event.target) || toggle.contains(event.target))) return;
    close();
  }
  function onKeydown(event: KeyboardEvent) {
    if (!opened || event.isComposing || event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation(); close(true);
  }
  const open = () => {
    if (disposed) return;
    if (opened) return;
    draft = minutes; renderUnits(); renderDraft();
    input.setCustomValidity('');
    opened = true; popup.hidden = false; toggle.setAttribute('aria-expanded','true');
    if (boundary) {
      const triggerFont = win.getComputedStyle(boundary);
      const taskSize = parseFloat(triggerFont.getPropertyValue('--sws-task-type'));
      const baseSize = Number.isFinite(taskSize)?taskSize:parseFloat(triggerFont.fontSize);
      popup.style.setProperty('--sws-estimate-font', triggerFont.fontFamily);
      popup.style.setProperty('--sws-estimate-size', Math.max(11,Math.min(16,Number.isFinite(baseSize)?baseSize:13))+'px');
      boundaryObserver ??= new ResizeObserver(position);
      boundaryObserver.observe(boundary);
    }
    position();
    doc.addEventListener('pointerdown',outside,true);
    doc.addEventListener('keydown',onKeydown,true);
    win.addEventListener('resize',position); win.addEventListener('scroll',position,true);
    input.focus({preventScroll:true}); input.select();
  };
  toggle.addEventListener('click', () => opened ? close(true) : open());
  input.addEventListener('input', () => {
    input.setCustomValidity('');
    draft = parseDraft();
    renderDraft();
  });
  custom.addEventListener('submit', event => {
    event.preventDefault(); if (!opened) return;
    const next = parseDraft();
    if (next === null) {
      input.setCustomValidity(unit==='min'?t('planner.invalidEstimate'):t('estimate.invalidHours')); input.reportValidity(); return;
    }
    input.setCustomValidity(''); commit(next);
  });
  renderUnits(); updateText();
  return {
    open,
    update(next) { minutes = next; if (opened && doc.activeElement !== input) { draft = next; renderUnits(); } updateText(); },
    dispose(retainView = false) {
      disposed = true; close(false, false); popup.remove();
      if (!retainView) { anchor.remove(); css.remove(); }
    },
  };
}
