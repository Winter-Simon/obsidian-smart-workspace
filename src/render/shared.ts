import { createIconButton, createStatusBadge } from "../ui/primitives";

export interface CardFrame {
  card: HTMLElement;
  head: HTMLElement;
  tools: HTMLElement;
  body: HTMLElement;
}

export function createCard(parent: HTMLElement, title: string, count?: string, extraClass = ""): CardFrame {
  const card = parent.createDiv(`smart-homepage-card${extraClass ? ` ${extraClass}` : ""}`);
  const head = card.createDiv("smart-homepage-card-head");
  const heading = head.createDiv("smart-homepage-card-heading");
  heading.createEl("h2", { text: title });
  if (count) createStatusBadge(heading, { text: count, tone: "neutral", className: "smart-homepage-pill" });
  const tools = head.createDiv("smart-homepage-card-tools");
  const body = card.createDiv("smart-homepage-card-body");
  return { card, head, tools, body };
}

export function iconButton(parent: HTMLElement, icon: string, label: string, className = ""): HTMLButtonElement {
  return createIconButton(parent, {
    icon,
    label,
    className: `smart-homepage-icon-button${className ? ` ${className}` : ""}`
  });
}
