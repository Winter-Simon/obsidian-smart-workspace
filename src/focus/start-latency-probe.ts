/** One-shot, in-memory probe for the isolated native test build. Never records payloads or IDs. */
export type FocusStartStage = 'click' | 'binding-wait' | 'binding-ready' | 'todo-resolved' | 'bridge-start'
  | 'queue-enter' | 'queue-ready' | 'active-write-start' | 'active-write-ok' | 'active-write-error'
  | 'changed-end' | 'start-return' | 'workspace-show-start' | 'workspace-show-end'
  | `float-${'passive' | 'explicit'}-${'prepare-wait' | 'prepare-ok' | 'window-reused' | 'window-created' |
      'paint-send' | 'paint-ack' | 'paint-timeout' | 'paint-error' | 'show-return'}`;
export type FocusStartOutcome = 'present-requested' | 'not-started' | 'error';
let armedUntil = 0;
let sequence = 0;

export function armFocusStartProbe(): void { armedUntil = performance.now() + 30_000; }
export function takeFocusStartProbe(): FocusStartProbe | undefined {
  if (!armedUntil) return;
  const valid = performance.now() < armedUntil;
  armedUntil = 0;
  return valid ? new FocusStartProbe(++sequence) : undefined;
}

export class FocusStartProbe {
  private readonly start = performance.now();
  private readonly stages: { stage: FocusStartStage; ms: number }[] = [];
  private stopped = false;
  private outcome?: FocusStartOutcome;
  private passiveClaimed = false;
  private passiveInFlight = false;
  private reportDeadline?: number;
  constructor(private readonly trial: number) { this.mark('click'); }
  mark(stage: FocusStartStage): void {
    if (this.stopped || this.stages.length >= 48) return;
    const ms = Math.round((performance.now() - this.start) * 10) / 10;
    this.stages.push({ stage, ms });
    // Only numeric trial and fixed stage names enter performance tooling.
    try { performance.mark(`sws-focus-start:${this.trial}:${stage}`); } catch { /* instrumentation only */ }
  }
  /** Wait for this branch only in the diagnostic report, never on the session or presentation path. */
  observePassive(): (() => void) | undefined {
    if (this.stopped || this.passiveClaimed) return;
    this.passiveClaimed = this.passiveInFlight = true;
    return () => {
      this.passiveInFlight = false;
      if (this.outcome) this.report(this.outcome);
    };
  }
  finish(outcome: FocusStartOutcome): void {
    if (this.outcome) return;
    this.outcome = outcome;
    if (this.passiveInFlight) this.reportDeadline = window.setTimeout(() => this.report(outcome), 5_000);
    else this.report(outcome);
  }
  private report(outcome: FocusStartOutcome): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.reportDeadline !== undefined) window.clearTimeout(this.reportDeadline);
    try {
      performance.clearMeasures('sws-focus-start');
      performance.measure('sws-focus-start', {
        start: this.start,
        detail: { trial: this.trial, outcome, passiveIncomplete: this.passiveInFlight, stages: this.stages },
      });
    } catch { /* instrumentation only */ }
    for (const { stage } of this.stages) {
      try { performance.clearMarks(`sws-focus-start:${this.trial}:${stage}`); } catch { /* instrumentation only */ }
    }
  }
}

/** Only the confirmed session may tag passive/explicit float work; cleared when the click settles. */
const presenting = new WeakMap<object, FocusStartProbe>();
export const focusStartProbeFor = (controller: object): FocusStartProbe | undefined => presenting.get(controller);
export function attachFocusStartProbe(controller: object, probe: FocusStartProbe): void { presenting.set(controller, probe); }
export function detachFocusStartProbe(controller: object, probe: FocusStartProbe): void {
  if (presenting.get(controller) === probe) presenting.delete(controller);
}
