import { mountJournalSettings, type JournalSurface } from "./journal-settings";
import { t } from '../i18n/messages';
import { handleAsyncAction } from "../ui/async-action";
import { ButtonComponent, Menu, Notice, Setting, setIcon } from "obsidian";
import type { SmartHomepageSettings } from "./model";
import { normalizeForegroundApp, normalizeWebsiteHost, validBrowserKey } from "../focus/smart-focus-rules";
import { normalizeSmartGraceMs } from "../focus/smart-focus-policy";
import { assessForeground } from "../focus/smart-focus-rules";
import { smartFocusDefaults } from "../render/smart-focus-rule-editor";
import { startBrowserSetup } from "../focus/browser-setup";
import { shell } from "electron";
import type { BrowserBridgeStatus } from "../focus/smart-focus-browser";
import { mountSmartFocusCatalogEditor } from "./smart-focus-catalog-editor";
import { checkBrowserPairing } from "../focus/smart-focus-browser-icon";

export const SMART_FOCUS_PRODUCT_KEYS = ["smartFocusEnabled", "smartFocusAllowedApps", "smartFocusAllowedSites", "smartFocusDeniedApps", "smartFocusDeniedSites",
  "smartFocusCatalog", "smartFocusGraceMs", "smartFocusBrowserKey", "focusJournalMode", "focusJournalRule"] as const;
export type SmartFocusProductKey = typeof SMART_FOCUS_PRODUCT_KEYS[number];
type VisibleSmartFocusKey = Exclude<SmartFocusProductKey,"focusJournalRule"|"smartFocusAllowedApps"|"smartFocusAllowedSites"|"smartFocusDeniedApps"|"smartFocusDeniedSites">;
export type SmartFocusProductPatch = Partial<Pick<SmartHomepageSettings, SmartFocusProductKey>>;
export interface SmartFocusSettingsHost {
  save(patch: SmartFocusProductPatch | (() => SmartFocusProductPatch), beforeSave?: () => void): Promise<void>;
  status(): BrowserBridgeStatus;
  openExtensionFolder?(): Promise<string>;
  resourceTodoReferences?(id:string):number|null;
  templateTodoReferences?(id:string):number|null;
  deleteResourceReferences?(id:string,saveCatalog:()=>Promise<void>):Promise<number>;
  resourceDeletionBlocked?():boolean;
}
export const SMART_FOCUS_SETTING_LABELS = {
  smartFocusEnabled: ["Smart Focus · 智能专注", "全局默认关闭；待办和本次会话可独立覆盖。启用后离开允许范围自动中断，返回即恢复。"],
  smartFocusAllowedApps: ["全局允许应用", "默认白名单；每行一个进程名，例如 obsidian、matlab。不区分大小写。"],
  smartFocusAllowedSites: ["全局允许网站", "默认白名单；每行一个域名，例如 arxiv.org，包含其子域。浏览器必须有新鲜的域名证据。"],
  smartFocusDeniedApps: ["全局禁止应用", "默认黑名单；每行一个进程名。相同条目同时存在时，禁止优先。"],
  smartFocusDeniedSites: ["全局禁止网站", "默认黑名单；每行一个域名，包含其子域。未匹配名单的网站不计入有效专注。"],
  smartFocusCatalog: ["专注策略与资源", "模板、全局默认规则与已注册应用/网站。"],
  smartFocusGraceMs: ["离开容忍期", "0–60 秒，默认 10 秒；确认中断后从离开时刻扣除，返回立即恢复。"],
  smartFocusBrowserKey: ["浏览器配对", "普通番茄钟无需安装。按网站判断专注或主动测试规则时，扩展仅向本机发送当前普通网页的域名，跳过无痕标签页。"],
  focusJournalMode: ["专注日记记录", "有效专注先保存到历史。可逐次选择、从不写入或按条件自动写入开始当天的日记。专注和闪念可使用不同段落。"],
} as const;

/** The two settings surfaces use the same validation, save port and controls. */
export function parseSmartFocusRules(text: string, site: boolean): string[] | null {
  const normalize = site ? normalizeWebsiteHost : normalizeForegroundApp;
  const entries = text.split(/[\n,，;；]+/).map(s => s.trim()).filter(Boolean);
  const normalized = entries.map(normalize);
  if (entries.length > 256 || normalized.some(value => value === null)) return null;
  return [...new Set(normalized as string[])];
}
export function mountSmartFocusSettings(
  rows: Record<VisibleSmartFocusKey, Setting>, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost, syncVisibility?: () => void, surface?: JournalSurface,
): void {
  const persist = async (patch: SmartFocusProductPatch): Promise<boolean> => {
    try { await host.save(patch); return true; }
    catch { new Notice(t('prefs.smartSave')); return false; }
  };
  rows.smartFocusEnabled.addToggle(toggle => toggle.setValue(read().smartFocusEnabled === true).onChange(async enabled => {
    if (!await persist({ smartFocusEnabled: enabled })) toggle.setValue(read().smartFocusEnabled === true);
    syncVisibility?.();
  }));
  const catalogRow=rows.smartFocusCatalog;
  catalogRow.settingEl.classList.add("sws-focus-catalog-setting");
  mountSmartFocusCatalogEditor(catalogRow.controlEl,read,host, () => {
    surface?.panel.expand('prefs.browser');
    const section = rows.smartFocusBrowserKey.settingEl;
    section.scrollIntoView({ block: "center" });
    connect.focus({ preventScroll: true });
  });
  rows.smartFocusGraceMs.addText(input => {
    input.setValue(String(normalizeSmartGraceMs(read().smartFocusGraceMs) / 1000));
    input.inputEl.type = "number";
    input.inputEl.min = "0"; input.inputEl.max = "60"; input.inputEl.step = "1";
    input.inputEl.addEventListener("change", handleAsyncAction(async () => {
      const value = Number(input.getValue());
      if (!input.getValue().trim() || !Number.isFinite(value) || value < 0 || value > 60) {
        new Notice(t('prefs.graceRange')); return;
      }
      await persist({ smartFocusGraceMs: normalizeSmartGraceMs(value * 1000) });
      input.setValue(String(normalizeSmartGraceMs(read().smartFocusGraceMs) / 1000));
    }));
  });
  rows.smartFocusGraceMs.controlEl.createSpan({ text: t('settings.secondsUnit') });
  const pairing = rows.smartFocusBrowserKey;
  pairing.settingEl.classList.add("sws-stacked-setting");
  pairing.controlEl.classList.add("sws-focus-pairing-control");
  const panel = pairing.controlEl.createDiv({ cls: "sws-browser-setup-panel" });
  const state = panel.createSpan();
  const actions = panel.createDiv({ cls: "sws-browser-setup-actions" });
  const more = actions.createEl("button", { cls: "clickable-icon sws-browser-more", attr: { "aria-label": t('settings.browserMore'), "aria-haspopup": "menu", title: t('settings.browserMore') } });
  setIcon(more, "ellipsis");
  const offline = panel.createEl("dialog", { cls: "sws-browser-install-dialog", attr: { "aria-label": t('settings.offlineInstall') } });
  // Add each verified listing independently when its store approves the extension.
  const stores: ReadonlyArray<{ name: string; url: string }> = [];
  if (stores.length || host.openExtensionFolder) {
    const choices = panel.createDiv({ cls: "sws-browser-setup-actions" });
    panel.insertBefore(choices, offline);
    choices.hidden = true;
    for (const store of stores) {
      new ButtonComponent(choices).setButtonText(store.name).onClick(async () => {
        try { await shell.openExternal(store.url); }
        catch { state.textContent = t('prefs.storeFailed'); }
      });
    }
    const install = new ButtonComponent(actions).setButtonText(t('settings.installExtension'));
    if (stores.length) install.buttonEl.setAttribute("aria-expanded", "false");
    install.onClick(() => {
      if (stores.length) {
        choices.hidden = !choices.hidden;
        install.buttonEl.setAttribute("aria-expanded", String(!choices.hidden));
        if (!choices.hidden) choices.querySelector("button")?.focus();
        return;
      }
      offline.showModal();
    });
  }
  if (host.openExtensionFolder) {
    offline.createEl("h3", { text: t('settings.offlineInstall') });
    const steps = offline.createEl("ol");
    steps.createEl("li", { text: t('settings.exportStep') });
    steps.createEl("li", { text: t('settings.devModeStep') });
    steps.createEl("li", { text: t('settings.unpackedStep') });
    offline.createEl("p", { cls: "sws-browser-install-note", text: t('settings.updateExtensionHelp') });
  }
  state.setAttribute("role", "status");
  const refresh = () => {
    const settings = read(), status = host.status();
    state.textContent = !validBrowserKey(settings.smartFocusBrowserKey) ? t('settings.notPaired')
      : status === "connected" ? t('settings.connected') : status === "unavailable" ? t('settings.portUnavailable')
      : status === "waiting" ? t('settings.awaitingExtension') : t('settings.waitingForFocus');
  };
  refresh();
  if (host.openExtensionFolder) {
    const footer = offline.createDiv({ cls: "sws-browser-install-footer" });
    new ButtonComponent(footer).setButtonText(t('settings.close')).onClick(() => offline.close());
    const button = new ButtonComponent(footer).setButtonText(t('settings.exportExtension')).setCta();
    button.onClick(async () => {
      button.setDisabled(true);
      try {
        const error = await host.openExtensionFolder!();
        if (error) throw new Error(error);
        offline.close();
        state.textContent = t('prefs.loadFolder');
      } catch (error) {
        new Notice(t('prefs.exportFailed'));
        state.textContent = t('prefs.extensionFolder',{reason:error instanceof Error ? error.message : t('prefs.folderPermission')});
      } finally { button.setDisabled(false); }
    });
  }
  let setup: ReturnType<typeof startBrowserSetup> | undefined;
  let busy = false;
  let detected: "chrome" | "msedge" = "chrome";
  const browserName = () => detected === "msedge" ? "Edge" : "Chrome";
  let verifiedBrowser = "";
  const recordVersion = (app: "chrome" | "msedge", version?: string) => {
    verifiedBrowser = (app === "msedge" ? "Edge" : "Chrome") + (version ? " · Smart Focus " + version : t('prefs.unknownVersion'));
  };
  const connect = actions.createEl("button", { text: t('settings.connectBrowser') });
  const approve = actions.createEl("button", { text: t('settings.approvePairing') });
  const cancel = actions.createEl("button", { text: t('create.cancel') });
  approve.hidden = cancel.hidden = true;
  cancel.onclick = () => setup?.cancel();
  connect.onclick = handleAsyncAction(async () => {
    if (busy) return;
    busy = true;
    connect.disabled = true;
    const prior = read().smartFocusBrowserKey;
    const key = validBrowserKey(prior) ? prior : Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,"0")).join("");
    const session = startBrowserSetup(key, (app, code) => {
      detected = app;
      state.textContent = t('prefs.pairCode',{browser:browserName(),code});
      approve.hidden = false;
    });
    setup = session;
    approve.onclick = handleAsyncAction(async () => {
      approve.disabled = true;
      if (read().smartFocusBrowserKey !== prior || (prior !== key && !await persist({smartFocusBrowserKey:key}))) { session.cancel(); return; }
      session.approve();
      state.textContent = t('prefs.waitingPair');
    });
    try {
      if (await session.ready) {
        cancel.hidden = false;
        state.textContent = t('prefs.requestPair');
        await shell.openExternal("http://127.0.0.1:47832/smart-focus/connect");
      }
      const result = await session.result;
      approve.hidden = cancel.hidden = true;
      if (result === "paired") {
        state.textContent = t('prefs.verifying',{browser:browserName()});
        const verified = await checkBrowserPairing(key, undefined, undefined, undefined, undefined, detected, recordVersion);
        state.textContent = verified === "connected" ? verifiedBrowser + t('prefs.pairPassed') : t('prefs.pairPending');
      } else state.textContent = result === "busy" ? t('prefs.portBusy') : result === "expired" ? t('prefs.pairExpired') : t('prefs.pairCancelled');
    } finally {
      session.cancel(); setup = undefined; busy = false; connect.disabled = false;
      approve.hidden = cancel.hidden = true; approve.disabled = false;
    }
  });
  const copyKey = async () => {
    if (busy) return;
    const existing = read().smartFocusBrowserKey;
    const key = validBrowserKey(existing) ? existing
      : Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
    if (key !== existing && !await persist({ smartFocusBrowserKey: key })) return;
    try { await navigator.clipboard.writeText(key); new Notice(t('prefs.keyCopied')); }
    catch { new Notice(t('prefs.copyDenied')); }
    refresh();
  };
  const unpair = async () => {
    if (busy) return;
    await persist({ smartFocusBrowserKey: "" }); refresh();
  };
  const test = new ButtonComponent(actions).setButtonText(t('settings.testConnection'));
  test.onClick(async () => {
    if (busy) return;
    const key=read().smartFocusBrowserKey;
    if(!validBrowserKey(key)){state.textContent=t('prefs.connectFirst');return}
    busy=true;test.setDisabled(true);state.textContent=t('prefs.verifyExtension');
    try{
      const result=await checkBrowserPairing(key, undefined, undefined, undefined, undefined, undefined, recordVersion);
      if(read().smartFocusBrowserKey!==key){refresh();return}
      state.textContent=result==="connected"?verifiedBrowser+t('prefs.pairSuccess')+(host.status()==="connected"?t('prefs.reported'):t('prefs.waitPage'))
        :result==="key-mismatch"?t('prefs.keyMismatch')
        :result==="port-unavailable"?t('prefs.portInUse')
        :t('prefs.noRequest');
    }catch{state.textContent=t('prefs.testFailed')}
    finally{busy=false;test.setDisabled(false)}
  });
  const testRules = async () => {
    if (busy) return;
    const key = read().smartFocusBrowserKey;
    if (!validBrowserKey(key)) { state.textContent = t('prefs.noBrowser'); return; }
    busy = true;
    state.textContent = t('prefs.testSite');
    try {
      const result = await checkBrowserPairing(key, undefined, undefined, undefined, ({app,host}) => {
        const { match, kind } = assessForeground(smartFocusDefaults(read()), app, {app,host,fresh:true});
        if (!match) { state.textContent = t('prefs.siteUnknown'); return; }
        const rule = match.source === "default" ? t('prefs.defaultPolicy') : (kind === "app" ? t('prefs.ruleApp') : t('prefs.ruleSite')) + match.value;
        state.textContent = host + " · " + rule + " · " + (match.decision === "allow" ? t('prefs.allowed') : t('prefs.interruptAfter'));
      });
      if (result !== "connected") state.textContent = result === "port-unavailable" ? t('prefs.portTryLater') : t('prefs.siteUnavailable');
    } finally { busy=false; }
  };
  actions.append(more);
  more.onclick = () => {
    const menu = new Menu();
    if (host.openExtensionFolder) {
      menu.addItem(i => i.setTitle(t('settings.offlineInstall')).setIcon("download").onClick(() => offline.showModal()));
    }
    menu.addItem(i => i.setTitle(t('settings.testWebsiteRules')).setIcon("list-checks").setDisabled(busy).onClick(testRules));
    menu.addItem(i => i.setTitle(t('settings.copyPairingKey')).setIcon("key-round").setDisabled(busy).onClick(copyKey));
    menu.addSeparator();
    menu.addItem(i => i.setTitle(t('settings.unpair')).setIcon("unlink").setDisabled(busy || !validBrowserKey(read().smartFocusBrowserKey)).onClick(unpair));
    const bounds = more.getBoundingClientRect();
    menu.showAtPosition({ x: bounds.right, y: bounds.bottom, left: true }, more.ownerDocument);
  };
  surface?.panel.onDispose(()=>{ setup?.cancel(); if (offline.open) offline.close(); });
  mountJournalSettings(rows.focusJournalMode, read, host, surface);
}
