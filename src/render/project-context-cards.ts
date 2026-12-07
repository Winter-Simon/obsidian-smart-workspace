import type { ProjectItem } from '../data/projects';
import type { ProjectContextStore } from '../data/project-context-store';

/** One observer per list. Invisible cards have no context body IO; repaint only invalidated previews. */
export function projectContextCards(root:HTMLElement,store:ProjectContextStore,remaining:(p:ProjectItem)=>number=()=>0){
  const visible=new Map<HTMLElement,ProjectItem>(), projects=new WeakMap<HTMLElement,ProjectItem>();
  const requests=new WeakMap<HTMLElement,number>();
  let disposed=false;
  async function paint(el:HTMLElement,p:ProjectItem){
    const token=(requests.get(el) ?? 0)+1;requests.set(el,token);
    const files=store.index.files(p.stableId);
    let text=files.length>1?'上下文关联冲突':'';
    if(files.length===1)try{text=await store.preview(files[0]) || text;}catch{text='上下文暂不可读取';}
    if(!text && !p.handoff?.trim()){const count=remaining(p);if(count>0)text=count+" 项待办";}
    if (!disposed && requests.get(el) === token && visible.has(el)) {
      el.setText(text);
      el.closest('.sws-project-card')?.classList.toggle('is-context-empty', !text && !p.handoff?.trim());
    }
  }
  const Observer = root.ownerDocument.defaultView?.IntersectionObserver ?? IntersectionObserver;
  const observer=new Observer(entries=>{
    for(const e of entries){
      const el=e.target as HTMLElement,p=projects.get(el);
      if(e.isIntersecting && p){visible.set(el,p);void paint(el,p);}else {visible.delete(el);if(!el.isConnected)observer.unobserve(el);}
    }
  });
  const off=store.listen(id=>{for(const [el,p] of visible)if(p.stableId===id)void paint(el,p);});
  return {mount(parent:HTMLElement,p:ProjectItem){
    parent.classList.add('has-context-summary');
    const card = parent.closest('.sws-project-card');
    card?.classList.add('has-context-summary');
    card?.classList.toggle('is-context-empty', !p.handoff?.trim());
    const summary=parent.createDiv({cls:'sws-context-summary',text:'',attr:{'data-sw063':'summary'}});
    if(p.handoff?.trim())parent.createDiv({cls:'sws-context-handoff',text:'交接 · '+p.handoff.slice(0,160)});
    projects.set(summary,p);observer.observe(summary);
  },dispose(){disposed=true;observer.disconnect();visible.clear();off();}};
}
