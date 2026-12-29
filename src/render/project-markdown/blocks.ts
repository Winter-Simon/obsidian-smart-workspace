export interface ProjectMarkdownBlock { from: number; to: number; source: string }
/** Offsets into the unchanged Markdown string, including fences / display math as indivisible blocks. */
export function projectMarkdownBlocks(source: string): ProjectMarkdownBlock[] {
  const lines = Array.from(source.matchAll(/[^\n]*(?:\n|$)/g)).filter(m => m[0].length);
  const blocks: ProjectMarkdownBlock[] = [];
  let start = -1, end = 0, fence = "", fenceSize = 0, math = false, kind = "";
  const finish = () => { if (start >= 0 && end > start) blocks.push({from:start,to:end,source:source.slice(start,end)}); start=-1; kind=""; };
  for (const match of lines) {
    const line = match[0].replace(/\r?\n$/, ""), from = match.index;
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      end=from+line.length;
      if (marker && marker[1][0]===fence && marker[1].length>=fenceSize && /^\s{0,3}(?:`+|~+)\s*$/.test(line)) { fence=""; finish(); }
      continue;
    }
    if (math) { end=from+line.length; if (/\$\$\s*$/.test(line)) {math=false;finish();} continue; }
    if (!line.trim()) { finish(); continue; }
    if (marker) { finish(); start=from; end=from+line.length; fence=marker[1][0]; fenceSize=marker[1].length; continue; }
    if (/^\s*\$\$/.test(line)) {finish();start=from;end=from+line.length;if(/^\s*\$\$.*\$\$\s*$/.test(line))finish();else math=true;continue;}
    const nextKind = /^\s{0,3}#{1,6}\s/.test(line) ? "heading" : /^\s*>/.test(line) ? "quote" : /^\s*(?:[-+*]|\d+[.)])\s/.test(line) ? "list" : "paragraph";
    if (start>=0 && (nextKind==="heading" || kind==="heading" || nextKind!==kind && !(kind==="list" && /^\s+/.test(line)))) finish();
    if (start<0) {start=from;kind=nextKind;} end=from+line.length;
  }
  finish(); return blocks;
}
