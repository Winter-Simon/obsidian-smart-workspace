export function displayCardTitle(el: HTMLElement, name: string) {
  const split = /^(.+)-(\d{10,})$/.exec(name);
  el.textContent = split?.[1] ?? name;
  if (split) el.createSpan({ cls: 'sws-ov-serial', text: split[2] });
}
