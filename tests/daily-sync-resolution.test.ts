import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { createDailySidecar, dailySidecarPath, enableDailySidecarJournal, disableDailySidecarJournal, readDailySidecar } from "../src/data/daily-sidecar.ts";
import { appendDailyJournal } from "../src/data/daily-sidecar-journal.ts";
import { listDailySyncConflicts, resolveDailySyncConflicts } from "../src/data/daily-sync-resolution.ts";
import { DailySyncConflictError } from "../src/data/daily-sidecar-merge.ts";

class Mem {
 files = new Map<string,string>(); dirs=new Set<string>();
 async exists(p:string){return this.files.has(p)||this.dirs.has(p);}
 async read(p:string){const x=this.files.get(p);if(x===undefined)throw Error("missing");return x;}
 async write(p:string,s:string){this.files.set(p,s);}
 async mkdir(p:string){this.dirs.add(p);}
 async list(p:string){return {files:[...this.files.keys()].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/")),folders:[...this.dirs].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/"))};}
}
function fixture(){
 const disk=new Mem(),date="2026-10-09",base=createDailySidecar(date,"日记/2026-10-09.md");
 base.dailyTodos.push({id:"task1",title:"original",completed:false,important:false,description:"",reminderAt:"",quantity:null,children:[],dailyTaskId:"",linkedProjectId:"",estimatedMinutes:null,finance:null,source:"ordinary"});
 const legacy=JSON.stringify(base);
 disk.files.set(dailySidecarPath(date),legacy);disk.dirs.add(".smart-workspace");disk.dirs.add(".smart-workspace/daily");
 const app={vault:{adapter:disk}} as unknown as App;
 enableDailySidecarJournal(app,()=>{});
 return {disk,date,base,legacy,app,cleanup:()=>disableDailySidecarJournal(app)};
}
test("conflicting task edits are surfaced in a read-only review, then stored as immutable user choice",async()=>{
 const f=fixture();
 try{
  await appendDailyJournal(f.disk as never,f.base,{...f.base,dailyTodos:[{...f.base.dailyTodos[0]!,title:"DEVICE_A"}]},[]);
  await appendDailyJournal(f.disk as never,f.base,{...f.base,dailyTodos:[{...f.base.dailyTodos[0]!,title:"DEVICE_B"}]},[]);
  await assert.rejects(()=>readDailySidecar(f.app,f.date),DailySyncConflictError);
  const cases=await listDailySyncConflicts(f.app);
  assert.equal(cases.length,1);assert.equal(cases[0]!.conflicts.length,1);
  const selected=cases[0]!.conflicts[0]!;
  const expected=selected.incoming as string;
  const final=await resolveDailySyncConflicts(f.app,cases[0]!,{[selected.key]:"incoming"});
  assert.equal(final.dailyTodos[0]?.title,expected);
  assert.equal((await listDailySyncConflicts(f.app)).length,0);
  assert.equal(f.disk.files.get(dailySidecarPath(f.date)),f.legacy);
  assert.equal([...f.disk.files.keys()].filter(x=>x.includes("/changes/")).length,3);
  const third={...f.base,projectDispatchHandledIds:["separate-P1"]};
  await appendDailyJournal(f.disk as never,f.base,third,[]);
  const after=await readDailySidecar(f.app,f.date);
  assert.equal(after?.dailyTodos[0]?.title,expected);
  assert.deepEqual(after?.projectDispatchHandledIds,["separate-P1"]);
 }finally{f.cleanup();}
});
test("if a new sync entry appears after opening review, a stale decision cannot be written",async()=>{
 const f=fixture();
 try{
  await appendDailyJournal(f.disk as never,f.base,{...f.base,dailyTodos:[{...f.base.dailyTodos[0]!,title:"A"}]},[]);
  await appendDailyJournal(f.disk as never,f.base,{...f.base,dailyTodos:[{...f.base.dailyTodos[0]!,title:"B"}]},[]);
  const [opened]=await listDailySyncConflicts(f.app);
  await appendDailyJournal(f.disk as never,f.base,{...f.base,projectDispatchHandledIds:["third-change"]},[]);
  const selected=Object.fromEntries(opened!.conflicts.map(c=>[c.key,"current"]));
  await assert.rejects(()=>resolveDailySyncConflicts(f.app,opened!,selected as never),/同步文件已改变/);
  assert.equal([...f.disk.files.keys()].filter(x=>x.includes("/changes/")).length,3);
 }finally{f.cleanup();}
});
