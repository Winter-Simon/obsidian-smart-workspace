/** The circular container is clipped separately; empty and complete are distinct glyphs. */
export function habitLiquidPath(value:number,target:number):string|null {
  if(!Number.isFinite(value)||!Number.isFinite(target)||target<=0||value<=0||value>=target)return null;
  const ratio=value/target;
  // Convert area fraction to water level rather than treating circle height as volume.
  let lo=-1,hi=1;
  for(let i=0;i<24;i++){
    const y=(lo+hi)/2;
    const filled=(Math.acos(y)-y*Math.sqrt(Math.max(0,1-y*y)))/Math.PI;
    if(filled>ratio)lo=y;else hi=y;
  }
  const level=16+12.6*(lo+hi)/2;
  const amplitude=Math.min(1.25,(level-3.4)*.42,(28.6-level)*.42);
  const n=(x:number)=>x.toFixed(3);
  // Two identical periods ensure translating by -32 returns seamlessly to phase zero.
  const top=n(level-amplitude*2), bottom=n(level+amplitude*2), y=n(level);
  return 'M 0 '+y+' C 5 '+top+' 11 '+top+' 16 '+y+' S 27 '+bottom+' 32 '+y+' C 37 '+top+' 43 '+top+' 48 '+y+' S 59 '+bottom+' 64 '+y+' L 64 32 L 0 32 Z';
}
