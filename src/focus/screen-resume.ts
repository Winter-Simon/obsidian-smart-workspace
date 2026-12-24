import type { BrowserWindow } from 'electron';
import { uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import type { DesktopRuntime } from '../utils/desktop-runtime';

const width = 368, height = 190;

/** Only trusted UI strings enter this isolated document. No task data or host APIs. */
export function screenResumeHtml(dark: boolean): string {
  return `<!doctype html><html lang="${uiLanguage()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}
:root{color-scheme:${dark ? 'dark' : 'light'};--ink:light-dark(#24232b,#f3f2f6);--muted:light-dark(#656370,#bcbac6);--accent:light-dark(#6d53c4,#b9a5fa)}
body{margin:0;padding:6px;background:transparent;font:13px/1.5 "Segoe UI","Microsoft YaHei UI",sans-serif;color:var(--ink)}
main{display:flex;flex-direction:column;height:100vh;max-height:calc(100vh - 12px);padding:18px 20px;border-radius:16px;border:1px solid light-dark(#dedde6,#494750);background:light-dark(#fff,#25242b);box-shadow:0 2px 6px #10102018}
header,footer,span{display:flex;align-items:center}
header{gap:10px;-webkit-app-region:drag}
span{width:30px;height:30px;justify-content:center;border-radius:50%;background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--accent)}
h1{margin:0;font-size:17px;font-weight:600}
p{margin:10px 0 12px;color:var(--muted)}
footer{margin-top:auto;justify-content:flex-end;gap:8px}
button{padding:7px 14px;border:none;border-radius:7px;background:color-mix(in srgb,var(--ink) 6%,transparent);font:inherit;font-weight:500;color:inherit;cursor:pointer}
#resume{background:var(--accent);color:light-dark(#fff,#251f34)}
button:hover{filter:brightness(.94)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
</style></head><body>
<main role="dialog" aria-labelledby="title" aria-describedby="detail">
<header><span><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M10 2h4M10 11v4m4-4v4"/></svg></span>
<h1 id="title">${t('focus.resumeTitle')}</h1></header>
<p id="detail">${t('focus.resumeHint')}</p>
<footer><button id="stay">${t('focus.stayPaused')}</button><button id="resume">${t('focus.roundContinue')}</button></footer>
</main><script>
window.choice=new Promise(resolve=>{
  document.getElementById('stay').onclick=()=>resolve(false);
  document.getElementById('resume').onclick=()=>resolve(true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')resolve(false)});
});
</script></body></html>`;
}

/** The wake-up prompt can appear over another app without activating the vault. */
export class ScreenResumePrompt {
  private window?: BrowserWindow;

  async ask(runtime: DesktopRuntime, dark: boolean): Promise<boolean> {
    const area = runtime.screen.getDisplayNearestPoint(runtime.screen.getCursorScreenPoint()).workArea;
    const win = this.window = new runtime.BrowserWindow({
      width, height, title: t('focus.shell'),
      x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2),
      frame: false, show: false, transparent: true, resizable: false, skipTaskbar: true,
      alwaysOnTop: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    try {
      const closed = new Promise<boolean>(resolve => win.once('closed', () => resolve(false)));
      win.webContents.on('will-navigate', event => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(screenResumeHtml(dark)));
      if (win.isDestroyed()) return false;
      win.show();
      const decision: unknown = await Promise.race([closed, win.webContents.executeJavaScript('window.choice')]);
      return decision === true;
    } catch (error) {
      if (win.isDestroyed()) return false;
      throw error;
    } finally { this.close(); }
  }

  close(): void {
    const win = this.window;
    this.window = undefined;
    if (win && !win.isDestroyed()) win.destroy();
  }
}
