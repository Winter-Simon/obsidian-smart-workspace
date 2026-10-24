export type RenderCounter = "full" | "todo" | "feedback" | "projects" | "decisions" | "report" | "journey"
  | "dispatch-load" | "project-load" | "decision-load" | "calendar-load" | "week-load" | "dossier-load" | "statistics-load" | "achievement-load"
  | "calendar-vault-read" | "calendar-project-load" | "calendar-workspace-render" | "calendar-toolbar-render"
  | "calendar-month-model-build" | "calendar-resize-observer-callback" | "calendar-resize-reconcile";

export interface PrimaryRouteSample {
  generation: number;
  route: "dispatch" | "week" | "statistics" | "journey";
  inputAt: number;
  targetShellVisibleAt: number;
  freshContentAt?: number;
  inputToShellVisibleMs: number;
  inputToFreshMs?: number;
  cacheStatus: "hit" | "stale" | "miss";
  loaderCounts: Readonly<Pick<Record<RenderCounter, number>, "dispatch-load" | "week-load" | "statistics-load" | "achievement-load">>;
}

export interface TodoInteractionSample {
  generation: number;
  inputAt: number;
  persistedAt?: number;
  patchStartedAt?: number;
  patchEndedAt?: number;
  inputToPersistMs?: number;
  inputToPatchEndMs?: number;
}

interface ActivePrimaryRoute {
  route: PrimaryRouteSample["route"];
  inputAt: number;
  baseline: Pick<Record<RenderCounter, number>, "dispatch-load" | "week-load" | "statistics-load" | "achievement-load">;
}

export type CalendarPresentationEventName =
  | "calendar.presentation.input"
  | "calendar.presentation.visible"
  | "calendar.presentation.motionStart"
  | "calendar.presentation.motionEnd";

export interface CalendarPresentationSample {
  generation: number;
  from: "overview" | "agenda";
  to: "overview" | "agenda";
  inputAt: number;
  visibleAt: number;
  inputToVisibleMs: number;
  /** Deprecated compatibility fields for pre-0.19.2 diagnostics. */
  motionStartAt?: number;
  motionEndAt?: number;
  inputToMotionMs?: number;
  transitionDurationMs?: number;
  vaultReadCount: number;
  projectLoadCount: number;
  monthModelBuildCount: number;
  workspaceRenderCount: number;
  toolbarRenderCount: number;
  resizeObserverCallbackCount: number;
  fullSurfaceAnimations: 0;
}

interface ActiveCalendarPresentation {
  sample: Pick<CalendarPresentationSample, "generation" | "from" | "to" | "inputAt">;
  baseline: Record<"vault" | "projects" | "model" | "workspace" | "toolbar" | "observer", number>;
  motionStartAt?: number;
}

export interface CalendarPresentationSummary {
  count: number;
  inputToVisibleP50Ms: number;
  inputToVisibleP95Ms: number;
  fullSurfaceAnimations: 0;
  latest: CalendarPresentationSample | null;
  samples: readonly CalendarPresentationSample[];
}

export class RenderInstrumentation {
  private counts = new Map<RenderCounter, number>();
  private calendarGeneration = 0;
  private calendarActive = new Map<number, ActiveCalendarPresentation>();
  private calendarSamples: CalendarPresentationSample[] = [];
  private calendarEvents: Array<{ name: CalendarPresentationEventName; generation: number; at: number }> = [];
  private primaryRouteGeneration = 0;
  private primaryRoutes = new Map<number, ActivePrimaryRoute>();
  private primaryRouteSamples: PrimaryRouteSample[] = [];
  private todoGeneration = 0;
  private todoActive = new Map<number, TodoInteractionSample>();
  private todoSamples: TodoInteractionSample[] = [];

  increment(counter: RenderCounter): void {
    this.counts.set(counter, this.get(counter) + 1);
  }

  get(counter: RenderCounter): number {
    return this.counts.get(counter) ?? 0;
  }

  snapshot(): Readonly<Record<RenderCounter, number>> {
    return Object.freeze({
      full: this.get("full"), todo: this.get("todo"), feedback: this.get("feedback"),
      projects: this.get("projects"), decisions: this.get("decisions"), report: this.get("report"), journey: this.get("journey"),
      "dispatch-load": this.get("dispatch-load"), "project-load": this.get("project-load"), "decision-load": this.get("decision-load"), "calendar-load": this.get("calendar-load"), "week-load": this.get("week-load"),
      "dossier-load": this.get("dossier-load"), "statistics-load": this.get("statistics-load"), "achievement-load": this.get("achievement-load"),
      "calendar-vault-read": this.get("calendar-vault-read"), "calendar-project-load": this.get("calendar-project-load"),
      "calendar-workspace-render": this.get("calendar-workspace-render"), "calendar-toolbar-render": this.get("calendar-toolbar-render"),
      "calendar-month-model-build": this.get("calendar-month-model-build"), "calendar-resize-observer-callback": this.get("calendar-resize-observer-callback"),
      "calendar-resize-reconcile": this.get("calendar-resize-reconcile")
    });
  }

  beginCalendarPresentation(from: "overview" | "agenda", to: "overview" | "agenda", at = now()): number {
    const generation = ++this.calendarGeneration;
    this.calendarActive.set(generation, {
      sample: { generation, from, to, inputAt: at },
      baseline: {
        vault: this.get("calendar-vault-read"),
        projects: this.get("calendar-project-load"),
        model: this.get("calendar-month-model-build"),
        workspace: this.get("calendar-workspace-render"),
        toolbar: this.get("calendar-toolbar-render"),
        observer: this.get("calendar-resize-observer-callback")
      }
    });
    this.pushCalendarEvent("calendar.presentation.input", generation, at);
    return generation;
  }

  markCalendarPresentationMotionStart(generation: number, at = now()): void {
    const active = this.calendarActive.get(generation);
    if (!active) return;
    active.motionStartAt = at;
    this.pushCalendarEvent("calendar.presentation.motionStart", generation, at);
  }

  markCalendarPresentationMotionEnd(generation: number, at = now()): CalendarPresentationSample | null {
    const active = this.calendarActive.get(generation);
    if (!active) return null;
    const sample = this.finalizeCalendarPresentation(generation, at);
    if (!sample) return null;
    const motionStartAt = active.motionStartAt ?? at;
    const compatible = Object.freeze({
      ...sample,
      motionStartAt,
      motionEndAt: at,
      inputToMotionMs: roundTiming(motionStartAt - active.sample.inputAt),
      transitionDurationMs: roundTiming(at - motionStartAt)
    });
    this.calendarSamples[this.calendarSamples.length - 1] = compatible;
    this.pushCalendarEvent("calendar.presentation.motionEnd", generation, at);
    return compatible;
  }

  markCalendarPresentationVisible(generation: number, at = now()): CalendarPresentationSample | null {
    return this.finalizeCalendarPresentation(generation, at);
  }

  private finalizeCalendarPresentation(generation: number, at: number): CalendarPresentationSample | null {
    const active = this.calendarActive.get(generation);
    if (!active) return null;
    const sample: CalendarPresentationSample = Object.freeze({
      ...active.sample,
      visibleAt: at,
      inputToVisibleMs: roundTiming(at - active.sample.inputAt),
      vaultReadCount: this.get("calendar-vault-read") - active.baseline.vault,
      projectLoadCount: this.get("calendar-project-load") - active.baseline.projects,
      monthModelBuildCount: this.get("calendar-month-model-build") - active.baseline.model,
      workspaceRenderCount: this.get("calendar-workspace-render") - active.baseline.workspace,
      toolbarRenderCount: this.get("calendar-toolbar-render") - active.baseline.toolbar,
      resizeObserverCallbackCount: this.get("calendar-resize-observer-callback") - active.baseline.observer,
      fullSurfaceAnimations: 0
    });
    this.calendarActive.delete(generation);
    this.calendarSamples.push(sample);
    if (this.calendarSamples.length > 100) this.calendarSamples.splice(0, this.calendarSamples.length - 100);
    this.pushCalendarEvent("calendar.presentation.visible", generation, at);
    return sample;
  }

  /** Cancelled transitions are not completed samples and must not skew p95. */
  cancelCalendarPresentation(generation: number): void {
    this.calendarActive.delete(generation);
  }

  calendarPresentationSnapshot(): CalendarPresentationSummary {
    const input = this.calendarSamples.map((sample) => sample.inputToVisibleMs);
    return Object.freeze({
      count: this.calendarSamples.length,
      inputToVisibleP50Ms: percentile(input, 0.5),
      inputToVisibleP95Ms: percentile(input, 0.95),
      fullSurfaceAnimations: 0,
      latest: this.calendarSamples.at(-1) ?? null,
      samples: Object.freeze([...this.calendarSamples])
    });
  }

  calendarPresentationEventSnapshot(): ReadonlyArray<{ name: CalendarPresentationEventName; generation: number; at: number }> {
    return Object.freeze(this.calendarEvents.map((event) => Object.freeze({ ...event })));
  }

  beginPrimaryRoute(route: PrimaryRouteSample["route"], at = now()): number {
    const generation = ++this.primaryRouteGeneration;
    this.primaryRoutes.set(generation, {
      route,
      inputAt: at,
      baseline: { "dispatch-load": this.get("dispatch-load"), "week-load": this.get("week-load"), "statistics-load": this.get("statistics-load"), "achievement-load": this.get("achievement-load") }
    });
    return generation;
  }

  markPrimaryRouteShellVisible(generation: number, cacheStatus: PrimaryRouteSample["cacheStatus"], at = now()): PrimaryRouteSample | null {
    const active = this.primaryRoutes.get(generation);
    if (!active) return null;
    const sample: PrimaryRouteSample = {
      generation, route: active.route, inputAt: active.inputAt, targetShellVisibleAt: at,
      inputToShellVisibleMs: roundTiming(at - active.inputAt), cacheStatus,
      loaderCounts: Object.freeze({
        "dispatch-load": this.get("dispatch-load") - active.baseline["dispatch-load"],
        "week-load": this.get("week-load") - active.baseline["week-load"],
        "statistics-load": this.get("statistics-load") - active.baseline["statistics-load"],
        "achievement-load": this.get("achievement-load") - active.baseline["achievement-load"]
      })
    };
    this.primaryRouteSamples.push(sample);
    if (this.primaryRouteSamples.length > 100) this.primaryRouteSamples.splice(0, this.primaryRouteSamples.length - 100);
    return sample;
  }

  markPrimaryRouteFresh(generation: number, at = now()): void {
    const sample = [...this.primaryRouteSamples].reverse().find((item) => item.generation === generation);
    if (!sample) return;
    sample.freshContentAt = at;
    sample.inputToFreshMs = roundTiming(at - sample.inputAt);
    this.primaryRoutes.delete(generation);
  }

  primaryRouteSnapshot(): ReadonlyArray<PrimaryRouteSample> {
    return Object.freeze(this.primaryRouteSamples.map((sample) => Object.freeze({ ...sample })));
  }

  beginTodoInteraction(at = now()): number {
    const generation = ++this.todoGeneration;
    this.todoActive.set(generation, { generation, inputAt: at });
    return generation;
  }

  markTodoPersisted(generation: number, at = now()): void {
    const sample = this.todoActive.get(generation);
    if (!sample) return;
    sample.persistedAt = at;
    sample.inputToPersistMs = roundTiming(at - sample.inputAt);
  }

  markTodoPatchStart(generation: number, at = now()): void {
    const sample = this.todoActive.get(generation);
    if (sample) sample.patchStartedAt = at;
  }

  markTodoPatchEnd(generation: number, at = now()): void {
    const sample = this.todoActive.get(generation);
    if (!sample) return;
    sample.patchEndedAt = at;
    sample.inputToPatchEndMs = roundTiming(at - sample.inputAt);
    this.todoActive.delete(generation);
    this.todoSamples.push(Object.freeze({ ...sample }));
    if (this.todoSamples.length > 100) this.todoSamples.splice(0, this.todoSamples.length - 100);
  }

  cancelTodoInteraction(generation: number): void { this.todoActive.delete(generation); }

  todoInteractionSnapshot(): ReadonlyArray<TodoInteractionSample> {
    return Object.freeze(this.todoSamples.map(sample => Object.freeze({ ...sample })));
  }

  reset(): void {
    this.counts.clear();
    this.calendarActive.clear();
    this.calendarSamples = [];
    this.calendarEvents = [];
    this.primaryRoutes.clear();
    this.primaryRouteSamples = [];
    this.todoActive.clear();
    this.todoSamples = [];
  }

  private pushCalendarEvent(name: CalendarPresentationEventName, generation: number, at: number): void {
    this.calendarEvents.push({ name, generation, at });
    if (this.calendarEvents.length > 300) this.calendarEvents.splice(0, this.calendarEvents.length - 300);
  }
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function roundTiming(value: number): number {
  return Math.round(Math.max(0, value) * 100) / 100;
}

function percentile(values: number[], ratio: number): number {
  if (!values.length) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.min(ordered.length - 1, Math.ceil(ordered.length * ratio) - 1)];
}
