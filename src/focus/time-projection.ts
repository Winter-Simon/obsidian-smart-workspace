import type { FocusSession } from "./types";
import type { ConfirmedFocusHistory } from "./workspace-bridge";
import { focusDailySeconds } from "./time";
export function formatFocusDuration(seconds: number): string {
  const minutes = Math.max(0, Math.round(seconds / 60));
  return minutes >= 60 ? Math.floor(minutes / 60) + "h " + minutes % 60 + "m" : minutes + "m";
}
export function todayFocusSeconds(history: ConfirmedFocusHistory, now: Date): number | null {
  if (history.status !== "ready") return null;
  const key = [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  return focusDailySeconds([...new Map(history.sessions.filter(s=>s.status==="completed").map(s=>[s.id,s])).values()]).get(key) ?? 0;
}
export interface FocusTimeline { day: string; latestDay: boolean; blocks: {left:number;width:number;label:string}[]; ticks:string[]; }
const time = (at:number) => { const d=new Date(at);return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
export function taskFocusTimeline(sessions: readonly FocusSession[], now: Date): FocusTimeline | null {
  const intervals: {start:number;end:number}[]=[];
  for(const s of new Map(sessions.filter(s=>s.status==="completed").map(s=>[s.id,s])).values()) for(const p of s.segments) {
    if(p.kind!=="focus"||!Number.isFinite(p.startedAt)||!Number.isFinite(p.endedAt)||p.endedAt<=p.startedAt)continue;
    let cursor=p.startedAt;
    for(const pause of [...p.pauses].sort((a,b)=>a.start-b.start)){
      const end=Math.min(pause.start,p.endedAt);if(end>cursor)intervals.push({start:cursor,end});
      cursor=Math.max(cursor,pause.end);
    }
    if(cursor<p.endedAt)intervals.push({start:cursor,end:p.endedAt});
  }
  if(!intervals.length)return null;
  const dayStart=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
  const today=dayStart(now),last=Math.max(...intervals.map(p=>p.end-1));
  const day=dayStart(new Date(last)),d=new Date(day),next=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1).getTime();
  const visible=intervals.map(p=>({start:Math.max(day,p.start),end:Math.min(next,p.end)})).filter(p=>p.end>p.start).sort((a,b)=>a.start-b.start);
  if(!visible.length)return null;
  const first=Math.min(...visible.map(p=>p.start)),end=Math.max(...visible.map(p=>p.end)),hour=3600000;
  const lo=Math.max(day,day+Math.floor((first-day)/hour)*hour),hi=Math.min(next,Math.max(lo+4*hour,day+Math.ceil((end-day)/hour)*hour));
  if(hi<=lo)return null;
  const span=hi-lo,blocks=visible.map(p=>({left:(p.start-lo)/span*100,width:(p.end-p.start)/span*100,label:time(p.start)+"–"+(p.end===next?"24:00":time(p.end))}));
  return {day:[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"),latestDay:day!==today,blocks,ticks:Array.from({length:5},(_,i)=>{const at=lo+span*i/4;return at===next?"24:00":time(at)})};
}
