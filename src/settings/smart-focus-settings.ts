import { Notice, Setting } from "obsidian";
import type { SmartHomepageSettings } from "./model";
import { normalizeForegroundApp, normalizeWebsiteHost, validBrowserKey } from "../focus/smart-focus-rules";
import { normalizeSmartGraceMs } from "../focus/smart-focus-policy";
import type { BrowserBridgeStatus } from "../focus/smart-focus-browser";
import { mountSmartFocusCatalogEditor } from "./smart-focus-catalog-editor";
import { checkBrowserPairing } from "../focus/smart-focus-browser-icon";

export const SMART_FOCUS_PRODUCT_KEYS = ["smartFocusEnabled", "smartFocusAllowedApps", "smartFocusAllowedSites", "smartFocusDeniedApps", "smartFocusDeniedSites",
  "smartFocusCatalog", "smartFocusGraceMs", "smartFocusBrowserKey", "focusJournalMode"] as const;
export type SmartFocusProductKey = typeof SMART_FOCUS_PRODUCT_KEYS[number];
type VisibleSmartFocusKey = Exclude<SmartFocusProductKey,"smartFocusAllowedApps"|"smartFocusAllowedSites"|"smartFocusDeniedApps"|"smartFocusDeniedSites">;
const VISIBLE_KEYS = ["smartFocusEnabled","smartFocusCatalog","smartFocusGraceMs","smartFocusBrowserKey","focusJournalMode"] as const;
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
  smartFocusBrowserKey: ["浏览器配对", "仅按网站识别专注时需要扩展。社区安装请从本插件的 GitHub Releases 下载同版本的浏览器扩展 ZIP，解压后在 Edge 或 Chrome 的开发者模式下加载 smart-focus 文件夹。手动安装包已附带该目录。复制配对密钥到扩展选项，启用后点击检测连接。"],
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
  rows: Record<VisibleSmartFocusKey, Setting>, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost,
): void {
  const persist = async (patch: SmartFocusProductPatch): Promise<boolean> => {
    try { await host.save(patch); return true; }
    catch { new Notice("智能专注设置保存失败，未应用本次更改。"); return false; }
  };
  rows.smartFocusEnabled.addToggle(toggle => toggle.setValue(read().smartFocusEnabled === true).onChange(async enabled => {
    if (!await persist({ smartFocusEnabled: enabled })) toggle.setValue(read().smartFocusEnabled === true);
  }));
  const catalogRow=rows.smartFocusCatalog;
  catalogRow.settingEl.classList.add("sws-focus-catalog-setting");
  catalogRow.settingEl.style.flexWrap="wrap";
  catalogRow.controlEl.style.width="100%";
  catalogRow.controlEl.style.flex="1 0 100%";
  catalogRow.controlEl.style.display="block";
  catalogRow.controlEl.style.textAlign="left";
  mountSmartFocusCatalogEditor(catalogRow.controlEl,read,host);
  rows.smartFocusGraceMs.addText(input => {
    input.setValue(String(normalizeSmartGraceMs(read().smartFocusGraceMs) / 1000));
    input.inputEl.type = "number";
    input.inputEl.min = "0"; input.inputEl.max = "60"; input.inputEl.step = "1";
    input.inputEl.addEventListener("change", async () => {
      const value = Number(input.getValue());
      if (!input.getValue().trim() || !Number.isFinite(value) || value < 0 || value > 60) {
        new Notice("容忍期请输入 0–60 秒。"); return;
      }
      await persist({ smartFocusGraceMs: normalizeSmartGraceMs(value * 1000) });
      input.setValue(String(normalizeSmartGraceMs(read().smartFocusGraceMs) / 1000));
    });
  });
  const pairing = rows.smartFocusBrowserKey;
  pairing.controlEl.style.flexWrap = "wrap";
  const state = pairing.controlEl.createSpan();
  state.setAttribute("role", "status");
  const refresh = () => {
    const settings = read(), status = host.status();
    state.textContent = !validBrowserKey(settings.smartFocusBrowserKey) ? "未配对"
      : status === "connected" ? "已连接" : status === "unavailable" ? "端口不可用"
      : status === "waiting" ? "等待扩展／已失联" : "密钥已保存 · 等待专注";
  };
  refresh();
  if (host.openExtensionFolder) pairing.addButton(button => button.setButtonText("打开扩展目录").onClick(async () => {
    try {
      if (!await host.openExtensionFolder!()) return;
    } catch { /* Show the same recovery guidance when the native shell is unavailable. */ }
    new Notice("无法打开扩展目录，请解压配套扩展 ZIP，选择其中的 smart-focus 文件夹。");
  }));
  pairing.addButton(button => button.setButtonText("生成并复制").onClick(async () => {
    const existing = read().smartFocusBrowserKey;
    const key = validBrowserKey(existing) ? existing
      : Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
    if (key !== existing && !await persist({ smartFocusBrowserKey: key })) return;
    try { await navigator.clipboard.writeText(key); new Notice("配对密钥已复制，请粘贴至浏览器扩展选项。"); }
    catch { new Notice("复制失败，请允许剪贴板访问后重试。"); }
    refresh();
  }));
  pairing.addButton(button => button.setButtonText("解除配对").onClick(async () => {
    await persist({ smartFocusBrowserKey: "" }); refresh();
  }));
  pairing.addButton(button => button.setButtonText("检测连接").onClick(async () => {
    const key=read().smartFocusBrowserKey;
    if(!validBrowserKey(key)){refresh();return}
    button.setDisabled(true);state.textContent="正在检测扩展（最多 35 秒）";
    try{
      const result=await checkBrowserPairing(key);
      if(read().smartFocusBrowserKey!==key){refresh();return}
      state.textContent=result==="connected"?"配对验证成功 · "+(host.status()==="connected"?"域名已上报":"等待活动网站")
        :result==="key-mismatch"?"收到扩展请求 · 密钥不一致"
        :result==="port-unavailable"?"检测端口 47832 被占用"
        :"未收到扩展请求 · 请确认扩展已启用并重新加载";
    }catch{state.textContent="连接检测失败"}
    finally{button.setDisabled(false)}
  }));
  rows.focusJournalMode.addDropdown(dropdown => dropdown
    .addOptions({ off: "不记录", simple: "简洁", segmented: "分段（默认）", detailed: "详细" })
    .setValue(read().focusJournalMode ?? "segmented").onChange(async value => {
      await persist({ focusJournalMode: value as SmartHomepageSettings["focusJournalMode"] });
      dropdown.setValue(read().focusJournalMode ?? "segmented");
    }));
}

export function mountStandaloneSmartFocusSettings(parent: HTMLElement, read: () => Partial<SmartHomepageSettings>, host: SmartFocusSettingsHost): void {
  new Setting(parent).setName("智能专注 · 全局策略").setHeading();
  const rows = Object.fromEntries(VISIBLE_KEYS.map(key => {
    const [name, desc] = SMART_FOCUS_SETTING_LABELS[key];
    return [key, new Setting(parent).setName(name).setDesc(desc)];
  })) as Record<VisibleSmartFocusKey, Setting>;
  mountSmartFocusSettings(rows, read, host);
}
