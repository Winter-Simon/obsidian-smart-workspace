import type { SourceBlock } from './project-context-source';

type Peer={root:HTMLElement;block?:SourceBlock};
export type BlankHit={block:SourceBlock;edge:'start'|'end'|'row'}|{offset:number;before?:HTMLElement};

/** Native Markdown omits blank lines. Only admit source offsets that are in
 * confirmed whitespace between adjacent blocks (or exactly EOF). Never infer
 * Markdown from the amount of screen space, or enter an embed's children. */
export function contextBlankHit(peers:Peer[],box:(b:SourceBlock)=>HTMLElement,raw:string,start:number,y:number):BlankHit|undefined {
  let previous:Peer|undefined,bottom=-Infinity;
  for(const peer of peers){
    const rect=(peer.block?box(peer.block):peer.root).getBoundingClientRect();
    if(y>=rect.bottom){previous=peer;bottom=rect.bottom;continue;}
    if(y>=rect.top)return peer.block && {block:peer.block,edge:'row'};
    const from=previous?.block?.to ?? (previous?undefined:start),to=peer.block?.from;
    if(from!==undefined && to!==undefined && from<=to){
      const gap=raw.slice(from,to);
      if(!/\S/.test(gap)){
        // Each newline terminates a physical line. Do not offer the preceding
        // block's line end as a blank line. CRLF offsets remain raw offsets.
        const offsets=Array.from(gap.matchAll(/\r?\n/g),m=>from+m.index!);
        if(previous)offsets.shift();
        if(offsets.length){
          const ratio=Number.isFinite(bottom)?(y-bottom)/(rect.top-bottom):0;
          const index=Math.min(offsets.length-1,Math.max(0,Math.floor(ratio*offsets.length)));
          const before=peer.block?.el===peer.root ? box(peer.block) : peer.root;
          return {offset:offsets[index],before};
        }
      }
    }
    if(previous?.block && y-bottom<rect.top-y)return {block:previous.block,edge:'end'};
    return peer.block && {block:peer.block,edge:'start'};
  }
  const last=previous?.block;
  return last && last.to===raw.length ? {block:last,edge:'end'} : {offset:raw.length};
}
