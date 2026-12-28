import { t } from '../i18n/messages';
import { normalizeProjectTone, type ProjectTone } from '../settings/model';
import { createProjectDataDialog, projectSegments } from './project-data-controls';

const labels = { default: 'projects.toneDefault', theme: 'projects.toneTheme', custom: 'projects.toneCustom' } as const;
export function projectToneLabel(tone: ProjectTone) {
  return tone.mode === 'custom' ? tone.color.toUpperCase() : t(labels[tone.mode]);
}

/** Do not replace the workspace accent. The preview can itself live inside a customized project. */
export function applyProjectTone(host: HTMLElement, tone: ProjectTone) {
  const color = tone.mode === 'theme' ? 'var(--sws-project-theme, var(--color-accent, var(--interactive-accent)))'
    : tone.mode === 'custom' ? tone.color : 'initial';
  host.style.setProperty('--sws-project-tone', color);
}

function projectSwatch(host: HTMLElement) {
  const preview = host.createDiv({ cls: 'sws-project-tone-preview', attr: { 'aria-hidden': 'true' } });
  const bars = preview.createDiv('sws-tone-bars');
  for (const height of [36, 65, 48, 86, 62, 100]) bars.createSpan().style.height = height + '%';
  const line = preview.createSvg('svg', { cls: 'sws-tone-trend', attr: { viewBox: '0 0 104 48' } });
  const points = [[5,36], [29,18], [52,26], [75,10], [99,17]];
  line.createSvg('polyline', { attr: { points: points.map(p => p.join(',')).join(' '), fill: 'none' } });
  for (const [cx, cy] of points) line.createSvg('circle', { attr: { cx, cy, r: 3 } });
  const ring = preview.createSvg('svg', { cls: 'sws-tone-ring', attr: { viewBox: '0 0 48 48' } });
  for (const length of [100, 70]) ring.createSvg('circle', { attr: {
    cx: 24, cy: 24, r: 19, pathLength: 100, 'stroke-dasharray': length + ' 100', transform: 'rotate(-90 24 24)',
  } });
  return preview;
}

export function openProjectTone(host: HTMLElement, anchor: HTMLElement, current: ProjectTone,
  save: (tone: ProjectTone) => Promise<boolean>) {
  const draft = normalizeProjectTone(current);
  const modal = createProjectDataDialog(host);
  const { dialog, body } = modal;
  dialog.classList.add('sws-project-tone-dialog');
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  body.createDiv({ cls: 'sws-tone-scope', text: t('projects.toneScope') });
  const form = body.createEl('form');
  const choices = form.createEl('fieldset');
  projectSegments(choices, t('projects.pageColors'),
    (['default', 'theme', 'custom'] as const).map(id => ({ id, label: t(labels[id]) })),
    draft.mode, mode => { draft.mode = mode; render(); });
  const preview = projectSwatch(choices);
  const hint = choices.createDiv('sws-tone-hint');
  const controls = choices.createDiv('sws-tone-custom');
  const picker = controls.createEl('input', { attr: { type: 'color', 'aria-label': t('projects.tonePick'), title: t('projects.tonePick') } });
  const hex = controls.createEl('input', { attr: { type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off',
    'aria-label': t('projects.toneHex'), placeholder: '#2C7887' } });
  const palette = controls.createDiv('sws-tone-presets');
  const swatches = ['#2c7887', '#5173bc', '#8c63b3', '#bd5978', '#bb733f', '#478965'].map(color => {
    const button = palette.createEl('button', { attr: { type: 'button', title: color.toUpperCase(),
      'aria-label': t('projects.tonePick') + ' ' + color.toUpperCase() } });
    button.style.setProperty('--swatch', color);
    button.onclick = () => { draft.color = color; render(); };
    return { button, color };
  });
  const error = form.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
  const actions = form.createDiv('sws-project-data-dialog-actions');
  const cancel = actions.createEl('button', { text: t('create.cancel'), attr: { type: 'button' } });
  const submit = actions.createEl('button', { cls: 'mod-cta', text: t('create.save'), attr: { type: 'submit' } });
  cancel.onclick = modal.close;
  function render(typing = false) {
    controls.hidden = draft.mode !== 'custom';
    hint.hidden = !controls.hidden;
    if (controls.hidden) hint.setText(t(draft.mode === 'theme' ? 'projects.toneLinked' : 'projects.toneAdaptive'));
    if (!typing) hex.value = draft.color.toUpperCase();
    const valid = /^#?[0-9a-f]{6}$/i.test(hex.value.trim());
    if (valid) draft.color = '#' + hex.value.trim().slice(-6).toLowerCase();
    hex.setAttribute('aria-invalid', String(!valid));
    error.setText(valid ? '' : t('projects.toneInvalid'));
    submit.disabled = !valid;
    picker.value = draft.color;
    for (const swatch of swatches) swatch.button.setAttribute('aria-pressed', String(swatch.color === draft.color));
    applyProjectTone(preview, draft);
  }
  picker.onchange = picker.oninput = () => { draft.color = picker.value; render(); };
  hex.oninput = () => render(true);
  hex.onfocus = () => hex.select();
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (draft.mode === current.mode && draft.color === current.color) { modal.close(); return; }
    modal.setBusy(true);
    choices.disabled = cancel.disabled = submit.disabled = true;
    try {
      if (await save({ ...draft })) { modal.close(); return; }
    } catch { /* Keep the draft and allow retry on a failed settings write. */ }
    modal.setBusy(false);
    choices.disabled = cancel.disabled = submit.disabled = false;
    error.setText(t('projects.viewSavedError'));
    submit.focus();
  };
  render();
  modal.open(t('projects.pageColors'), anchor, choices.querySelector<HTMLElement>('[aria-pressed=true]')!);
}
