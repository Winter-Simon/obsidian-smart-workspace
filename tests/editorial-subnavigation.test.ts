import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("Review and Statistics attach editorial tabs beside the page title, before the description", () => {
  for (const [file, parent] of [["src/render/review.ts", "workspace"], ["src/render/statistics.ts", "shell"]]) {
    const source = read(file);
    const titleLine = source.indexOf('heading.copy.createDiv("sws-editorial-title-line")');
    const titleMove = source.indexOf("titleLine.appendChild(heading.title)");
    const tabs = source.indexOf(`createWorkspaceTabs(${parent}, {`);
    const navMove = source.indexOf("titleLine.appendChild(tabs)");
    assert.ok(titleLine > 0 && titleMove > titleLine && tabs > titleMove && navMove > tabs, file);
    assert.match(source, /className: "sws-(?:review|statistics)-tabs sws-editorial-tabs"/);
  }
});

test("Project subviews follow the deadline; description is outside the nav and can wrap", () => {
  const source = read("src/render/dossier.ts");
  assert.ok(source.indexOf("projectContext = context") < source.indexOf("projectActions = actions"));
  assert.match(source, /projectContext\?\.insertBefore\(tabRow, projectActions\)/);
  assert.match(source, /const intro = header\.createDiv\("sws-project-nav-intro"\)/);
  assert.doesNotMatch(source, /tabRow\.createDiv\("sws-project-nav-intro"\)/);
  assert.match(source, /data\.type === "project" \? "smart-dossier-tabs sws-editorial-tabs" : "smart-dossier-tabs"/);
});

test("Design A uses neutral unboxed buttons and an accent underline, preserving narrow layouts", () => {
  const css = read("styles.css");
  const design = css.slice(css.indexOf("Editorial subnavigation A:"));
  assert.match(design, /\.sws-editorial-tabs > button\.sws-workspace-tab::after/);
  assert.match(design, /background: var\(--interactive-accent\);/);
  assert.match(design, /background: transparent;/);
  assert.match(design, /overflow-x: auto;/);
  assert.match(design, /\.sws-project-nav-intro-text \{[\s\S]*?white-space: normal;/);
  assert.match(design, /@container \(max-width: 620px\)/);
});
