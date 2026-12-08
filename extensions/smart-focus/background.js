// @ts-check
/// <reference types="chrome" />
const base = "http://127.0.0.1:47831";
const iconBase = "http://127.0.0.1:47832";
/** @param {string} value */
const bytes = value => Uint8Array.from(value.match(/../g) ?? [], pair => parseInt(pair, 16));
/** @param {ArrayBuffer | Uint8Array} value */
const hex = value => Array.from(new Uint8Array(value), b => b.toString(16).padStart(2, "0")).join("");
const encoder = new TextEncoder();
const keyPattern = /^[a-f0-9]{64}$/;
let running = false, pending = false;
/** @type {number | undefined} */
let timer;
let nextDelay = 5000;
/** @param {CryptoKey} key @param {string} message */
async function hmac(key, message) {
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}
/** @param {string} path @param {Record<string, unknown>} data */
async function post(path, data, endpoint=base) {
  return self.fetch(endpoint + path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data), cache: "no-store", credentials: "omit",
    redirect: "error", signal: AbortSignal.timeout(1500)
  });
}
/** @param {Response} response @returns {Promise<Record<string, unknown> | undefined>} */
async function readReply(response) {
  /** @type {unknown} */
  const value = await response.json();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value));
}
let lastIconId="",iconRunning=false,lastIconDiagnostic="";
/** @param {string} reason */
function iconDiagnostic(reason,id=""){
  const signature=reason+":"+id;if(signature===lastIconDiagnostic)return;lastIconDiagnostic=signature;
  console.debug("[Smart Focus] favicon lookup:", reason);
}
/** @param {{url: string, favIconUrl?: string}} tab */
async function readFaviconBlob(tab){
  /** @param {string} url */
  const read=async url=>{
    try{
      const response=await self.fetch(url,{signal:AbortSignal.timeout(1500)});
      if(!response.ok)return undefined;
      const blob=await response.blob();
      return blob.size>0&&blob.size<=131072?blob:undefined;
    }catch{return undefined}
  };
  /** @param {string} pageUrl */
  const endpointFor=pageUrl=>{
    const endpoint=new URL(self.chrome.runtime.getURL("/_favicon/"));
    endpoint.searchParams.set("pageUrl",pageUrl);endpoint.searchParams.set("size","32");
    return endpoint.href;
  };
  const cached=await read(endpointFor(tab.url));
  if(cached)return cached;
  const fallback=tab.favIconUrl;
  if(typeof fallback==="string"&&fallback.length<=20000){
    if(fallback.startsWith("data:image/")){
      const inline=await read(fallback);
      if(inline)return inline;
    }else{
      try{
        const url=new URL(fallback,tab.url);
        if(url.protocol==="http:"||url.protocol==="https:"){
          const alternate=await read(endpointFor(url.href));
          if(alternate)return alternate;
        }
      }catch{ return undefined; }
    }
  }
  return undefined;
}
/** @param {Blob} blob */
async function toPngDataUrl(blob){
  if(!blob||blob.size===0||blob.size>131072)return undefined;
  let data=new Uint8Array(await blob.arrayBuffer());
  const isPng=data.length>=8&&data[0]===137&&data[1]===80&&data[2]===78&&data[3]===71;
  if(!isPng){
    if(typeof createImageBitmap!=="function"||typeof OffscreenCanvas!=="function")return undefined;
    let bitmap;
    try{
      bitmap=await createImageBitmap(blob);
      if(!bitmap.width||!bitmap.height)return undefined;
      const canvas=new OffscreenCanvas(32,32),context=canvas.getContext("2d");
      if(!context)return undefined;
      const scale=Math.min(32/bitmap.width,32/bitmap.height),width=bitmap.width*scale,height=bitmap.height*scale;
      context.clearRect(0,0,32,32);context.drawImage(bitmap,(32-width)/2,(32-height)/2,width,height);
      const normalized=await canvas.convertToBlob({type:"image/png"});
      data=new Uint8Array(await normalized.arrayBuffer());
    }catch{return undefined}
    finally{bitmap?.close?.()}
  }
  if(data.length>12000||data.length<8||data[0]!==137||data[1]!==80||data[2]!==78||data[3]!==71)return undefined;
  return "data:image/png;base64,"+btoa(String.fromCharCode(...data));
}
/** @param {CryptoKey} key @param {string} app @param {string} settingsKey */
async function fetchRequestedIcon(key,app,settingsKey){
  if(iconRunning)return;iconRunning=true;let grantedId="";
  try{
    const nonce=hex(crypto.getRandomValues(new Uint8Array(16)));
    const response=await post("/icon-probe",{app,nonce,version:self.chrome.runtime.getManifest().version,proof:await hmac(key,`icon-probe:${app}:${nonce}`)},iconBase);
    if(!response.ok)return
    const reply = await readReply(response);
    if (!reply) return;
    const {id,host,proof,kind} = reply;
    if (kind === "site-test" && typeof id === "string" && /^[a-f0-9]{32}$/.test(id)
        && proof === await hmac(key, `site-test:${app}:${nonce}:${id}`)) {
      const host = await sample();
      const current = await self.chrome.storage.local.get(["enabled", "key", "app"]);
      if (host && current.enabled === true && current.app === app && current.key === settingsKey) {
        await post("/site-test-result", { app, id, host, proof: await hmac(key, `site-result:${app}:${id}:${host}`) }, iconBase);
      }
      return;
    }
    if(kind==="pairing"){
      if(proof===await hmac(key,`pair-grant:${app}:${nonce}`))iconDiagnostic("pairing-verified");
      return;
    }
    if(typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)||id===lastIconId||typeof host!=="string"||!/^[a-z0-9.-]{1,253}$/.test(host)||proof!==await hmac(key,`icon-grant:${app}:${nonce}:${id}:${host}`))return;
    grantedId=id;
    const sibling=host.startsWith("www.")?host.slice(4):"www."+host;
    const tabs=await self.chrome.tabs.query({url:[`http://${host}/*`,`https://${host}/*`,`http://${sibling}/*`,`https://${sibling}/*`]});
    const candidates = tabs.flatMap(tab => !tab.incognito && typeof tab.url === "string"
      ? [{ url: tab.url, favIconUrl: tab.favIconUrl, active: tab.active }] : []);
    candidates.sort((a,b)=>Number(Boolean(b.active))-Number(Boolean(a.active)));
    if(!candidates.length){iconDiagnostic("no-matching-tab",id);return}
    let png;
    for(const tab of candidates.slice(0,3)){
      const blob=await readFaviconBlob(tab);
      if(blob&&(png=await toPngDataUrl(blob)))break;
    }
    if(!png){iconDiagnostic("empty-or-unsupported-icon",id);return}
    const result=await post("/icon-report",{app,id,png,proof:await hmac(key,`icon-report:${app}:${id}:${png}`)},iconBase);
    if(result.ok){lastIconId=id;lastIconDiagnostic=""}else iconDiagnostic("report-rejected",id);
  }catch{if(grantedId)iconDiagnostic("request-failed",grantedId)}finally{iconRunning=false}
}
async function sample() {
  const win = await self.chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  // The native host additionally gates by foreground process. An unfocused
  // profile must not overwrite another profile's report with a null hostname.
  if (!win || win.id == null || !win.focused) return undefined;
  const [tab] = await self.chrome.tabs.query({ active: true, windowId: win.id });
  if (!tab?.url || tab.incognito) return null;
  try {
    const url = new URL(tab.url);
    // Do not carry an allowed site's evidence across a different-host navigation.
    if(tab.pendingUrl&&new URL(tab.pendingUrl).hostname!==url.hostname)return null;
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname.toLowerCase().replace(/\.$/, "") : null;
  } catch { return null; }
}
async function cycle() {
  if (running) { pending = true; return; }
  running = true;
  let enabled = false;
  try {
    const settings = await self.chrome.storage.local.get(["enabled", "key", "app"]);
    if (settings.enabled !== true || typeof settings.key !== "string" || !keyPattern.test(settings.key) || (settings.app !== "chrome" && settings.app !== "msedge")) {
      if (timer) { self.clearTimeout(timer); timer = undefined; }
      await self.chrome.action.setBadgeText({ text: "" });
      return;
    }
    enabled = true;
    const app = settings.app;
    nextDelay = 5000;
    const key = await crypto.subtle.importKey("raw", bytes(settings.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    void fetchRequestedIcon(key,app,settings.key);
    const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
    const response = await post("/probe", { app, nonce, proof: await hmac(key, `probe:${app}:${nonce}`) });
    if (!response.ok) {
      await self.chrome.action.setBadgeText({text:response.status===409?"WAIT":response.status===403?"KEY":"…"});
      return;
    }
    const reply = await readReply(response);
    const grant = reply?.grant, proof = reply?.proof;
    if (typeof grant !== "string" || !/^[a-f0-9]{32}$/.test(grant) || proof !== await hmac(key, `grant:${app}:${nonce}:${grant}`)) throw Error("Unverified local host");
    // Only after the host proves it is the paired, active Focus session.
    nextDelay = 1000;
    const host = await sample();
    if(host===undefined){await self.chrome.action.setBadgeText({text:"WAIT"});return}
    const current = await self.chrome.storage.local.get(["enabled", "key", "app"]);
    if (!current.enabled || current.key !== settings.key || current.app !== app) return;
    const result = await post("/report", { app, grant, host, proof: await hmac(key, `report:${app}:${grant}:${host ?? ""}`) });
    await self.chrome.action.setBadgeText({ text: result.ok ? (host?"ON":"TAB") : result.status===409?"WAIT":result.status===403?"KEY":"…" });
  } catch {
    await self.chrome.action.setBadgeText({ text: "…" });
  } finally {
    running = false;
    if (timer !== undefined) self.clearTimeout(timer);
    timer = enabled ? self.setTimeout(() => { timer = undefined; void cycle(); }, nextDelay) : undefined;
    if (pending) { pending = false; void cycle(); }
  }
}
async function syncWakeAlarm() {
  const saved = await self.chrome.storage.local.get("enabled");
  if (saved.enabled === true) await self.chrome.alarms.create("smart-focus", { periodInMinutes: 0.5 });
  else await self.chrome.alarms.clear("smart-focus");
}
function start() {
  void syncWakeAlarm().catch(() => iconDiagnostic("alarm-unavailable"));
  void cycle();
}
self.chrome.runtime.onInstalled.addListener(start);
self.chrome.runtime.onStartup.addListener(start);
self.chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === "smart-focus") void cycle(); });
self.chrome.storage.onChanged.addListener(start);
self.chrome.tabs.onActivated.addListener(() => { void cycle(); });
self.chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!tab.incognito && tab.active && change.status === "complete" && tab.url === iconBase + "/smart-focus/connect") {
    void self.chrome.tabs.update(tabId, { url: self.chrome.runtime.getURL("options.html#connect") }).catch(() => iconDiagnostic("setup-tab-closed"));
    return;
  }
  if ((tab.active && (change.url || change.status)) || change.favIconUrl) void cycle();
});
self.chrome.windows.onFocusChanged.addListener(() => { void cycle(); });
self.chrome.action.onClicked.addListener(() => { void self.chrome.runtime.openOptionsPage(); });
start();
