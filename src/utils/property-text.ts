/** Convert the scalar and list values supported by note properties to display text. */
export function propertyText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || value instanceof Date) return value.toString();
  if (Array.isArray(value)) return listText(value, new Set());
  return "";
}

function listText(values: unknown[], ancestors: Set<unknown[]>): string {
  if (ancestors.has(values)) return "";
  ancestors.add(values);
  const parts = values.map(value => Array.isArray(value) ? listText(value, ancestors) : propertyText(value));
  ancestors.delete(values);
  return parts.join(",");
}
