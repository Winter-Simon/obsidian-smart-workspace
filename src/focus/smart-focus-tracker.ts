import { assessForeground, hasSmartFocusSiteRules, validBrowserKey, type ForegroundRules, type ForegroundAssessment } from "./smart-focus-rules";
import { normalizeSmartGraceMs, type SmartObservation } from "./smart-focus-policy";
import { watchWindowsForeground } from "./windows-foreground";
import { openSmartBrowserBridge, type SmartBrowserBridge, type BrowserBridgeStatus } from "./smart-focus-browser";

export interface SmartTrackingTarget {
  sessionId: string;
  phaseStartedAt: number;
}
export interface SmartTrackingPreferences extends ForegroundRules {
  enabled: boolean;
  graceMs: number;
  browserKey?: string;
}
interface TrackingPort {
  observe(target: SmartTrackingTarget, observation: SmartObservation, graceMs: number): Promise<boolean>;
  error(error: unknown): void;
}

/** Phase-scoped native adapter. The controller owns all timing and history. */
export class SmartFocusTracker {
  private target: SmartTrackingTarget | null = null;
  private preferences: SmartTrackingPreferences | null = null;
  private generation = 0;
  private stop: (() => void) | null = null;
  private app: string | null = null;
  private held = false;
  private last: string | null = null;
  private bridge: SmartBrowserBridge | null = null;
  private bridgeKey = "";
  private assessment:ForegroundAssessment={observation:"unknown"};
  private startingAt=0;
  private seenIdentity=false;
  get currentAssessment(){return this.assessment}
  get initializing(){return !!this.target&&!this.seenIdentity&&Date.now()-this.startingAt<4000}

  constructor(private readonly port: TrackingPort, private readonly watch = watchWindowsForeground, private readonly openBridge = openSmartBrowserBridge) {}

  get browserStatus(): BrowserBridgeStatus { return this.bridge?.status() ?? "off"; }

  sync(target: SmartTrackingTarget | null, preferences: SmartTrackingPreferences): void {
    if (!target || !preferences.enabled) { this.dispose(); return; }
    const changed = this.target?.sessionId !== target.sessionId || this.target?.phaseStartedAt !== target.phaseStartedAt;
    if (changed) this.dispose();
    this.preferences = preferences;
    if (changed) {
      this.target = target;
      this.startingAt=Date.now();
      const generation = this.generation;
      this.stop = this.watch((app,held) => {
        if (generation !== this.generation) return;
        this.held=!!held;
        if(this.held)return;
        // Invalidate on genuine switches, but do not discard a newly authenticated
        // report merely because it arrived just ahead of the Windows hook.
        if (this.app !== app) this.bridge?.invalidate(this.app);
        this.app = app;
        if(app)this.seenIdentity=true;
        this.publish();
      });
    }
    const key = hasSmartFocusSiteRules(preferences) && validBrowserKey(preferences.browserKey) ? preferences.browserKey : "";
    if (key !== this.bridgeKey) {
      this.bridge?.stop();
      this.bridge = null;
      this.bridgeKey = key;
      if (key) {
        const generation = this.generation;
        try { this.bridge = this.openBridge(key, () => { if (generation === this.generation) this.publish(); },undefined,()=>this.held?null:this.app); }
        catch (error) { this.port.error(error); }
      }
    }
    this.publish();
  }

  private publish(): void {
    const target = this.target, preferences = this.preferences;
    if (!target || !preferences || this.held) return;
    this.assessment=assessForeground(preferences, this.app, this.bridge?.evidence(this.app));
    const observation = this.assessment.observation;
    // A permissive strategy interrupts only on an explicit matching denial.
    // Missing or stale browser evidence remains unknown and must not be promoted
    // to a violation merely because the extension is waking or reconnecting.
    if (observation === "unknown" && preferences.defaultDecision === "allow") return;
    const graceMs = normalizeSmartGraceMs(preferences.graceMs);
    const key = `${observation}:${graceMs}`;
    if (key === this.last) return;
    this.last = key;
    const generation = this.generation;
    void this.port.observe(target, observation, graceMs).catch(error => {
      if (generation === this.generation && this.last === key) this.last = null;
      this.port.error(error);
    });
  }

  dispose(): void {
    this.generation++;
    this.target = null;
    this.preferences = null;
    this.app = null;
    this.assessment={observation:"unknown"};
    this.seenIdentity=false;
    this.held = false;
    this.last = null;
    this.bridge?.stop();
    this.bridge = null;
    this.bridgeKey = "";
    const stop = this.stop;
    this.stop = null;
    stop?.();
  }
}
