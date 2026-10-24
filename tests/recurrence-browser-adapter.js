// Browser fixture adapter: real DOM and plugin CSS, with a minimal Obsidian host surface.
for (const [name, implementation] of Object.entries({
  createEl(tag, options = {}) { const node = document.createElement(tag); if (options.text !== undefined) node.textContent = options.text; if (options.cls) node.className = options.cls; if (options.type) node.type = options.type; if (options.value !== undefined) node.value = options.value; for (const [key, value] of Object.entries(options.attr || {})) node.setAttribute(key, value); this.appendChild(node); return node; },
  createDiv(options = {}) { return this.createEl("div", typeof options === "string" ? { cls: options } : options); },
  createSpan(options = {}) { return this.createEl("span", options); },
  empty() { this.replaceChildren(); }, addClass(...names) { this.classList.add(...names); }, removeClass(...names) { this.classList.remove(...names); },
  toggleClass(name, value) { this.classList.toggle(name, value); }, setText(text) { this.textContent = text; }, setAttr(name, value) { this.setAttribute(name, value); }
})) HTMLElement.prototype[name] = implementation;
class Modal {
  constructor(app) { this.app = app; this.modalEl = document.createElement("section"); this.modalEl.className = "modal"; this.contentEl = this.modalEl.createDiv("modal-content"); }
  open() { document.querySelector("#fixture").appendChild(this.modalEl); this.onOpen?.(); }
  close() { this.modalEl.remove(); }
}
class Setting {
  constructor(parent) { this.settingEl = parent.createDiv("setting-item"); this.info = this.settingEl.createDiv("setting-item-info"); this.controlEl = this.settingEl.createDiv("setting-item-control"); }
  setName(name) { this.info.createDiv({ text: name }); return this; } setDesc(text) { this.info.createEl("small", { text }); return this; }
  control(tag, fn, type) {
    const node = this.controlEl.createEl(tag, { type });
    const control = { inputEl: node, buttonEl: node,
      setValue(value) { node.value = value; node.checked = value; return this; }, setPlaceholder(value) { node.placeholder = value; return this; },
      setDisabled(value) { node.disabled = value; return this; }, setButtonText(text) { node.textContent = text; return this; }, setCta() { node.classList.add("mod-cta"); return this; }, setWarning() { return this; },
      addOption(value, text) { node.createEl("option", { value, text }); return this; },
      onChange(handler) { node.addEventListener(type === "checkbox" || tag === "select" ? "change" : "input", () => handler(type === "checkbox" ? node.checked : node.value)); return this; },
      onClick(handler) { node.addEventListener("click", handler); return this; } };
    fn(control); return this;
  }
  addText(fn) { return this.control("input", fn, "text"); } addTextArea(fn) { return this.control("textarea", fn); }
  addButton(fn) { return this.control("button", fn, "button"); } addDropdown(fn) { return this.control("select", fn); } addToggle(fn) { return this.control("input", fn, "checkbox"); }
}
window.fixtureObsidian = new Proxy({ Modal, Setting, Notice: class { constructor(message) { window.fixtureNotice = String(message); } }, setIcon(node, name) { node.dataset.icon = name; }, normalizePath: (path) => path, parseYaml: () => ({}) }, { get(target, name) { return target[name] || class {}; } });
