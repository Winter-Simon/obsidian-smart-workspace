import { isC0 } from "../utils/ascii-controls";
import type { SmartObservation } from "./smart-focus-policy";
import { normalizeSmartFocusStrategy, type SmartFocusStrategy } from "./smart-focus-strategy";
export const validBrowserKey = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/** Foreground identity is deliberately limited to executable basename. */
export function normalizeForegroundApp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const app=value.trim().toLowerCase().replace(/\.exe$/,"");
  return app && app.length<=128 && !/[\\/:]/.test(app) && !Array.from(app).some(isC0) ? app : null;
}
export type SmartFocusDecision = "allow" | "deny";
export type SmartFocusRule = { kind: "app" | "site"; value: string; decision: SmartFocusDecision };
export type SmartFocusOverride = { mode: "inherit" | "on" | "off"; rules: SmartFocusRule[]; strategy?: SmartFocusStrategy };
export type ForegroundRules={
  apps:readonly string[];sites:readonly string[];
  defaultDecision?: SmartFocusDecision;
  deniedApps?:readonly string[];deniedSites?:readonly string[];
  todoRules?:readonly SmartFocusRule[];sessionRules?:readonly SmartFocusRule[];
};
export type SmartFocusRuleMatch = { decision: SmartFocusDecision; source: "global" | "todo" | "session" | "default"; value: string };
const browsers=new Set(["msedge","chrome"]);
/** Browser extension supplies only the active HTTP(S) hostname, never a URL path. */
export function normalizeWebsiteHost(value: unknown): string|null {
  if(typeof value!=="string"||!value.trim()||value.length>253)return null;
  const host=value.trim().toLowerCase().replace(/\.$/,"");
  if(!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)||host.split(".").some(part=>!part||part.length>63||part.startsWith("-")||part.endsWith("-")))return null;
  return host;
}
/** Inherit by absence. Invalid or contradictory duplicate entries never grant access. */
export function normalizeSmartFocusOverride(raw: unknown): SmartFocusOverride {
  const data = raw && typeof raw === "object" ? raw as Partial<SmartFocusOverride> : {};
  const mode = data.mode === "on" || data.mode === "off" ? data.mode : "inherit";
  const map = new Map<string, SmartFocusRule>();
  for (const rule of Array.isArray(data.rules) ? data.rules.slice(0, 256) : []) {
    if (!rule || (rule.kind !== "app" && rule.kind !== "site") || (rule.decision !== "allow" && rule.decision !== "deny")) continue;
    const value = rule.kind === "app" ? normalizeForegroundApp(rule.value) : normalizeWebsiteHost(rule.value);
    if (!value) continue;
    const id = rule.kind + ":" + value;
    if (map.get(id)?.decision === "deny") continue;
    map.set(id, { kind: rule.kind, value, decision: rule.decision });
  }
  return { mode, rules: [...map.values()], ...(data.strategy!==undefined?{strategy:normalizeSmartFocusStrategy(data.strategy)}:{}) };
}
export function smartFocusEnabled(global: boolean, todo?: SmartFocusOverride, session?: SmartFocusOverride): boolean {
  for (const mode of [session?.mode, todo?.mode]) {
    if (mode === "on" || mode === "off") return mode === "on";
  }
  return global;
}
export function matchSmartFocusRule(rules: ForegroundRules, kind: SmartFocusRule["kind"], input: string): SmartFocusRuleMatch {
  const normalize = kind === "app" ? normalizeForegroundApp : normalizeWebsiteHost;
  const key = normalize(input);
  const matches = (value: string) => !!key && (key === value || kind === "site" && (key.endsWith("." + value)||value==="www."+key));
  const global: SmartFocusRule[] = [
    ...(kind === "app" ? rules.apps : rules.sites).map(value => ({ kind, value, decision: "allow" as const })),
    ...(kind === "app" ? rules.deniedApps ?? [] : rules.deniedSites ?? []).map(value => ({ kind, value, decision: "deny" as const })),
  ];
  for (const [source, entries] of [["session",rules.sessionRules??[]],["todo",rules.todoRules??[]],["global",global]] as const) {
    let best: SmartFocusRule | undefined;
    for (const rule of entries) {
      if (rule.kind !== kind || (rule.decision !== "allow" && rule.decision !== "deny")) continue;
      const value = normalize(rule.value);
      if (!value || !matches(value)) continue;
      if (!best || value.length > best.value.length || value.length === best.value.length && rule.decision === "deny")
        best = { kind, value, decision: rule.decision };
    }
    if (best) return { decision: best.decision, source, value: best.value };
  }
  return { decision: key && rules.defaultDecision==="allow"?"allow":"deny", source: "default", value: key ?? input };
}
export function hasSmartFocusSiteRules(rules: ForegroundRules): boolean {
  return !!(rules.sites.length || rules.deniedSites?.length || rules.todoRules?.some(r=>r.kind==="site") || rules.sessionRules?.some(r=>r.kind==="site"));
}
export type ForegroundAssessment = { observation:SmartObservation; kind?:"app"|"site"; identity?:string; match?:SmartFocusRuleMatch };
export function assessForeground(rules:ForegroundRules,app:unknown,browser?:{app:string;host:string|null;fresh:boolean}):ForegroundAssessment {
  const key=normalizeForegroundApp(app);
  if(!key)return {observation:"unknown"};
  const application = matchSmartFocusRule(rules, "app", key);
  const result=(kind:"app"|"site",identity:string,match:SmartFocusRuleMatch):ForegroundAssessment=>({observation:match.decision==="allow"?"allowed":"disallowed",kind,identity,match});
  if(browsers.has(key)&&hasSmartFocusSiteRules(rules)){
    if(!browser?.fresh||normalizeForegroundApp(browser.app)!==key)return {observation:"unknown"};
    const host=normalizeWebsiteHost(browser.host);
    if(!host)return {observation:"unknown"};
    const website = matchSmartFocusRule(rules, "site", host);
    const rank = { default:0, global:1, todo:2, session:3 };
    // An explicit browser ban covers its sites unless a higher layer makes a
    // deliberate website exception. A browser allow never bypasses a site ban.
    if (application.decision === "deny" && application.source !== "default" && rank[application.source] >= rank[website.source]) return result("app",key,application);
    return result("site",host,website);
  }
  return result("app",key,application);
}
export function classifyForeground(rules:ForegroundRules,app:unknown,browser?:{app:string;host:string|null;fresh:boolean}):SmartObservation {
  return assessForeground(rules,app,browser).observation;
}
