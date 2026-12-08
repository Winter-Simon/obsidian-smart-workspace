// @ts-check
/// <reference types="chrome" />
const app = window.document.querySelector("select");
const key = window.document.querySelector("input");
const statusEl = window.document.getElementById("status");
const badge = window.document.getElementById("badge");
const verification = window.document.getElementById("verification");
const code = window.document.querySelector("output");
/** @param {string} id */
function button(id) {
  const el = window.document.getElementById(id);
  if (!(el instanceof HTMLButtonElement)) throw new Error("Missing button");
  return el;
}
const connect = button("connect"), save = button("save"), toggle = button("toggle"), forget = button("forget");
if (!app || !key || !code || !verification || !statusEl || !badge) throw new Error("Missing pairing controls");
const area = window.chrome.storage.local;
const pairingKeyPattern = /^[a-f0-9]{64}$/;
/** @param {boolean} busy */
function setBusy(busy) {
  for (const control of [connect, save, toggle, forget, app]) if (control) control.disabled = busy;
}
async function refresh() {
  const saved = await area.get(["key", "app", "enabled"]);
  const paired = typeof saved.key === "string" && pairingKeyPattern.test(saved.key);
  if (!badge || !app) return;
  const agent = /** @type {Navigator & {userAgentData?: {brands: {brand:string}[]}}} */ (window.navigator);
  app.value = saved.app === "chrome" || saved.app === "msedge" ? saved.app
    : agent.userAgentData?.brands.some(item => item.brand === "Microsoft Edge") ? "msedge" : "chrome";
  toggle.hidden = forget.hidden = !paired;
  toggle.textContent = saved.enabled ? "暂停识别" : "恢复识别";
  badge.textContent = paired ? (saved.enabled ? "已配对" : "已暂停") : "未配对";
  connect.textContent = paired ? "重新连接" : "请求连接";
}
/** @param {() => Promise<void>} action */
async function run(action) {
  setBusy(true);
  try { await action(); }
  catch { if (statusEl) statusEl.textContent = "连接未完成。请在工作台重新点击「连接浏览器」，然后重试。"; }
  finally {
    if (verification) verification.hidden = true;
    setBusy(false);
    await refresh();
  }
}
connect.onclick = () => { void run(async () => {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,"0")).join("");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  code.value = Array.from(digest.slice(0,4), b => b.toString(16).padStart(2,"0")).join("").toUpperCase();
  const browser = app.value;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const response = await window.fetch("http://127.0.0.1:47832/pair/" + browser, {
      method:"POST", headers:{Authorization:"Bearer " + token}, credentials:"omit", redirect:"error",
      cache:"no-store", signal:AbortSignal.timeout(2500)
    });
    if (response.status === 202) {
      verification.hidden = false;
      statusEl.textContent = "等待工作台确认。";
      await new Promise(resolve => window.setTimeout(resolve, 700));
      continue;
    }
    if (!response.ok) throw new Error("Pairing declined");
    /** @type {unknown} */
    const reply = await response.json();
    if (!reply || typeof reply !== "object" || !("key" in reply) || typeof reply.key !== "string" || !pairingKeyPattern.test(reply.key)) throw new Error("Invalid reply");
    await area.set({app:browser,key:reply.key,enabled:true});
    statusEl.textContent = "配对已保存。返回工作台查看连接检测结果。";
    return;
  }
  statusEl.textContent = "请求已过期。请从工作台重新发起。";
}); };
save.onclick = () => { void run(async () => {
  const value = key.value.trim().toLowerCase();
  if (!pairingKeyPattern.test(value)) { statusEl.textContent = "请输入工作台生成的 64 位密钥。"; return; }
  await area.set({app:app.value,key:value,enabled:true});
  key.value = "";
  statusEl.textContent = "已保存。请在工作台点击「测试连接」。";
}); };
toggle.onclick = () => { void run(async () => {
  const saved = await area.get("enabled");
  await area.set({enabled:saved.enabled !== true});
  statusEl.textContent = saved.enabled === true ? "已暂停网站识别。" : "已恢复网站识别。";
}); };
forget.onclick = () => { void run(async () => {
  await area.remove(["enabled","key","app"]);
  key.value = "";
  statusEl.textContent = "此浏览器已解除配对。";
}); };
void run(async () => {
  if (window.location.hash === "#connect") statusEl.textContent = "工作台已发起连接。请确认当前浏览器后点击请求连接。";
});
