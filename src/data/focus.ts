import type { App } from "obsidian";

export type FocusMode = "classic" | "pomodoro" | "stopwatch";
export type FocusSource = "todo" | "project" | "weekly-focus" | "free";
export interface FocusSession { id:string; mode:FocusMode; source:FocusSource; subject:string; projectId?:string; todoId?:string; startedAt:number; endedAt?:number; pausedMs:number; effectiveMs?:number; segments:number; status:"active"|"completed"|"discarded"; }
const path = ".smart-workspace/focus/active.json";
export const FOCUS_STORE_PATH = ".smart-workspace/focus";
export function isSuspiciousGap(lastCheckpoint:number, now=Date.now(), thresholdMs=15*60*1000): boolean { return now-lastCheckpoint>thresholdMs; }
export async function loadActiveFocus(app:App):Promise<FocusSession|null>{ const f=app.vault.getAbstractFileByPath(path); if(!f||!('read' in f)) return null; try{return JSON.parse(await app.vault.read(f as any));}catch{return null;} }
export async function saveActiveFocus(app:App,s:FocusSession|null){ if(s){await app.vault.adapter.write(path,JSON.stringify(s,null,2));} else if(await app.vault.adapter.exists(path)) await app.vault.adapter.remove(path); }
export function effectiveFocusMs(s: FocusSession, now = Date.now()): number { const end=s.endedAt ?? now; return Math.max(0, end-s.startedAt-s.pausedMs); }
export function formatFocusDuration(ms:number): string { const sec=Math.floor(ms/1000); return `${Math.floor(sec/60)}:${String(sec%60).padStart(2,"0")}`; }
