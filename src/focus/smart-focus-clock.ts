import type { ActiveFocusState, FocusPause, FocusPhase, FocusInterruption } from "./types";
import { smartTick, type SmartFocusState, type SmartTransition } from "./smart-focus-policy";

/** Pause intervals form a union, not a sum: manual, screen and tracking
 * interruptions may overlap. All timestamps are clipped to the phase. */
export function unionFocusPauses(pauses: readonly FocusPause[], start: number, end: number): FocusPause[] {
  const sorted=pauses.filter(p=>Number.isFinite(p.start)&&Number.isFinite(p.end))
    .map(p=>({start:Math.max(start,p.start),end:Math.min(end,p.end)}))
    .filter(p=>p.end>p.start).sort((a,b)=>a.start-b.start);
  const out:FocusPause[]=[];
  for(const p of sorted){const last=out.at(-1);if(last&&p.start<=last.end)last.end=Math.max(last.end,p.end);else out.push(p)}
  return out;
}
export function phasePauseIntervals(phase: FocusPhase, now: number): FocusPause[] {
  const pauses=[...phase.pauses];
  if(phase.pausedAt!==null)pauses.push({start:phase.pausedAt,end:now});
  if(phase.smart?.state.kind==="interrupted")pauses.push({start:phase.smart.state.since,end:now});
  return unionFocusPauses(pauses,phase.startedAt,now);
}
export function smartPhasePaused(phase: FocusPhase|null|undefined): boolean {
  return phase?.smart?.state.kind==="interrupted";
}
function record(active:ActiveFocusState,hold:Extract<SmartFocusState,{kind:"interrupted"}>,end:number):void{
  const phase=active.phase;if(!phase)return;
  const start=Math.max(phase.startedAt,hold.since);
  if(end<=start)return;
  phase.pauses.push({start,end});
  // Store the evidence separately; the pause union owns the actual deduction.
  const interval:FocusInterruption={start,end,reason:hold.reason};
  (active.session.interruptions??=[]).push(interval);
}
export function applySmartTransition(active:ActiveFocusState,transition:SmartTransition,graceMs:number):void{
  const phase=active.phase;if(!phase||phase.kind!=="focus")return;
  let hold=phase.smart?.state.kind==="interrupted"?phase.smart.state:null;
  for(const effect of transition.effects){
    if(effect.kind==="interrupt"){
      hold={kind:"interrupted",since:Math.max(phase.startedAt,effect.at),observedAt:effect.at,reason:effect.reason};
      active.session.pauseCount++;
    }else if(hold){record(active,hold,effect.at);hold=null}
  }
  phase.smart={state:transition.state,graceMs};
}
/** End or change phase: resolve elapsed grace first, then close the confirmed
 * hold at the exact boundary. No observation is carried across a break. */
export function closeSmartPhase(active:ActiveFocusState,at:number):void {
  const phase=active.phase;if(!phase?.smart)return;
  applySmartTransition(active,smartTick(phase.smart.state,at,phase.smart.graceMs),phase.smart.graceMs);
  if(phase.smart.state.kind==="interrupted")record(active,phase.smart.state,at);
  delete phase.smart;
}
