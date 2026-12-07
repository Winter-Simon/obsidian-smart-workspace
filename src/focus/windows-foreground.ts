import * as timers from "node:timers";
import { normalizeForegroundApp } from "./smart-focus-rules";

/** Windows native foreground events: no window titles, paths or input capture.
 * A heartbeat refreshes the identity after missed events; parent exit stops the helper.
 * This helper is launched only by an explicitly enabled, session-scoped adapter. */
export const WINDOWS_FOREGROUND_SCRIPT = String.raw`
param()
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class SwForeground {
  private delegate void EventProc(IntPtr hook,uint evt,IntPtr hwnd,int idObject,int idChild,uint thread,uint time);
  [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint min,uint max,IntPtr module,EventProc callback,uint pid,uint tid,uint flags);
  [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
  private static EventProc callback;
  private static IntPtr hook;
  private static void Publish() {
    string app="";
    IntPtr hwnd=GetForegroundWindow();
    try { uint pid; GetWindowThreadProcessId(hwnd,out pid);
      if(pid!=0) using(var process=Process.GetProcessById((int)pid)) app=process.ProcessName;
    } catch {}
    if(app.IndexOfAny(new char[]{'\r','\n','\t'})>=0)app="";
    Console.WriteLine("app\t"+app+"\t"+hwnd.ToInt64().ToString("x")); Console.Out.Flush();
  }
  public static void Run(int parent) {
    callback=(h,e,w,o,c,t,m)=>Publish();
    hook=SetWinEventHook(3,3,IntPtr.Zero,callback,0,0,0);
    if(hook==IntPtr.Zero)throw new InvalidOperationException("foreground hook unavailable");
    var timer=new Timer {Interval=1000};
    timer.Tick+=(s,e)=>{try{using(var p=Process.GetProcessById(parent))if(p.HasExited){Application.ExitThread();return;}}catch{Application.ExitThread();return;}Publish();};
    try {Publish();timer.Start();Application.Run();}
    finally {timer.Stop();timer.Dispose();UnhookWinEvent(hook);GC.KeepAlive(callback);}
  }
}
'@
[SwForeground]::Run([int]$env:SWS_FOREGROUND_PARENT_PID)
`;

export type ForegroundSource = (onChunk:(chunk:unknown)=>void,onEnd:()=>void)=>()=>void;

// Process creation in Windows can block for seconds, even with asynchronous
// spawn. This fixed bootstrap runs inside a Node Worker in Electron's host.
// Pass strings across Electron remote, not proxies for binary pipe chunks.
const FOREGROUND_WORKER = String.raw`
const {parentPort,workerData}=require('node:worker_threads');
const {spawn}=require('node:child_process');
const {StringDecoder}=require('node:string_decoder');
let child;
parentPort.on('message', action=>{
  if(action==='stop'){
    // A stop queued while spawn is blocked is delivered as soon as it returns.
    if(child)child.kill();
    else parentPort.close();
    return;
  }
  if(action!=='start'||child)return;
  try{
    const {script,parentPid}=workerData;
    const decoder=new StringDecoder('utf8');
    child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
      windowsHide:true,env:{...process.env,SWS_FOREGROUND_PARENT_PID:String(parentPid)},stdio:['ignore','pipe','ignore']
    });
    child.stdout.on('data',bytes=>{
      const text=decoder.write(bytes);
      if(text)parentPort.postMessage(text);
    });
    // Failed spawn also emits close; no stderr or foreground identities are logged.
    child.on('error',()=>{});
    child.once('close',()=>parentPort.close());
  }catch{parentPort.close()}
});
`;

type ForegroundWorker = Pick<import("node:worker_threads").Worker,"on"|"once"|"postMessage"|"terminate"|"unref">;
type ForegroundWorkerConstructor = new(script:string,options:import("node:worker_threads").WorkerOptions)=>ForegroundWorker;

export function workerForegroundSource(Worker:ForegroundWorkerConstructor,parentPid:number):ForegroundSource {
  return (onChunk,onEnd)=>{
    const worker=new Worker(FOREGROUND_WORKER,{eval:true,workerData:{script:WINDOWS_FOREGROUND_SCRIPT,parentPid}});
    let stopped=false,ended=false;
    const end=()=>{if(ended)return;ended=true;if(!stopped)onEnd()};
    try{
      worker.once("error",end);
      worker.once("exit",end);
      worker.on("message",chunk=>{if(!stopped&&!ended&&typeof chunk==="string")onChunk(chunk)});
      worker.unref();
      // Set up listeners first, so immediate failure or the first sample isn't lost.
      worker.postMessage("start");
    }catch(error){
      // No start was submitted: terminating here cannot abandon a child.
      stopped=true;
      try { void worker.terminate().catch(() => {}); } catch { throw error; }
      throw error;
    }
    return ()=>{
      if(stopped)return;
      stopped=true;
      if(!ended)worker.postMessage("stop");
    };
  };
}

interface WorkerHost {
  require(id: "node:worker_threads"): Pick<typeof import("node:worker_threads"), "Worker">;
}
interface WorkerHostLoader {
  (id: "electron"): { remote?: WorkerHost };
  (id: "@electron/remote"): WorkerHost;
}
function startHostForeground(onChunk:(chunk:unknown)=>void,onEnd:()=>void):()=>void {
  if(typeof window==="undefined"||typeof process==="undefined"||process.platform!=="win32")return ()=>{};
  const req=(window as Window & { require?: WorkerHostLoader }).require;
  if(!req)return ()=>{};
  // Obsidian's renderer cannot create Node Workers. Use an Electron host
  // Worker, never a renderer-side synchronous spawn as a fallback.
  const remote=req("electron").remote??req("@electron/remote");
  const Worker:ForegroundWorkerConstructor=remote.require("node:worker_threads").Worker;
  const stop=workerForegroundSource(Worker,process.pid)(onChunk,()=>{
    window.removeEventListener("pagehide",dispose);
    onEnd();
  });
  function dispose(){window.removeEventListener("pagehide",dispose);stop()}
  window.addEventListener("pagehide",dispose,{once:true});
  return dispose;
}

/** One watcher per active phase. Invalid messages do not refresh liveness. */
export function watchWindowsForeground(onIdentity:(app:string|null,held?:boolean)=>void,source:ForegroundSource|null=startHostForeground,ignoreWindow:(handle:string)=>boolean=()=>false):()=>void {
  let closed=false, ended=false, stopSource:(()=>void)|undefined, buffer="", last:string|null|undefined, held=false, timer:ReturnType<typeof timers.setTimeout>|undefined;
  const publish=(app:string|null)=>{if(!closed&&(last!==app||held)){held=false;last=app;onIdentity(app,false)}};
  const clear=()=>{if(timer!==undefined)timers.clearTimeout(timer);timer=undefined};
  const stale=()=>{clear();publish(null)};
  const stop=()=>{if(closed)return;closed=true;clear();try { stopSource?.(); } catch { return; }};
  publish(null);
  if(!source)return stop;
  try {
    const decoder=new TextDecoder("utf-8");
    stopSource=source(chunk=>{
      if(closed||ended)return;
      // Pipe chunks need not end at a UTF-8 character boundary.
      if(typeof chunk==="string")buffer+=chunk;
      else if(ArrayBuffer.isView(chunk))buffer+=decoder.decode(chunk,{stream:true});
      else return;
      if(buffer.length>8192){buffer="";decoder.decode();stale();return}
      let index:number;
      while((index=buffer.indexOf("\n"))>=0){
        const line=buffer.slice(0,index).replace(/\r$/,"");buffer=buffer.slice(index+1);
        if(!line.startsWith("app\t")||line.includes("\uFFFD"))continue;
        const [raw,handle]=line.slice(4).split("\t"),app=normalizeForegroundApp(raw);
        if(raw&&!app)continue;
        clear();timer=timers.setTimeout(stale,2500);
        if(handle&&ignoreWindow(handle)){
          if(!held){held=true;onIdentity(last??null,true)}
          continue;
        }
        publish(app);
      }
    },()=>{ended=true;stale()});
  }catch{stale()}
  return stop;
}
