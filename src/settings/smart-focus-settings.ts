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
  "smartFocusCatalog", "smartFocusGraceMs", "smartFocusBrowserKey", "focusJournalMode"] as const;
export type SmartFocusProductKey = typeof SMART_FOCUS_PRODUCT_KEYS[number];
type VisibleSmartFocusKey = Exclude<SmartFocusProductKey,"smartFocusAllowedApps"|"smartFocusAllowedSites"|"smartFocusDeniedApps"|"smartFocusDeniedSites">;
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
  focusJournalMode: ["专注日记记录", "会话结束时，将摘要写入开始当天的日记，与闪念共用段落。关闭后仍保存专注历史。对下次会话生效。"],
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
  rows: Record<VisibleSmartFocusKey, Setting>, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost, syncVisibility?: () => void,
): void {
  const persist = async (patch: SmartFocusProductPatch): Promise<boolean> => {
    try { await host.save(patch); return true; }
    catch { new Notice("智能专注设置保存失败，未应用本次更改。"); return false; }
  };
  rows.smartFocusEnabled.addToggle(toggle => toggle.setValue(read().smartFocusEnabled === true).onChange(async enabled => {
    if (!await persist({ smartFocusEnabled: enabled })) toggle.setValue(read().smartFocusEnabled === true);
    syncVisibility?.();
  }));
  const catalogRow=rows.smartFocusCatalog;
  catalogRow.settingEl.classList.add("sws-focus-catalog-setting");
  mountSmartFocusCatalogEditor(catalogRow.controlEl,read,host, () => {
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
        new Notice("容忍期请输入 0–60 秒。"); return;
      }
      await persist({ smartFocusGraceMs: normalizeSmartGraceMs(value * 1000) });
      input.setValue(String(normalizeSmartGraceMs(read().smartFocusGraceMs) / 1000));
    }));
  });
  rows.smartFocusGraceMs.controlEl.createSpan({ text: "秒" });
  const pairing = rows.smartFocusBrowserKey;
  pairing.settingEl.classList.add("sws-stacked-setting");
  pairing.controlEl.classList.add("sws-focus-pairing-control");
  const panel = pairing.controlEl.createDiv({ cls: "sws-browser-setup-panel" });
  const state = panel.createSpan();
  const actions = panel.createDiv({ cls: "sws-browser-setup-actions" });
  const more = actions.createEl("button", { cls: "clickable-icon sws-browser-more", attr: { "aria-label": "更多操作", "aria-haspopup": "menu", title: "更多操作" } });
  setIcon(more, "ellipsis");
  const offline = panel.createEl("dialog", { cls: "sws-browser-install-dialog", attr: { "aria-label": "离线安装扩展" } });
  // Add each verified listing independently when its store approves the extension.
  const stores: ReadonlyArray<{ name: string; url: string }> = [];
  if (stores.length || host.openExtensionFolder) {
    const choices = panel.createDiv({ cls: "sws-browser-setup-actions" });
    panel.insertBefore(choices, offline);
    choices.hidden = true;
    for (const store of stores) {
      new ButtonComponent(choices).setButtonText(store.name).onClick(async () => {
        try { await shell.openExternal(store.url); }
        catch { state.textContent = "无法打开扩展商店，请在更多操作中选择离线安装扩展。"; }
      });
    }
    const install = new ButtonComponent(actions).setButtonText("安装浏览器扩展");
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
    offline.createEl("h3", { text: "离线安装扩展" });
    const steps = offline.createEl("ol");
    steps.createEl("li", { text: "点击「导出扩展」，打开 smart-focus 文件夹。" });
    steps.createEl("li", { text: "打开 Edge 或 Chrome 的扩展管理页，开启「开发者模式」。" });
    steps.createEl("li", { text: "选择「加载解压缩的扩展」，选中刚打开的文件夹。" });
    offline.createEl("p", { cls: "sws-browser-install-note", text: "更新时重新导出并在浏览器点「重新加载」。移动库后，从新位置加载并检查配对。" });
  }
  state.setAttribute("role", "status");
  const refresh = () => {
    const settings = read(), status = host.status();
    state.textContent = !validBrowserKey(settings.smartFocusBrowserKey) ? "未配对"
      : status === "connected" ? "已连接" : status === "unavailable" ? "端口不可用"
      : status === "waiting" ? "等待扩展／已失联" : "密钥已保存 · 等待专注";
  };
  refresh();
  if (host.openExtensionFolder) {
    const footer = offline.createDiv({ cls: "sws-browser-install-footer" });
    new ButtonComponent(footer).setButtonText("关闭").onClick(() => offline.close());
    const button = new ButtonComponent(footer).setButtonText("导出扩展").setCta();
    button.onClick(async () => {
      button.setDisabled(true);
      try {
        const error = await host.openExtensionFolder!();
        if (error) throw new Error(error);
        offline.close();
        state.textContent = "扩展已准备好。首次使用请在浏览器加载打开的文件夹；更新后请在扩展管理页点击重新加载。";
      } catch (error) {
        new Notice("扩展导出失败，请检查库目录写入权限。");
        state.textContent = "无法准备或打开扩展目录：" + (error instanceof Error ? error.message : "请检查库目录写入权限后重试。");
      } finally { button.setDisabled(false); }
    });
  }
  let setup: ReturnType<typeof startBrowserSetup> | undefined;
  let busy = false;
  let detected: "chrome" | "msedge" = "chrome";
  const browserName = () => detected === "msedge" ? "Edge" : "Chrome";
  let verifiedBrowser = "";
  const recordVersion = (app: "chrome" | "msedge", version?: string) => {
    verifiedBrowser = (app === "msedge" ? "Edge" : "Chrome") + (version ? " · Smart Focus " + version : " · 扩展未提供版本号");
  };
  const connect = actions.createEl("button", { text: "连接浏览器" });
  const approve = actions.createEl("button", { text: "短码一致，允许连接" });
  const cancel = actions.createEl("button", { text: "取消" });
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
      state.textContent = browserName() + " 请求连接 · 请核对浏览器中的短码 " + code;
      approve.hidden = false;
    });
    setup = session;
    approve.onclick = handleAsyncAction(async () => {
      approve.disabled = true;
      if (read().smartFocusBrowserKey !== prior || (prior !== key && !await persist({smartFocusBrowserKey:key}))) { session.cancel(); return; }
      session.approve();
      state.textContent = "已确认，等待浏览器保存配对…";
    });
    try {
      if (await session.ready) {
        cancel.hidden = false;
        state.textContent = "在浏览器中点击「请求连接」，然后回到这里核对短码。";
        await shell.openExternal("http://127.0.0.1:47832/smart-focus/connect");
      }
      const result = await session.result;
      approve.hidden = cancel.hidden = true;
      if (result === "paired") {
        state.textContent = "正在验证 " + browserName() + " 的连接…";
        const verified = await checkBrowserPairing(key, undefined, undefined, undefined, undefined, detected, recordVersion);
        state.textContent = verified === "connected" ? verifiedBrowser + " · 已通过连接检测" : "已交换密钥，尚未验证连接。请点击「测试连接」。";
      } else state.textContent = result === "busy" ? "连接端口正在使用，请稍后重试。" : result === "expired" ? "连接请求已过期，请重新发起。" : "连接已取消。";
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
    try { await navigator.clipboard.writeText(key); new Notice("配对密钥已复制，请粘贴至浏览器扩展选项。"); }
    catch { new Notice("复制失败，请允许剪贴板访问后重试。"); }
    refresh();
  };
  const unpair = async () => {
    if (busy) return;
    await persist({ smartFocusBrowserKey: "" }); refresh();
  };
  const test = new ButtonComponent(actions).setButtonText("测试连接");
  test.onClick(async () => {
    if (busy) return;
    const key=read().smartFocusBrowserKey;
    if(!validBrowserKey(key)){state.textContent="请先点击「连接浏览器」完成配对。";return}
    busy=true;test.setDisabled(true);state.textContent="正在检测扩展（最多 35 秒）";
    try{
      const result=await checkBrowserPairing(key, undefined, undefined, undefined, undefined, undefined, recordVersion);
      if(read().smartFocusBrowserKey!==key){refresh();return}
      state.textContent=result==="connected"?verifiedBrowser+" · 配对验证成功 · "+(host.status()==="connected"?"域名已上报":"等待活动网站")
        :result==="key-mismatch"?"收到扩展请求 · 密钥不一致"
        :result==="port-unavailable"?"检测端口 47832 被占用"
        :"未收到扩展请求 · 请确认扩展已启用并重新加载";
    }catch{state.textContent="连接检测失败"}
    finally{busy=false;test.setDisabled(false)}
  });
  const testRules = async () => {
    if (busy) return;
    const key = read().smartFocusBrowserKey;
    if (!validBrowserKey(key)) { state.textContent = "请先连接浏览器。"; return; }
    busy = true;
    state.textContent = "请在 35 秒内切换到要测试的普通网页。仅测试当前全局规则。";
    try {
      const result = await checkBrowserPairing(key, undefined, undefined, undefined, ({app,host}) => {
        const { match, kind } = assessForeground(smartFocusDefaults(read()), app, {app,host,fresh:true});
        if (!match) { state.textContent = "当前网站无法识别。"; return; }
        const rule = match.source === "default" ? "默认策略" : (kind === "app" ? "应用规则 " : "网站规则 ") + match.value;
        state.textContent = host + " · " + rule + " · " + (match.decision === "allow" ? "允许专注" : "超出容忍期后中断");
      });
      if (result !== "connected") state.textContent = result === "port-unavailable" ? "检测端口正在使用，请稍后重试。" : "未收到网站。请使用新版扩展，在普通浏览器窗口打开网页后重试。";
    } finally { busy=false; }
  };
  actions.append(more);
  more.onclick = () => {
    const menu = new Menu();
    if (host.openExtensionFolder) {
      menu.addItem(i => i.setTitle("离线安装扩展").setIcon("download").onClick(() => offline.showModal()));
    }
    menu.addItem(i => i.setTitle("测试网站规则").setIcon("list-checks").setDisabled(busy).onClick(testRules));
    menu.addItem(i => i.setTitle("手动复制密钥").setIcon("key-round").setDisabled(busy).onClick(copyKey));
    menu.addSeparator();
    menu.addItem(i => i.setTitle("解除配对").setIcon("unlink").setDisabled(busy || !validBrowserKey(read().smartFocusBrowserKey)).onClick(unpair));
    const bounds = more.getBoundingClientRect();
    menu.showAtPosition({ x: bounds.right, y: bounds.bottom, left: true }, more.ownerDocument);
  };
  rows.focusJournalMode.addDropdown(dropdown => dropdown
    .addOptions({ off: "不记录", simple: "简洁", segmented: "分段（默认）", detailed: "详细" })
    .setValue(read().focusJournalMode ?? "segmented").onChange(async value => {
      await persist({ focusJournalMode: value as SmartHomepageSettings["focusJournalMode"] });
      dropdown.setValue(read().focusJournalMode ?? "segmented");
    }));
}

export function mountStandaloneSmartFocusSettings(parent: HTMLElement, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost): void {
  const enabled = new Setting(parent).setName("启用 Smart Focus").setDesc("按应用和网站规则判断专注。单个待办可覆盖全局策略。");
  const journal = new Setting(parent).setName("专注日记").setDesc("结束时写入当天日记。");
  const catalog = new Setting(parent);
  catalog.infoEl.hidden = true;
  const grace = new Setting(parent).setName("容忍设置").setDesc("短暂离开可继续计时；超过时限，从离开时刻起扣除。");
  const pair = new Setting(parent).setName("浏览器设置").setDesc("安装并连接扩展后，可按当前网站判断专注。");
  const sync = () => {
    const off = read().smartFocusEnabled !== true;
    for (const row of [catalog, grace, pair]) row.settingEl.dataset.unavailable = String(off);
  };
  mountSmartFocusSettings({smartFocusEnabled:enabled, smartFocusCatalog:catalog, smartFocusGraceMs:grace,
    smartFocusBrowserKey:pair, focusJournalMode:journal}, read, host, sync);
  sync();
}
