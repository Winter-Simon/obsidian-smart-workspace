// @ts-check
/// <reference types="chrome" />
const app = document.getElementById("app");
const key = document.getElementById("key");
const enabled = document.getElementById("enabled");
const statusEl = document.getElementById("status");
const save = document.getElementById("save");
if (!(app instanceof HTMLSelectElement) || !(key instanceof HTMLInputElement) ||
    !(enabled instanceof HTMLInputElement) || !statusEl || !save) throw new Error("Missing pairing form");

void chrome.storage.local.get(["app", "key", "enabled"]).then(saved => {
  app.value = saved.app === "chrome" || saved.app === "msedge" ? saved.app : "";
  key.value = typeof saved.key === "string" ? saved.key : "";
  enabled.checked = saved.enabled === true;
}).catch(() => { statusEl.textContent = "读取配对设置失败。"; });
const savePairing = async () => {
  const value = key.value.trim().toLowerCase();
  if (enabled.checked && !["chrome", "msedge"].includes(app.value)) { statusEl.textContent = "请选择当前浏览器。"; return; }
  if (enabled.checked && !/^[a-f0-9]{64}$/.test(value)) { statusEl.textContent = "请输入有效的 64 位配对密钥。"; return; }
  try {
    await chrome.storage.local.set({ app: app.value, key: value, enabled: enabled.checked });
    statusEl.textContent = "已保存。";
  } catch { statusEl.textContent = "保存失败，请重试。"; }
};
save.addEventListener("click", () => { void savePairing(); });
