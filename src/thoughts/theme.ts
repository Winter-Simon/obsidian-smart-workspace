import { createDetachedEl } from "../ui/create-detached-el";
import type { SmartHomepageSettings } from "../settings/model";
export const THOUGHT_THEME_KEYS = ["uiFont","textFont","titleFont","monoFont","ink","muted","faint","paper","chrome","hover","line","accent","accentHover","input","focus","radius","success","warning","error","dark"] as const;
export type ThoughtTheme = Record<typeof THOUGHT_THEME_KEYS[number], string> & { fontFaces?: {family:string;source:string;weight:string;style:string}[] };
/** Host-only CSS token projection; no stylesheet or DOM access is exposed to the native renderer. */
export function readThoughtTheme(doc: Document, settings: Pick<SmartHomepageSettings,"smartTitleFontFamily"|"accentColor"> & Partial<Pick<SmartHomepageSettings,"lightSurfaceColors">>): ThoughtTheme {
  const win=doc.defaultView!, existing=doc.querySelector<HTMLElement>(".smart-homepage-root"), root=createDetachedEl(doc, "div");
  // Resolve the plugin's actual stylesheet even when its workspace tab is closed.
  // Current settings also take effect before the workspace has repainted.
  root.className=existing?.className??"smart-homepage-root";
  root.style.cssText=existing?.style.cssText??"";root.hidden=true;
  if(settings.lightSurfaceColors)for(const [key,color] of Object.entries(settings.lightSurfaceColors))root.style.setProperty("--sws-light-"+key+"-user",color);
  if(settings.smartTitleFontFamily)root.style.setProperty("--smart-title-font",settings.smartTitleFontFamily);else root.style.removeProperty("--smart-title-font");
  if(settings.accentColor)root.style.setProperty("--smart-accent",settings.accentColor);else root.style.removeProperty("--smart-accent");
  doc.body.appendChild(root);
  const css=win.getComputedStyle(root), body=win.getComputedStyle(doc.body);
  const value=(key:string,fallback:string)=>css.getPropertyValue(key).trim()||body.getPropertyValue(key).trim()||fallback;
  const probe=createDetachedEl(doc, "span");probe.hidden=true;root.appendChild(probe);
  // The notebook's Markdown headings follow Obsidian's editor heading font,
  // not the homepage's decorative display font. Resolve nested CSS vars on a
  // real element before projecting the value into an isolated BrowserWindow.
  const heading=createDetachedEl(doc, "h1");
  heading.classList.add("sws-markdown-heading-probe");
  root.appendChild(heading);
  const markdownHeadingFont=win.getComputedStyle(heading).fontFamily||value("--font-text",body.fontFamily);
  const canvas=createDetachedEl(doc, "canvas");canvas.width=canvas.height=1;const context=canvas.getContext("2d");
  const color=(key:string,fallback:string)=>{probe.style.removeProperty("color");probe.style.color=value(key,fallback);const resolved=win.getComputedStyle(probe).color||fallback;
    if(!context)return resolved;context.clearRect(0,0,1,1);context.fillStyle=resolved;context.fillRect(0,0,1,1);const pixel=context.getImageData(0,0,1,1).data;return `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${pixel[3]/255})`;};
  const dark=doc.body.classList.contains("theme-dark");
  const result: ThoughtTheme={
    uiFont:value("--font-interface",body.fontFamily), textFont:value("--font-text",css.fontFamily),titleFont:markdownHeadingFont,monoFont:value("--font-monospace","monospace"),
    ink:color("--text-normal",dark?"#dedede":"#25252d"),muted:color("--text-muted",dark?"#aaa":"#777"),faint:color("--text-faint",dark?"#888":"#999"),paper:color("--sws-surface",value("--background-primary",dark?"#202020":"#fafafa")),chrome:color("--sws-surface-secondary",value("--background-secondary",dark?"#262626":"#f5f5f5")),hover:color("--sws-surface-hover",value("--background-modifier-hover",dark?"#333":"#eee")),line:color("--sws-border",value("--background-modifier-border",dark?"#444":"#ddd")),
    accent:settings.accentColor||color("--smart-accent",value("--interactive-accent","#7967ce")),accentHover:color("--interactive-accent-hover",value("--interactive-accent","#7967ce")),input:color("--background-modifier-form-field",value("--background-primary","#fafafa")),focus:settings.accentColor||color("--interactive-accent","#7967ce"),radius:value("--radius-s","5px"),success:color("--text-success","#52b882"),warning:color("--text-warning","#c99c58"),error:color("--text-error","#c13a45"),dark:String(dark)
  };
  root.remove();
  // Share embedded / local font declarations only, never inject a host stylesheet wholesale.
  const faces: NonNullable<ThoughtTheme["fontFaces"]>=[];
  for(const sheet of Array.from(doc.styleSheets)) try { for(const rule of Array.from(sheet.cssRules)) {
    if (!(rule instanceof win.CSSFontFaceRule)) continue;
    const style=rule.style, family=style.getPropertyValue("font-family"), source=style.getPropertyValue("src");
    const urls=Array.from(source.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi));
    if(source && urls.every(match=>/^data:(?:font\/|application\/(?:font|x-font))/i.test(match[2])) && source.length<2_000_000 && [result.uiFont,result.textFont,result.titleFont].some(font=>font.includes(family.replace(/["']/g,""))))faces.push({family,source,weight:style.getPropertyValue("font-weight")||"normal",style:style.getPropertyValue("font-style")||"normal"});
  }} catch {/* inaccessible third-party stylesheets */}
  result.fontFaces=faces;return result;
}
