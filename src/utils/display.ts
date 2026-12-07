export function hasMeaningfulText(value: string | string[]): boolean {
  const source = Array.isArray(value) ? value.join("\n") : value;
  return source
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, "")
    .replace(/[\s\u00a0\u200b#>*_`~+|\-]/g, "")
    .length > 0;
}

export function stripLeadingDatePrefix(value: string): string {
  return value.replace(/^(?:\d{4}-\d{2}-\d{2}[-_]|\d{4}\.\d{2}\.\d{2}-|\d{8}-)/, "");
}

export function getWorkspaceDisplayName(value: string): string {
  const name = value.replace(/\.md$/i, "");
  return stripLeadingDatePrefix(name) || name;
}

export function cleanThoughtDisplayTitle(value: string): string {
  let title = value
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(/^\s*(?:\d+(?:\.\d+)*[.、]?|[（(]?\d+[）)])\s*/, "")
    .replace(/^关于\s*/, "")
    .replace(/^(?:和|与|及)\s*/, "")
    .trim();
  if (/(?:报告|记录|思考|总结|复盘|札记)$/.test(title)) {
    title = title.replace(/的(?=.{1,12}(?:报告|记录|思考|总结|复盘|札记)$)/, "").replace(/[和与及]/g, "");
  }
  return title.replace(/\s+/g, " ").trim() || value.trim();
}
