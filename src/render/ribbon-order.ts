import { isRendererRecord } from '../utils/desktop-runtime';

type Item = { buttonEl?: HTMLElement; hidden?: boolean };
type Ribbon = { items: Item[]; onChange(save: boolean): void };

function canReorder(host: unknown): host is Ribbon {
  return isRendererRecord(host) && Array.isArray(host.items) &&
    host.items.every(isRendererRecord) && typeof host.onChange === 'function';
}

// Hit test the original slot centers, independent of the direction of travel.
// Returning the source means "same visible slot", including gaps with hidden items.
export function ribbonInsertion<T>(rows: readonly { item: T; center: number }[], source: T, y: number): T | undefined {
  const index = rows.findIndex(row => row.item === source);
  if (index < 0) return source;
  const next = rows.findIndex(row => row.item !== source && row.center > y);
  if (next === index + 1 || (next < 0 && index === rows.length - 1)) return source;
  return rows[next]?.item;
}

export function moveRibbonItem<T>(items: T[], source: T, before: T | undefined): boolean {
  const from = items.indexOf(source);
  const to = before === undefined ? items.length : items.indexOf(before);
  if (from < 0 || to < 0 || from === to || from + 1 === to) return false;
  items.splice(from, 1);
  items.splice(to > from ? to - 1 : to, 0, source);
  return true;
}

/** The native drag moves to a row, making a downward drop on its top half
 * land below it. Own only mouse drags starting on our page icons. Let the
 * native ribbon save and display the order, including interleaved actions. */
export function bindRibbonOrder(action: HTMLElement, ribbon: unknown): () => void {
  const doc = action.ownerDocument, win = doc.defaultView;
  let cancel: (() => void) | undefined;
  let suppressClick = false;
  const click = (e: MouseEvent) => {
    if (suppressClick && e.detail) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    suppressClick = false;
  };
  const start = (down: PointerEvent) => {
    if (!win || !down.isPrimary || down.pointerType !== 'mouse' || down.button !== 0 ||
        down.defaultPrevented || down.ctrlKey || down.altKey || down.metaKey || down.shiftKey) return;
    cancel?.();
    suppressClick = false;
    const dock = action.parentElement;
    if (!dock?.matches('.side-dock-actions') || !canReorder(ribbon)) return;
    const rows = ribbon.items.flatMap(item => {
      const el = item.buttonEl;
      if (!el || item.hidden || el.parentElement !== dock) return [];
      const box = el.getBoundingClientRect();
      return box.height && box.width && el.checkVisibility({ checkVisibilityCSS: true })
        ? [{ item, box, center: box.top + box.height / 2 }] : [];
    }).sort((a,b) => a.center - b.center);
    const source = rows.find(row => row.item.buttonEl === action);
    if (!source || rows.length < 2) return;
    down.stopImmediatePropagation();
    const initial = ribbon.items.slice();
    const bounds = dock.getBoundingClientRect(), scroll = dock.scrollTop;
    const life = new win.AbortController();
    const options = { capture: true, signal: life.signal };
    let marker: HTMLElement | undefined;
    let frame = 0;
    let pointer = down;
    let before: Item | undefined = source.item;
    function preview() {
      frame = 0;
      if (!marker) return;
      const y = pointer.clientY;
      const inside = pointer.clientX >= bounds.left - 18 && pointer.clientX <= bounds.right + 18 &&
        y >= bounds.top - 18 && y <= bounds.bottom + 18;
      if (inside && dock!.scrollHeight > dock!.clientHeight) {
        const delta = y < bounds.top + 15 ? -5 : y > bounds.bottom - 15 ? 5 : 0;
        const prev = dock!.scrollTop;
        if (delta) dock!.scrollTop += delta;
        if (prev !== dock!.scrollTop) frame = win!.requestAnimationFrame(preview);
      }
      const shift = dock!.scrollTop - scroll;
      before = inside ? ribbonInsertion(rows,source!.item,y + shift) : source!.item;
      marker.hidden = before === source!.item;
      const target = rows.find(r => r.item === before);
      const edge = target ? target.box.top - 3 : rows[rows.length - 1].box.bottom + 3;
      marker.style.top = (edge - shift - 1) + 'px';
      action.style.setProperty('--sws-ribbon-drag-y', (y - down.clientY + shift) + 'px');
    }
    const end = () => {
      life.abort();
      if (frame) win.cancelAnimationFrame(frame);
      marker?.remove();
      action.classList.remove('sws-ribbon-dragging');
      action.style.removeProperty('--sws-ribbon-drag-y');
      if (action.hasPointerCapture(down.pointerId)) action.releasePointerCapture(down.pointerId);
      cancel = undefined;
    };
    cancel = end;
    win.addEventListener('pointermove', e => {
      if (e.pointerId !== down.pointerId) return;
      if (!(e.buttons & 1)) { end(); return; }
      if (!marker) {
        if (Math.abs(e.clientY - down.clientY) < 5) return;
        suppressClick = true;
        action.setPointerCapture(down.pointerId);
        action.classList.add('sws-ribbon-dragging');
        marker = doc.body.createDiv('sws-ribbon-drop-line');
        marker.setCssProps({ left: source.box.left + 'px', width: source.box.width + 'px' });
      }
      pointer = e;
      if (!frame) frame = win.requestAnimationFrame(preview);
    }, options);
    win.addEventListener('pointerup', e => {
      if (e.pointerId !== down.pointerId) return;
      if (frame) win.cancelAnimationFrame(frame);
      pointer = e;
      preview();
      end();
      if (marker && canReorder(ribbon) && initial.length === ribbon.items.length &&
          initial.every((item, i) => ribbon.items[i] === item) && moveRibbonItem(ribbon.items,source.item,before))
        ribbon.onChange(true);
    }, options);
    const lose = (e: PointerEvent) => { if (e.pointerId === down.pointerId) end(); };
    win.addEventListener('pointercancel',lose,options);
    action.addEventListener('lostpointercapture',lose,options);
    win.addEventListener('keydown',e => { if (e.key === 'Escape') end(); },options);
    win.addEventListener('blur',end,{signal: life.signal});
  };
  action.addEventListener('pointerdown',start,true);
  action.addEventListener('click',click,true);
  return () => {
    cancel?.();
    action.removeEventListener('pointerdown',start,true);
    action.removeEventListener('click',click,true);
  };
}
