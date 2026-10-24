import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bindStatisticsTooltip, StatisticsTooltipController, type StatisticsMonthTooltip } from "../src/render/statistics-tooltip.ts";

class FakeElement {
  isConnected = true;
  hidden = false;
  removed = false;
  className = "";
  text = "";
  style: Record<string, string> = {};
  children: FakeElement[] = [];
  private listeners = new Map<string, Set<() => void>>();

  createDiv(options?: string | { cls?: string; text?: string }): FakeElement {
    const child = new FakeElement();
    if (typeof options === "string") child.className = options;
    else if (options) {
      child.className = options.cls ?? "";
      child.text = options.text ?? "";
    }
    this.children.push(child);
    return child;
  }

  setText(value: string): void { this.text = value; }
  addEventListener(type: string, listener: () => void): void {
    const listeners = this.listeners.get(type) ?? new Set<() => void>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  dispatch(type: string): void { for (const listener of this.listeners.get(type) ?? []) listener(); }
  listenerCount(type: string): number { return this.listeners.get(type)?.size ?? 0; }
  remove(): void { this.removed = true; this.isConnected = false; }
  getBoundingClientRect(): DOMRect {
    return { left: 10, top: 20, right: 50, bottom: 60, width: 40, height: 40 } as DOMRect;
  }
}

class FakeTimers {
  private nextHandle = 0;
  callbacks = new Map<number, () => void>();
  delays = new Map<number, number>();

  setTimer = (callback: () => void, delay: number): number => {
    const handle = ++this.nextHandle;
    this.callbacks.set(handle, callback);
    this.delays.set(handle, delay);
    return handle;
  };

  clearTimer = (handle: number): void => { this.callbacks.delete(handle); this.delays.delete(handle); };

  runAll(): void {
    while (this.callbacks.size) {
      const pending = [...this.callbacks.entries()];
      this.callbacks.clear();
      this.delays.clear();
      for (const [, callback] of pending) callback();
    }
  }
}

const content = (date: string, record = `实录 ${date}`): StatisticsMonthTooltip => ({
  date,
  progress: "当日进度：50%",
  record,
  tone: "purple"
});

function setup() {
  const owner = new FakeElement();
  const timers = new FakeTimers();
  const tooltips: FakeElement[] = [];
  const controller = new StatisticsTooltipController(owner as unknown as HTMLElement, {
    createTooltip: () => {
      const tooltip = new FakeElement();
      tooltips.push(tooltip);
      return tooltip as unknown as HTMLElement;
    },
    viewport: () => ({ width: 800, height: 600 }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  });
  return { controller, owner, timers, tooltips };
}

test("快速跨多个日期只保留最后一次 hover intent，并只创建一个 tooltip", () => {
  const { controller, timers, tooltips } = setup();
  const anchors = [new FakeElement(), new FakeElement(), new FakeElement()];
  anchors.forEach((anchor, index) => controller.scheduleShow(anchor as unknown as Element, content(`2026-09-0${index + 1}`)));
  assert.equal(timers.callbacks.size, 1);
  assert.deepEqual([...timers.delays.values()], [1000]);
  assert.equal(tooltips.length, 0);
  timers.runAll();
  assert.equal(tooltips.length, 1);
  assert.equal(controller.activeAnchor, anchors[2]);
  assert.deepEqual(controller.metrics, { createCount: 1, contentUpdateCount: 1, positionUpdateCount: 1 });
});

test("tooltip DOM 在反复切换日期时保持单例且不成为第二 hover 区", () => {
  const { controller, tooltips } = setup();
  const anchors = Array.from({ length: 6 }, () => new FakeElement());
  anchors.forEach((anchor, index) => controller.show(anchor as unknown as Element, content(`2026-09-${10 + index}`)));
  assert.equal(tooltips.length, 1);
  assert.equal(tooltips[0].listenerCount("pointerenter"), 0);
  assert.equal(tooltips[0].listenerCount("pointerleave"), 0);
  assert.equal(tooltips[0].listenerCount("mousemove"), 0);
  assert.equal(controller.metrics.createCount, 1);
});

test("绑定只使用 pointer enter/leave，鼠标移动不会重建内容或重新定位", () => {
  const { controller, timers } = setup();
  const anchor = new FakeElement();
  bindStatisticsTooltip(controller, anchor as unknown as Element, content("2026-09-11"));
  assert.equal(anchor.listenerCount("pointerenter"), 1);
  assert.equal(anchor.listenerCount("pointerleave"), 1);
  assert.equal(anchor.listenerCount("mouseenter"), 0);
  assert.equal(anchor.listenerCount("mouseleave"), 0);
  assert.equal(anchor.listenerCount("focus"), 1);
  assert.equal(anchor.listenerCount("blur"), 1);
  assert.equal(anchor.listenerCount("mousemove"), 0);
  anchor.dispatch("pointerenter");
  timers.runAll();
  const before = controller.metrics;
  anchor.dispatch("mousemove");
  assert.deepEqual(controller.metrics, before);
});

test("可配置 hover intent 延迟在满时限前不渲染，满时限后才显示", () => {
  const owner = new FakeElement();
  const timers = new FakeTimers();
  const tooltips: FakeElement[] = [];
  const controller = new StatisticsTooltipController(owner as unknown as HTMLElement, {
    createTooltip: () => { const tooltip = new FakeElement(); tooltips.push(tooltip); return tooltip as unknown as HTMLElement; },
    viewport: () => ({ width: 800, height: 600 }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  }, 2500);
  controller.scheduleShow(new FakeElement() as unknown as Element, content("2026-09-11"));
  assert.deepEqual([...timers.delays.values()], [2500]);
  assert.equal(tooltips.length, 0);
  timers.runAll();
  assert.equal(tooltips.length, 1);
});

test("hover intent 到期前离开不会创建或渲染 tooltip", () => {
  const { controller, timers, tooltips } = setup();
  const anchor = new FakeElement();
  controller.scheduleShow(anchor as unknown as Element, content("2026-09-11"));
  controller.leave(anchor as unknown as Element);
  timers.runAll();
  assert.equal(tooltips.length, 0);
  assert.equal(controller.pendingShowAnchor, null);
  assert.deepEqual(controller.metrics, { createCount: 0, contentUpdateCount: 0, positionUpdateCount: 0 });
});

test("tooltip 已显示时离开日期格立即隐藏且不创建 hide timer", () => {
  const { controller, timers, tooltips } = setup();
  const anchor = new FakeElement();
  controller.show(anchor as unknown as Element, content("2026-09-11"));
  controller.leave(anchor as unknown as Element);
  assert.equal(tooltips[0].hidden, true);
  assert.equal(controller.activeAnchor, null);
  assert.equal(timers.callbacks.size, 0);
});

test("hidden 属性拥有显式 CSS 隐藏契约，不会被 tooltip grid display 覆盖", () => {
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.sws-statistics-tooltip\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
});

test("同 anchor 同内容不重复更新，跨 anchor 复用 DOM 并仅更新一次", () => {
  const { controller, tooltips } = setup();
  const first = new FakeElement();
  const second = new FakeElement();
  const firstContent = content("2026-09-10");
  controller.show(first as unknown as Element, firstContent);
  controller.show(first as unknown as Element, firstContent);
  assert.deepEqual(controller.metrics, { createCount: 1, contentUpdateCount: 1, positionUpdateCount: 1 });
  controller.show(second as unknown as Element, content("2026-09-11"));
  assert.equal(tooltips.length, 1);
  assert.deepEqual(controller.metrics, { createCount: 1, contentUpdateCount: 2, positionUpdateCount: 2 });
  assert.deepEqual(tooltips[0].children.map((child) => child.text), ["2026-09-11", "当日进度：50%", "实录 2026-09-11"]);
});

test("dispose 清理 pending timer 并移除唯一 tooltip", () => {
  const pending = setup();
  pending.controller.scheduleShow(new FakeElement() as unknown as Element, content("2026-09-11"));
  assert.equal(pending.timers.callbacks.size, 1);
  pending.controller.dispose();
  assert.equal(pending.timers.callbacks.size, 0);
  pending.timers.runAll();
  assert.equal(pending.tooltips.length, 0);

  const visible = setup();
  const anchor = new FakeElement();
  visible.controller.show(anchor as unknown as Element, content("2026-09-12"));
  visible.controller.dispose();
  assert.equal(visible.timers.callbacks.size, 0);
  assert.equal(visible.tooltips[0].removed, true);
  assert.equal(visible.controller.activeAnchor, null);
});
