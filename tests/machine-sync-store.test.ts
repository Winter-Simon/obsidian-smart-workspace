import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { enableSharedMachineJournal, disableSharedMachineJournal, listMachineSyncConflicts, readSyncedMachineStore, resolveMachineSyncConflicts, writeSyncedMachineStore } from "../src/data/machine-sync-store.ts";
import { DailySyncConflictError } from "../src/data/daily-sidecar-merge.ts";
import { addWeeklyFocus, editWeeklyFocusOutcome, loadWeeklyFocusStore, WEEKLY_FOCUS_PATH } from "../src/data/weekly-focus.ts";

class MemAdapter {
  files=new Map<string,string>();
  dirs=new Set<string>();
  async exists(p:string){return this.files.has(p)||this.dirs.has(p);}
  async read(p:string){const x=this.files.get(p);if(x===undefined)throw Error("missing "+p);return x;}
  async write(p:string,text:string){this.files.set(p,text);}
  async mkdir(p:string){this.dirs.add(p);}
  async list(p:string){return {files:[...this.files.keys()].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/")),folders:[...this.dirs].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/"))};}
}
function fixture(weekly?:string){
  const adapter=new MemAdapter();adapter.dirs.add(".smart-workspace");
  if(weekly)adapter.files.set(WEEKLY_FOCUS_PATH,weekly);
  const app={vault:{adapter}} as unknown as App;
  enableSharedMachineJournal(adapter as never);
  return {adapter,app,close:()=>disableSharedMachineJournal(adapter as never)};
}
function sync(from:MemAdapter,to:MemAdapter){
  for(const d of from.dirs)to.dirs.add(d);
  for(const [file,value] of from.files){const other=to.files.get(file);
    if(other!==undefined&&other!==value)throw Error("same-name collision "+file);
    to.files.set(file,value);
  }
}
test("two devices add weekly commitments in different weeks and merge without rewriting weekly-focus.json",async()=>{
  const old=JSON.stringify({schemaVersion:3,plans:[]});
  const a=fixture(old),b=fixture(old);
  try{
    await addWeeklyFocus(a.app,"2026-10-05","project-A","写完第一阶段");
    await addWeeklyFocus(b.app,"2026-10-12","project-B","结束第二阶段");
    sync(a.adapter,b.adapter);sync(b.adapter,a.adapter);
    const combined=await loadWeeklyFocusStore(a.app);
    assert.deepEqual(combined.plans.map(p=>p.weekStart).sort(),["2026-10-05","2026-10-12"]);
    assert.equal(a.adapter.files.get(WEEKLY_FOCUS_PATH),old);
    assert.equal(b.adapter.files.get(WEEKLY_FOCUS_PATH),old);
  }finally{a.close();b.close();}
});
test("contradictory updates to the same weekly outcome fail closed without removing either branch",async()=>{
  const old=JSON.stringify({schemaVersion:3,plans:[{weekStart:"2026-10-05",entries:[{projectId:"P1",outcome:"原定目标",state:"active",createdAt:"2026-10-05T00:00:00Z",updatedAt:"2026-10-05T00:00:00Z"}]}]});
  const a=fixture(old),b=fixture(old);
  try{
    await editWeeklyFocusOutcome(a.app,"2026-10-05","P1","设备A");
    await editWeeklyFocusOutcome(b.app,"2026-10-05","P1","设备B");
    sync(a.adapter,b.adapter);
    await assert.rejects(()=>loadWeeklyFocusStore(b.app),DailySyncConflictError);
    assert.equal([...b.adapter.files.keys()].filter(x=>x.includes("/sync/state/")).length,2);
    const items=await listMachineSyncConflicts(b.adapter as never);
    const item=items.find(x=>x.path===WEEKLY_FOCUS_PATH)!;
    assert.ok(item);assert.equal(item.conflicts.length,1);
    const conflict=item.conflicts[0]!;
    const chosen=conflict.incoming;
    await resolveMachineSyncConflicts(b.adapter as never,item,{[conflict.key]:"incoming"});
    const restored=await loadWeeklyFocusStore(b.app);
    assert.equal(restored.plans[0]?.entries[0]?.outcome,chosen);
    assert.equal(b.adapter.files.get(WEEKLY_FOCUS_PATH),old);
    assert.equal((await listMachineSyncConflicts(b.adapter as never)).length,0);
  }finally{a.close();b.close();}
});
test("generic machine JSON detects stale fields but merges independent keyed records",async()=>{
  const name=".smart-workspace/review/example.json";
  const a=fixture(),b=fixture();
  try{
    const base={records:{old:{state:"accepted"}}};
    const old=JSON.stringify(base);a.adapter.files.set(name,old);b.adapter.files.set(name,old);
    const x=await readSyncedMachineStore(a.adapter as never,name,JSON.parse(old));
    x.records["A"]={state:"accepted"};
    await writeSyncedMachineStore(a.adapter as never,name,x,async()=>JSON.parse(old));
    const y=await readSyncedMachineStore(b.adapter as never,name,JSON.parse(old));
    y.records["B"]={state:"rejected"};
    await writeSyncedMachineStore(b.adapter as never,name,y,async()=>JSON.parse(old));
    sync(a.adapter,b.adapter);sync(b.adapter,a.adapter);
    const merged=await readSyncedMachineStore(a.adapter as never,name,JSON.parse(old));
    assert.deepEqual(Object.keys(merged.records).sort(),["A","B","old"]);
  }finally{a.close();b.close();}
});
