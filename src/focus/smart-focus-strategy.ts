import type { SmartFocusDecision } from "./smart-focus-rules";

export interface SmartFocusResourceRule { resourceId: string; decision: SmartFocusDecision }
export interface SmartFocusStrategy {
  kind: "default" | "template" | "custom" | "off";
  templateId?: string;
  customDefaultDecision?: SmartFocusDecision;
  inheritedDefaultDecision?: SmartFocusDecision;
  exceptions: SmartFocusResourceRule[];
  customRules: SmartFocusResourceRule[];
}
export const validSmartFocusId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(id);
const object = (raw: unknown): Record<string, unknown> => raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
const array = (raw: unknown): unknown[] => Array.isArray(raw) ? raw.slice(0, 256) : [];

export function normalizeResourceRules(raw: unknown): SmartFocusResourceRule[] {
  const map = new Map<string, SmartFocusResourceRule>();
  for (const item of array(raw)) {
    const r = object(item);
    if (!validSmartFocusId(r.resourceId) || (r.decision !== "allow" && r.decision !== "deny")) continue;
    if (map.get(r.resourceId)?.decision === "deny") continue;
    map.set(r.resourceId, { resourceId: r.resourceId, decision: r.decision });
  }
  return [...map.values()];
}
export function normalizeSmartFocusStrategy(raw: unknown): SmartFocusStrategy {
  const r = object(raw);
  const kind = r.kind === "template" || r.kind === "custom" || r.kind === "off" ? r.kind : "default";
  return { kind, ...(validSmartFocusId(r.templateId)?{templateId:r.templateId}:{}),
    ...(r.customDefaultDecision==="allow"||r.customDefaultDecision==="deny"?{customDefaultDecision:r.customDefaultDecision}:{}),
    ...(r.inheritedDefaultDecision==="allow"||r.inheritedDefaultDecision==="deny"?{inheritedDefaultDecision:r.inheritedDefaultDecision}:{}),
    exceptions:normalizeResourceRules(r.exceptions), customRules:normalizeResourceRules(r.customRules) };
}
