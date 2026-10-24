// node tests/readability-layout-browser.mjs <absolute playwright module path>
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2]);
const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const css = readFileSync("styles.css", "utf8");
const results = [];
mkdirSync(".qa-artifacts/readability-layout", { recursive: true });

try {
  for (const width of [1366, 1024, 700, 420]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<main class="smart-homepage-root">
      <div class="sws-execution-report">
        <section class="sws-statistics-module sws-execution-trends">
          <div class="sws-execution-trend-header"><div class="sws-execution-trend-title"><h3>执行趋势</h3><span class="smart-homepage-muted">短周期看节奏，长周期看方向。</span></div></div>
          <div class="sws-execution-trend-grid"><div class="sws-execution-trend-short">近 7 日</div><div class="sws-execution-trend-long">近 30 日趋势<div class="sws-statistics-trend-chart"><svg class="sws-statistics-trend-svg" viewBox="0 0 900 330"><text x="54" y="310" class="sws-statistics-trend-x-label">8/31</text><text x="846" y="310" text-anchor="end" class="sws-statistics-trend-x-label">9/29</text></svg></div></div></div>
        </section>
        <section class="sws-statistics-module sws-execution-diagnostic-strip"><h3>关键因子</h3><div class="sws-statistics-comparison-tracks">${Array.from({length:5},(_,i)=>`<div class="sws-statistics-comparison-track"><span class="sws-statistics-comparison-label">指标 ${i+1}</span><span class="sws-statistics-comparison-value">56%</span><div class="sws-statistics-comparison-bars"></div></div>`).join("")}</div><div class="sws-statistics-diagnostic">真实记录的变化</div></section>
        <section class="sws-statistics-module sws-execution-records"><div class="sws-execution-records-header"><h3 class="sws-focus-section-heading">近期执行记录</h3><span>1 / 14</span></div><div class="sws-execution-record-page">${Array.from({length:2},()=>`<article class="sws-execution-record"><div class="sws-execution-record-meta"><strong>2026-09-27</strong><span class="smart-homepage-muted">待办 0/13 · 项目 0/0</span><span class="sws-execution-record-progress">0%</span></div><div class="sws-execution-record-text">今天主要在家中学习，上午回答待办事项，下午继续完成记录。</div><button class="sws-execution-record-open">打开日记</button></article>`).join("")}</div></section>
      </div>
      <div class="sws-focus-investment sws-focus-module-grid">
        <section class="sws-focus-module sws-focus-overview"><h3 class="sws-focus-report-heading">专注投入</h3><div class="sws-focus-headline"><strong>4.5 小时</strong><span>本周累计</span></div><div class="sws-focus-investment-summary">${Array.from({length:5},(_,i)=>`<div class="sws-statistics-summary-rail-item"><strong>${i+1}</strong><span>指标 ${i+1}</span></div>`).join("")}</div></section>
        <section class="sws-focus-module sws-focus-week-trend"><h3 class="sws-focus-report-heading">近 7 日</h3></section>
        <section class="sws-focus-module sws-focus-project-distribution"><h3 class="sws-focus-report-heading">项目去向</h3><div class="sws-focus-project-row"><span class="sws-focus-project-label">项目名称</span><strong>3 小时</strong></div></section>
        <section class="sws-focus-module sws-focus-deep-work"><h3 class="sws-focus-report-heading">深度专注</h3><p class="sws-focus-deep-caption">近期专注的事实</p></section>
        <section class="sws-focus-module sws-focus-today-timeline"><h3 class="sws-focus-report-heading">今日时间线</h3><div class="sws-focus-timeline-row"><span class="sws-focus-timeline-subject">阅读与写作</span></div></section>
      </div>
      <div class="sws-calendar-day-inspector" style="position:static;width:min(430px,100%);margin-top:20px"><div class="sws-calendar-inspector-body"><div class="sws-calendar-agenda"><div class="sws-calendar-todo is-inspector is-important"><div class="sws-calendar-todo-content"><div class="sws-calendar-todo-lead"><input type="checkbox"><span class="sws-calendar-todo-text">梳理今日重要任务</span></div></div></div></div><div class="sws-calendar-history-item"><span class="sws-calendar-history-status"></span><span class="sws-calendar-history-title">历史任务标题</span></div></div></div>
    </main>`);
    await page.addStyleTag({ content: css });
    // Preserve this content-only fixture's previous effective dimensions.
    // Shell containment is covered separately by application-shell-browser.mjs.
    const contentInset = width <= 620 ? 16 : width <= 900 ? 28 : 56;
    await page.addStyleTag({ content: `:root{--background-primary:#fff;--background-secondary:#f8f7fb;--background-modifier-border:#d9d6e1;--background-modifier-hover:#f5f2fb;--interactive-accent:#7655a6;--text-normal:#282532;--text-muted:#6c6875;--text-faint:#938e9a;--font-interface:Arial,sans-serif}body{margin:0;font:14px Arial,sans-serif}.smart-homepage-root{box-sizing:border-box;width:calc(100vw - ${contentInset}px);margin-left:0;padding:14px 0 36px}` });
    const result = await page.evaluate(() => {
      const one = (selector) => document.querySelector(selector);
      const report = one(".sws-execution-report");
      const focus = one(".sws-focus-investment");
      return {
        executionOverflow: report.scrollWidth > report.clientWidth + 1,
        focusOverflow: focus.scrollWidth > focus.clientWidth + 1,
        trendColumns: getComputedStyle(one(".sws-execution-trend-grid")).gridTemplateColumns.split(" ").length,
        focusColumns: getComputedStyle(focus).gridTemplateColumns.split(" ").length,
        recordColumns: getComputedStyle(one(".sws-execution-record-page")).gridTemplateColumns.split(" ").length,
        recordFont: parseFloat(getComputedStyle(one(".sws-execution-record-text")).fontSize),
        focusBodyFont: parseFloat(getComputedStyle(one(".sws-focus-project-label")).fontSize),
        inspectorTitleFont: parseFloat(getComputedStyle(one(".sws-calendar-todo-text")).fontSize),
        historyTitleFont: parseFloat(getComputedStyle(one(".sws-calendar-history-title")).fontSize),
        inspectorRowHeight: one(".sws-calendar-todo.is-inspector").getBoundingClientRect().height,
        xTickHeight: one(".sws-statistics-trend-x-label").getBoundingClientRect().height
      };
    });
    assert.equal(result.executionOverflow, false, `execution overflow at ${width}px`);
    assert.equal(result.focusOverflow, false, `focus overflow at ${width}px`);
    assert.equal(result.recordFont, 14);
    assert.equal(result.focusBodyFont, 14);
    assert.equal(result.inspectorTitleFont, 15);
    assert.equal(result.historyTitleFont, 15);
    assert.ok(result.inspectorRowHeight >= 46 && result.inspectorRowHeight <= 52);
    assert.ok(result.xTickHeight >= 11.5 && result.xTickHeight <= 14, `trend tick too small or large at ${width}px: ${result.xTickHeight}`);
    if (width <= 1024) assert.equal(result.focusColumns, 1);
    if (width <= 700) assert.equal(result.recordColumns, 1);
    results.push({ width, ...result });
    await page.screenshot({ path: `.qa-artifacts/readability-layout/${width}.png`, fullPage: true });
    await page.close();
  }
  console.log(JSON.stringify(results));
} finally {
  await browser.close();
}
