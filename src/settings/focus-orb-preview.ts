import { t } from '../i18n/messages';
import { focusOrbFaceRadius, normalizeFocusOrbAppearance, normalizeFocusOrbSize, type FocusOrbAppearance } from '../focus/orb-appearance';
import { DEFAULT_FOCUS_NUMERIC_FONT, normalizeFocusFontFamily } from '../focus/display';

/** An actual 60-unit SVG, not a static screenshot or independently scaled CSS ring. */
export interface FocusOrbPreviewModel {
  size: number;
  followTheme: boolean;
  appearance: FocusOrbAppearance;
  numericFont?: string;
  iconImage?: string;
  clock?: string;
  remainingPercent?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgElement<K extends keyof SVGElementTagNameMap>(
  doc: Document, tag: K, attributes: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const element = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function rgb(value: string): [number, number, number] | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [0, 2, 4].map(index => parseInt(hex[1].slice(index, index + 2), 16)) as [number, number, number];
  const m = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function mix(front: string, back: string, amount: number): string {
  const a = rgb(front), b = rgb(back);
  if (!a || !b) return front;
  const r = a.map((v, i) => Math.round(v * amount + b[i] * (1 - amount)));
  return '#' + r.map(v => v.toString(16).padStart(2, '0')).join('');
}
function strokeArc(doc: Document, radius: number, width: number, gap: number, fraction: number, color: string): SVGElement | null {
  if (fraction <= 0) return null;
  const capAngle = Math.asin(Math.min(.99, width / (2 * radius))) * 180 / Math.PI;
  const available = Math.max(.01, 360 - gap - 2 * capAngle);
  const sweep = Math.min(available, available * fraction);
  if (gap === 0 && fraction >= .99999) return svgElement(doc, 'circle',
    { cx: 30, cy: 30, r: radius, fill: 'none', stroke: color, 'stroke-width': width });
  const point = (angle: number) => {
    const a = angle * Math.PI / 180;
    return { x: 30 + radius * Math.cos(a), y: 30 + radius * Math.sin(a) };
  };
  const start = -90 + gap / 2 + capAngle;
  const a = point(start), b = point(start + sweep);
  return svgElement(doc, 'path', {
    d: 'M ' + a.x + ' ' + a.y + ' A ' + radius + ' ' + radius +
      ' 0 ' + (sweep > 180 ? 1 : 0) + ' 1 ' + b.x + ' ' + b.y,
    fill: 'none', stroke: color, 'stroke-width': width,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  });
}

function readableInk(face: string): string {
  const colors = rgb(face);
  return colors && colors[0] * .2126 + colors[1] * .7152 + colors[2] * .0722 < 145
    ? '#f3f0f6' : '#221d29';
}

export function renderFocusOrbPreview(
  container: HTMLElement, input: FocusOrbPreviewModel, dark: boolean,
): SVGSVGElement {
  const doc = container.ownerDocument;
  const { size, followTheme } = {
    size: normalizeFocusOrbSize(input.size),
    followTheme: input.followTheme,
  };
  const a = normalizeFocusOrbAppearance(input.appearance);
  const themeAccent = container.win.getComputedStyle(doc.body).getPropertyValue('--interactive-accent').trim() || '#8269b7';
  const face = followTheme ? (dark ? '#292832' : '#fffefc') : a.faceColor;
  const progressColor = followTheme ? themeAccent : a.progressColor;
  const trackColor = followTheme
    ? mix(progressColor, dark ? '#585361' : face, .19) : a.trackColor;
  const outerColor = followTheme ? mix(progressColor, face, .35) : a.outerColor;
  const radius = a.innerRadius;
  const width = a.innerStroke;
  const faceRadius = focusOrbFaceRadius(a);
  const svg = svgElement(doc, 'svg', {
    viewBox: '0 0 60 60', width: size, height: size,
    role: 'img', 'aria-label': t('settings.clockPreview', { time: input.clock || '24:17' }),
    'data-face-radius': faceRadius.toFixed(2),
    'data-outer-visible': String(a.outerVisible),
  });
  svg.classList.add('sws-focus-orb-preview');
  svg.append(svgElement(doc, 'circle', { cx: 30, cy: 30, r: faceRadius, fill: face }));
  if (a.outerVisible) svg.append(svgElement(doc, 'circle', {
    cx: 30, cy: 30, r: a.outerRadius, fill: 'none', stroke: outerColor, 'stroke-width': a.outerStroke,
  }));
  const track = strokeArc(doc, radius, width, a.angularGapDegrees, 1, trackColor);
  if (track) {
    track.setAttribute('opacity', (a.unfilledTrackOpacity / 100).toFixed(2));
    svg.append(track);
  }
  const filled = strokeArc(doc, radius, width, a.angularGapDegrees,
    Math.max(0, Math.min(1, (input.remainingPercent ?? 47) / 100)), progressColor);
  if (filled) svg.append(filled);

  const tomato = svgElement(doc, 'text', {
    x: 30, y: a.iconTop + a.iconSize * .87,
    'font-size': a.iconSize, 'text-anchor': 'middle',
    'font-family': '"Segoe UI Emoji",sans-serif',
  });
  tomato.textContent = '🍅';
  if (input.iconImage) svg.append(svgElement(doc, 'image', {
    href: input.iconImage, x: 30 - a.iconSize / 2, y: a.iconTop, width: a.iconSize, height: a.iconSize,
  }));
  else svg.append(tomato);
  const font = normalizeFocusFontFamily(input.numericFont, DEFAULT_FOCUS_NUMERIC_FONT);
  const clock = svgElement(doc, 'text', {
    x: 30, y: a.clockVisualCenterY, 'text-anchor': 'middle',
    'dominant-baseline': 'central', fill: readableInk(face),
    'font-family': font, 'font-size': a.clockRequestedSize,
    'font-weight': a.clockWeight, 'letter-spacing': '-.045em',
  });
  clock.textContent = input.clock || '24:17';
  svg.append(clock);
  container.replaceChildren(svg);
  // Measure glyph ink after inserting it. A font switch must not put either
  // lower corner outside the safe circle (the previous CSS layout did).
  const safe = Math.max(11, radius - width / 2 - 1.2);
  const fit = () => {
    for (let iteration = 0; iteration < 8; iteration++) {
      const b = clock.getBBox();
      if (!b.width || !b.height) return;
      const far = Math.hypot(b.width / 2, Math.abs(a.clockVisualCenterY - 30) + b.height / 2);
      if (far <= safe + .05) break;
      const current = Number(clock.getAttribute('font-size'));
      clock.setAttribute('font-size', String(Math.max(10, current * Math.min(.98, (safe - .1) / far))));
    }
    const b = clock.getBBox();
    if (b.width > 0) {
      clock.setAttribute('x', String(30 + (30 - (b.x + b.width / 2))));
      clock.setAttribute('y', String(a.clockVisualCenterY + (a.clockVisualCenterY - (b.y + b.height / 2))));
    }
  };
  if (svg.isConnected) fit();
  // Hidden panes have zero metrics until selected. This also handles late font
  // availability without storing a calculated font size as a user preference.
  void doc.fonts?.ready.then(() => { if (svg.isConnected) fit(); });
  return svg;
}
