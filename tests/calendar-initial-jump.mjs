import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { createCalendarWeekScroll } = await runtime(['render/calendar-week-scroll']);
function fixture() {
  const weeks = [];
  const grid = {
    style: {}, get firstElementChild() { return weeks[0]; },
    append(week) { weeks.push(week); },
    insertBefore(week, cursor) {
      weeks.splice(weeks.indexOf(week), 1);
      weeks.splice(weeks.indexOf(cursor), 0, week);
    },
  };
  let top = 0;
  const viewport = {
    clientHeight: 0, clientWidth: 720, isConnected: true, dataset: {}, style: {},
    ownerDocument: { defaultView: { innerHeight: 616, requestAnimationFrame: () => 1, cancelAnimationFrame() {} } },
    closest: () => null, addEventListener() {}, removeEventListener() {}, getBoundingClientRect: () => ({ top: 0 }),
    get scrollTop() { return top; },
    // A hidden pane or a grid without its runway cannot scroll.
    set scrollTop(value) { top = this.clientHeight && grid.style.height ? value : 0; },
  };
  const controller = createCalendarWeekScroll(viewport, grid, '2026-12-27', false, () => ({
    style: {}, get nextElementSibling() { return weeks[weeks.indexOf(this) + 1]; },
    remove() { weeks.splice(weeks.indexOf(this), 1); },
  }), () => {}, () => {}, undefined, 120);
  return { viewport, controller };
}
test('Opening a linked day before the first calendar layout keeps the requested week', () => {
  for (const hidden of [true, false]) {
    const { viewport, controller } = fixture();
    controller.reconcile();
    if (!hidden) viewport.clientHeight = 600;
    controller.scrollToDate('2027-04-26');
    viewport.clientHeight = 600;
    controller.reconcile();
    assert.equal(controller.firstDate(), '2027-04-26');
    assert.equal(viewport.dataset.firstWeek, '2027-04-26');
    controller.disconnect();
  }
});
test('A hidden calendar honors the last jump and aligns review dates at the bottom', () => {
  const { viewport, controller } = fixture();
  viewport.clientHeight = 600;
  controller.reconcile();
  viewport.clientHeight = 0;
  controller.scrollToDate('2027-04-26');
  controller.rerenderAtDate('2027-09-01', true);
  viewport.clientHeight = 600;
  controller.reconcile();
  assert.equal(controller.firstDate(), '2027-08-02');
  controller.scrollToDate('2026-12-29');
  assert.equal(controller.firstDate(), '2026-12-28');
  controller.disconnect();
});
