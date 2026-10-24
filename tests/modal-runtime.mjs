// Behavioral DOM/Obsidian adapter. Geometry still requires a browser/Obsidian fixture.
export class Element {
  children = []; listeners = {}; attributes = {}; dataset = {}; value = ""; checked = false; disabled = false;
  style = { values: {}, setProperty(name, value) { this.values[name] = value; } }; scrollHeight = 48; isConnected = true; className = "";
  constructor(tag = "div", options = {}) { this.tagName = tag; this.text = options.text || ""; this.value = options.value || ""; this.className = options.cls || ""; Object.entries(options.attr || {}).forEach(([name, value]) => this.setAttr(name, value)); this.type = options.type || ""; }
  // Legacy tests read attrs, while production paths must use standard DOM APIs.
  get attrs() { return this.attributes; }
  set attrs(value) { this.attributes = value || {}; }
  createEl(tag, options) { return this.appendChild(new Element(tag, options)); }
  createDiv(options = {}) { return this.createEl("div", typeof options === "string" ? { cls: options } : options); }
  createSpan(options = {}) { return this.createEl("span", options); }
  appendChild(child) { this.children.push(child); return child; }
  empty() { this.children = []; }
  addClass(...names) { this.className += " " + names.join(" "); }
  toggleClass(name, on) { this.className = this.className.split(" ").filter((item) => item !== name).concat(on ? [name] : []).join(" "); }
  setText(text) { this.text = text; return this; }
  setAttr(name, value) { this.attributes[name] = String(value); if (name.startsWith("data-")) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(name, handler) { (this.listeners[name] ||= []).push(handler); }
  async fire(name) { for (const handler of this.listeners[name] || []) await handler({ target: this, preventDefault() {} }); await new Promise((resolve) => setImmediate(resolve)); }
  focus() {} select() {} remove() {}
}
export function elements(root) { return [root, ...root.children.flatMap(elements)]; }
export function find(root, predicate) { const item = elements(root).find(predicate); if (!item) throw new Error("DOM control not found"); return item; }
export const opened = [];
class Modal { constructor(app) { this.app = app; this.contentEl = new Element(); this.modalEl = new Element(); } open() { opened.push(this); this.onOpen?.(); } close() { this.closed = true; } }
class Setting {
  constructor(parent) { this.row = parent.createDiv("setting-item"); this.settingEl = this.row; }
  setName(value) { this.row.attrs.label = value; return this; } setDesc(value) { this.row.attrs.description = value; return this; }
  control(tag, callback) {
    const inputEl = this.row.createEl(tag);
    const component = {
      inputEl, buttonEl: inputEl,
      setValue(value) { inputEl.value = value; inputEl.checked = value; return this; },
      setPlaceholder() { return this; }, setDisabled(value) { inputEl.disabled = value; return this; },
      setButtonText(value) { inputEl.text = value; return this; }, setCta() { return this; }, setWarning() { return this; },
      addOption(value, text) { inputEl.createEl("option", { value, text }); return this; },
      onChange(handler) { inputEl.addEventListener(tag === "input" ? "input" : "change", () => handler(inputEl.value)); return this; },
      onClick(handler) { inputEl.addEventListener("click", handler); return this; }
    };
    callback(component); return this;
  }
  addText(fn) { return this.control("input", fn); } addTextArea(fn) { return this.control("textarea", fn); }
  addDropdown(fn) { return this.control("select", fn); } addToggle(fn) { return this.control("input", fn); }
  addButton(fn) { return this.control("button", fn); }
}
export const obsidian = new Proxy({
  Modal,
  Setting,
  TFile: class {},
  Notice: class { constructor(message) { this.message = message; } },
  getIconIds: () => ["activity", "book-open", "folder-kanban", "flask-conical", "rocket"],
  setIcon: (element, icon) => { element.attrs.icon = icon; }
}, { get(target, name) { return target[name] || class {}; } });
