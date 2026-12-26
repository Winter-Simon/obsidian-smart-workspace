import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';

/** Original Today view constructors. Only DOM belongs here; queries, drafts,
 * pending intents and commands remain with each explicit runtime adapter. */
export function createTodayLayout(root: HTMLElement) {
  const layout = root.createDiv("sws-r1-today-layout");
  const main = layout.createDiv("sws-r1-today-main");
  const header = main.createDiv("sws-r1-today-header");
  const heading = header.createDiv("sws-r1-today-heading");
  const pageTitle = heading.createEl("h2", { text: t('navigation.today'), cls: "sws-r1-today-title" });
  return { layout, main, header, heading, pageTitle };
}

export function createTodayCapture(main: HTMLElement) {
  const create = main.createDiv("sws-r1-today-create");
  const form = create.createEl("form", { cls: "sws-r1-inline-create sws-r1-today-quick-add" });
  const addIcon = form.createSpan({ cls: "sws-r1-today-add-icon", attr: { "aria-hidden": "true" } });
  setIcon(addIcon, "plus");
  const input = form.createEl("input", { type: "text", attr: {
    "aria-label": t('tasks.newToday'), maxlength: "500"
  }, placeholder: t('tasks.create') });
  const submit = form.createEl("button", { cls: "sws-r1-today-add-submit",
    attr: { type: "submit", "aria-label": t('tasks.addToday') } });
  setIcon(submit, "arrow-up");
  const errorFeedback = create.createDiv({ cls: "sws-r1-today-create-error",
    attr: { role: "alert", "aria-live": "polite" } });
  const retry = create.createEl("button", {
    cls: "sws-r1-today-create-retry", text: t('tasks.retryCreate'), attr: { type: "button" }
  });
  retry.hidden = true;
  return { create, form, input, submit, errorFeedback, retry };
}

export function createTodayInspectorPane(layout: HTMLElement) {
  const split = layout.createDiv("sws-r1-today-resize-handle");
  split.setAttr("role", "separator");
  split.setAttr("aria-label", t('tasks.resizeInspector'));
  split.setAttr("aria-orientation", "vertical");
  split.setAttr("tabindex", "0");
  const inspector = layout.createEl("aside", { cls: "sws-r1-today-side", attr: { "aria-label": t('tasks.inspectorTitle') } });
  return { split, inspector };
}
