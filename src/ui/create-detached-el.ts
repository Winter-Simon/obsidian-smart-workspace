/** Create an unattached element in the requested document, even when a different Obsidian window is active. */
export function createDetachedEl<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K): HTMLElementTagNameMap[K] {
  const view = doc.defaultView;
  if (typeof view?.createEl === "function") return view.createEl(tag);
  // Inert documents and plain iframe realms have no Obsidian globals.
  return doc.importNode(createEl(tag), false);
}

export function createDetachedSvg<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K): SVGElementTagNameMap[K] {
  const view = doc.defaultView;
  if (typeof view?.createSvg === "function") return view.createSvg(tag);
  return doc.importNode(createSvg(tag), false);
}
