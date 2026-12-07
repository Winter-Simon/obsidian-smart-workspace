/** Pure Smart Focus policy. No OS access, URL collection or timer mutation.
 * The adapter must supply monotonic, session-scoped observations. Unknown is
 * distinct from disallowed: never attribute unknown time to an application. */
export type SmartObservation = "allowed" | "disallowed" | "unknown";
export type SmartFocusState =
  | { kind: "disabled" }
  | { kind: "allowed"; observedAt: number }
  | { kind: "grace"; since: number; observedAt: number; reason: "disallowed" | "unknown" }
  | { kind: "interrupted"; since: number; observedAt: number; reason: "disallowed" | "unknown" };
export type SmartFocusEffect =
  | { kind: "interrupt"; at: number; reason: "disallowed" | "unknown" }
  | { kind: "resume"; at: number };
export interface SmartTransition { state: SmartFocusState; effects: SmartFocusEffect[] }
export const SMART_FOCUS_DEFAULT_GRACE_MS = 10_000;
export function normalizeSmartGraceMs(input: unknown): number {
  return typeof input === "number" && Number.isFinite(input)
    ? Math.min(60_000, Math.max(0, Math.round(input))) : SMART_FOCUS_DEFAULT_GRACE_MS;
}
export function enableSmartFocus(at: number, observation: SmartObservation = "unknown", graceMs = SMART_FOCUS_DEFAULT_GRACE_MS): SmartTransition {
  if (!Number.isFinite(at)) throw Error("Invalid Smart Focus timestamp");
  return smartObserve({kind:"allowed",observedAt:at},observation,at,graceMs);
}
export function smartObserve(state: SmartFocusState, observation: SmartObservation, at: number, graceMs = SMART_FOCUS_DEFAULT_GRACE_MS): SmartTransition {
  const unchanged = {state,effects:[]};
  if (state.kind === "disabled" || !Number.isFinite(at) || at < state.observedAt) return unchanged;
  if (observation === "allowed") {
    const effects: SmartFocusEffect[] = [];
    if (state.kind === "interrupted") effects.push({kind:"resume",at});
    else if (state.kind === "grace" && at - state.since >= normalizeSmartGraceMs(graceMs)) {
      effects.push({kind:"interrupt",at:state.since,reason:state.reason},{kind:"resume",at});
    }
    return {state:{kind:"allowed",observedAt:at},effects};
  }
  if (state.kind === "interrupted") return {
    state:{...state,observedAt:at,reason:observation === "unknown" ? "unknown" : state.reason},effects:[]
  };
  const since = state.kind === "grace" ? state.since : at;
  // Unknown evidence remains unknown if an observation changes while away.
  const reason = observation === "unknown" || (state.kind === "grace" && state.reason === "unknown") ? "unknown" : "disallowed";
  if (at - since >= normalizeSmartGraceMs(graceMs)) return {
    state:{kind:"interrupted",since,observedAt:at,reason},effects:[{kind:"interrupt",at:since,reason}]
  };
  return {state:{kind:"grace",since,observedAt:at,reason},effects:[]};
}
/** Heartbeats only advance the current observation, never invent a return. */
export function smartTick(state: SmartFocusState, at: number, graceMs = SMART_FOCUS_DEFAULT_GRACE_MS): SmartTransition {
  if (state.kind !== "grace") return {state,effects:[]};
  return smartObserve(state,state.reason,at,graceMs);
}
/** Explicit disable releases only the automatic hold; manual pause is owned elsewhere. */
export function disableSmartFocus(state: SmartFocusState, at: number): SmartTransition {
  if (!Number.isFinite(at) || (state.kind !== "disabled" && at < state.observedAt)) return {state,effects:[]};
  return {state:{kind:"disabled"},effects:state.kind === "interrupted"?[{kind:"resume",at}]:[]};
}
