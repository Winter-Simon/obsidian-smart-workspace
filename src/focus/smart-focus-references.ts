import type { SmartFocusOverride } from "./smart-focus-rules";

export type SmartFocusCatalogSave = () => Promise<void>;

export interface SmartFocusReferenceTodo {
  deleted?: boolean;
  smartFocus?: SmartFocusOverride | null;
}

export interface SmartFocusReferenceSeries {
  template?: SmartFocusReferenceTodo | null;
}

export interface SmartFocusReferenceProvider {
  resourceTodoReferences(id: string): number | null;
  templateTodoReferences(id: string): number | null;
  deleteResourceReferences?(id: string, saveCatalog: SmartFocusCatalogSave): Promise<number>;
}

export function smartFocusOverrideReferencesResource(override: SmartFocusOverride | null | undefined, resourceId: string): boolean {
  const strategy = override?.strategy;
  return Boolean(strategy && [...(strategy.exceptions ?? []), ...(strategy.customRules ?? [])].some(rule => rule.resourceId === resourceId));
}

export function smartFocusTodoReferencesResource(todo: SmartFocusReferenceTodo, resourceId: string): boolean {
  return !todo.deleted && smartFocusOverrideReferencesResource(todo.smartFocus, resourceId);
}

/** Remove only the selected catalog identity; preserve the Todo's other strategy and identity rules. */
export function removeSmartFocusResourceReferenceFromOverride(
  override: SmartFocusOverride | null | undefined, resourceId: string,
): SmartFocusOverride | null {
  if (!override?.strategy || !smartFocusOverrideReferencesResource(override, resourceId)) return null;
  return {
    ...override,
    strategy: {
      ...override.strategy,
      exceptions: (override.strategy.exceptions ?? []).filter(rule => rule.resourceId !== resourceId),
      customRules: (override.strategy.customRules ?? []).filter(rule => rule.resourceId !== resourceId),
    },
  };
}

/** Resolve the live V1 Todo provider even when plugin load order skipped registration. */
export function resolveSmartFocusReferenceProvider(registry: unknown, exclude?: unknown): SmartFocusReferenceProvider | null {
  if (!registry || typeof registry !== "object" || Array.isArray(registry)) return null;
  for (const candidate of Object.values(registry as Record<string, unknown>)) {
    if (!candidate || candidate === exclude || typeof candidate !== "object") continue;
    const plugin = candidate as Record<string, unknown>;
    const resource = plugin.smartFocusResourceTodoReferences;
    const template = plugin.smartFocusTemplateTodoReferences;
    const remove = plugin.smartFocusDeleteResourceReferences;
    if (typeof resource !== "function" || typeof template !== "function") continue;
    const count = (value: unknown): number | null =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
    return {
      resourceTodoReferences: id => {
        try { return count(resource.call(candidate, id)); } catch { return null; }
      },
      templateTodoReferences: id => {
        try { return count(template.call(candidate, id)); } catch { return null; }
      },
      ...(typeof remove === "function" ? {
        deleteResourceReferences: (id, saveCatalog) => {
          try {
            const result: unknown = remove.call(candidate, id, saveCatalog);
            return Promise.resolve(result).then(value => {
              if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
                throw new Error("Invalid Smart Focus resource cleanup result");
              return Math.floor(value);
            });
          } catch (error) { return Promise.reject(error instanceof Error ? error : new Error(String(error))); }
        },
      } : {}),
    };
  }
  return null;
}

/** Count active Todo records and recurring series templates that retain a resource reference. */
export function countSmartFocusResourceReferences(
  todos: readonly SmartFocusReferenceTodo[], resourceId: string, series: readonly SmartFocusReferenceSeries[] = [],
): number {
  const todoCount = todos.filter(todo => smartFocusTodoReferencesResource(todo, resourceId)).length;
  const seriesCount = series.filter(item => item.template && smartFocusTodoReferencesResource(item.template, resourceId)).length;
  return todoCount + seriesCount;
}

/** Count active Todo records and recurring series templates that still use a registered strategy template. */
export function countSmartFocusTemplateReferences(
  todos: readonly SmartFocusReferenceTodo[], templateId: string, series: readonly SmartFocusReferenceSeries[] = [],
): number {
  const usesTemplate = (todo: SmartFocusReferenceTodo) => !todo.deleted && todo.smartFocus?.strategy?.templateId === templateId;
  return todos.filter(usesTemplate).length + series.filter(item => item.template && usesTemplate(item.template)).length;
}
