import { completionScale, computeNiceMetricScale, formatMetricTick } from '../data/project-metric-chart';
import { t } from '../i18n/messages';
import { nodeGeometry, statisticsFields, type StatisticsAppearance } from '../settings/statistics-appearance';
import { daysIn, previousPeriod, shift, statisticsTrendBins, type Period, type ReviewSeries, type Trend } from './statistics-data';
import { amountText, metricTitle, monthText, numberText, rangeText } from './statistics-format';
import { bindStatisticsGesture, type Gestures, type StatsHit } from './statistics-gesture';

export type ChartOptions = StatisticsAppearance & { bars: boolean; compare: boolean; mean: boolean };
function grainText({ grain, yearStep }: Trend) {
  if (grain === 'day') return '';
  if (grain === 'week') return t('stats.review.by7');
  if (grain === 'month') return t('stats.review.byMonth');
  return yearStep === 1 ? t('stats.review.byYear') : t('stats.review.byYears', { count: yearStep });
}
function chartScale(values: number[], focus: boolean, aggregate: boolean) {
  const max = Math.max(...values, 0);
  const factor = focus && max >= 60 ? 60 : 1;
  const points = values.map(v => v / factor);
  const scale = !aggregate && !focus ? completionScale(points)
    : computeNiceMetricScale([0, ...points, ...(max ? [] : [1])], { kind: 'none' }, 5, true);
  const suffix = !focus ? '' : ' ' + t(factor === 60 ? 'stats.review.min' : 'stats.review.sec');
  return {
    max: scale.max * factor,
    labels: scale.ticks.map(v => ({ value: v * factor, text: formatMetricTick(v, scale.precision) + (v ? suffix : '') })),
  };
}

type Sample = { x: number; y: number | null };
let gradientSequence = 0;

// Bins are equally spaced. The harmonic mean flattens at extrema and
// bounds each handle to the interval even next to an isolated spike.
function slope(a: number, b: number, c: number) {
  const left = b - a, right = c - b;
  return left * right <= 0 ? 0 : 2 * left * right / (left + right);
}

export function trendPaths(points: Sample[], base: number) {
  let line = '', area = '', segment = '', start = 0;
  const ends: { x: number; y: number; isolated: boolean }[] = [];
  for (const [i, point] of points.entries()) {
    const { x,y } = point;
    if (y === null) continue;
    const prev = points[i-1], next = points[i+1];
    if (prev?.y == null) {
      start = x;
      segment = 'M' + x + ',' + y;
    } else {
      const t = .22, dx = (x - prev.x) * t;
      const a = prev.y + t * slope(points[i-2]?.y ?? prev.y, prev.y, y);
      const b = y - t * slope(prev.y, y, next?.y ?? y);
      segment += 'C' + (prev.x + dx) + ',' + a + ' ' + (x - dx) + ',' + b + ' ' + x + ',' + y;
    }
    if (next?.y == null) {
      line += segment;
      if (prev?.y != null) area += segment + 'L' + x + ',' + base + 'H' + start + 'Z';
      ends.push({ x, y, isolated: prev?.y == null });
    }
  }
  return { line, area, ends };
}

// Reduce ink independently of hit targets. Never lose a single observed
// day between two gaps, since it has no connecting line.
export function trendNodes(points: Sample[], base: number, spacing: number, diameter: number) {
  const gap = diameter + 2;
  return points.filter(({ y }, i): boolean => {
    if (y === null) return false;
    const before = points[i-1]?.y, after = points[i+1]?.y;
    if (before == null && after == null) return true;
    if (y === base && (before === base || after === base)) return false;
    if (spacing >= gap) return true;
    return spacing >= gap / 2 && y < (before ?? base) && y < (after ?? base);
  });
}

function drawLine(svg: SVGElement, points: Sample[], base: number, spacing: number, options: ChartOptions, comparison: boolean) {
  const { line, area, ends } = trendPaths(points, base);
  if (!line) return;
  if (!comparison && area) {
    const id = 'sws-sr-fill-' + ++gradientSequence;
    const gradient = svg.createSvg('defs').createSvg('linearGradient', { attr: { id, x1:0, x2:0, y1:0, y2:1 } });
    gradient.createSvg('stop', { attr: { offset:0, 'stop-color':'var(--sr-tone)', 'stop-opacity':.065 } });
    gradient.createSvg('stop', { attr: { offset:1, 'stop-color':'var(--sr-tone)', 'stop-opacity':.002 } });
    svg.createSvg('path', { cls:'sws-sr-area', attr:{ d:area, fill:'url(#' + id + ')' } });
  }
  if (comparison) {
    svg.createSvg('path', { cls:'sws-sr-prior', attr:{ d:line } });
    for (const {x,y,isolated} of ends) if (isolated)
      svg.createSvg('circle', { cls:'sws-sr-prior-dot', attr:{cx:x,cy:y,r:3.1} });
    return;
  }
  svg.createSvg('path', { cls:'sws-sr-line', attr:{ d:line, pathLength:1, 'stroke-width':options.statisticsLineWidth } });
  const { radius } = nodeGeometry(options);
  for (const {x,y} of trendNodes(points,base,spacing,options.statisticsNodeDiameter)) {
    if (y !== null) svg.createSvg('circle', { cls:'sws-sr-dot',
      attr:{ cx:x, cy:y, r:radius, 'stroke-width':options.statisticsRingWidth } });
  }
}

export function trendPlot(host: HTMLElement, actions: Gestures) {
  const meta = host.createDiv('sws-sr-meta');
  const plot = host.createDiv('sws-sr-plot');
  const gesture = bindStatisticsGesture(plot, false, actions);
  let points: StatsHit[] = [];
  let band: HTMLElement | undefined;
  let lastWidth = 0;
  let drawn: { data: ReviewSeries; range: Period; today: string; options: ChartOptions; height: number } | undefined;
  const win = host.ownerDocument.defaultView!;
  function update(data: ReviewSeries, range: Period, today: string, options: ChartOptions, animate: boolean) {
    const w = plot.clientWidth, h = plot.clientHeight;
    if (!w || !h) { lastWidth = 0; return; }
    // A round trip through another tab can keep the same confirmed series.
    // Reuse its SVG, keyboard targets and hover bindings at the same size.
    if (!animate && w === lastWidth && drawn?.height === h && drawn.data === data &&
        drawn.range === range && drawn.today === today && drawn.options.bars === options.bars &&
        drawn.options.compare === options.compare && drawn.options.mean === options.mean &&
        statisticsFields.every(({key})=>drawn!.options[key] === options[key])) return;
    lastWidth = w;
    const old = options.compare ? previousPeriod(range) : undefined;
    const compare = !!old;
    const trend = statisticsTrendBins(data, range, w, compare);
    const { bins, grain } = trend, multi = grain !== 'day';
    const { total, average } = data.summary(range);
    const showMean = options.mean && average !== null && average > 0;
    const useBars = options.bars;
    const draw = animate && !win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const heights = draw && useBars ? points.map(p => p.bar?.getBoundingClientRect().height ?? 0) : [];
    const focus = points.findIndex(p => p.node === host.ownerDocument.activeElement);
    const label = grainText(trend);
    meta.empty();
    if (old) {
      const prior = data.summary(old);
      const complete = prior.days === daysIn(old);
      const legend = meta.createSpan({ cls: 'sws-sr-legend',
        text: t('stats.review.previous', { range: rangeText(old,today) }) });
      legend.title = amountText(data.metric, prior.total);
      if (complete && prior.total !== null && total !== null) {
        const change = prior.total === total ? t('stats.review.equal') :
          !prior.total ? t('stats.review.new', { amount: amountText(data.metric,total) }) :
          (prior.total > total ? '↓ ' : '↑ ') + numberText(100 * Math.abs(total - prior.total) / prior.total) + '%';
        meta.createSpan({ text: t('stats.review.vs', { change }) });
      } else meta.createSpan({ text: t('stats.review.unknown') });
    }
    if (label) meta.createSpan({ text: label });
    meta.hidden = !meta.childElementCount;
    plot.empty();
    plot.setCssProps({ '--sr-ball': (options.statisticsNodeDiameter+1.3)+'px', '--sr-ring':options.statisticsRingWidth+'px' });
    plot.classList.toggle('is-bars', useBars);
    plot.classList.toggle('is-animated', draw);
    points = [];
    const values = bins.flatMap(bin => [bin.value, bin.prior]).filter((v): v is number => v !== null);
    const scale = chartScale(values, data.metric === 'focus', multi);
    // Only the viewport and dates determine the grid. Changing units or
    // switching between bars and lines must keep each day's hit area still.
    const left = w < 410 ? 52 : 60, top = 14, base = h - 29;
    const span = Math.max(1, w - 4 - left);
    const inset = bins.length === 1 ? span / 2 : Math.min(32, span / (2 * bins.length));
    const start = left + inset, end = left + span - inset;
    const dx = bins.length === 1 ? span : (end - start) / (bins.length - 1);
    const y = (v: number) => base - (base - top) * v / scale.max;
    const x = (i: number) => start + dx * i;
    const svg = plot.createSvg('svg', { cls: 'sws-sr-graph', attr: {
      viewBox: '0 0 ' + w + ' ' + h, role: 'img',
      'aria-label': metricTitle(data.metric) + ' · ' + (label || t('stats.review.byDay')) + ' · ' + rangeText(range,today),
    } });
    const line = (py: number, cls: string) => svg.createSvg('line', { cls, attr: { x1: left, x2: w-4, y1: py, y2: py } });
    const text = (px: number, py: number, value: string, middle = false) => {
      const node = svg.createSvg('text', { attr: { x: px, y: py, 'text-anchor': middle ? 'middle' : 'end' } });
      node.textContent = value;
      return node;
    };
    for (const tick of scale.labels) {
      const py = y(tick.value), near = showMean && Math.abs(y(average)-py) < 19;
      if (!near || !tick.value) line(py,'sws-sr-axis');
      if (!near && values.length) {
        const tickLabel = text(left-9, py+4, tick.text);
        if (tick.text.length * 6 > left-10) {
          tickLabel.setAttribute('textLength', String(left-10));
          tickLabel.setAttribute('lengthAdjust','spacingAndGlyphs');
        }
      }
    }
    if (showMean) {
      line(y(average),'sws-sr-mean');
      text(left-6,y(average)+4,t('stats.review.avg')).classList.add('sws-sr-mean-label');
    }
    const tickCount = Math.min(bins.length, Math.max(2, Math.floor((end - start) / (w < 410 ? 63 : 115))+1));
    for (let i = 0; i < tickCount; i++) {
      const k = tickCount === 1 ? 0 : Math.round(i * (bins.length - 1) / (tickCount - 1));
      const date = bins[k].start;
      const caption = grain === 'year' ? date.slice(0,4) :
        grain === 'month' ? (daysIn(range) > 366 ? date.slice(2,7).replace('-','/') : monthText(date))
          : Number(date.slice(5,7)) + '/' + Number(date.slice(8));
      text(Math.max(20,Math.min(w-19,x(k))), h-5, caption, true);
    }
    if (average === null) plot.createDiv({cls:'sws-sr-notice',text:t('stats.review.unknown')});
    const amount = (value: number | null) =>
      (multi && value !== null ? t('stats.review.avg') + ' ' : '') + amountText(data.metric,value);
    for (const [i,bin] of bins.entries()) {
      const px = x(i), py = y(bin.value ?? 0);
      const lx = i ? px - dx / 2 : left - 4;
      const rx = i + 1 === bins.length ? w : px + dx / 2;
      const caption = rangeText(bin,today), value = amount(bin.value);
      const previous = compare ? t('stats.review.previous',{ range: rangeText({
        start: shift(bin.start, -daysIn(range)), end: shift(bin.end, -daysIn(range)),
      },today) }) + ' · ' + amount(bin.prior) : undefined;
      const node = plot.createEl('button', { cls: 'sws-sr-probe', attr: {
        type:'button','aria-label':[caption,value,previous].filter(Boolean).join(' · '),
        'data-start':bin.start, 'data-end':bin.end,
      } });
      node.setCssProps({ left: lx + 'px', width: (rx - lx) + 'px', '--sr-x': (px - lx) + 'px', '--sr-y': py + 'px' });
      if (bin.value === null) node.classList.add('is-unknown');
      const point: StatsHit = { start: bin.start, end: bin.end, node, x: px, y: py, caption, value, previous };
      if (useBars && bin.value) {
        const bw = Math.min(dx * .58,39), height = base - py;
        point.bar = svg.createSvg('rect', { cls:'sws-sr-bar', attr:{ x: px - bw/2, y:py, width:bw, height, rx:Math.min(3.5, bw*.32) } });
        if (draw) point.bar.animate([{ transform:'scaleY(' + ((heights[i] || 0) / height) + ')' }, { transform:'scaleY(1)' }],
          { duration: 275, easing: 'cubic-bezier(.2,.75,.22,1)', fill:'backwards', delay: heights.length ? 0 : i*90/bins.length });
      }
      points.push(point);
    }
    if (compare) drawLine(svg, bins.map((b,i) => ({ x:x(i), y:b.prior === null ? null : y(b.prior) })), base, dx, options, true);
    if (!useBars) drawLine(svg, bins.map((b,i) => ({ x:x(i), y:b.value === null ? null : y(b.value) })), base, dx, options, false);
    gesture.set(points, focus >= 0 ? focus : points.length - 1);
    drawn = { data, range, today, options, height: h };
    if (focus >= 0) points[Math.min(focus, points.length-1)]?.node.focus({preventScroll:true});
  }

  function brush(range?: Period, first?: StatsHit, last?: StatsHit) {
    if (!range || !first || !last) { band?.remove(); band = undefined; return; }
    const left = first.node.offsetLeft, right = last.node.offsetLeft + last.node.offsetWidth;
    if (!band) { band = plot.createDiv('sws-sr-brush'); band.createSpan(); }
    band.setCssProps({left:left + 'px', width:(right-left) + 'px'});
    const label = band.firstElementChild as HTMLElement;
    label.setText(rangeText(range,range.end,true) + ' · ' + t('stats.review.days',{count:daysIn(range)}));
    label.style.left = (Math.max(80,Math.min(lastWidth-80,(left+right)/2))-left) + 'px';
  }
  return {
    update, brush,
    forDay: (date: string) => points.find(hit => hit.start <= date && hit.end >= date),
    needsSize: () => plot.clientWidth !== lastWidth || plot.clientHeight !== drawn?.height,
    cancel: gesture.cancel,
  };
}
