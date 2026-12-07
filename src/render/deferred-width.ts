export function bindDeferredWidth(handle: HTMLElement, bounds: () => { width:number; min:number; max:number },
  commit: (width:number) => void, preview: (width:number) => void, enabled = () => true): () => void {
  let drag: { id:number; x:number; width:number; min:number; max:number } | undefined;
  const view = handle.ownerDocument.defaultView!;
  let frame = 0, pendingWidth = 0;
  const clamp = (n:number,min:number,max:number) => Math.round(Math.max(min,Math.min(max,n)));
  handle.tabIndex = 0;
  handle.setAttribute('role','separator'); handle.setAttribute('aria-orientation','vertical');
  const report = () => {
    const b = bounds();
    for (const [key,n] of [['min',b.min],['max',b.max],['now',b.width]] as const)
      handle.setAttribute('aria-value'+key,String(Math.round(n)));
    return b;
  };
  handle.addEventListener('focus',report);
  handle.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0 || !enabled()) return;
    e.preventDefault(); drag = {id:e.pointerId,x:e.clientX,...report()};
    handle.setPointerCapture(e.pointerId); handle.classList.toggle('is-guiding',true);
  });
  handle.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    pendingWidth = clamp(drag.width + e.clientX - drag.x, drag.min, drag.max);
    if (!frame) frame = view.requestAnimationFrame(() => {
      frame = 0;
      preview(pendingWidth);
    });
  });
  const finish = (width?: number) => {
    if (!drag) return;
    const original = drag;
    drag = undefined;
    view.cancelAnimationFrame(frame);
    frame = 0;
    handle.classList.remove('is-guiding');
    if (handle.hasPointerCapture(original.id)) handle.releasePointerCapture(original.id);
    if (width === undefined) preview(original.width);
    else commit(width);
  };
  handle.addEventListener('pointerup', e => {
    if (drag?.id === e.pointerId) finish(clamp(drag.width + e.clientX - drag.x, drag.min, drag.max));
  });
  const cancel = (e: PointerEvent) => { if (drag?.id === e.pointerId) finish(); };
  handle.addEventListener('pointercancel', cancel);
  handle.addEventListener('lostpointercapture', cancel);
  handle.addEventListener('keydown', e=>{
    if (!enabled() || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
    e.preventDefault(); const b=report();
    const width=clamp(e.key==='Home'?b.min:e.key==='End'?b.max:b.width+(e.key==='ArrowLeft'?-16:16),b.min,b.max);
    handle.setAttribute('aria-valuenow',String(width)); commit(width);
  });
  return () => finish();
}
