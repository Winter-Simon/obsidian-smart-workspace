import { bindDeferredWidth } from './deferred-width';

/** Keep the adjacent task workspace at its current layout while moving it.
 * Only the note needs to wrap during a drag. Its final width is saved once. */
export function bindContextWidth(
  { splitter: handle, layout, rail, body, toggle, workbench }: {
    splitter: HTMLElement; layout: HTMLElement; rail: HTMLElement;
    body: HTMLElement; toggle: HTMLElement; workbench: HTMLElement;
  },
  saved: () => number, commit: (width: number) => void,
) {
  const paint = (width: number) => layout.style.setProperty('--sw-context-width', width + 'px');
  let start = 0;
  const clear = () => {
    layout.classList.remove('is-context-resizing');
    body.style.removeProperty('width');
    for (const part of [handle, toggle, workbench]) part.style.removeProperty('translate');
  };
  paint(saved());
  handle.setAttribute('aria-valuenow', String(saved()));
  return bindDeferredWidth(handle, {
    bounds: () => {
      const max = Math.min(560, Math.floor(layout.clientWidth * .46));
      start = rail.getBoundingClientRect().width;
      return { min: Math.min(172, max), max, width: start };
    },
    preview: width => {
      if (!layout.classList.contains('is-context-resizing')) layout.classList.add('is-context-resizing');
      body.style.width = width + 'px';
      const offset = (width - start) + 'px';
      handle.style.translate = toggle.style.translate = workbench.style.translate = offset;
    },
    restore: clear,
    commit: width => {
      clear();
      paint(width);
      if (width !== saved()) commit(width);
    },
  });
}
