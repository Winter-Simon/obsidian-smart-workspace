import type { DiaryInput, DiaryOffer, DiaryResult } from './diary-prompt';

/** Keep this function self-contained. The sandboxed native card gets the same DOM renderer as the modal. */
export function mountDiaryPicker(root: HTMLElement, offer: DiaryOffer,
  reflect: () => string, preview: (input: DiaryInput) => void, changed: (ready: boolean, expanded: boolean) => void,
  create = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '') => parent.createEl(tag, { text })) {
  const win = root.ownerDocument.defaultView;
  if (!win) throw new Error('Missing diary window');
  const labels = offer.labels;
  root.replaceChildren();
  root.classList.add('sws-diary-picker');
  const question = create(root, 'label');
  question.hidden = offer.required;
  const checkbox = create(question, 'input');
  checkbox.type = 'checkbox';
  checkbox.checked = offer.required || offer.automatic;
  create(question, 'span', offer.automatic ? labels.auto : labels.also);
  const skip = create(root, 'button', labels.skip);
  skip.type = 'button';
  skip.hidden = !offer.automatic;
  const pending = create(root, 'small', labels.pending);
  pending.hidden = !offer.needsConfirmation;
  const panel = create(root, 'div');
  const options = create(panel, 'div');
  const where = create(options, 'select');
  where.setAttribute('aria-label', labels.location);
  for (const [value, label] of [['obsidian',labels.host], ['custom',labels.custom], ['root',labels.root]]) {
    create(where,'option',label).value = value;
  }
  where.value = offer.choice.location;
  const folder = create(options, 'input');
  folder.type = 'text';
  folder.setAttribute('aria-label',labels.folder);
  folder.placeholder = labels.folder;
  folder.value = offer.choice.folder;
  const section = create(panel, 'select');
  section.setAttribute('aria-label', labels.choose);
  section.hidden = true;
  const body = create(panel, 'div');
  body.className = 'sws-diary-preview';
  body.setAttribute('role','status');
  const refresh = create(panel, 'button', labels.refresh);
  refresh.type = 'button';
  let token: string | undefined;
  let revision = 0;
  let timer: number | undefined;
  const sync = () => {
    panel.hidden = !checkbox.checked;
    folder.hidden = where.value !== 'custom';
    pending.hidden = !offer.needsConfirmation || checkbox.checked;
    skip.hidden = !offer.automatic || !checkbox.checked;
    changed(!checkbox.checked || !!token, checkbox.checked);
  };
  const paint = (result: DiaryResult) => {
    if (revision !== result.revision || !checkbox.checked) return;
    token = result.token;
    body.textContent = result.text;
    const line = section.value;
    section.replaceChildren();
    section.hidden = !result.sections?.length;
    if (result.sections?.length) {
      create(section,'option',labels.choose).value = '';
      for (const item of result.sections) create(section,'option',item.text).value = String(item.line);
      section.value = line;
    }
    refresh.hidden = false;
    sync();
  };
  const update = (delay = 0) => {
    win.clearTimeout(timer);
    revision++;
    token = undefined;
    body.textContent = labels.busy;
    refresh.hidden = true;
    sync();
    if (!checkbox.checked) return;
    const input: DiaryInput = { revision, location: where.value as DiaryInput['location'],
      folder: folder.value, reflection: reflect(), section: section.value === '' ? undefined : Number(section.value) };
    if (delay) timer = win.setTimeout(() => preview(input), delay);
    else preview(input);
  };
  where.onchange = () => { section.value = ''; update(); };
  folder.oninput = () => { section.value = ''; update(160); };
  section.onchange = () => update();
  checkbox.onchange = () => update();
  skip.onclick = () => { checkbox.checked = false; update(); };
  refresh.onclick = () => { section.value = ''; update(); };
  if (offer.initial) paint(offer.initial); else sync();
  return {
    paint, token: () => checkbox.checked ? token : undefined,
    ready: () => !checkbox.checked || !!token, enabled: () => checkbox.checked,
    refresh: () => update(), reflect: () => { if (checkbox.checked) update(150); },
    dispose: () => { revision++; win.clearTimeout(timer); },
  };
}
export type DiaryPicker = ReturnType<typeof mountDiaryPicker>;
