import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {build} from "esbuild";
const root=process.cwd();
const output=path.join(root,".qa-artifacts","closeout-browser-smoke");
fs.mkdirSync(output,{recursive:true});
const result=await build({
  stdin: { contents: `export { DailyCloseModal } from "./src/actions/daily-close-modal.ts"; export { FileSystemAdapter } from "obsidian";`, resolveDir: root, loader: "ts" },bundle:true,platform:"browser",
  format:"iife",globalName:"CloseoutFixture",write:false,
  alias:{obsidian:path.join(root,"tests","closeout-obisidian-browser-stub.mjs")}
});
fs.writeFileSync(path.join(output,"bundle.js"),result.outputFiles[0].text);
const html=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="../../styles.css"><style>body{padding:30px;margin:0;}#modal-root{width:1250px;max-width:100%;margin:auto;background:white;} .modal-content{padding:20px} body{--background-primary:#fff;--text-normal:#252525;--text-muted:#666;--interactive-accent:#a41bea;--sws-border-soft:#e7e7e7;--font-interface:Arial,sans-serif;--sws-font-body:Arial,sans-serif;--smart-title-font:Georgia,serif;}</style></head><body class="theme-light"><div id="modal-root" class="modal"><div class="modal-content"></div></div><main class="smart-homepage-root"><section class="smart-workspace-content" data-smart-workspace-level="closeout"><div id="workspace-host" class="sws-closeout-page-host"></div></section></main><script src="bundle.js"></script><script>
HTMLElement.prototype.createEl=function(tag,o={}){if(typeof o==="string")o={cls:o};const el=document.createElement(tag);if(o.cls)el.className=o.cls;if(o.text!==undefined)el.textContent=o.text;for(const [k,v] of Object.entries(o.attr||{}))el.setAttribute(k,v);this.append(el);return el};
HTMLElement.prototype.createDiv=function(o={}){return this.createEl("div",o)};
HTMLElement.prototype.createSpan=function(o={}){return this.createEl("span",o)};
HTMLElement.prototype.addClass=function(...names){this.classList.add(...names)};
HTMLElement.prototype.removeClass=function(...names){this.classList.remove(...names)};
HTMLElement.prototype.toggleClass=function(name,v){this.classList.toggle(name,v)};
HTMLElement.prototype.setText=function(t){this.textContent=t};
HTMLElement.prototype.empty=function(){this.replaceChildren()};
document.querySelector(".smart-homepage-root").style.setProperty("--sws-font-display", "Georgia,serif");
const groups=[
 {kind:"flashnote",label:"浮记",items:[{kind:"flashnote",id:"f1",title:"思考今日笔记",time:"11:05"}]},
 {kind:"thought",label:"思论",items:[{kind:"thought",id:"t1",title:"为什么选择本征基",body:"实际多段文本\\n\\n第二段"}]},
 {kind:"todo",label:"待办与今日要事",items:[{kind:"todo",id:"d1",title:"完成量子力学梳理",status:"已完成"},{kind:"todo",id:"d2",title:"明日工作",status:"今日要事"}]},
 {kind:"project",label:"项目推进",items:[{kind:"project",id:"p1",title:"整理角动量关系",status:"示例项目Ⅱ"}]},
 {kind:"focus",label:"专注记录",items:[{kind:"focus",id:"c1",title:"论文阅读",body:"一段备注",status:"2 次专注"}]}
];
for(const group of groups) {
  const base=[...group.items];
  while(group.items.length < 4) {
    const i=group.items.length;
    group.items.push({...base[i % base.length],id:group.kind+"-case-"+i,title:group.label+"案例 "+i});
  }
}
for(const group of groups) {
  if(group.kind==="thought"){
    group.items.push({kind:"thought",id:"thought-extra-1",title:"额外思论案例一",body:"第一个长案例"});
    group.items.push({kind:"thought",id:"thought-extra-2",title:"额外思论案例二",body:"第二个长案例"});
  }
}
const result=[];
for(let n=0;n<=groups.length;n++){
 document.querySelector("#modal-root").innerHTML="<div class='modal-content'></div>";
 document.querySelector("#workspace-host").replaceChildren();
 const app={vault:{adapter:new CloseoutFixture.FileSystemAdapter()}};
 const modal=new CloseoutFixture.DailyCloseModal(app, {progress:10,commitmentCompleted:0,commitmentTotal:2,projectActionCompleted:0,projectActionTotal:3},groups.slice(0,n),[],"","",async()=>true);
 try{
  modal.mountPage(document.querySelector("#workspace-host"), ()=>{});
  const buttons=[...document.querySelectorAll(".sws-closeout-v10-trigger")];
  if(buttons.length !== 3 || buttons[1].getAttribute("aria-label")?.startsWith("关键事件")!==true || buttons[2].getAttribute("aria-label")!=="收卷概览")
    throw new Error("Toolbar labels are missing: "+buttons.map(x=>x.textContent).join("/"));
  if(buttons.some(x=>getComputedStyle(x).display==="none" || x.getBoundingClientRect().width < (innerWidth<=860?30:50)))
    throw new Error("Hidden toolbar button: "+buttons.map(x=>Math.round(x.getBoundingClientRect().width)+":"+getComputedStyle(x).display).join("|"));
  const items=document.querySelectorAll(".sws-closeout-v2-source").length;
  if(document.querySelectorAll(".sws-closeout-page-filter").length!==6 || document.querySelector(".sws-closeout-v12-category-select"))
    throw new Error("Compact category chooser missing");
  if(document.querySelector(".sws-closeout-v12-library-heading") && getComputedStyle(document.querySelector(".sws-closeout-v12-library-heading")).display!=="none") throw new Error("Redundant shelf header");
  if(items !== 3) throw new Error("Featured shelf must show exactly 3 entries, got "+items);
  const footer=document.querySelector(".sws-closeout-v2-footer");
  const layout=document.querySelector(".sws-closeout-v3-layout");
  const rail=document.querySelector(".sws-closeout-v3-rail");
  if(!layout || !rail || !document.querySelector(".sws-closeout-v12-paper-heading")) throw new Error("V12 writing desk missing");
  const columns=getComputedStyle(layout).gridTemplateColumns.split(" ").filter(Boolean);
  if(innerWidth>860 && columns.length!==2) throw new Error("Desktop two-column layout was lost");
  if(innerWidth<=860 && columns.length!==2) throw new Error("Mobile single-column layout was lost");
  if(getComputedStyle(rail).backgroundColor==="rgba(0, 0, 0, 0)") throw new Error("Rail background transparent");
  const editor=document.querySelector(".sws-closeout-v2-editor");
  const face=getComputedStyle(editor).fontFamily;
  if(!face.includes("Arial")) throw new Error("Editor not using clean CJK sans: "+face);
  if(parseFloat(getComputedStyle(editor).fontSize)!==18) throw new Error("Editor font setting not applied");
  const title=document.querySelector(".sws-closeout-material-title");
  if(title && parseFloat(getComputedStyle(title).fontSize)!==16) throw new Error("Shelf title font setting not applied");
  const page=document.querySelector(".sws-closeout-page");
  if(!page || page.closest(".modal-container") || document.querySelector(".sws-closeout-page-back")) throw new Error("Must be a native page with no back button");
  if(document.querySelector(".sws-modal-header")) throw new Error("Redundant closeout header remains inside content");
  if(page.getBoundingClientRect().width < 600 && innerWidth > 860) throw new Error("Page failed to use available width");
  const railBack=getComputedStyle(rail).backgroundColor;
  if(railBack.startsWith("rgb(248, 24") || railBack.startsWith("rgb(252, 24")) throw new Error("Unexpected saturated lavender rail");
  if(!document.querySelector(".sws-closeout-v12-filters")) throw new Error("Missing category filter controls");
  if(!document.querySelector(".sws-closeout-v12-filters").closest(".sws-closeout-v3-manuscript")) throw new Error("Category filter not in right column");
  if(!document.querySelector(".sws-closeout-mode-switch").closest(".sws-closeout-v3-manuscript")) throw new Error("Mode switch not in right column");
  if(document.querySelector(".sws-closeout-v3-rail .sws-closeout-v12-filters")) throw new Error("Old source filters are still left");
  if(getComputedStyle(document.querySelector(".sws-closeout-v3-manuscript")).display!=="flex") throw new Error("Right editor lost flex layout");
  if(buttons.map(x=>x.textContent.trim()).join("/")!=="素材/关键事件/概览") throw new Error("First-level segmented navigation did not render labels");
  if(getComputedStyle(document.querySelector(".sws-closeout-mode-switch")).gridTemplateColumns.split(" ").filter(Boolean).length!==3) throw new Error("Segmented navigation is not three-column");
  if(parseFloat(getComputedStyle(document.querySelector(".sws-closeout-page-filter")).fontSize)!==14) throw new Error("Category font settings not applied");
  if(n===groups.length){
    const todo=[...document.querySelectorAll(".sws-closeout-page-filter")].find(x=>x.textContent.trim()==="待办");
    todo.click();
    const green=[...document.querySelectorAll(".sws-closeout-source-status.is-done")];
    const pink=[...document.querySelectorAll(".sws-closeout-source-status.is-pending")];
    if(!green.length || !pink.length) throw new Error("Missing completed/pending state badges");
    if(getComputedStyle(green[0]).backgroundColor===getComputedStyle(pink[0]).backgroundColor) throw new Error("Completed and pending tones identical");
    [...document.querySelectorAll(".sws-closeout-page-filter")].find(x=>x.textContent.trim()==="精选").click();
  }
  if(!footer || !footer.textContent.includes("完成实录")) throw new Error("Submit action missing");
  if(!document.querySelector(".sws-closeout-v14-tools")?.closest(".sws-closeout-v3-manuscript")) throw new Error("Toolbar missing above right editor");
  if(document.querySelector(".sws-closeout-v12-paper-label")) throw new Error("Redundant manuscript title");
  if(getComputedStyle(rail).gridColumnStart!=="1") throw new Error("Material shelf not on the left");
  if(getComputedStyle(document.querySelector(".sws-closeout-v3-manuscript")).gridColumnStart!=="2") throw new Error("Editor not on the right");
  if(getComputedStyle(document.querySelector(".sws-closeout-v12-material-scroll")).overflowY!=="auto") throw new Error("No independent material scrolling");
  if(getComputedStyle(layout).overflowY!=="hidden") throw new Error("Whole layout scrolls");
  if(document.querySelector(".sws-closeout-v12-filter-count")) throw new Error("Unwanted count");
  if(getComputedStyle(document.querySelector(".sws-closeout-v2-preview")).display!=="none") throw new Error("Preview visible");

  const panel=document.querySelector(".sws-closeout-v10-panel");
  if(panel.hidden || buttons[0].getAttribute("aria-expanded")!=="true") throw new Error("Source panel did not open");
  if(n===groups.length){
    panel.querySelector(".sws-closeout-v2-source-actions button")?.click();
    const undo=panel.querySelector(".sws-closeout-v8-undo:not([hidden])");
    if(!undo) throw new Error("No selectable material can be undone");
    undo.click();
    if(!undo.hidden) throw new Error("Undo button did not reset");
  }
  if(n===groups.length){
    const category=[...document.querySelectorAll(".sws-closeout-page-filter")].find(x=>x.textContent==="思论");
    category.click();
    if(document.querySelectorAll(".sws-closeout-v2-source").length!==4) throw new Error("Thought filter failed");
    if(document.querySelector(".sws-closeout-page-filter[aria-pressed='true']")?.textContent!=="思论") throw new Error("Category selection was lost");
    const more=document.querySelector(".sws-closeout-v12-more");
    if(!more) throw new Error("Progressive reveal button missing");
    more.click();
    if(document.querySelectorAll(".sws-closeout-v2-source").length!==6) throw new Error("Category reveal did not add remaining materials");
    const first=document.querySelector(".sws-closeout-v8-source-button");
    if(!first) throw new Error("Source preview control missing");
    first.click();
    if(first.getAttribute("aria-expanded")!=="true") throw new Error("Original text preview did not expand");
  }
  buttons[1].click();
  if(buttons[1].getAttribute("aria-expanded")!=="true" || !panel.hidden) throw new Error("Event switch failed");
  if(getComputedStyle(document.querySelector(".sws-closeout-v12-filters")).display!=="none") throw new Error("Categories not hidden outside material mode");
  buttons[2].click();
  if(buttons[2].getAttribute("aria-expanded")!=="true" || buttons[1].getAttribute("aria-expanded")!=="false") throw new Error("Stats switch failed");
  buttons[2].click();
  if(panel.hidden) throw new Error("Cannot return to material shelf");
  if(getComputedStyle(document.querySelector(".sws-closeout-v12-filters")).display==="none") throw new Error("Material categories did not return");
  if(n===groups.length){
    modal.setLoading(true);
    if(!document.querySelector(".sws-closeout-v2-editor").readOnly || ![...document.querySelectorAll(".sws-closeout-footer-actions .mod-cta")].find(x=>x.textContent==="完成实录").disabled) throw new Error("Loading phase not protected");
    modal.hydrate({progress:10,commitmentCompleted:0,commitmentTotal:2,projectActionCompleted:0,projectActionTotal:3},groups.slice(0,n),[],"保存的正文","初稿");
    if(document.querySelector(".sws-closeout-v2-editor").readOnly || [...document.querySelectorAll(".sws-closeout-footer-actions .mod-cta")].find(x=>x.textContent==="完成实录").disabled) throw new Error("Hydration did not unlock editor");
    if(document.querySelector(".sws-closeout-v2-editor").value!=="保存的正文") throw new Error("Hydration lost saved manuscript");
  }
  result.push({n,ok:true,labels:buttons.slice(1).map(x=>x.getAttribute("aria-label")),items});
}
 catch(e){result.push({n,ok:false,error:String(e),stack:e.stack?.split("\\n").slice(0,7)});}
}
const pre=document.createElement("pre");pre.id="results";pre.textContent=JSON.stringify(result);
document.body.replaceChildren(pre);
</script></body></html>`;
fs.writeFileSync(path.join(output,"fixture.html"),html);
const edge="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const uri=new URL("file:///"+path.join(output,"fixture.html").replaceAll("\\","/")).href;
for (const [name,width,height] of [["desktop",1500,960],["mobile",600,850]]) {
  const proc=spawnSync(edge,["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check",
    "--disable-extensions","--disable-background-networking","--disable-features=RendererCodeIntegrity",
    "--user-data-dir="+path.join(output,"profile-"+name),"--window-size="+width+","+height,
    "--dump-dom",uri],{encoding:"utf8",timeout:45000,maxBuffer:2e6});
  const match=/<pre id="results">([\s\S]*?)<\/pre>/.exec(proc.stdout);
  const scenarios=match ? JSON.parse(match[1].replaceAll("&quot;",'"')) : [];
  console.log(JSON.stringify({viewport:name,code:proc.status,scenarios,stderr:proc.stderr?.slice(-180)}));
  if (proc.status!==0 || !match || scenarios.length!==6 || !scenarios.every(x=>x.ok)) process.exitCode=1;
}
;
