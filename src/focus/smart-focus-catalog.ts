import { normalizeForegroundApp, normalizeWebsiteHost, type ForegroundRules, type SmartFocusRule, type SmartFocusOverride } from "./smart-focus-rules";
import { validSmartFocusId as validId, normalizeResourceRules, type SmartFocusResourceRule, type SmartFocusStrategy } from "./smart-focus-strategy";
export { normalizeSmartFocusStrategy, normalizeResourceRules } from "./smart-focus-strategy";
export type { SmartFocusResourceRule, SmartFocusStrategy } from "./smart-focus-strategy";

export interface SmartFocusResource {
  id: string;
  kind: "app" | "site";
  name: string;
  identities: string[];
  iconPng?: string;
  archived?: true;
}
export interface SmartFocusTemplate {
  id: string;
  name: string;
  rules: SmartFocusResourceRule[];
  defaultDecision?: "allow"|"deny";
  archived?: true;
}
export interface SmartFocusCatalog {
  resources: SmartFocusResource[];
  templates: SmartFocusTemplate[];
  defaultRules?: SmartFocusResourceRule[];
  defaultDecision?: "allow"|"deny";
}
export const EMPTY_SMART_FOCUS_CATALOG: SmartFocusCatalog = { resources: [], templates: [] };
const nameOf = (name: unknown) => typeof name === "string" ? name.trim().slice(0, 100) : "";
const object = (raw: unknown): Record<string, unknown> => raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
const array = (raw: unknown): unknown[] => Array.isArray(raw) ? raw.slice(0, 256) : [];
/** Only bounded local PNG data, never remote URLs or arbitrary SVG. */
export function normalizeFocusResourceIcon(raw:unknown):string|undefined {
  return typeof raw==="string"&&raw.length<=16384&&/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(raw)?raw:undefined;
}

/** Stable identity is independent of display name and executable aliases. */
export function normalizeSmartFocusCatalog(raw: unknown): SmartFocusCatalog {
  const data = object(raw);
  const resources: SmartFocusResource[] = [], templates: SmartFocusTemplate[] = [];
  const resourceIds = new Set<string>(), templateIds = new Set<string>();
  for (const entry of array(data.resources)) {
    const r = object(entry), name = nameOf(r.name);
    if (!validId(r.id) || resourceIds.has(r.id) || !name || (r.kind !== "app" && r.kind !== "site")) continue;
    const normalize = r.kind === "app" ? normalizeForegroundApp : normalizeWebsiteHost;
    const identities = [...new Set(array(r.identities).map(normalize).filter((v): v is string => !!v))];
    if (!identities.length) continue;
    resourceIds.add(r.id);
    const iconPng=normalizeFocusResourceIcon(r.iconPng);
    resources.push({ id:r.id, kind:r.kind, name, identities, ...(iconPng?{iconPng}:{}), ...(r.archived===true?{archived:true as const}:{}) });
  }
  for (const entry of array(data.templates)) {
    const t = object(entry), name = nameOf(t.name);
    if (!validId(t.id) || templateIds.has(t.id) || !name) continue;
    templateIds.add(t.id);
    templates.push({ id:t.id, name, rules:normalizeResourceRules(t.rules), ...(t.defaultDecision==="allow"||t.defaultDecision==="deny"?{defaultDecision:t.defaultDecision}:{}), ...(t.archived===true?{archived:true as const}:{}) });
  }
  return { resources, templates, ...(data.defaultDecision==="allow"||data.defaultDecision==="deny"?{defaultDecision:data.defaultDecision}:{}), ...(data.defaultRules!==undefined?{defaultRules:normalizeResourceRules(data.defaultRules)}:{}) };
}
/** Archived resources remain resolvable by older references. New selection hides them.
 * Missing allow references never fall back to raw strings or unrelated aliases. */
export function expandResourceRules(catalog: SmartFocusCatalog, rules: readonly SmartFocusResourceRule[]): SmartFocusRule[] {
  const index = new Map(catalog.resources.map(r=>[r.id,r]));
  const result: SmartFocusRule[] = [];
  for (const rule of rules) {
    const resource = index.get(rule.resourceId);
    if (!resource) continue;
    for (const value of resource.identities) result.push({ kind:resource.kind, value, decision:rule.decision });
  }
  return result;
}
export function resourceRuleDefaults(rules: readonly SmartFocusRule[]): ForegroundRules {
  return {
    apps: rules.filter(r=>r.kind==="app"&&r.decision==="allow").map(r=>r.value),
    sites: rules.filter(r=>r.kind==="site"&&r.decision==="allow").map(r=>r.value),
    deniedApps: rules.filter(r=>r.kind==="app"&&r.decision==="deny").map(r=>r.value),
    deniedSites: rules.filter(r=>r.kind==="site"&&r.decision==="deny").map(r=>r.value)
  };
}
/** Keep legacy raw lists readable until explicitly removed or linked. */
export function resolveCatalogDefaults(catalog: SmartFocusCatalog, legacy: ForegroundRules): ForegroundRules {
  const rules=catalog.defaultRules??[];
  const ids=new Set(catalog.resources.map(r=>r.id));
  if(rules.some(r=>r.decision==="deny"&&!ids.has(r.resourceId)))return resourceRuleDefaults([]);
  const expanded=resourceRuleDefaults(expandResourceRules(catalog,rules));
  return {defaultDecision:catalog.defaultDecision??legacy.defaultDecision??"deny",apps:[...legacy.apps,...expanded.apps],sites:[...legacy.sites,...expanded.sites],
    deniedApps:[...legacy.deniedApps??[],...expanded.deniedApps??[]],deniedSites:[...legacy.deniedSites??[],...expanded.deniedSites??[]]};
}
export interface ResolvedSmartFocusStrategy { enabled: boolean; rules: ForegroundRules; missingTemplate: boolean; missingResources: string[] }
/** Resolve once at session start. Result contains actual identity rules, not catalog
 * references. Session rules can be layered later by the existing tracker. */
export function resolveSmartFocusStrategy(
  catalog: SmartFocusCatalog, strategy: SmartFocusStrategy, defaults: ForegroundRules, defaultEnabled: boolean,
): ResolvedSmartFocusStrategy {
  if (strategy.kind === "off") return { enabled:false, rules:resourceRuleDefaults([]), missingTemplate:false, missingResources:[] };
  const template = strategy.kind === "template" ? catalog.templates.find(t=>t.id===strategy.templateId) : undefined;
  if (strategy.kind === "template" && !template)
    return { enabled:true, rules:resourceRuleDefaults([]), missingTemplate:true, missingResources:[] };
  const selected = strategy.kind === "custom" ? strategy.customRules : [...(template?.rules ?? []),...strategy.exceptions];
  const known = new Set(catalog.resources.map(r=>r.id));
  const missingResources = [...new Set(selected.filter(r=>!known.has(r.resourceId)).map(r=>r.resourceId))];
  const enabled = strategy.kind==="default" ? defaultEnabled : true;
  // Losing a deny reference could otherwise accidentally allow an application
  // that is still present in a different rule. Conservatively close the scope.
  if (selected.some(r=>r.decision==="deny"&&!known.has(r.resourceId)))
    return { enabled, rules:resourceRuleDefaults([]), missingTemplate:false, missingResources };
  if (strategy.kind === "custom") return { enabled:true, rules:{...resourceRuleDefaults(expandResourceRules(catalog,strategy.customRules)),defaultDecision:strategy.customDefaultDecision??"deny"}, missingTemplate:false, missingResources };
  const exceptions = expandResourceRules(catalog,strategy.exceptions);
  if (strategy.kind === "default") return { enabled:defaultEnabled, rules:{...defaults,defaultDecision:strategy.inheritedDefaultDecision??defaults.defaultDecision??"deny",todoRules:exceptions}, missingTemplate:false, missingResources };
  return { enabled:true, rules:{...resourceRuleDefaults(expandResourceRules(catalog,template!.rules)),defaultDecision:strategy.inheritedDefaultDecision??template!.defaultDecision??"deny",todoRules:exceptions}, missingTemplate:false, missingResources };
}
export function catalogResourceReferences(catalog: SmartFocusCatalog, id: string): string[] {
  return catalog.templates.filter(t=>t.rules.some(r=>r.resourceId===id)).map(t=>t.id);
}
/** Only an explicitly added/changed registered rule supersedes matching
 * legacy identities. Removing a tag must not silently remove unrelated rules. */
export function changedResourceIdentities(catalog: SmartFocusCatalog,before:readonly SmartFocusResourceRule[],after:readonly SmartFocusResourceRule[]):SmartFocusRule[]{
  return expandResourceRules(catalog,after.filter(r=>!before.some(x=>x.resourceId===r.resourceId&&x.decision===r.decision)));
}
/** Session rules are immutable identity snapshots, not live catalog references.
 * Only fully represented resources can be grouped; partial aliases remain raw. */
export function projectSessionResources(catalog:SmartFocusCatalog,rules:readonly SmartFocusRule[]){
  const grouped:SmartFocusResourceRule[]=[], claimed=new Set<string>();
  for(const resource of catalog.resources){
    const keys=resource.identities.map(v=>resource.kind+":"+v);
    if(keys.some(k=>claimed.has(k)))continue;
    const matches=resource.identities.map(v=>rules.find(r=>r.kind===resource.kind&&r.value===v));
    const first=matches[0];
    if(first&&matches.every(r=>r?.decision===first.decision)){
      grouped.push({resourceId:resource.id,decision:first.decision});
      keys.forEach(k=>claimed.add(k));
    }
  }
  return {grouped,legacy:rules.filter(r=>!claimed.has(r.kind+":"+r.value))};
}
export function applySessionResourceChange(catalog:SmartFocusCatalog,raw:readonly SmartFocusRule[],before:readonly SmartFocusResourceRule[],after:readonly SmartFocusResourceRule[]):SmartFocusRule[]{
  const removed=expandResourceRules(catalog,before.filter(r=>!after.some(x=>x.resourceId===r.resourceId&&x.decision===r.decision)));
  const changed=changedResourceIdentities(catalog,before,after);
  const next=[...raw.filter(r=>![...removed,...changed].some(x=>x.kind===r.kind&&x.value===r.value)),...changed];
  if(next.length>256)throw Error("规则数量已达上限");
  return next;
}

/** Preserve raw V1 task exceptions when selecting the default or a named template.
 * A custom strategy intentionally does not inherit them. */
export function resolveTaskSmartFocus(catalog: SmartFocusCatalog, todo: SmartFocusOverride, defaults: ForegroundRules, enabled: boolean): ResolvedSmartFocusStrategy | undefined {
  if (!todo.strategy) return undefined;
  const resolved=resolveSmartFocusStrategy(catalog,todo.strategy,defaults,todo.mode==="on"?true:enabled);
  if (!resolved.missingTemplate && (todo.strategy.kind==="default"||todo.strategy.kind==="template")){
    const template=todo.strategy.kind==="template"?catalog.templates.find(t=>t.id===todo.strategy?.templateId):undefined;
    const missingDeny=[...template?.rules??[],...todo.strategy.exceptions].some(r=>r.decision==="deny"&&resolved.missingResources.includes(r.resourceId));
    if(!missingDeny)return {...resolved,rules:{...resolved.rules,todoRules:[...todo.rules,...resolved.rules.todoRules??[]]}};
  }
  return resolved;
}
