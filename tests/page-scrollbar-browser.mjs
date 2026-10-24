// Real Chromium geometry test with the installed Obsidian host CSS.
// node tests/page-scrollbar-browser.mjs <edge-executable> <obsidian-host-css> <playwright>
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { build } from "esbuild";

const [edge, hostPath, playwrightPath] = process.argv.slice(2);
if (!edge || !hostPath) throw new Error("Provide Edge and extracted Obsidian app.css paths");
const js = await build({
  stdin: { contents: 'export {installWorkspacePageScrollbar} from "./src/render/page-scrollbar.ts";', resolveDir: process.cwd(), loader: "ts" },
  bundle: true, write: false, format: "iife", globalName: "swsPageScrollbar"
});
const dir = resolve(".qa-artifacts/scrollbar-browser");
mkdirSync(dir, { recursive: true });
const cssUri = pathToFileURL(resolve("styles.css")).href;
const hostUri = pathToFileURL(resolve(hostPath)).href;
const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${hostUri}"><link rel="stylesheet" href="${cssUri}">
<style>body{margin:0}.workspace-leaf-content{width:100%;height:720px;display:flex;flex-direction:column;position:relative}.view-header{height:40px;flex:0 0 40px}.sws-workspace-body{min-height:0}</style>
</head><body class="theme-light styled-scrollbars">
<div id="outer" class="workspace-tab-container" style="width:100%;height:720px"><div id="leaf" class="workspace-leaf" style="width:100%;height:100%">
<div id="host" class="workspace-leaf-content" data-type="smart-workspace-view">
<div class="view-header">Smart WorkSpace</div>
<div id="root" class="view-content smart-homepage-root"><div class="sws-workspace-body">
<aside class="sws-workspace-rail">Rail</aside><main id="main" class="sws-workspace-main">
<div id="route" class="smart-workspace-content" data-smart-workspace-level="dispatch">
<div id="fill" style="height:160px">Short Today</div></div></main></div></div></div>
</div></div><pre id="measure"></pre><script>${js.outputFiles[0].text}</script><script>
(async()=>{
 const root=document.querySelector("#root"),fill=document.querySelector("#fill"),main=document.querySelector("#main"),route=document.querySelector("#route");
 const stop=swsPageScrollbar.installWorkspacePageScrollbar(root);
 const wait=()=>new Promise(r=>setTimeout(r,65));
 const snap=()=>{
  const track=document.querySelector(".sws-page-scroll-track"),s=getComputedStyle(root),rect=main.getBoundingClientRect(),t=track.getBoundingClientRect();
  return {mainX:rect.x,mainWidth:rect.width,rootClient:root.clientWidth,rootOffset:root.offsetWidth,rootScroll:root.scrollHeight,
   rootHeight:root.clientHeight,gutter:s.paddingInlineEnd,nativeWidth:s.scrollbarWidth,
   mainNativeWidth:getComputedStyle(main).scrollbarWidth,mainScrollRange:Math.max(0,main.scrollHeight-main.clientHeight),
   trackX:t.x,trackHeight:t.height,trackShown:getComputedStyle(track).display,trackClass:track.className,route:route.dataset.smartWorkspaceLevel,trackScrollable:track.classList.contains("can-scroll"),
   thumbHeight:track.querySelector(".sws-page-scroll-thumb").getBoundingClientRect().height};
 };
 await wait();const short=snap();
 for(let i=0;i<28;i++){const item=document.createElement("div");item.textContent="expanded subtodo "+i;item.style.height="54px";fill.append(item)}
 fill.style.height="auto";await wait();const long=snap();
 root.scrollTop=330;await wait();const scrolled=snap();
 route.dataset.smartWorkspaceLevel="calendar";fill.replaceChildren();fill.style.height="120px";await wait();const calendar=snap();
 route.dataset.smartWorkspaceLevel="projects";await wait();const projects=snap();
 // Reproduce the old bug: a theme or Obsidian wrapper, rather than root,
 // owns the natural scrollbar. A short-to-long Todo disclosure must not
 // consume any width in this nested scroll owner either.
 root.style.overflowY="hidden";
 main.style.height="420px";main.style.maxHeight="420px";main.style.flex="0 0 420px";main.style.overflowY="auto";
 route.dataset.smartWorkspaceLevel="dispatch";
 fill.style.height="120px";await wait();const nestedShort=snap();
 for(let i=0;i<22;i++){const row=document.createElement("div");row.style.height="56px";row.textContent="subtodo "+i;fill.append(row)}
 fill.style.height="auto";await wait();const nestedLong=snap();
 const track=document.querySelector(".sws-page-scroll-track");
 track.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true,cancelable:true}));
 await wait();const nestedScrolled=snap();
 const scrollMoved=main.scrollTop>0;
 // Some themes allow the surrounding workspace tab to scroll. Keep its
 // scrollbar from stealing width when the document inside it grows.
 const outer=document.querySelector("#outer"),leaf=document.querySelector("#leaf"),host=document.querySelector("#host");
 root.style.overflow="visible";root.style.flex="0 0 auto";root.style.minHeight="0";root.style.height="auto";
 main.style.overflow="visible";main.style.maxHeight="none";main.style.height="auto";main.style.flex="0 0 auto";
 host.style.overflow="visible";host.style.height="auto";host.style.minHeight="0";host.style.display="block";
 leaf.style.height="auto";leaf.style.flex="0 0 auto";leaf.style.overflow="visible";leaf.style.contain="none";
 leaf.style.setProperty("block-size","auto","important");host.style.setProperty("block-size","auto","important");
 host.style.setProperty("height","auto","important");outer.style.overflowY="auto";
 fill.replaceChildren();fill.style.height="120px";await wait();const outerShort=snap();
 for(let i=0;i<26;i++){const row=document.createElement("div");row.style.height="60px";row.textContent="expanded outer "+i;fill.append(row)}
 fill.style.height="auto";
 // Obsidian's current host CSS pins leaf block size even with auto height.
 // Emulate the expanding theme wrapper explicitly so this really tests an
 // outer scroll owner, instead of silently clipping content in the leaf.
 leaf.style.minHeight=(fill.scrollHeight+80)+"px";host.style.minHeight=(fill.scrollHeight+80)+"px";
 await wait();const outerLong=snap();
 document.querySelector("#measure").textContent=JSON.stringify({short,long,scrolled,calendar,projects,nestedShort,nestedLong,nestedScrolled,scrollMoved,outerShort,outerLong,outerScrollRange:outer.scrollHeight-outer.clientHeight,outerScrollbar:getComputedStyle(outer).scrollbarWidth});
 stop();
})();
</script></body></html>`;
const file = resolve(dir,"test.html");
writeFileSync(file, html);
// Real time observers/rAF do not run reliably under dump-dom virtual time on
// current Edge. A fresh automation context also avoids background profile reuse.
const {chromium} = createRequire(import.meta.url)(playwrightPath ?? "playwright");
const browser = await chromium.launch({executablePath:edge,headless:true,args:["--disable-features=OverlayScrollbar","--allow-file-access-from-files"]});
let m;
try {
  const page = await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];page.on("pageerror",e=>errors.push(e.stack));
  await page.goto(pathToFileURL(file).href);
  await page.waitForFunction(()=>document.querySelector("#measure")?.textContent);
  assert.deepEqual(errors,[]);
  m=JSON.parse(await page.locator("#measure").textContent());
} finally { await browser.close(); }
console.log(JSON.stringify({outerShort:m.outerShort,outerLong:m.outerLong,outerScrollRange:m.outerScrollRange,outerScrollbar:m.outerScrollbar},null,2));
for(const [name,item] of Object.entries(m).filter(([,value])=>value!==null&&typeof value==="object")){
 assert.equal(item.mainX,m.short.mainX,name+" main x moved");
 assert.equal(item.mainWidth,m.short.mainWidth,name+" main width moved");
 assert.equal(item.rootClient,m.short.rootClient,name+" root client width moved");
 assert.equal(item.gutter,m.short.gutter,name+" fixed gutter changed");
 assert.equal(item.nativeWidth,"none",name+" native scrollbar must not steal width");
 if(name !== "calendar") assert.equal(item.trackX,m.short.trackX,name+" track moved");
}
assert.equal(m.short.trackScrollable,false);
assert.equal(m.long.trackScrollable,true);
assert.equal(m.scrolled.trackScrollable,true);
assert.equal(m.calendar.trackShown,"none");
assert.equal(m.projects.trackScrollable,false);
assert.equal(m.nestedShort.trackScrollable,false);
assert.equal(m.nestedLong.trackScrollable,true);
assert.ok(m.nestedLong.mainScrollRange>100);
assert.equal(m.nestedLong.mainNativeWidth,"none");
assert.equal(m.nestedLong.mainWidth,m.nestedShort.mainWidth);
assert.equal(m.nestedLong.mainX,m.nestedShort.mainX);
assert.equal(m.scrollMoved,true,"keyboard input to custom track scrolls the actual nested content");
assert.equal(m.outerScrollbar,"none","a scrolling outer tab must not gain a native scrollbar");
assert.ok(m.outerScrollRange>10,"the outer tab must actually become scrollable");
assert.equal(m.outerShort.mainWidth,m.outerLong.mainWidth,"outer tab scrollbar must not change content width");
assert.equal(m.outerShort.mainX,m.outerLong.mainX);
console.log(JSON.stringify({pass:true,short:m.short,long:m.long,calendar:m.calendar,projects:m.projects},null,2));
