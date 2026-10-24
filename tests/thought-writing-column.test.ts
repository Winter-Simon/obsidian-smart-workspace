import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html=readFileSync("src/thoughts/view.ts","utf8");
const editor=readFileSync("src/thoughts/editor.ts","utf8");
const writingColumn=html.slice(html.indexOf("/* Writing-column gutters"));
const matches=(regex:RegExp)=>assert.match(writingColumn,regex);

test("Thought editor keeps 24px gutters on the shared CodeMirror container and 800px writable width",()=>{
  assert.ok(writingColumn.length>0);
  matches(/#body \.cm-editor\s*\{[^}]*width:100%;[^}]*max-width:848px;[^}]*margin-inline:auto;[^}]*padding-inline:24px;/s);
  matches(/#body \.cm-content\s*\{[^}]*width:100%;[^}]*max-width:none;[^}]*padding:24px 0 18px;/s);
  assert.ok(html.lastIndexOf("/* Writing-column gutters")>html.lastIndexOf("@media(max-width:440px)"));
});

test("drawSelection overlay is visible again and uses the same inset as the text and cursor",()=>{
  assert.doesNotMatch(writingColumn,/clip-path\s*:/);
  assert.doesNotMatch(writingColumn,/#body \.cm-selectionLayer\s*\{/);
  matches(/\.cm-selectionBackground\s*\{\s*background:color-mix\(in srgb,var\(--accent\) 23%,transparent\)/);
  assert.doesNotMatch(writingColumn,/#body \.cm-cursorLayer\s*\{/);
  assert.match(editor,/drawSelection\(\)/);
});

test("writing-area refinement adds no outline card or additional editor border",()=>{
  const relevant=writingColumn.split("#create-project")[0];
  assert.doesNotMatch(relevant,/(?:border|outline|box-shadow)\s*:/);
});
