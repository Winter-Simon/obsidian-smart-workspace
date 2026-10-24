import test from "node:test";
import assert from "node:assert/strict";
import {
 createDailySidecar, dailySidecarPath, enableDailySidecarJournal, disableDailySidecarJournal,
 listDailySidecarDates, readDailySidecar, updateDailySidecar, writeDailySidecar
} from "../src/data/daily-sidecar.ts";
import { DailySyncConflictError } from "../src/data/daily-sidecar-merge.ts";
import type { App } from "obsidian";
class Adapter {
 files = new Map<string,string>();
 dirs = new Set<string>();
 async exists(p:string) { return this.files.has(p) || this.dirs.has(p); }
 async read(p:string) { const v=this.files.get(p);if(v===undefined)throw Error("missing "+p);return v; }
 async write(p:string,s:string) { this.files.set(p,s); }
 async mkdir(p:string) { this.dirs.add(p); }
 async list(p:string) {
  return {
   files:[...this.files.keys()].filter(x=>x.startsWith(p+"/") && !x.slice(p.length+1).includes("/")),
   folders:[...this.dirs].filter(x=>x.startsWith(p+"/") && !x.slice(p.length+1).includes("/"))
  };
 }
}
const date="2026-10-09", diaryPath="日记/2026-10-09.md";
function fixture(legacy = createDailySidecar(date,diaryPath)) {
 const disk=new Adapter();
 disk.dirs.add(".smart-workspace");disk.dirs.add(".smart-workspace/daily");
 disk.files.set(dailySidecarPath(date),JSON.stringify(legacy));
 const notifications:string[]=[];
 const app={vault:{adapter:disk}} as unknown as App;
 enableDailySidecarJournal(app,e=>notifications.push(e.message));
 return {app,disk,notifications,close:()=>disableDailySidecarJournal(app)};
}
function sync(a:Adapter,b:Adapter) {
 for (const d of a.dirs) b.dirs.add(d);
 for (const [p,text] of a.files) {
  const previous=b.files.get(p);
  if(previous!==undefined && previous!==text) throw Error("Nutstore collision: "+p);
  b.files.set(p,text);
 }
}
function todo(id:string,title:string) {
 return {id,title,completed:false,important:false,description:"",reminderAt:"",
 quantity:null,children:[],dailyTaskId:"",linkedProjectId:"",estimatedMinutes:null,finance:null,source:"ordinary" as const};
}
test("real sidecar adapter path safely combines two offline device branches without modifying legacy",async()=>{
 const a=fixture(),b=fixture();
 try {
  const original=a.disk.files.get(dailySidecarPath(date));
  await updateDailySidecar(a.app,date,diaryPath,s=>s.dailyTodos.push(todo("todo-on-A","A")));
  await updateDailySidecar(b.app,date,diaryPath,s=>s.projectActions.push({
   id:"action-on-B",projectId:"P1",kind:"ad-hoc",title:"B",status:"pending",createdAt:"2026-10-09T12:00:00.000Z"
  }));
  sync(a.disk,b.disk);sync(b.disk,a.disk);
  const x=await readDailySidecar(a.app,date),y=await readDailySidecar(b.app,date);
  assert.equal(x?.dailyTodos[0]?.id,"todo-on-A");
  assert.equal(x?.projectActions[0]?.id,"action-on-B");
  assert.deepEqual(x,y);
  assert.equal(a.disk.files.get(dailySidecarPath(date)),original,"old JSON remains unmodified");
  assert.equal((await listDailySidecarDates(a.app)).filter(x=>x===date).length,1);
 }finally{a.close();b.close();}
});
test("an unsynced second edit to same task cannot silently overwrite first",async()=>{
 const base=createDailySidecar(date,diaryPath);base.dailyTodos=[todo("t1","start")];
 const a=fixture(base),b=fixture(base);
 try {
  await updateDailySidecar(a.app,date,diaryPath,s=>{s.dailyTodos[0]!.title="edited by A";});
  await updateDailySidecar(b.app,date,diaryPath,s=>{s.dailyTodos[0]!.title="edited by B";});
  sync(a.disk,b.disk);
  await assert.rejects(()=>readDailySidecar(b.app,date),DailySyncConflictError);
  assert.ok(b.notifications.some(x=>x.includes("dailyTodos")));
  assert.equal([...b.disk.files.keys()].filter(x=>x.includes("/changes/")).length,2);
 }finally{a.close();b.close();}
});
test("stale read then new external journal changes are detected before writing",async()=>{
 const base=createDailySidecar(date,diaryPath);base.dailyTodos=[todo("t1","original")];
 const a=fixture(base),b=fixture(base);
 try {
  const stale=await readDailySidecar(a.app,date);assert.ok(stale);
  await updateDailySidecar(b.app,date,diaryPath,s=>{s.dailyTodos[0]!.title="device B";});
  sync(b.disk,a.disk);
  stale!.dailyTodos[0]!.title="device A";
  await assert.rejects(()=>writeDailySidecar(a.app,stale!),DailySyncConflictError);
  assert.equal([...a.disk.files.keys()].filter(x=>x.includes("/changes/")).length,1);
 }finally{a.close();b.close();}
});
test("same-device overlapping child writes preserve both children under immutable journal and reopen", async () => {
 const base=createDailySidecar(date,diaryPath);base.dailyTodos=[todo("PARENT","实验")];
 const f=fixture(base);
 try {
  await Promise.all([
   updateDailySidecar(f.app,date,diaryPath,s=>s.dailyTodos[0]!.children.push({id:"CHILD-A",title:"甲",completed:false,quantity:null,depth:1})),
   updateDailySidecar(f.app,date,diaryPath,s=>s.dailyTodos[0]!.children.push({id:"CHILD-B",title:"乙",completed:false,quantity:null,depth:1})),
   updateDailySidecar(f.app,date,diaryPath,s=>{s.dailyTodos[0]!.important=true;})
  ]);
  const fresh={vault:{adapter:f.disk}} as unknown as App;
  enableDailySidecarJournal(fresh,()=>{});
  try {
   const saved=(await readDailySidecar(fresh,date))!.dailyTodos[0]!;
   assert.deepEqual(saved.children.map(c=>c.id),["CHILD-A","CHILD-B"]);
   assert.equal(saved.important,true);
   assert.equal(f.notifications.length,0);
  }finally{disableDailySidecarJournal(fresh);}
 }finally{f.close();}
});
test("legacy-only mode remains unchanged for plugin compatibility tests",async()=>{
 const f=fixture(); disableDailySidecarJournal(f.app);
 const s=await readDailySidecar(f.app,date);assert.ok(s);
 s!.dailyTodos.push(todo("legacy","write old"));
 await writeDailySidecar(f.app,s!);
 assert.equal(JSON.parse(f.disk.files.get(dailySidecarPath(date))!).dailyTodos.length,1);
 assert.equal([...f.disk.files.keys()].filter(x=>x.includes("/changes/")).length,0);
});
