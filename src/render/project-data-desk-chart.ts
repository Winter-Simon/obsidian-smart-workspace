import { numberText } from './statistics-format';
import { t } from "../i18n/messages";
import {
  completionScale,
  computeDeskTrendScale,
  computeNiceMetricScale,
  formatMetricTick,
} from '../data/project-metric-chart';
import { addDateOnlyDays } from '../utils/date';
import type { MetricPeriodValue } from '../todo/metric-evaluator';

/** The graph window is presentation only: callers supply already aggregated, display-unit values. */
interface DeskChartRecords {
  anchorDate: string;
  pinnedDate?: string;
  canInspect(): boolean;
  editable(date: string): boolean;
  renderReading(host: HTMLElement, date: string): (() => void) | null;
  setPinned(date?: string): void;
}

type DeskChartSize = { width: number; height: number; font: number };

export function drawDeskChart(
  host: HTMLElement,
  series: readonly MetricPeriodValue[],
  end: string,
  span: number,
  unit: string,
  target: number | null,
  records?: DeskChartRecords,
  selection?: { integerCounts?: boolean; date: string; onSelect(date: string): void; initialSize?: DeskChartSize },
) {
  const lookup = new Map(series.map((p) => [p.periodKey, p]));
  const days = Array.from(
    { length: span },
    (_, i) => addDateOnlyDays(end, i + 1 - span)!,
  );
  const vals = days.map((d) => {
    const p = lookup.get(d);
    return typeof p?.value === 'number' && Number.isFinite(p.value) && (!records || p.observationCount > 0)
      ? p.value
      : null;
  });
  const values = vals.filter((v): v is number => v !== null);
  // An empty range is not a series of zeros. Keep the date axis selectable
  // but skip the value scale. An observed zero still gets a visible marker.
  const scale = !values.length ? null : records
    ? computeNiceMetricScale([...values, 0, ...(values.every(v => v === 0) ? [1] : [])], { kind: 'none' }, 4, true)
    : selection?.integerCounts ? completionScale(values)
    : computeDeskTrendScale(values, target);
  const ticks = scale?.ticks.map(value => {
    const plain = formatMetricTick(value, scale.precision);
    return { value, text: plain.length <= 7 ? plain : Number(value.toPrecision(3)).toExponential() };
  }) ?? [];
  let w = 0, h = 0, font = 0, left = 0, right = 0, top = 0, bottom = 0;
  const anchorDate = records?.anchorDate ?? selection?.date ?? end;
  const anchorIndex = Math.max(0, days.indexOf(anchorDate));
  const savedPin = records?.pinnedDate ? days.indexOf(records.pinnedDate) : -1;
  let pinnedIndex = savedPin < 0 ? undefined : savedPin;
  const selectedIndex = () => pinnedIndex ?? anchorIndex;
  const bars = new Map<number, SVGPathElement>();
  const highlight = () => {
    for (const [index, bar] of bars) bar.classList.toggle('selected', index === selectedIndex());
  };
  const x = (i: number) =>
    left + (right - left) * (records ? (i + 0.5) / span : (span === 1 ? .5 : i / (span - 1)));
  const y = (v: number) =>
    scale ? bottom - ((bottom - top) * (v - scale.min)) / (scale.max - scale.min || 1) : bottom;
  const plot = host.createDiv(`sws-desk-plot ${records ? 'is-record-plot' : 'is-trend-plot'}`);
  const svg = plot.createSvg('svg', {
    attr: {
      tabindex: '0',
      role: 'slider',
      'aria-label': records ? t("chart.recordsLabel")
        : selection ? t("chart.selectLabel") : t("chart.trendLabel"),
      'aria-valuemin': '1',
      'aria-valuemax': String(span),
    },
  });
  const line = (x1: number, y1: number, x2: number, y2: number, cls: string) =>
    svg.createSvg('line', {
      attr: {
        x1: String(x1),
        x2: String(x2),
        y1: String(y1),
        y2: String(y2),
        class: cls,
      },
    });
  const label = (px: number, py: number, t: string, a: string, cls = '') => {
    const node = svg.createSvg('text', {
      attr: { x: String(px), y: String(py), 'text-anchor': a, class: cls },
    });
    node.textContent = t;
    return node;
  };
  // The parent owns the available height. Reading it, rather than sizing by
  // aspect ratio, keeps the plot useful while dragging a pane or resizing a leaf.
  function paint(width: number, height: number, nextFont?: number) {
    const measuredWidth = Math.max(168, Math.floor(width));
    const measuredHeight = Math.max(168, Math.floor(height));
    if (measuredWidth === w && measuredHeight === h && nextFont === undefined) return;
    w = measuredWidth;
    h = measuredHeight;
    font = nextFont ?? (parseFloat(plot.ownerDocument.defaultView?.getComputedStyle(plot).fontSize ?? '') || 13);
    // Statistics compares two metrics in the same plot. Reserve the tick gutter
    // before either series is measured so switching metrics keeps the axes aligned.
    left = selection ? Math.ceil(font * 4.8) + 13
      : Math.max(34, ...ticks.map(tick => tick.text.length * font * .65 + 13));
    right = w - Math.max(24, Math.ceil(font * 1.9));
    const broken = scale?.targetDirection;
    top = Math.ceil(font * (broken === 'above' ? 3.15 : target !== null || unit ? 2.15 : 1.45));
    bottom = h - Math.ceil(font * (broken === 'below' ? 3.85 : 2.05));
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.replaceChildren();
    bars.clear();
    if (unit) label(0, font, unit, 'start', 'axis-unit');
    // Skip intermediate labels when vertical space is tight, keeping the scale intact.
    const stride = Math.max(1, Math.ceil((ticks.length - 1) * font * 1.45 / (bottom - top)));
    for (const [index, tick] of ticks.entries()) {
      if (index % stride) continue;
      line(left, y(tick.value), right, y(tick.value), 'grid');
      label(left - 8, y(tick.value) + font * .34, tick.text, 'end');
    }
    if (!scale) {
      line(left, bottom, right, bottom, 'date-axis');
      label((left + right) / 2, (top + bottom) / 2,
        records ? t("chart.noRecords") : t("chart.noStatistics"), 'middle', 'empty-label');
    } else if (target !== null) {
      const text = t('chart.target', { value: Number(target.toPrecision(12)) });
      if (scale.targetOnScale) {
        line(left, y(target), right, y(target), 'goal');
        label(right, y(target) - font * .55, text, 'end', 'goal-label');
      } else if (broken) {
        // The double slash explicitly interrupts the vertical scale. The target
        // band is outside the plot and never contributes a tick or a sample.
        const above = broken === 'above';
        const edge = above ? top : bottom;
        const guide = edge + (above ? -1 : 1) * font * 1.6;
        const cut = (edge + guide) / 2;
        const dx = font * .36;
        line(left, guide, right, guide, 'goal goal-off-scale');
        svg.createSvg('path', { attr: { class: 'axis-break',
          d: `M${left-dx} ${cut}l${2*dx} ${-dx}M${left-dx} ${cut+dx}l${2*dx} ${-dx}` } });
        label(right, guide + font * .32, text, 'end', 'goal-label goal-off-scale');
      }
    }
    const last = vals.reduce((a, v, i) => (v === null ? a : i), -1);
    let run: number[] = [];
    const flush = () => {
      if (!run.length) return;
      const points = run.map((i) => [x(i), y(vals[i]!)]),
        slopes = points
          .slice(1)
          .map(([px, py], i) => (py - points[i][1]) / (px - points[i][0]));
      const tangents = points.map((_, i) => {
        const a = slopes[i - 1] ?? slopes[i],
          b = slopes[i] ?? a;
        return a * b > 0 ? 2 / (1 / a + 1 / b) : 0;
      });
      let path = `M${points[0].join(' ')}`;
      for (let i = 1; i < points.length; i++) {
        const [px, py] = points[i - 1],
          [nx, ny] = points[i],
          h = (nx - px) / 3;
        path += ` C${px + h} ${py + h * tangents[i - 1]} ${nx - h} ${ny - h * tangents[i]} ${nx} ${ny}`;
      }
      if (run.length > 1) svg.createSvg('path', { attr: { d: path, class: 'trend' } });
      for (const i of run)
        svg.createSvg('circle', {
          attr: {
            cx: String(x(i)),
            cy: String(y(vals[i]!)),
            r: i === last ? '5' : span === 7 ? '4' : '3.2',
            class: i === last ? 'day-point is-latest' : 'day-point',
            'data-date': days[i],
          },
        });
      run = [];
    };
    vals.forEach((v, i) => {
      if (!records) {
        if (v === null) flush();
        else run.push(i);
        return;
      }
      if (v === null) return;
      const bw = Math.min(span === 7 ? 38 : 18, ((right - left) / span) * 0.52),
        a = x(i) - bw / 2,
        b = a + bw,
        zero = y(0),
        tip = y(v),
        r = Math.min(2.6, bw / 3, Math.abs(zero - tip)),
        j = tip + Math.sign(v) * r;
      const d =
        v === 0
          ? `M${a} ${zero - 1}h${bw}v2h${-bw}Z`
          : `M${a} ${zero}V${j}Q${a} ${tip} ${a + r} ${tip}H${b - r}Q${b} ${tip} ${b} ${j}V${zero}Z`;
      bars.set(i, svg.createSvg('path', {
        attr: { d, class: `bar${v === 0 ? ' is-observed-zero' : ''}`, 'data-date': days[i] },
      }));
    });
    flush();
    const dateStep = Math.max(1, Math.ceil((span - 1) / (right - left < font * 12 ? 1 : 3)));
    const axisY = bottom + font * (broken === 'below' ? 3.15 : 1.42);
    for (let i = 0; i < span; i += dateStep) {
      if (records && Math.abs(x(i) - x(anchorIndex)) < font * 3.5) continue;
      if (!records && i !== span - 1 && Math.abs(x(i) - x(span - 1)) < font * 3.5) continue;
      label(x(i), axisY, days[i].slice(5), 'middle');
    }
    if (!records && (span - 1) % dateStep !== 0) label(x(span - 1), axisY, end.slice(5), 'middle');
    if (records) label(x(anchorIndex), axisY, days[anchorIndex].slice(5), 'middle', 'selected-day-label')
      .setAttribute('data-date', days[anchorIndex]);
    highlight();
    svg.append(marker);
    highlightDate();
    if (!tip.hidden) inspect(current);
    if (bubble && !bubble.hidden && pinnedIndex !== undefined) positionBubble(bubble, pinnedIndex);
  }
  const marker = svg.createSvg('circle', {
    attr: { r: '6', class: 'probe', visibility: 'hidden' },
  });
  const tip = plot.createSpan(records ? 'sws-desk-record-preview' : 'sws-desk-tooltip');
  tip.hidden = true;
  const bubble = records ? plot.createDiv({ cls: 'sws-desk-record-bubble', attr: { role: 'group' } }) : null;
  if (bubble) bubble.hidden = true;
  let startEditing: (() => void) | null = null;
  let readingIndex: number | undefined;
  function showReading(i: number) {
    if (!bubble || !records) return;
    if (readingIndex !== i) {
      readingIndex = i;
      bubble.replaceChildren();
      bubble.setAttribute('aria-label', `${days[i]} · ${t('projects.dataDesk.records')}`);
      bubble.createDiv({ cls: 'sws-desk-bubble-date', text: days[i] });
      startEditing = records.renderReading(bubble, days[i]);
    }
    bubble.hidden = false;
    positionBubble(bubble, i);
  }
  let current = selectedIndex();
  const info = (i: number, withUnit = true) => days[i] + ' · ' + (vals[i] === null
    ? (records ? t("chart.notRecorded") : t("chart.noResult")) : numberText(vals[i], 2) + (unit && withUnit ? ' ' + unit : ''));
  const restore = () => {
    current = selectedIndex();
    tip.hidden = true;
    marker.setAttribute('visibility', 'hidden');
    svg.setAttribute('aria-valuenow', String(current + 1));
    svg.setAttribute('aria-valuetext', info(current));
  };
  function positionBubble(element: HTMLElement, i: number) {
    element.style.setProperty('--sws-record-bubble-x', `${x(i)}px`);
    const anchorY = y(vals[i] ?? 0);
    element.style.setProperty('--sws-record-bubble-y', `${anchorY}px`);
    element.classList.toggle('is-below-point', anchorY < (element === bubble ? 100 : 44));
  }
  restore();
  function inspect(i: number) {
    current = i;
    tip.setText(info(i, false));
    tip.hidden = Boolean(bubble && !bubble.hidden);
    if (records) positionBubble(tip, i);
    else tip.style.left = `clamp(0px, calc(${(100 * x(i)) / w}% - ${tip.offsetWidth / 2}px), calc(100% - ${tip.offsetWidth}px))`;
    marker.setAttribute(
      'visibility',
      !records && vals[i] !== null ? 'visible' : 'hidden',
    );
    marker.setAttribute('cx', String(x(i)));
    marker.setAttribute('cy', String(y(vals[i] ?? 0)));
    svg.setAttribute('aria-valuenow', String(i + 1));
    svg.setAttribute('aria-valuetext', info(i));
  }
  const locate = (e: MouseEvent) => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return current;
    const p = svg.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const f = (p.matrixTransform(matrix.inverse()).x - left) / (right - left);
    return Math.min(
      span - 1,
      Math.max(0, records ? Math.floor(f * span) : Math.round(f * (span - 1))),
    );
  };
  function highlightDate() {
    if (!selection) return;
    svg.querySelector('.day-point.is-selected')?.classList.remove('is-selected');
    const point = svg.querySelector(`.day-point[data-date="${days[selectedIndex()]}"]`);
    point?.classList.add('is-selected');
  }
  function select(i: number, edit = false) {
    if (selection) {
      pinnedIndex = i;
      highlightDate();
      inspect(i);
      selection.onSelect(days[i]);
      return;
    }
    if (!records || !bubble) return;
    const date = days[i];
    if ((edit && !records.editable(date)) || !records.canInspect()) return;
    if (i !== readingIndex && bubble.querySelector('.sws-desk-day-editor[data-writing]')) return;
    // Inspect a reading inside the current window without changing its anchor or repainting the axes.
    pinnedIndex = i;
    records.setPinned(date);
    showReading(i);
    highlight();
    restore();
    if (edit) startEditing?.();
  }
  function dismissBubble() {
    if (bubble?.querySelector('.sws-desk-day-editor[data-editing], .sws-desk-day-editor[data-writing]')) return;
    if (bubble) bubble.hidden = true;
    pinnedIndex = undefined;
    records?.setPinned();
    highlight();
    restore();
  }
  const view = svg.ownerDocument.defaultView!;
  let hoverFrame = 0, pointer: PointerEvent | undefined;
  const cancelHover = () => {
    if (hoverFrame) view.cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    pointer = undefined;
  };
  svg.onpointermove = event => {
    pointer = event;
    if (!hoverFrame) hoverFrame = view.requestAnimationFrame(() => {
      hoverFrame = 0;
      if (!pointer || !svg.isConnected) return;
      const i = locate(pointer);
      pointer = undefined;
      if (current !== i || (tip.hidden && (!bubble || bubble.hidden))) inspect(i);
    });
  };
  svg.onpointerleave = svg.onblur = () => { cancelHover(); restore(); };
  svg.onclick = e => {
    cancelHover();
    if (selection) { select(locate(e)); return; }
    if (!records) { inspect(locate(e)); return; }
    const day = (e.target as Element).closest<SVGElement>('.bar, .selected-day-label')?.dataset.date;
    if (day) select(days.indexOf(day));
    else dismissBubble();
  };
  const outside = new AbortController();
  if (records) {
    plot.ownerDocument.addEventListener('click', e => {
      if (e.button !== 0 || bubble!.hidden) return;
      const target = e.target as Node;
      // A draft in the bubble still owns its normal blur / save lifecycle.
      if (!bubble!.contains(target) && !svg.contains(target)) dismissBubble();
    }, { capture: true, signal: outside.signal });
    svg.oncontextmenu = e => {
      const i = locate(e);
      if (!records.editable(days[i])) return;
      e.preventDefault();
      svg.focus({ preventScroll: true });
      select(i, true);
    };
    bubble!.oncontextmenu = e => {
      if (!startEditing || (e.target as Element).closest('input')) return;
      e.preventDefault();
      startEditing();
    };
    bubble!.onkeydown = e => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      dismissBubble();
      svg.focus({ preventScroll: true });
    };
  }
  svg.onkeydown = e => {
    if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
    cancelHover();
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      inspect(e.key === 'Home' ? 0 : span - 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      inspect(Math.max(0, Math.min(span - 1, current + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (selection && e.key === 'Enter') {
      e.preventDefault();
      select(current);
    } else if (records && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault();
      select(current, e.key === 'F2' || (current === pinnedIndex && !bubble!.hidden));
    } else if (e.key === 'Escape') {
      if (selection) restore();
      else dismissBubble();
    }
  };
  const initialSize = selection?.initialSize;
  if (initialSize) paint(initialSize.width, initialSize.height, initialSize.font);
  else paint(plot.clientWidth || 600, plot.clientHeight || 300);
  if (records && pinnedIndex !== undefined) showReading(pinnedIndex);
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
    if (entry && entry.contentRect.width > 0) paint(entry.contentRect.width, entry.contentRect.height);
  });
  observer?.observe(plot);
  return { plot, size: () => ({ width: w, height: h, font }), dispose: () => { cancelHover(); observer?.disconnect(); outside.abort(); } };
}
