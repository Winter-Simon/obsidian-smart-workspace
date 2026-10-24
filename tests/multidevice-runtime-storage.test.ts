import test from "node:test";
import assert from "node:assert/strict";
import { FocusStore } from "../src/focus/store.ts";
import { DEFAULT_FOCUS_PLAN, type FocusSession } from "../src/focus/types.ts";
import { FocusRewardStore, FOCUS_REWARD_LEDGER_PATH } from "../src/focus/rewards.ts";
import { CollectionEconomyStore, COLLECTION_ECONOMY_PATH } from "../src/focus/collection-economy.ts";
import { PROJECT_PROGRESS_SNAPSHOT_PATH, observeProjectProgress, readProjectProgressSnapshotStore } from "../src/data/project-progress-snapshots.ts";
import { enableSharedMachineJournal, disableSharedMachineJournal } from "../src/data/machine-sync-store.ts";
import { deviceStatePath, readDeviceSettings, writeDeviceSettings } from "../src/data/device-settings.ts";

class Mem {
 files=new Map<string,string>(); dirs=new Set<string>();
 async exists(p:string){return this.files.has(p)||this.dirs.has(p)}
 async write(p:string,s:string){this.files.set(p,s)}
 async read(p:string){const x=this.files.get(p);if(x===undefined)throw Error("missing");return x}
 async mkdir(p:string){this.dirs.add(p)}
 async remove(p:string){this.files.delete(p)}
 async list(p:string){return {files:[...this.files.keys()].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/")),folders:[...this.dirs].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/"))}}
}
function session():FocusSession{
 const start=Date.parse("2026-10-09T20:00:00+08:00");
 return {schemaVersion:1,id:"session-revision-01",startedAt:start,endedAt:start+3600000,status:"completed",
 subject:"测试",source:{kind:"free"},plan:DEFAULT_FOCUS_PLAN,segments:[],effectiveFocusSeconds:3600,
 breakSeconds:0,pausedSeconds:0,pauseCount:0,note:"",journal:{startLogged:true,endLogged:true}};
}
test("Focus session correction and tombstone never rewrite its individual original file",async()=>{
 const d=new Mem();const path=".smart-workspace/focus/sessions/2026-10/session-revision-01.json";
 enableSharedMachineJournal(d as never);
 try{
  const f=new FocusStore(d,()=>"device-A");
  await f.archive(session());const original=d.files.get(path);
  assert.ok(original);
  await f.archive({...session(),note:"后续结算信息"});
  assert.equal(d.files.get(path),original);
  assert.equal((await f.history())[0]?.note,"后续结算信息");
  await f.remove(session());
  assert.equal(d.files.get(path),original);
  assert.deepEqual(await f.history(),[]);
  assert.equal([...d.files.keys()].filter(x=>x.includes("/sync/state/")).length,2);
 }finally{disableSharedMachineJournal(d as never)}
});
test("Focus reward journal can append credits without rewriting the shared old JSON",async()=>{
 const d=new Mem();enableSharedMachineJournal(d as never);
 try{
  const old=JSON.stringify({schemaVersion:1,entries:[]});
  d.files.set(FOCUS_REWARD_LEDGER_PATH,old);
  const store=new FocusRewardStore(d);
  const s=session();const changes=await store.reconcile([s]);
  assert.equal(changes.length,1);
  assert.equal(d.files.get(FOCUS_REWARD_LEDGER_PATH),old);
  assert.equal((await store.summary()).balance,2);
 }finally{disableSharedMachineJournal(d as never)}
});
test("device settings use device-unique location and leave plugin data.json untouched",async()=>{
 const d=new Mem();
 const oldPluginData='{"settings":{"viewTitle":"legacy"}}';
 d.files.set(".obsidian/plugins/smart-workspace/data.json",oldPluginData);
 const state={settings:{viewTitle:"device A"},reminderState:{lastFlashnoteReminderAt:0}};
 await writeDeviceSettings(d as never,state);
 assert.deepEqual(await readDeviceSettings(d as never),state);
 assert.equal(d.files.get(".obsidian/plugins/smart-workspace/data.json"),oldPluginData);
 assert.ok(d.files.has(deviceStatePath()));
});
test("collection grant and a purchase append machine revisions instead of writing a common JSON",async()=>{
 const disk=new Mem();enableSharedMachineJournal(disk as never);
 try{
  const store=new CollectionEconomyStore(disk);
  const activation=await store.activate(1000);
  assert.equal(activation.created,true);
  assert.equal(disk.files.has(COLLECTION_ECONOMY_PATH),false);
  assert.equal((await store.state())?.transactions.length,1);
  const reward={earnedTomatoes:20,revokedTomatoes:0,balance:20,creditEvents:4,revokeEvents:0,creditsByAmount:{1:0,2:4,3:0}};
  const purchase=await store.purchaseBox(reward as never,{type:"general",requestId:"unique-purchase-01"},2000);
  assert.equal(purchase.status,"success");
  assert.equal((await store.state())?.transactions.length,2);
  assert.equal(disk.files.has(COLLECTION_ECONOMY_PATH),false);
 }finally{disableSharedMachineJournal(disk as never)}
});
test("daily project progress cache is scoped to the local device",async()=>{
 const disk=new Mem();const old=JSON.stringify({schemaVersion:1,projects:[]});
 disk.files.set(PROJECT_PROGRESS_SNAPSHOT_PATH,old);
 enableSharedMachineJournal(disk as never);
 try{
  await observeProjectProgress(disk as never,"2026-10-09",[{projectId:"P1",value:42}]);
  assert.equal(disk.files.get(PROJECT_PROGRESS_SNAPSHOT_PATH),old);
  assert.ok([...disk.files.keys()].some(x=>x.startsWith(".smart-workspace/device-state/progress-")));
  assert.equal((await readProjectProgressSnapshotStore(disk as never)).projects.length,1);
 }finally{disableSharedMachineJournal(disk as never)}
});
