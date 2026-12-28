import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { mountHeaderPagePicker } = await runtime(['render/header-page-picker'], { setIcon() {} });

// Use the measured sizes from a 20 px workspace. The CSS grid owns the centre
// column. Only the tools may change rows when the available space changes.
function fixture(width, buttonWidth, toolsWidth, leadingWidth = 0, detail = false) {
  const doc = { addEventListener() {}, removeEventListener() {} };
  const children = {};
  function node(left, width) {
    const cls = new Set();
    const props = new Map();
    const element = {
      ownerDocument: doc, offsetWidth: width, classList: {
        add: name => cls.add(name), remove: (...names) => names.forEach(name => cls.delete(name)),
        contains: name => cls.has(name), toggle: (name, on) => on ? cls.add(name) : cls.delete(name),
      },
      style: { getPropertyValue: k => props.get(k), setProperty: (k,v) => props.set(k,v), removeProperty: k => props.delete(k) },
      getBoundingClientRect: () => ({ width, left, right:left+width }),
      createDiv(name) { return children[name] = name === 'sws-header-page-group' ? group : node(0,0); },
      createSpan(opts) { return opts.cls === 'sws-picker-pill' ? pill : node(0,0); },
      createEl: () => node(0,0), querySelector: s => children[s] ?? null,
      replaceChildren() {}, append() {}, setAttribute() {}, insertBefore() {}, remove() {}, contains: () => false,
    };
    return element;
  }
  const header = node(0,width);
  const group = node(width/2-64,128);
  const pill = node((width-buttonWidth)/2,buttonWidth);
  const context = children['.sws-page-context'] = node(0,toolsWidth);
  children['.sws-header-actions'] = node(width-148,146);
  children['.smart-homepage-identity'] = node(2,145);
  children['.sws-app-wordmark'] = node(2,145);
  if (detail) {
    children['.sws-project-title-stack'] = node(54, leadingWidth - 54);
    const identity = node(28, leadingWidth - 28);
    context.querySelector = s => s.includes('.sws-project-v3-identity') ? identity : children[s] ?? null;
  } else if (leadingWidth) {
    const lead = children['.sws-header-calendar-navigation'] = node(0,leadingWidth);
    context.querySelector = s => s.includes('.sws-header-calendar-navigation') ? lead : children[s] ?? null;
  } else {
    children['.sws-ov-toolbar'] = node(4,toolsWidth-8);
  }
  return { header, group, pill, children };
}
function check(t, width, button, row, tools, leading, detail = false) {
  for (const name of ['ResizeObserver','MutationObserver']) {
    const old = globalThis[name];
    globalThis[name] = class { observe() {} disconnect() {} };
    t.after(() => { if (old) globalThis[name] = old; else delete globalThis[name]; });
  }
  const {header,group,pill,children} = fixture(width, button, tools, leading, detail);
  const picker = mountHeaderPagePicker(header, leading && !detail ? 'calendar' : 'projects', () => {});
  const x = pill.getBoundingClientRect().left + button/2;
  assert.equal(x + parseFloat(group.style.getPropertyValue('--sws-picker-shift') || '0'), width / 2);
  assert.equal(header.classList.contains('sws-header-secondary-row'), row);
  assert.equal(group.classList.contains('is-tools-folded'), false);
  if (detail) assert.equal(children['sws-header-tool-slot'].inert, false);
  if (!row && !leading) {
    const toolsLeft = group.getBoundingClientRect().left + parseFloat(group.style.getPropertyValue('--sws-tools-offset'));
    assert.ok(toolsLeft >= pill.getBoundingClientRect().right + 5);
    assert.ok(toolsLeft + tools <= width-148);
  }
  picker.dispose();
}
test('Project filters stay to the right of the shared page button', t => {
  check(t,926,86,false,182);
  check(t,1162,112,false,218);
});
test('Only project tools wrap when they would collide with global actions', t => {
  check(t,720,86,true,182);
  check(t,480,112,true,213);
});
test('A long calendar month cannot push the page button into a different column', t => {
  check(t,700,86,true,400,170);
  check(t,1120,86,false,400,170);
});
test('Project details keep tabs and management reachable in narrow panes without moving the page picker', t => {
  check(t,379,105,true,434,145,true);
  check(t,710,86,true,495,215,true);
  check(t,1140,105,false,434,145,true);
});

test('Today header uses the short Focus label while the statistics caption stays specific', async () => {
  const { createTodayHeaderSummary, t } = await runtime(['render/today-header-summary', 'i18n/messages'], { setIcon() {} });
  const node = ({ text = '' } = {}) => ({
    textContent: text, classList: { add() {} }, children: [], attrs: {},
    createSpan(opts) { const child = node(opts); this.append(child); return child; },
    createSvg: node, append(...items) { this.children.push(...items); },
    setAttribute(k,v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
  });
  const context = node();
  const summary = createTodayHeaderSummary({ defaultView: { createEl: node, createSvg: node } });
  summary.mount(context);
  summary.setFocus('0 秒');
  const metric = context.children[0];
  assert.deepEqual(metric.children.slice(1).map(child => child.textContent), ['专注', '0 秒']);
  assert.equal(metric.attrs['aria-label'], '今日专注 0 秒');
  assert.equal(t('stats.todayFocus'), '今日有效专注');
});
