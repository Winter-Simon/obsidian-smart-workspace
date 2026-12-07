export function createIdSuffix(randomUuid?: () => string): string {
  const uuid = randomUuid?.() ?? (typeof crypto === "undefined" ? undefined : crypto.randomUUID?.());
  return uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
