import test from "node:test";
import assert from "node:assert/strict";
import { ThoughtMarkdownRenderer } from "../src/thoughts/markdown.ts";

function renderer(css: string, base: string, fetcher = async () => ({ok:false})) {
  const doc={
    baseURI:base,
    location:{href:base},
    querySelectorAll:(selector:string) => {
      assert.equal(selector,"style");
      return [{id:"MJX-CHTML-styles",textContent:css}];
    },
    defaultView:{fetch:fetcher}
  };
  return new ThoughtMarkdownRenderer({} as never,doc as never,{} as never);
}

test("invalid Obsidian base URLs and malformed stylesheet font URLs do not abort math preview",async()=>{
  const r=renderer('@font-face{src:url("fonts/a.woff")} mjx-container{display:inline-block}',"not a hierarchical URL");
  const css=await (r as any).mathCss();
  assert.match(css,/mjx-container/);
  assert.doesNotMatch(css,/fonts\/a\.woff/);
});

test("absolute local MathJax font URLs embed as data URIs into the detached window",async()=>{
  const r=renderer('@font-face{src:url("app://obsidian.md/mathjax/fonts/main.woff2")}',"not a url",
    async()=>({ok:true,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}));
  const css=await (r as any).mathCss();
  assert.match(css,/data:font\/woff;base64,AQID/);
});

test("unavailable MathJax fonts do not propagate as a saving failure",async()=>{
  const r=renderer('@font-face{src:url("app://obsidian.md/mathjax/fonts/missing.woff2")} mjx-container{display:block}',
    "app://obsidian.md/index.html",async()=>{throw Error("offline");});
  const css=await (r as any).mathCss();
  assert.match(css,/mjx-container/);
});
