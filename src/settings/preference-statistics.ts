import { t } from '../i18n/messages';
import type { PreferenceHost } from './preference-shared';
import type { PreferencePanel } from './preference-surface';
import { chartAppearance, nodeGeometry, statisticsFields, type StatisticsAppearance } from './statistics-appearance';

function preview(host: HTMLElement, scale: 1 | 4) {
  const zoom = scale === 4;
  const svg = host.createSvg('svg', { cls: 'sws-chart-sample', attr: {
    width: zoom ? 116 : 72, height: zoom ? 60 : 24, 'aria-hidden':'true',
  }});
  const line = svg.createSvg('path', { attr: {
    d: zoom ? 'M8 30H108' : 'M5 17C17 17 25 7 36 7S55 17 67 17', fill:'none', 'stroke-linecap':'round',
  }});
  const circle = svg.createSvg('circle', { attr:{ cx:zoom ? 58 : 36, cy:zoom ? 30 : 7 } });
  return (values: StatisticsAppearance) => {
    line.setAttribute('stroke-width',String(scale * values.statisticsLineWidth));
    circle.setAttribute('r',String(scale * nodeGeometry(values).radius));
    circle.setAttribute('stroke-width',String(scale * values.statisticsRingWidth));
  };
}

export function mountChartPreferences(panel: PreferencePanel, host: PreferenceHost) {
  const fold = panel.fold('prefs.chartAppearance','prefs.advanced');
  const trigger = fold.previousElementSibling!;
  const mini = trigger.createSpan('sws-chart-mini');
  trigger.querySelector('.sws-pref-pair')?.before(mini);
  const small = preview(mini,1);
  const layout = fold.createDiv('sws-chart-settings');
  const rows = layout.createDiv('sws-chart-sliders');
  const zoom = layout.createDiv('sws-chart-zoom');
  const large = preview(zoom,4);
  const inside = zoom.createSpan();
  const values = chartAppearance(host.current());
  const paint = () => {
    small(values);
    large(values);
    panel.previewSummary('prefs.chartAppearance',values);
    const diameter = nodeGeometry(values).innerDiameter;
    inside.setText(diameter < .01 ? t('prefs.trendSolid') : t('prefs.trendZoom',{value:diameter.toFixed(1)}));
  };
  for (const {key,label,min,max} of statisticsFields) {
    const row = panel.row(key,t(label),rows);
    row.addSlider(field => {
      const slider = field.sliderEl;
      field.setLimits(min,max,.1).setValue(values[key]);
      slider.setAttribute('aria-label',t(label));
      const output = row.controlEl.createEl('output');
      const show = () => {
        const value = slider.valueAsNumber.toFixed(1);
        output.setText(value+' px');
        slider.setAttribute('aria-valuetext',t('prefs.trendPixels',{value}));
      };
      show();
      slider.addEventListener('input',()=>{
        values[key] = slider.valueAsNumber;
        show();
        paint();
      });
      slider.addEventListener('change',()=>{void host.save({[key]:slider.valueAsNumber});});
    });
  }
  paint();
  panel.foldReset('prefs.chartAppearance','prefs.advanced',fold.createDiv('sws-chart-reset'));
}
