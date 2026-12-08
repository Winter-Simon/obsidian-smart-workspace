/** SW-038: device-local Focus Orb appearance. Clock and progress are runtime facts, not settings. */
export const FOCUS_ORB_MIN_SIZE = 48;
export const FOCUS_ORB_MAX_SIZE = 120;
export const FOCUS_ORB_DEFAULT_SIZE = 80;

export interface FocusOrbAppearance {
  outerVisible: boolean;
  outerRadius: number;
  outerStroke: number;
  innerRadius: number;
  innerStroke: number;
  angularGapDegrees: number;
  unfilledTrackOpacity: number;
  fontChoice: "calibri" | "times" | "segoe";
  clockRequestedSize: number;
  clockWeight: number;
  clockVisualCenterY: number;
  iconSize: number;
  iconTop: number;
  bubbleTailSize: number;
  progressColor: string;
  outerColor: string;
  trackColor: string;
  faceColor: string;
}

export const DEFAULT_FOCUS_ORB_APPEARANCE: Readonly<FocusOrbAppearance> = Object.freeze({
  outerVisible: true,
  outerRadius: 28.1,
  outerStroke: 1.8,
  innerRadius: 23,
  innerStroke: 3.8,
  angularGapDegrees: 0,
  unfilledTrackOpacity: 100,
  fontChoice: "times",
  clockRequestedSize: 14.5,
  clockWeight: 700,
  clockVisualCenterY: 36.5,
  iconSize: 11.3,
  iconTop: 15.5,
  bubbleTailSize: 12,
  progressColor: "#8269b7",
  outerColor: "#aaa1b5",
  trackColor: "#d7d0df",
  faceColor: "#fffefc"
});

const bounded = (value: unknown, fallback: number, min: number, max: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.max(min, Math.min(max, value)) * 100) / 100;
};
const hex = (value: unknown, fallback: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;

export function normalizeFocusOrbSize(value: unknown): number {
  return Math.round(bounded(value, FOCUS_ORB_DEFAULT_SIZE, FOCUS_ORB_MIN_SIZE, FOCUS_ORB_MAX_SIZE));
}
export function normalizeFocusOrbAppearance(value: unknown): FocusOrbAppearance {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  const d = DEFAULT_FOCUS_ORB_APPEARANCE;
  const o: FocusOrbAppearance = {
    outerVisible: source.outerVisible === undefined ? d.outerVisible : source.outerVisible === true,
    outerRadius: bounded(source.outerRadius, d.outerRadius, 26.8, 28.8),
    outerStroke: bounded(source.outerStroke, d.outerStroke, 0.4, 2.8),
    innerRadius: bounded(source.innerRadius, d.innerRadius, 21, 26.2),
    innerStroke: bounded(source.innerStroke, d.innerStroke, 1.5, 5.6),
    angularGapDegrees: bounded(source.angularGapDegrees, d.angularGapDegrees, 0, 54),
    unfilledTrackOpacity: bounded(source.unfilledTrackOpacity, d.unfilledTrackOpacity, 0, 100),
    fontChoice: source.fontChoice === "calibri" || source.fontChoice === "segoe" ? source.fontChoice : d.fontChoice,
    clockRequestedSize: bounded(source.clockRequestedSize, d.clockRequestedSize, 12, 18),
    clockWeight: Math.round(bounded(source.clockWeight, d.clockWeight, 500, 800) / 50) * 50,
    clockVisualCenterY: bounded(source.clockVisualCenterY, d.clockVisualCenterY, 30, 42),
    iconSize: bounded(source.iconSize, d.iconSize, 8, 16),
    iconTop: bounded(source.iconTop, d.iconTop, 10, 22),
    bubbleTailSize: bounded(source.bubbleTailSize, d.bubbleTailSize, 6, 18),
    progressColor: hex(source.progressColor, d.progressColor),
    outerColor: hex(source.outerColor, d.outerColor),
    trackColor: hex(source.trackColor, d.trackColor),
    faceColor: hex(source.faceColor, d.faceColor)
  };
  // Prevent invalid rings from overlapping; preserve user settings when toggling outer rail.
  if (o.outerVisible) o.innerRadius = Math.min(o.innerRadius, Math.max(21, o.outerRadius - o.outerStroke / 2 - o.innerStroke / 2 - 0.4));
  return o;
}

/** The face ends underneath the outer stroke to prevent white-edge antialiasing.
 * Retain the accepted single-track geometry, including its 0.12-unit inset. */
export function focusOrbFaceRadius(a: Pick<FocusOrbAppearance,
  "outerVisible" | "outerRadius" | "outerStroke" | "innerRadius" | "innerStroke">): number {
  return a.outerVisible
    ? Math.min(29.7, a.outerRadius - a.outerStroke / 2 + 0.12)
    : Math.min(29.7, a.innerRadius + a.innerStroke / 2 - 0.12);
}

/** Script inserted inside the sandboxed native renderer; all values are normalized by the host. */
export const FOCUS_ORB_RENDER_SCRIPT = `
const orbFaceRadius = (${focusOrbFaceRadius.toString()});
function drawFocusOrb(p, percentage, label) {
 const size=p.orbSize||60, a=p.orbAppearance||{}, svg=document.getElementById('orb-arc');
 if(!svg)return;
 const radius=Number(a.innerRadius)||23, width=Number(a.innerStroke)||4.2;
 const gap=Math.max(0,Math.min(54,Number(a.angularGapDegrees)||0));
 const progress=Math.max(0,Math.min(100,Number(percentage)||0));
 const accent=p.orbFollowTheme===false?(a.progressColor||'#8269b7'):(p.orbTheme?.accent||'#8269b7');
 const rawSurface=p.orbTheme?.surface||'';
 const brightness=value=>{
  const hex=value.match(/^#([0-9a-f]{6})$/i);
  const rgb=value.match(/^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)/i);
  const colors=hex?[1,3,5].map(i=>parseInt(hex[1].slice(i-1,i+1),16)):rgb?[Number(rgb[1]),Number(rgb[2]),Number(rgb[3])]:null;
  return colors?colors[0]*.2126+colors[1]*.7152+colors[2]*.0722:null;
 };
 // Obsidian theme probes can resolve a light workspace surface even in a dark shell.
 // Keep theme-following face contrast consistent with the actual host mode.
 const sampledBrightness=brightness(rawSurface);
 const themedSurface=(!rawSurface || (p.dark&&sampledBrightness!==null&&sampledBrightness>155) || (!p.dark&&sampledBrightness!==null&&sampledBrightness<100))
  ?(p.dark?'#292832':'#fffefc'):rawSurface;
 const surface=p.orbFollowTheme===false?(a.faceColor||'#fffefc'):themedSurface;
 const track=p.orbFollowTheme===false?(a.trackColor||'#d7d0df'):'color-mix(in srgb,'+accent+' 19%,'+(p.dark?'#585361':surface)+')';
 const outer=p.orbFollowTheme===false?(a.outerColor||'#aaa1b5'):'color-mix(in srgb,'+accent+' 35%,'+surface+')';
 const svgEl=(tag,attrs)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));return e};
 const circle=(r,w,color,fill='none')=>svgEl('circle',{cx:30,cy:30,r,fill,stroke:color,'stroke-width':w});
 const point=deg=>{const rad=deg*Math.PI/180;return {x:30+radius*Math.cos(rad),y:30+radius*Math.sin(rad)}};
 const pathFor=(sweep, color, opacity=1)=>{
  if(sweep<=0.001)return null;
  const capAngle=Math.asin(Math.min(.99,width/(2*radius)))*180/Math.PI;
  // Fully closed circles have no overlapping rounded end caps at 12 o'clock.
  if(gap===0&&sweep>=360-2*capAngle-.01)return circle(radius,width,color);
  const start=-90+gap/2+capAngle,end=-90+gap/2+capAngle+sweep;
  const a=point(start),b=point(end);
  const d='M '+a.x+' '+a.y+' A '+radius+' '+radius+' 0 '+(sweep>180?1:0)+' 1 '+b.x+' '+b.y;
  const path=svgEl('path',{d,stroke:color,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round',fill:'none',opacity});
  return path;
 };
 const margin=Math.asin(Math.min(.99,width/(2*radius)))*360/Math.PI;
 const available=Math.max(.01,360-gap-margin);
 svg.setAttribute('data-progress',progress.toFixed(2));
  // The face radius is shared by native SVG and settings preview.
  const faceRadius=orbFaceRadius(a);
 svg.setAttribute('data-face-radius',faceRadius.toFixed(2));
 svg.setAttribute('data-outer-visible',String(a.outerVisible===true));
 svg.replaceChildren(circle(faceRadius,0,'none',surface));
 const face=svg.firstElementChild;face.setAttribute('fill',surface);
 if(a.outerVisible===true)svg.append(circle(Number(a.outerRadius)||28.1,Number(a.outerStroke)||.9,outer));
 const empty=pathFor(available,track,Math.max(0,Math.min(1,Number(a.unfilledTrackOpacity)/100)));
 if(empty){empty.setAttribute('opacity',String(Math.max(0,Math.min(1,(Number(a.unfilledTrackOpacity)||0)/100))));svg.append(empty);}
 const fill=pathFor(available*progress/100,accent);
 if(fill)svg.append(fill);
 const orb=document.getElementById('orb'),content=document.getElementById('orb-content');
 if(orb)orb.style.cssText='width:'+size+'px;height:'+size+'px;';
 if(content)content.style.transform='scale('+(size/60)+')';
  const clock=document.getElementById('orb-clock'),glyph=document.getElementById('orb-glyph');
  if(clock){
   const f=p.fontNumeric||'Calibri,Carlito,Arial,sans-serif';
  clock.style.fontFamily=f;clock.style.fontSize=(Number(a.clockRequestedSize)||17.5)+'px';
  clock.style.fontWeight=String(a.clockWeight||700);
  clock.style.top=((Number(a.clockVisualCenterY)||36.5)-9)+'px';
  clock.style.left='5px'; // Reset from the previous paint before optical measurement.
  const luminance=brightness(surface);
  clock.style.color=luminance===null?(p.dark?'#f3f0f6':'#221d29'):luminance<145?'#f3f0f6':'#221d29';
  clock.style.whiteSpace='nowrap';
  // The 60px logical drawing stays constant; reduce only the requested font
  // when a long clock would collide with the inner rail.
  const maxW=Math.max(22,2*(radius-width/2-1)*.93);
  // Measure the *ink*, not the 50px-wide button box. Browser fonts vary.
  const measure=()=>{if(!document.createRange)return 0;const range=document.createRange();range.selectNodeContents(clock);return range.getBoundingClientRect().width/(size/60);};
  const measured=measure();
  if(measured>maxW)clock.style.fontSize=Math.max(10,(Number(a.clockRequestedSize)||17.5)*maxW/measured).toFixed(2)+'px';
  if(document.createRange&&orb){
   const range=document.createRange();range.selectNodeContents(clock);
   const box=orb.getBoundingClientRect(),scale=size/60;
   // Keep the complete ink rectangle inside the circle, including the
   // lower corners; width alone overflows a 60px orb at 24:17.
   const targetY=Number(a.clockVisualCenterY)||36.5;
   const safeR=Math.max(11,radius-width/2-1.2);
   for(let i=0;i<6;i++){
    const b=range.getBoundingClientRect();
    if(!b.width||!b.height||!box.width)break;
    const far=Math.hypot(b.width/(2*scale),Math.abs(targetY-30)+b.height/(2*scale));
    const current=parseFloat(clock.style.fontSize)||15.5;
    if(far<=safeR||current<=10.1)break;
    clock.style.fontSize=Math.max(10,current*Math.max(.78,Math.min(.98,(safeR-.15)/far))).toFixed(2)+'px';
   }
   const ink=range.getBoundingClientRect();
   if(ink.width>0&&box.width>0){
    const deltaX=(box.left+box.width/2-ink.left-ink.width/2)/scale;
    const deltaY=(box.top+box.height*(Number(a.clockVisualCenterY)||36.5)/60-ink.top-ink.height/2)/scale;
    clock.style.left=(5+deltaX).toFixed(2)+'px';
    clock.style.top=(((Number(a.clockVisualCenterY)||36.5)-9)+deltaY).toFixed(2)+'px';
   }
  }
 }
 if(glyph){glyph.style.top=(Number(a.iconTop)||15.5)+'px';glyph.style.fontSize=(Number(a.iconSize)||11.3)+'px';}
}
`;
