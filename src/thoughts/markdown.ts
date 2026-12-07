import { createDetachedEl } from "../ui/create-detached-el";
import { trimCache } from "../utils/bounded-cache";
import { Component, MarkdownRenderer, finishRenderMath, renderMath, type App } from "obsidian";
import type { ThoughtBlock } from "./blocks";
import { thoughtPreviewPieces } from "./preview-pieces";
import { collectThoughtMathStyles } from "./math-styles";
export interface ThoughtRenderedBlock extends ThoughtBlock { html: string; kind?: "block" | "inline" }
export interface ThoughtMarkdownProjection { blocks: ThoughtRenderedBlock[]; mathCss: string }
/** Strip active content while retaining Obsidian's semantic HTML and MathJax SVG geometry. */
export function sanitizeThoughtMarkdown(container: HTMLElement): string {
  container.querySelectorAll("script,style,iframe,object,embed,link,meta,form,button,textarea,select,audio,video").forEach(node=>node.remove());
  for(const element of Array.from(container.querySelectorAll("*"))) {
    for(const attribute of Array.from(element.attributes)) {
      const name=attribute.name.toLowerCase(), value=attribute.value;
      if(name.startsWith("on") || ["srcdoc","autofocus","formaction","contenteditable","id"].includes(name)) element.removeAttribute(attribute.name);
      if(["src","href","xlink:href"].includes(name)) {
        const svg=element.namespaceURI==="http://www.w3.org/2000/svg";
        if(svg && value.startsWith("#")) continue;
        if(name==="src" || /^(?:javascript|data|vbscript|file|obsidian):/i.test(Array.from(value).filter(character => character.charCodeAt(0) > 32).join("")))element.removeAttribute(attribute.name);
      }
      if(name==="style" && /url\s*\(|expression\s*\(|@import|position\s*:\s*fixed/i.test(value))element.removeAttribute("style");
    }
    if(element.tagName==="INPUT") { if((element as HTMLInputElement).type!=="checkbox")element.remove();else (element as HTMLInputElement).disabled=true; }
  }
  return container.innerHTML;
}
/** Plugin-owned Obsidian renderer. Components are short-lived; cache contains projections only. */
export class ThoughtMarkdownRenderer {
  private cache=new Map<string,string>();
  private pending=new Map<string,Promise<string>>();
  private fonts=new Map<string,Promise<string>>();
  private disposed=false;
  private app:App;private doc:Document;private owner:Component;
  constructor(app:App,doc:Document,owner:Component){this.app=app;this.doc=doc;this.owner=owner;}
  async render(source:string,path:string):Promise<ThoughtMarkdownProjection> {
    const blocks=await Promise.all(thoughtPreviewPieces(source).map(async block=>({...block,html:await this.block(block.source,path,block.kind)})));
    return {blocks,mathCss:blocks.some(block=>block.html.includes("mjx-container")) ? await this.mathCss() : ""};
  }
  private async mathCss():Promise<string> {
    // CHTML or SVG styles must be copied from the host document into the
    // isolated Thought window; do not let one unusable font URL abort preview.
    let css=collectThoughtMathStyles(this.doc);
    if(!css.trim()) throw new Error("MathJax 样式表尚未加载，公式源码已保留以避免空白。");
    const urls=Array.from(css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi));
    for(const match of urls) {
      const raw=match[2].trim();
      if(/^data:font\/|^data:application\/(?:font|x-font)/i.test(raw))continue;
      // Obsidian can publish stylesheet urls against a non-hierarchical or
      // empty host base. CSS also contains non-font url() tokens. Neither
      // should make the entire MathJax projection fail or affect saving.
      let url:URL;
      try {url=new URL(raw);}catch{
        try{url=new URL(raw,this.doc.baseURI || this.doc.location?.href);}
        catch{css=css.replace(match[0],"url()");continue;}
      }
      if(!["app:","file:"].includes(url.protocol) || !(/mathjax/i.test(url.pathname) || /\.(?:woff2?|ttf|otf)$/i.test(url.pathname))){
        css=css.replace(match[0],"url()");continue;
      }
      if(!this.fonts.has(url.href))this.fonts.set(url.href,(async()=>{
        const response=await this.doc.defaultView!.fetch(url.href);if(!response.ok)throw new Error("字体资源不可读取");
        return `data:font/woff;base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
      })().catch(error=>{this.fonts.delete(url.href);throw error;}));
      try{css=css.replace(match[0],`url("${await this.fonts.get(url.href)}")`);}
      catch{css=css.replace(match[0],"url()");}
    }
    return css;
  }
  private block(source:string,path:string,kind:"block"|"inline"):Promise<string> {
    const key=path+"\0"+kind+"\0"+source;
    if(this.cache.has(key))return Promise.resolve(this.cache.get(key)!);
    if(this.pending.has(key))return this.pending.get(key)!;
    const job=(async()=>{
      if(this.disposed)return "";
      const component=this.owner.addChild(new Component()), target=createDetachedEl(this.doc, "div");
      target.className="markdown-rendered";
      // Obsidian queues math typesetting for connected render roots.
      target.classList.add("sws-thought-markdown-probe");
      target.setAttribute("aria-hidden","true");this.doc.body.appendChild(target);
      try {
        const displayMath=kind==="block" && /^\s{0,3}\$\$/.test(source);
        if(kind==="inline" || displayMath){
          // Rendering raw TeX directly avoids relying on the general Markdown
          // parser's separate math recognition across an Electron window.
          const latex=kind==="inline" ? source.slice(1,-1)
            : source.trim().replace(/^\$\$/,"").replace(/\$\$$/,"");
          const wrapper=createDetachedEl(this.doc, kind==="inline"?"span":"div");
          wrapper.className=kind==="inline"?"math math-inline":"math math-block";
          wrapper.appendChild(renderMath(latex,displayMath));
          target.appendChild(wrapper);
        }else await MarkdownRenderer.render(this.app,source,target,path,component);
        await finishRenderMath();
        // MathJax SVG can reference the document-level glyph cache. Make each projection self-contained.
        for(const use of Array.from(target.querySelectorAll("use"))) {
          const href=use.getAttribute("href")||use.getAttribute("xlink:href");
          if(!href?.startsWith("#"))continue;
          const glyph=target.querySelector(`[id="${href.slice(1).replace(/["\\]/g,"")}"]`)||this.doc.getElementById(href.slice(1));
          if(glyph){const clone=glyph.cloneNode(true) as Element;clone.removeAttribute("id");const transform=use.getAttribute("transform");if(transform)clone.setAttribute("transform",transform);use.replaceWith(clone);}else use.remove();
        }
        const html=sanitizeThoughtMarkdown(target);
        if(!this.disposed){this.cache.set(key,html);trimCache(this.cache, 256);}
        return html;
      } finally {this.owner.removeChild(component);target.remove();}
    })().finally(()=>this.pending.delete(key));
    this.pending.set(key,job);return job;
  }
  dispose():void {this.disposed=true;this.cache.clear();this.fonts.clear();}
}
