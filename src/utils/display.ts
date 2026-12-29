export function hasMeaningfulText(value: string | string[]): boolean {
  const source = Array.isArray(value) ? value.join("\n") : value;
  return source
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, "")
    .replace(/[\s\u00a0\u200b#>*_`~+|-]/g, "")
    .length > 0;
}

export function stripLeadingDatePrefix(value: string): string {
  return value.replace(/^(?:\d{4}-\d{2}-\d{2}[-_]|\d{4}\.\d{2}\.\d{2}-|\d{8}-)/, "");
}

export function getWorkspaceDisplayName(value: string): string {
  const name = value.replace(/\.md$/i, "");
  return stripLeadingDatePrefix(name) || name;
}
