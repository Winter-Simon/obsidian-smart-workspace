export type FocusMode = "classic" | "pomodoro" | "stopwatch";
export type FocusSource = "todo" | "project" | "weekly-focus" | "free";
export interface FocusSession { id:string; mode:FocusMode; source:FocusSource; subject:string; projectId?:string; todoId?:string; startedAt:number; endedAt?:number; pausedMs:number; effectiveMs?:number; segments:number; status:"active"|"completed"|"discarded"; }
