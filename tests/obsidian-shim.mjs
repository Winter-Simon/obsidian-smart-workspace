export class App {}
export class Component { addChild(child){return child;} removeChild(){} }
export function renderMath(source,display){return {textContent:source,display};}
export async function finishRenderMath(){}
export class Plugin {}
export class ItemView {}
export class WorkspaceLeaf {}
export class MarkdownPostProcessorContext {}
export class Notice {
  constructor(message) {
    this.message = message;
  }
}
export class Modal {
  constructor(app) {
    this.app = app;
    this.contentEl = createElement("div");
  }
  open() {}
  close() {}
}
export class PluginSettingTab {}
export class Setting {
  constructor(containerEl) {
    this.containerEl = containerEl;
  }
  setName() { return this; }
  setDesc() { return this; }
  addText(fn) { fn(createTextComponent()); return this; }
  addTextArea(fn) { fn(createTextAreaComponent()); return this; }
  addToggle(fn) { fn(createToggleComponent()); return this; }
  addDropdown(fn) { fn(createDropdownComponent()); return this; }
  addButton(fn) { fn(createButtonComponent()); return this; }
  addExtraButton(fn) { fn(createButtonComponent()); return this; }
}
export class SuggestModal {
  constructor(app) {
    this.app = app;
  }
  open() {}
  close() {}
}
export class AbstractInputSuggest {}
export class ButtonComponent {}
export class TFile {}
export class TFolder {}
export class TextAreaComponent {}
export class TextComponent {}
export class Menu {
  addItem() { return this; }
}
export const MarkdownRenderer = {
  async render() {}
};
export function normalizePath(path) {
  return String(path).replace(/\\/g, "/").replace(/\/+/g, "/");
}
export function parseYaml(source) {
  const result = {};
  for (const line of String(source).split(/\r?\n/)) {
    const match = /^([^:#\n]+):\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const key = match[1].trim();
    const raw = match[2].trim();
    if (raw === "true") result[key] = true;
    else if (raw === "false") result[key] = false;
    else if (/^-?\d+(?:\.\d+)?$/.test(raw)) result[key] = Number(raw);
    else if (raw.startsWith("[") && raw.endsWith("]")) {
      result[key] = raw.slice(1, -1).split(",").map((part) => part.trim()).filter(Boolean);
    } else {
      result[key] = raw;
    }
  }
  return result;
}
export function setIcon() {}

function createElement(tagName) {
  return {
    tagName,
    children: [],
    classList: { add() {}, remove() {} },
    createEl(childTag, options = {}) {
      const child = createElement(childTag);
      if ("text" in options) child.text = options.text;
      this.children.push(child);
      return child;
    },
    createDiv(className = "") {
      const child = createElement("div");
      child.className = className;
      this.children.push(child);
      return child;
    },
    empty() {
      this.children = [];
    },
    setText(text) {
      this.text = text;
      return this;
    },
    addClass(...names) {
      this.className = [this.className ?? "", ...names].filter(Boolean).join(" ");
      return this;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    remove() {}
  };
}

function createTextComponent() {
  return {
    setValue() { return this; },
    onChange() { return this; },
    inputEl: createElement("input")
  };
}

function createTextAreaComponent() {
  return {
    setValue() { return this; },
    onChange() { return this; },
    inputEl: createElement("textarea")
  };
}

function createToggleComponent() {
  return {
    setValue() { return this; },
    onChange() { return this; }
  };
}

function createDropdownComponent() {
  return {
    addOption() { return this; },
    setValue() { return this; },
    onChange() { return this; }
  };
}

function createButtonComponent() {
  return {
    setButtonText() { return this; },
    setIcon() { return this; },
    setTooltip() { return this; },
    setCta() { return this; },
    onClick() { return this; }
  };
}
