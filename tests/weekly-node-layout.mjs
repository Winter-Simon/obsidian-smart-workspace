// Run: node tests/weekly-node-layout.mjs <playwright module> <obsidian.asar>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2]);
const archive = fs.readFileSync(process.argv[3]);
const header = JSON.parse(archive.subarray(16, 16 + archive.readUInt32LE(12)).toString());
const offset = 8 + archive.readUInt32LE(4);
function findCss(files, prefix = '') {
  return Object.entries(files).flatMap(([name, entry]) => entry.files ? findCss(entry.files, prefix + name + '/') : name === 'app.css' ? [{ name: prefix + name, entry }] : []);
}
const cssEntry = findCss(header.files)[0];
assert.ok(cssEntry, 'Obsidian app.css must exist');
const hostCss = archive.subarray(offset + Number(cssEntry.entry.offset), offset + Number(cssEntry.entry.offset) + cssEntry.entry.size).toString();
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const calendar = fs.readFileSync(new URL('../src/render/calendar.ts', import.meta.url), 'utf8');
const renderer = calendar.slice(calendar.indexOf('function renderWeeklyNode('), calendar.indexOf('\nfunction renderWeeklyRhythmDay(')).replace(/^function renderWeeklyNode[^\n]+/, 'function renderWeeklyNode(plugin, parent, node) {');
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
try {
  const page = await browser.newPage();
  await page.setContent('<html><head></head><body><div class="smart-homepage-root"><div class="sws-weekly-node-list"></div></div></body></html>');
  await page.addStyleTag({ content: hostCss });
  await page.addStyleTag({ content: css });
  await page.evaluate((renderer) => {
    HTMLElement.prototype.createEl = function(tag, opts = {}) { const el = document.createElement(tag); if (opts.cls) el.className = opts.cls; if (opts.text) el.textContent = opts.text; Object.entries(opts.attr || {}).forEach(([k,v]) => el.setAttribute(k,v)); this.append(el); return el; };
    HTMLElement.prototype.createSpan = function(opts) { return this.createEl('span', typeof opts === 'string' ? { cls: opts } : opts); };
    const shortDate = () => '9月20日'; const weekdayLabel = () => '周日';
    const render = eval('(' + renderer + ')');
    window.opened = [];
    const plugin = { openCalendarMonthDetail: date => window.opened.push(date) };
    ['减脂健腹计划', '投资世界观建立', '经典哈密顿体系到量子力学Ⅰ', '关于实行健康生活方式与长期锻炼安排的决议'].forEach((title, i) => render(plugin, document.querySelector('.sws-weekly-node-list'), { title, date: '2026-09-20', kind: i < 2 ? 'deadline' : 'important' }));
  }, renderer);
  const results = [];
  for (const theme of ['theme-light', 'theme-dark']) for (const width of [460, 320, 260]) for (const font of [16, 20, 24]) {
    await page.setViewportSize({ width: width + 40, height: 700 });
    const result = await page.evaluate(({ theme, width, font }) => {
      document.body.className = theme;
      document.documentElement.style.fontSize = font + 'px';
      const root = document.querySelector('.smart-homepage-root'); root.style.width = width + 'px'; root.style.fontSize = font + 'px';
      const rect = el => el.getBoundingClientRect();
      const nodes = [...document.querySelectorAll('.sws-weekly-node')];
      return { theme, width, font, rows: nodes.map((node, i) => {
        const r = rect(node), title = rect(node.querySelector('.sws-weekly-node-title')), meta = rect(node.querySelector('.sws-weekly-node-meta')), tail = rect(node.querySelector('.sws-weekly-node-tail'));
        return { height: r.height, titleAboveDate: title.bottom <= meta.top + .5, enclosed: meta.bottom <= r.bottom - parseFloat(getComputedStyle(node).paddingBottom) + .5, separate: !i || rect(nodes[i - 1]).bottom <= r.top + .5, tailCentered: Math.abs((tail.top + tail.bottom) / 2 - (r.top + r.bottom) / 2) < 1, noCollision: title.right <= tail.left, noOverflow: node.scrollWidth <= node.clientWidth + 1, shortNameFits: i >= 2 || node.querySelector('.sws-weekly-node-title').scrollWidth <= title.width + 1 };
      }) };
    }, { theme, width, font });
    for (const row of result.rows) for (const key of ['titleAboveDate', 'enclosed', 'separate', 'tailCentered', 'noCollision', 'noOverflow', 'shortNameFits']) assert.ok(row[key], JSON.stringify({ ...result, failing: key }));
    results.push(result);
  }
  await page.locator('.sws-weekly-node').first().click();
  await page.locator('.sws-weekly-node').nth(1).focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.opened), ['2026-09-20', '2026-09-20']);
  // Negative control: without the reset, actual Obsidian button height cannot enclose two rows.
  const baseline = await page.addStyleTag({ content: '.smart-homepage-root button.sws-weekly-node { height: var(--input-height); }' });
  const overflows = await page.evaluate(() => { const n = document.querySelector('.sws-weekly-node'); return n.querySelector('.sws-weekly-node-meta').getBoundingClientRect().bottom > n.getBoundingClientRect().bottom; });
  assert.ok(overflows, 'Negative control must reproduce the original overlap');
  await baseline.evaluate(el => el.remove());
  console.log(JSON.stringify({ hostStyles: cssEntry.name, cases: results.length, rows: results.length * 4, minHeight: Math.min(...results.flatMap(r => r.rows.map(n => n.height))), maxHeight: Math.max(...results.flatMap(r => r.rows.map(n => n.height))), mouseAndKeyboard: 'PASS', originalOverlapReproduced: true }));
} finally { await browser.close(); }
