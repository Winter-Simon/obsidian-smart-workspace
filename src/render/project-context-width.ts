/** Live geometry is transient. The workspace preference changes only on a
 * completed drag or keyboard adjustment; cancel/dispose restores the saved width. */
export function bindContextWidth(handle: HTMLElement, layout: HTMLElement, rail: HTMLElement,
  saved: () => number, commit: (width: number) => void) {
  const win=layout.ownerDocument.defaultView!;
  const paint=(width:number)=>{
    layout.style.setProperty('--sw-context-width',width+'px');
    handle.setAttribute('aria-valuenow',String(width));
  };
  const bounds=()=>{
    const max=Math.min(560,Math.floor(layout.clientWidth*.46)),min=Math.min(172,max);
    handle.setAttribute('aria-valuemin',String(min));
    handle.setAttribute('aria-valuemax',String(max));
    return {min,max,width:Math.round(rail.getBoundingClientRect().width)};
  };
  type Drag=ReturnType<typeof bounds> & {id:number;x:number};
  let drag:Drag|undefined,frame=0,next=0;
  const clamp=(n:number,b:ReturnType<typeof bounds>)=>Math.round(Math.max(b.min,Math.min(b.max,n)));
  const stop=(width?:number)=>{
    if(!drag)return;
    const id=drag.id;
    drag=undefined;
    if(frame){win.cancelAnimationFrame(frame);frame=0;}
    paint(width??saved());
    if(width!==undefined && width!==saved())commit(width);
    layout.classList.toggle('is-context-resizing',false);
    if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
  };
  handle.tabIndex=0;handle.setAttribute('role','separator');handle.setAttribute('aria-orientation','vertical');
  paint(saved());
  handle.addEventListener('focus',()=>handle.setAttribute('aria-valuenow',String(bounds().width)));
  handle.addEventListener('pointerdown',e=>{
    if(drag||handle.hidden||e.button!==0)return;
    e.preventDefault();
    drag={...bounds(),x:e.clientX,id:e.pointerId};
    layout.classList.toggle('is-context-resizing',true);
    paint(drag.width);handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    next=clamp(drag.width+e.clientX-drag.x,drag);
    if(!frame)frame=win.requestAnimationFrame(()=>{frame=0;paint(next);});
  });
  handle.addEventListener('pointerup',e=>{
    if(drag?.id===e.pointerId)stop(clamp(drag.width+e.clientX-drag.x,drag));
  });
  for(const event of ['pointercancel','lostpointercapture'] as const)
    handle.addEventListener(event,e=>{if(drag?.id===e.pointerId)stop();});
  handle.addEventListener('keydown',e=>{
    if(handle.hidden||drag||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    const b=bounds(),width=clamp(e.key==='Home'?b.min:e.key==='End'?b.max:b.width+(e.key==='ArrowLeft'?-16:16),b);
    paint(width);if(width!==saved())commit(width);
  });
  return ()=>stop();
}
