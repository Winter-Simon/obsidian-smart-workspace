import { thoughtBlocks, type ThoughtBlock } from "./blocks";

export type ThoughtPreviewPiece = ThoughtBlock & { kind: "block" | "inline" };

const isFence = (source: string) => /^\s{0,3}(?:`{3,}|~{3,})/.test(source);
const isDisplayMath = (source: string) => /^\s{0,3}\$\$/.test(source);
const tableSeparator = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function addTablePieces(source: string, occupied: ThoughtBlock[], pieces: ThoughtPreviewPiece[]) {
  const lines: {from:number;to:number;text:string}[] = [];
  for (const match of source.matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!match[0]) continue;
    const from = match.index!, text = match[0].replace(/\r?\n$/, "");
    lines.push({from,to:from+text.length,text});
  }
  const overlaps = (from:number,to:number) => occupied.some(b => from < b.to && to > b.from);
  for (let i = 1; i < lines.length; i++) {
    if (!tableSeparator.test(lines[i].text) || !lines[i-1].text.includes("|")) continue;
    const from = lines[i-1].from;
    let j = i + 1;
    while (j < lines.length && lines[j].text.trim() && lines[j].text.includes("|")) j++;
    const to = lines[j-1].to;
    if (!overlaps(from,to)) {
      const piece = {from,to,source:source.slice(from,to),kind:"block" as const};
      pieces.push(piece);
      occupied.push(piece);
      i = j-1;
    }
  }
}

/** Only rich objects are HTML widgets. Paragraphs, headings, quotes, lists and
 * source code remain native CodeMirror lines regardless of cursor position. */
export function thoughtPreviewPieces(source: string): ThoughtPreviewPiece[] {
  const all = thoughtBlocks(source);
  const occupied = all.filter(b => isFence(b.source) || isDisplayMath(b.source));
  const pieces:ThoughtPreviewPiece[] = occupied.filter(b => isDisplayMath(b.source)).map(b=>({...b,kind:"block"}));
  addTablePieces(source,occupied,pieces);
  const covered = (position:number) => occupied.some(b=>position>=b.from && position<b.to);
  // Inline TeX is projected only at its own token range, never across a
  // paragraph. Ignore escaped dollars and backtick code spans.
  for (const match of source.matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!match[0]) continue;
    const line=match[0].replace(/\r?\n$/,""),base=match.index!;
    if (covered(base)) continue;
    let ticks=0;
    for(let i=0;i<line.length;i++){
      if(line[i]==="\\" && i+1<line.length){i++;continue;}
      if(line[i]==="`"){
        let j=i;while(line[j]==="`")j++;const count=j-i;
        if(ticks===count)ticks=0;else if(!ticks)ticks=count;
        i=j-1;continue;
      }
      if(ticks || line[i]!=="$" || line[i+1]==="$" || (i>0&&line[i-1]==="$"))continue;
      let end=i+1;
      for(;end<line.length;end++){
        if(line[end]==="\\"){end++;continue;}
        if(line[end]==="$" && line[end+1]!=="$")break;
      }
      if(end>=line.length || end===i+1 || !line.slice(i+1,end).trim())continue;
      const from=base+i,to=base+end+1;
      pieces.push({from,to,source:source.slice(from,to),kind:"inline"});
      i=end;
    }
  }
  return pieces.sort((a,b)=>a.from-b.from);
}
