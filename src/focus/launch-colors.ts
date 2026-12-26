import { createDetachedEl } from '../ui/create-detached-el';

function channels(value: string) {
  if (/^#[\da-f]{6}$/i.test(value)) return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
  const rgb = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/i.exec(value);
  return rgb?.slice(1).map(Number).filter(v => v <= 255);
}

function luminance(rgb: number[]): number {
  return rgb.reduce((sum, n, i) => {
    const value = n / 255;
    const linear = value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    return sum + linear * [.2126, .7152, .0722][i];
  }, 0);
}

/** Keep the workspace color on surfaces and adjust the ink only when
 * needed for the most saturated (hovered) background. */
export function focusLaunchColors(config: string | undefined, dark: boolean, host?: string) {
  const fallback = dark ? '#a69dff' : '#140bc0';
  let accent = config === '' ? host?.trim() : config;
  if (!accent || accent === '#140bc0' || channels(accent)?.length !== 3) accent = fallback;
  const rgb = channels(accent)!;
  const surface = dark ? [32, 33, 36] : [255, 255, 255];
  const base = luminance(rgb.map((n, i) => .14 * n + .86 * surface[i]));
  let ink = rgb;
  for (let step = 1; step <= 20; step++) {
    const l = luminance(ink);
    if ((Math.max(l, base) + .05) / (Math.min(l, base) + .05) >= 4.5) break;
    ink = rgb.map(n => Math.round(n + ((dark ? 255 : 0) - n) * step / 20));
  }
  return { accent, ink: '#' + ink.map(v => v.toString(16).padStart(2, '0')).join('') };
}

export function readFocusLaunchColors(doc: Document, setting?: string) {
  const dark = doc.body.classList.contains('theme-dark');
  if (setting !== '' || !doc.defaultView) return focusLaunchColors(setting, dark);
  // Resolve theme variables in Obsidian before crossing the window boundary.
  const probe = createDetachedEl(doc, 'span');
  probe.hidden = true;
  probe.addClass('sws-focus-launch-accent-probe');
  doc.body.append(probe);
  try {
    return focusLaunchColors(setting, dark, doc.defaultView.getComputedStyle(probe).color);
  } finally {
    probe.remove();
  }
}
