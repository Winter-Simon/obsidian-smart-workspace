import { isRendererRecord } from "../utils/desktop-runtime";
import type { App } from 'obsidian';

interface Draft { token:string; path:string; text:string }
const sessions=new WeakMap<App,Map<string,Draft[]>>();
const inFlight=new WeakMap<App,Set<string>>();
export function recoverableContextDrafts(app:App,id:string){
  return contextDrafts(app,id).filter(d=>!inFlight.get(app)?.has(d.token));
}
export function exposeContextDraft(app:App,id:string,token:string){
  inFlight.get(app)?.delete(token);watchers.get(app)?.forEach(fn=>fn(id));
}
const watchers=new WeakMap<App,Set<(id:string)=>void>>();
const key=(id:string)=>'sws-context-recovery:'+id;
export function contextDrafts(app:App,id:string):readonly Draft[] {
  let map=sessions.get(app);
  if(!map)sessions.set(app,map=new Map<string, Draft[]>());
  if(!map.has(id)){
    let saved:unknown;
    try{saved=app.loadLocalStorage(key(id));}catch{/* session fallback */}
    map.set(id,Array.isArray(saved)?saved.filter((d: unknown): d is Draft => isRendererRecord(d) && typeof d.token==='string' && typeof d.path==='string' && typeof d.text==='string'):[]);
  }
  return map.get(id)!;
}
// A receipt belongs to one edit, not a pathname. Two failures cannot overwrite
// each other. Never replay a recovered fragment into a possibly different note.
export function recordContextDraft(app:App,id:string,draft:Draft) {
  const pending=inFlight.get(app)??new Set();inFlight.set(app,pending);pending.add(draft.token);
  const rows=[...contextDrafts(app,id),draft];
  publish(app,id,rows);
}
export function forgetContextDraft(app:App,id:string,token:string){
  inFlight.get(app)?.delete(token);
  publish(app,id,contextDrafts(app,id).filter(row=>row.token!==token));
}
function publish(app:App,id:string,rows:Draft[]){
  sessions.get(app)!.set(id,rows);
  try{app.saveLocalStorage(key(id),rows.length?rows:null);}catch{/* retain in this App */}
  watchers.get(app)?.forEach(fn=>fn(id));
}
export function watchContextDrafts(app:App,fn:(id:string)=>void){
  const set=watchers.get(app)??new Set();watchers.set(app,set);set.add(fn);
  return ()=>{set.delete(fn);};
}
