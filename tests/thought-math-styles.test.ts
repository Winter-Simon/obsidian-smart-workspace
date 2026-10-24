import test from "node:test";
import assert from "node:assert/strict";
import { collectThoughtMathStyles } from "../src/thoughts/math-styles.ts";

const fake=(styles:{id:string;textContent:string|null}[]) => ({querySelectorAll:(selector:string)=>{assert.equal(selector,"style");return styles;}});

test("copy both MathJax CHTML and SVG styles to a standalone thought window",()=>{
  const doc=fake([
    {id:"other",textContent:"body{margin:0}"},
    {id:"MJX-CHTML-styles",textContent:'mjx-container[jax="CHTML"] mjx-math{display:inline-block}'},
    {id:"MJX-SVG-styles",textContent:'mjx-container[jax="SVG"] svg{overflow:visible}'},
    {id:"custom-mathjax",textContent:'mjx-container mjx-c:before{content:"α"}'}
  ]);
  const styles=collectThoughtMathStyles(doc as never);
  assert.match(styles,/CHTML/);
  assert.match(styles,/SVG/);
  assert.match(styles,/mjx-c:before/);
  assert.doesNotMatch(styles,/body\{margin/);
});

test("missing MathJax styles are detectable instead of silently showing an empty formula",()=>{
  const doc=fake([{id:"other",textContent:"body{color:red}"}]);
  assert.equal(collectThoughtMathStyles(doc as never),"");
});