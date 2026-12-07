const app = document.getElementById("app");
const key = document.getElementById("key");
const enabled = document.getElementById("enabled");
const status = document.getElementById("status");
chrome.storage.local.get(["app", "key", "enabled"]).then(saved => {
  app.value = saved.app ?? "";
  key.value = saved.key ?? "";
  enabled.checked = saved.enabled === true;
});
document.getElementById("save").addEventListener("click", async () => {
  const value = key.value.trim().toLowerCase();
  if (enabled.checked && !["chrome", "msedge"].includes(app.value)) { status.textContent = "请选择当前浏览器。"; return; }
  if (enabled.checked && !/^[a-f0-9]{64}$/.test(value)) { status.textContent = "请输入有效的 64 位配对密钥。"; return; }
  try {
    await chrome.storage.local.set({ app: app.value, key: value, enabled: enabled.checked });
    status.textContent = "已保存。";
  } catch { status.textContent = "保存失败，请重试。"; }
});
