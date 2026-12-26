import { type UiLanguage } from "../i18n/language";
import { localizedFocusLaunchOptions } from "./launch-model";
import { FOCUS_COMPACT_PAUSE_SVG, FOCUS_COMPACT_PLAY_SVG, FOCUS_COMPACT_STOP_SVG, FOCUS_BUDGET_ICON, FOCUS_TITLE_WEIGHT, FOCUS_TITLE_SIZE, FOCUS_TITLE_SMALL_SIZE } from "./compact-control-icons";
import { FOCUS_RAIL_THICKNESS } from "./timer-window-size";
import { FOCUS_ORB_RENDER_SCRIPT } from "./orb-appearance";

/** Exact CSS/native geometry for the Focus micro-bead. */
export const FOCUS_ORB_SIZE = 60;

export function focusFloatHtml(language: UiLanguage = "zh-CN"): string {
  const { fields, modes } = localizedFocusLaunchOptions(language);
  const label = (zh: string, en: string) => language === "en" ? en : zh;
  const scriptLabel = (zh: string, en: string) => JSON.stringify(label(zh, en));
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><style>
:root{--bg:#faf9fb;--surface:#fff;--surface-soft:#f8f7fa;--surface-soft-2:#f2eff7;--text:#18151d;--muted:#746d7b;--line:#e6e2e9;--line-strong:#d7d0df;--accent:#7448f0;--accent-soft:#f0ebff;--danger:#c84e4e;--success:#36a461;--r-sm:5px;--r-md:8px;--r-lg:12px;--motion-fast:100ms;--motion-base:140ms;--focus-font-display:"霞鹭文楷","LXGW WenKai","霞鹜文楷",STKaiti,KaiTi,serif;--focus-font-cjk:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;--focus-font-latin:"Segoe UI Variable","Segoe UI",Inter,system-ui,sans-serif}
body.dark{--bg:#1d1e21;--surface:#202124;--surface-soft:#2a2730;--surface-soft-2:#34303b;--text:#f0edf6;--muted:#b0a8ba;--line:#45414e;--line-strong:#56505e;--accent:#a98af5;--accent-soft:#3b3152;--danger:#e57979;--success:#62c986}
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0}body{padding:0;background:var(--surface);color:var(--text);font-family:var(--focus-font-cjk);font-size:13px;line-height:1.45;overflow:hidden}[hidden]{display:none!important}button,input,label{font:inherit;color:inherit;-webkit-app-region:no-drag}button{cursor:pointer}button:focus-visible,input:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 14%,transparent);outline-offset:2px}.shell{height:100%;padding:14px 18px 16px;background:linear-gradient(180deg,var(--surface) 0%,color-mix(in srgb,var(--surface-soft) 34%,var(--surface)) 100%);-webkit-app-region:drag;user-select:none;-webkit-user-select:none}.topbar{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:30px;-webkit-app-region:drag}.brand{font-family:var(--focus-font-latin),var(--focus-font-cjk);font-size:12px;font-weight:600;letter-spacing:.015em;color:#655e6d;white-space:nowrap}.dark .brand{color:var(--muted)}.window-actions{display:flex;align-items:center;gap:4px}.icon-btn{width:32px;height:32px;border:1px solid color-mix(in srgb,var(--line) 72%,transparent);background:var(--surface-soft);border-radius:9px;display:grid;place-items:center;color:#403b45;padding:0;transition:background 100ms ease,color 100ms ease,border-color 100ms ease}.dark .icon-btn{color:#ddd8e2;background:var(--surface-soft);border-color:color-mix(in srgb,var(--line) 78%,transparent)}.icon-btn:hover{background:var(--surface-soft-2);border-color:var(--line-strong);color:#28242d}.dark .icon-btn:hover{color:#f3eff7}.icon-btn:active{background:color-mix(in srgb,var(--surface-soft-2) 86%,var(--line))}.icon-btn.close:hover{background:color-mix(in srgb,var(--danger) 9%,var(--surface-soft));border-color:color-mix(in srgb,var(--danger) 18%,var(--line));color:var(--danger)}.icon-btn svg{width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;shape-rendering:geometricPrecision}.icon-btn svg *{vector-effect:non-scaling-stroke}.icon-btn.pin svg{width:14px;height:14px;stroke-width:1.5}.icon-btn.pin[aria-pressed=true]{color:var(--text);background:color-mix(in srgb,var(--surface-soft-2) 92%,var(--text) 3%);border-color:var(--line-strong)}.window-action-divider{width:1px;height:18px;margin:0 3px;background:color-mix(in srgb,var(--line-strong) 72%,transparent);pointer-events:none}#overflow{position:absolute;right:30px;top:34px;z-index:20;display:grid;gap:2px;min-width:166px;padding:5px;background:var(--surface);border:1px solid var(--line);border-radius:11px;box-shadow:0 10px 28px rgba(38,29,57,.15);-webkit-app-region:no-drag}#overflow button{width:100%;min-height:32px;border:0;background:transparent;border-radius:8px;padding:6px 9px;text-align:left;color:var(--text)}#overflow button:hover{background:var(--surface-soft)}
h1,h2{margin:0}.launcher{display:flex;height:calc(100% - 30px);flex-direction:column}.launch-heading{margin-top:10px;display:flex;align-items:center;gap:9px}.focus-icon{width:34px;height:34px;display:grid;place-items:center;border:1px solid color-mix(in srgb,var(--accent) 10%,transparent);border-radius:9px;background:color-mix(in srgb,var(--accent-soft) 76%,var(--surface));font-size:19px}.launch-heading h1{font-family:var(--focus-font-display),var(--focus-font-cjk);font-size:20px;font-weight:720;letter-spacing:-.01em}.subject-wrap{margin-top:12px;display:flex;align-items:center;min-height:46px;padding:0 13px;border:1px solid var(--line);border-radius:9px;background:var(--surface);box-shadow:none}.subject-wrap:focus-within{border-color:color-mix(in srgb,var(--accent) 26%,var(--line));background:var(--surface);box-shadow:none}.subject-wrap input{min-width:0;width:100%;height:40px;border:0;background:transparent;outline:0;color:var(--text);font-size:16px;font-weight:650;padding:0;text-align:center}.launch-source{position:relative;margin-top:8px;margin-bottom:6px;min-height:30px;display:flex;align-items:center;gap:8px;color:var(--muted);font-size:12px}.launch-source-label{flex:0 0 auto;color:var(--muted)}.launch-source-picker{position:relative;min-width:0;width:min(320px,calc(100% - 40px));-webkit-app-region:no-drag}.launch-source-trigger{width:100%;min-height:30px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 9px;border:1px solid var(--line);border-radius:8px;background:var(--surface-soft);color:var(--text);text-align:left;-webkit-app-region:no-drag}.launch-source-trigger:hover,.launch-source-trigger:focus-visible,.launch-source-trigger[aria-expanded=true]{border-color:color-mix(in srgb,var(--accent) 30%,var(--line));background:var(--surface)}.launch-source-trigger-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.launch-source-trigger-icon{flex:0 0 auto;color:var(--muted);transition:transform var(--motion-fast) ease}.launch-source-trigger[aria-expanded=true] .launch-source-trigger-icon{transform:rotate(180deg)}.launch-source-popover{position:absolute;left:0;right:0;top:calc(100% + 5px);z-index:40;max-height:230px;overflow:auto;padding:5px;border:1px solid var(--line);border-radius:11px;background:var(--surface);box-shadow:0 12px 30px rgba(38,29,57,.16);-webkit-app-region:no-drag}.launch-source-group{padding:7px 8px 3px;color:var(--muted);font-size:10px;font-weight:700;letter-spacing:.05em}.launch-source-option{width:100%;min-height:38px;display:flex;align-items:center;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:var(--text);text-align:left}.launch-source-option:hover,.launch-source-option:focus-visible{background:var(--surface-soft)}.launch-source-option.is-selected{background:color-mix(in srgb,var(--accent) 8%,transparent)}.launch-source-option-copy{display:grid;gap:1px;min-width:0}.launch-source-option-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650}.launch-source-option-meta{color:var(--muted);font-size:10px}.launch-source-popover[hidden]{display:none}.launch-source-popover{position:fixed;display:flex;flex-direction:column;gap:7px;width:min(460px,calc(100vw - 28px));max-height:410px;overflow:hidden;padding:9px;z-index:100}.launch-source-search{width:100%;height:34px;min-height:34px;flex:0 0 auto;padding:5px 9px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--text);font-size:12px;outline:none}.launch-source-search:focus{border-color:var(--accent)}.launch-source-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;padding:3px;border-radius:8px;background:var(--surface-soft);flex:0 0 auto}.launch-source-tabs button{min-height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted);font-size:11px}.launch-source-tabs button[aria-pressed=true]{background:var(--surface);color:var(--text)}.launch-source-results{min-height:0;flex:1 1 auto;overflow-y:auto;overflow-x:hidden}.launch-source-back{display:block;width:100%;min-height:32px;text-align:left;padding:4px 8px;border:0;background:transparent;color:var(--muted);font-size:11px}.launch-source-back:hover{color:var(--text)}.launch-source-chevron{margin-left:auto;display:grid;place-items:center;flex:0 0 16px;width:16px;height:16px;color:var(--muted)}.launch-source-chevron svg{width:15px;height:15px;stroke-width:1.7}.launch-source-empty{padding:18px 9px;text-align:center;color:var(--muted);font-size:11px}
.launch-context{min-width:0;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mode-tabs{margin-top:12px;padding:3px;display:grid;grid-template-columns:repeat(3,1fr);gap:2px;border:0;border-radius:var(--r-md);background:color-mix(in srgb,var(--surface-soft) 54%,transparent)}.mode-tab{min-height:34px;border:0;border-radius:var(--r-sm);background:transparent;color:#5d5664;font-family:var(--focus-font-display),var(--focus-font-cjk);font-weight:620;transition:background var(--motion-fast) ease,color var(--motion-fast) ease}.dark .mode-tab{color:var(--muted)}.mode-tab[aria-pressed=true]{color:var(--text);background:var(--surface);box-shadow:none}#options{min-height:118px;padding-top:12px}.pomodoro-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.metric{display:grid;gap:5px;min-width:0}.metric-title{padding-left:2px;font-size:11px;color:var(--muted)}.value-box{display:flex;align-items:center;justify-content:center;gap:5px;min-height:38px;padding:0 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface)}.value-box input[type=number]{width:3ch;min-width:0;border:0;outline:0;background:transparent;color:var(--text);font-family:var(--focus-font-latin),var(--focus-font-cjk);font-size:16px;font-weight:680;line-height:1;padding:0;text-align:right;appearance:textfield;-moz-appearance:textfield}.value-box input[type=number]::-webkit-outer-spin-button,.value-box input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}.unit{flex:0 0 auto;font-family:var(--focus-font-latin),var(--focus-font-cjk);font-size:11px;line-height:1;color:var(--muted)}.inline-options{margin-top:10px;display:flex;align-items:center;gap:18px;flex-wrap:wrap}.option-line{display:flex;align-items:center;gap:7px;color:#57505f;font-size:12px}.dark .option-line{color:var(--muted)}.switch{appearance:none;width:32px;height:18px;border:0;border-radius:999px;background:#d7d3dc;position:relative;cursor:pointer;transition:background 120ms ease}.dark .switch{background:#57515e}.switch::after{content:"";position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.13);transition:transform 120ms ease}.switch:checked{background:var(--accent)}.switch:checked::after{transform:translateX(14px)}.classic-panel{display:grid;grid-template-columns:130px minmax(0,1fr);gap:14px;align-items:start}.classic-copy{align-self:center;color:var(--muted);font-size:12px;line-height:1.5}.stopwatch-panel{min-height:86px;display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--line);border-radius:9px;background:var(--surface)}.stopwatch-mark{font-size:36px;color:var(--accent)}.stopwatch-copy strong{display:block;font-family:var(--focus-font-display),var(--focus-font-cjk);font-size:16px}.stopwatch-copy span{display:block;margin-top:4px;color:var(--muted);font-size:12px}.footer{margin-top:auto;padding-top:10px;border-top:1px solid color-mix(in srgb,var(--line) 78%,transparent);display:flex;align-items:center;justify-content:space-between;gap:10px}.hint{min-height:16px;color:var(--muted);font-size:11px}.footer-actions{display:flex;gap:7px}.btn{min-height:36px;border-radius:9px;padding:0 14px;border:0}.btn.ghost{background:transparent;color:#605768}.dark .btn.ghost{color:var(--muted)}.btn.ghost:hover{background:var(--surface-soft)}.btn.primary{background:var(--accent);color:#fff;font-family:var(--focus-font-display),var(--focus-font-cjk);font-weight:700}
#active{padding-top:13px}.active-grid{display:grid;grid-template-columns:minmax(24px,.65fr) minmax(230px,1.55fr) minmax(118px,.8fr);gap:12px;align-items:center}.subject-block{grid-column:2;justify-self:center;width:100%;display:grid;grid-template-columns:38px minmax(0,1fr);gap:10px;align-items:center;min-width:0}.active-icon{width:38px;height:38px;border-radius:11px;background:var(--accent-soft);display:grid;place-items:center;font-size:21px}.subject-copy{min-width:0;text-align:center}.active-title{font-size:18px;font-weight:750;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.active-meta{margin-top:3px;font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.clock-wrap{grid-column:3;justify-self:end;text-align:right;white-space:nowrap}.clock{font-family:var(--focus-font-latin),ui-monospace,"SFMono-Regular",Consolas,monospace;font-size:38px;font-weight:620;line-height:1;color:var(--accent);letter-spacing:.01em;font-variant-numeric:tabular-nums}.active-state{margin-top:6px;min-height:20px;display:flex;align-items:center;justify-content:flex-end;font-size:12px;color:var(--accent)}.active-state.is-paused{width:max-content;margin-left:auto;padding:3px 7px 3px 6px;gap:5px;border:1px solid color-mix(in srgb,var(--accent) 16%,var(--line));border-radius:6px;background:color-mix(in srgb,var(--accent) 6%,var(--surface));color:color-mix(in srgb,var(--accent) 78%,var(--text));font-size:11px;font-weight:650;line-height:1.1;letter-spacing:.015em}.active-state.is-paused::before{content:"";width:7px;height:9px;flex:0 0 auto;background:linear-gradient(90deg,currentColor 0 2px,transparent 2px 5px,currentColor 5px 7px);border-radius:1px;opacity:.88}.progress{height:3px;background:color-mix(in srgb,var(--line) 70%,transparent);border-radius:3px;overflow:hidden;margin-top:12px}.progress span{display:block;height:100%;width:0;background:var(--accent);border-radius:3px;transition:width 120ms linear}.metric-live{margin-top:7px;color:var(--muted);font-size:11px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.metric-live:not([hidden])+.actions{margin-top:8px}.actions{margin-top:12px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.action-btn{min-height:38px;border:1px solid var(--line);background:color-mix(in srgb,var(--surface) 92%,var(--surface-soft));border-radius:8px;color:var(--text);font-family:var(--focus-font-cjk);font-size:13px;font-weight:520}.action-btn:hover{background:var(--surface-soft);border-color:color-mix(in srgb,var(--accent) 35%,var(--line))}.action-btn.danger{color:var(--danger)}.action-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}.secondary{margin-top:9px;display:flex;justify-content:flex-end}.secondary button{border:0;background:transparent;color:var(--muted);padding:4px 6px}.secondary button:hover{color:var(--accent)}body.break .active-icon,body.checkpoint .active-icon{font-size:22px}body.checkpoint .active-icon{color:var(--success)}
#error{position:absolute;left:18px;bottom:7px;color:var(--danger);font-size:11px}
#compact{position:relative;height:100%;display:grid;grid-template-columns:30px 26px auto minmax(0,1fr) max-content;align-items:center;gap:7px;padding:8px 10px;-webkit-app-region:drag}.compact-pin{width:30px;height:30px;border:1px solid color-mix(in srgb,var(--line) 72%,transparent);border-radius:9px;background:var(--surface-soft);color:#403b45;display:grid;place-items:center;padding:0;transition:background 100ms ease,color 100ms ease,border-color 100ms ease}.dark .compact-pin{color:#ddd8e2}.compact-pin:hover{background:var(--surface-soft-2);border-color:var(--line-strong)}.compact-pin[aria-pressed=true]{color:var(--text);background:color-mix(in srgb,var(--surface-soft-2) 92%,var(--text) 3%);border-color:var(--line-strong)}.compact-pin svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;shape-rendering:geometricPrecision}.compact-pin svg *{vector-effect:non-scaling-stroke}.compact-glyph{font-size:20px}.compact-round{font-family:var(--focus-font-cjk);font-size:10px;font-weight:600;line-height:1;color:var(--muted);white-space:nowrap;letter-spacing:.02em}.compact-subject{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center}.compact-clock{justify-self:end;width:max-content;border:0;background:transparent;color:var(--accent);font-family:var(--focus-font-latin),ui-monospace,"SFMono-Regular",Consolas,monospace;font-size:22px;font-weight:620;line-height:1;font-variant-numeric:tabular-nums;padding:0 4px;white-space:nowrap}.compact-clock.is-text{font-family:var(--focus-font-cjk);font-size:14px;font-weight:600;letter-spacing:.02em}.compact-progress{position:absolute;left:10px;right:10px;bottom:2px;height:2px;overflow:hidden;border-radius:999px;background:color-mix(in srgb,var(--line) 48%,transparent);pointer-events:none}.compact-progress span{display:block;height:100%;width:0;border-radius:inherit;background:color-mix(in srgb,var(--accent) 58%,transparent);transition:width 120ms linear}.compact-progress.is-paused span{opacity:.72}

.sidebar{position:relative;height:100%;display:grid;grid-template-rows:auto auto auto minmax(0,1fr) auto;justify-items:center;align-items:center;gap:7px;padding:8px 7px 10px;background:linear-gradient(180deg,var(--surface) 0%,color-mix(in srgb,var(--surface-soft) 28%,var(--surface)) 100%);user-select:none;-webkit-user-select:none;-webkit-app-region:drag;cursor:grab}.sidebar-pin{width:30px;height:30px}.sidebar-clock,.sidebar-pin{-webkit-app-region:no-drag}.sidebar-glyph{font-size:20px;line-height:1}.sidebar-round{font-family:var(--focus-font-cjk);font-size:10px;font-weight:600;line-height:1;color:var(--muted);white-space:nowrap}.sidebar-subject{min-width:0;min-height:0;max-width:100%;max-height:none;overflow:hidden;writing-mode:horizontal-tb;text-orientation:mixed;word-break:break-word;overflow-wrap:anywhere;font-family:var(--focus-font-display),var(--focus-font-cjk);font-size:12px;font-weight:720;line-height:1.22;letter-spacing:.01em;text-align:center}.sidebar-clock{border:0;background:transparent;color:var(--accent);font-family:var(--focus-font-latin),ui-monospace,"SFMono-Regular",Consolas,monospace;font-size:18px;font-weight:650;line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap;padding:0;cursor:pointer}.sidebar-clock.is-text{font-family:var(--focus-font-cjk);font-size:12px;font-weight:600;letter-spacing:.02em}.sidebar-progress{position:absolute;top:8px;bottom:8px;width:3px;overflow:hidden;border-radius:999px;background:color-mix(in srgb,var(--line) 48%,transparent);pointer-events:none}.sidebar.is-dock-left .sidebar-progress{right:2px}.sidebar.is-dock-right .sidebar-progress{left:2px}.sidebar-progress span{position:absolute;left:0;right:0;bottom:0;height:0;border-radius:inherit;background:color-mix(in srgb,var(--accent) 62%,transparent);transition:height 120ms linear}.sidebar-progress.is-paused span{opacity:.72}
@keyframes focus-break-ended-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 0%,transparent)}32%{box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 22%,transparent)}100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 0%,transparent)}}body.break-ended #compact,body.break-ended .sidebar,body.break-ended .shell{animation:focus-break-ended-pulse 1.05s ease-out 1}.active-state.is-awaiting{color:color-mix(in srgb,var(--accent) 76%,var(--text));font-family:var(--focus-font-cjk);font-size:11px;font-weight:600}@media (prefers-reduced-motion:reduce){body.break-ended #compact,body.break-ended .sidebar,body.break-ended .shell{animation:none;box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--accent) 28%,transparent)}}

body.target-reached #active .clock{font-size:22px;color:var(--muted)}
body.target-reached .active-state{color:var(--text);font-weight:600}
body.round-completed #active .clock{font-size:28px;color:var(--text)}
body.round-completed .active-state{color:var(--muted)}
body.round-completed #checkpoint-open{display:block;margin:8px auto 0;background:transparent;border-color:transparent;color:var(--muted);min-height:30px}
.active-icon svg{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8}
.launch-advanced{margin:12px 0;overflow:auto;-webkit-app-region:no-drag}
.launch-advanced summary{cursor:pointer;color:var(--muted);padding:4px 0;-webkit-app-region:no-drag}
.launch-metrics{margin-top:10px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;-webkit-app-region:no-drag}.launch-metrics[data-mode=classic]{grid-template-columns:minmax(130px,180px);justify-content:start}.launch-metrics[hidden]{display:none}.launch-advanced[hidden]{display:none}
.mode-tab,.btn.primary{font-family:var(--focus-font-cjk)}
.mode-tab{display:flex;align-items:center;justify-content:center;gap:7px;border:1px solid transparent;transition:background var(--motion-fast) ease,color var(--motion-fast) ease,border-color var(--motion-fast) ease,transform var(--motion-fast) ease,box-shadow var(--motion-fast) ease}.mode-tab::before{display:inline-grid;place-items:center;width:15px;height:15px;color:currentColor;font-family:var(--focus-font-latin);font-size:14px;font-weight:500;line-height:1}.mode-tab[data-mode=classic]::before{content:"◷"}.mode-tab[data-mode=pomodoro]::before{content:"↻"}.mode-tab[data-mode=stopwatch]::before{content:"▥"}.mode-tab:hover,.mode-tab:focus-visible{background:var(--surface-soft-2);color:var(--text)}.mode-tab[aria-pressed=true]{border-color:var(--line);box-shadow:0 1px 2px rgba(34,27,44,.06),inset 0 1px 0 rgba(255,255,255,.45)}.mode-tab:active{transform:translateY(1px);box-shadow:none}.launch-source-option{position:relative;padding-right:30px;transition:background var(--motion-fast) ease}.launch-source-option[aria-selected=true]::after{content:"✓";position:absolute;right:10px;top:50%;transform:translateY(-50%);color:var(--accent);font-size:14px;font-weight:700}.launch-metrics .metric{min-height:74px;padding:10px;border:1px solid var(--line);border-radius:9px;background:color-mix(in srgb,var(--surface-soft) 68%,var(--surface));transition:background var(--motion-fast) ease,border-color var(--motion-fast) ease,transform var(--motion-fast) ease}.launch-metrics .metric:hover{border-color:color-mix(in srgb,var(--accent) 22%,var(--line));background:var(--surface-soft)}.launch-metrics .metric-title{font-size:10px;font-weight:600;letter-spacing:.02em}.launch-metrics .value-box{min-height:34px;border:0;background:transparent;padding:0;justify-content:flex-start}.launch-metrics .value-box input[type=number]{font-size:20px;font-weight:650;text-align:left}.btn,.action-btn{transition:background var(--motion-fast) ease,border-color var(--motion-fast) ease,color var(--motion-fast) ease,transform var(--motion-fast) ease,box-shadow var(--motion-fast) ease}.btn.primary{box-shadow:none}.btn.primary:hover,.action-btn.primary:hover{filter:brightness(1.025);box-shadow:none;transform:none}.btn:active,.action-btn:active{transform:none;box-shadow:none}.action-btn.danger:hover{border-color:color-mix(in srgb,var(--danger) 36%,var(--line));background:color-mix(in srgb,var(--danger) 6%,var(--surface))}
body.target-reached .actions{display:flex;justify-content:flex-end}
body.target-reached .actions button{padding-inline:14px}
@media(prefers-reduced-motion:reduce){.progress span,.compact-progress span,.sidebar-progress span{transition:none}}

/* 0.24.16 confirmed Launcher; active/compact/sidebar projections stay intact. */
body.launching {
  --bg: #faf9fc;
  --surface: #fff;
  --surface-soft: #f6f5f8;
  --surface-soft-2: #ebe9ef;
  --text: #302d36;
  --muted: #68636e;
  --line: #dedbe3;
  --accent: #69518f;
  --accent-soft: #efebf5;
  --launch-selected-border: #d8cfe5;
}
body.launching.dark{--bg:#1d1e21;--surface:#202124;--surface-soft:#292a2d;--surface-soft-2:#333438;--text:#efefed;--muted:#aaa;--line:#414246;--accent:#c5baff;--accent-soft:#302b43;--launch-selected-border:#514762}
.launching .shell{padding:18px 28px;background:var(--surface)}
.launching .launcher{gap:8px;overflow-y:auto;overflow-x:hidden;-webkit-app-region:no-drag}
.launching .launch-heading{flex-shrink:0;margin-top:8px;gap:12px;-webkit-app-region:drag}
.launching .launch-heading h1{font-family:var(--focus-font-display),var(--focus-font-cjk);font-size:26px;font-weight:600;line-height:1.25}
.launch-heading-copy p{margin:2px 0 0;color:var(--muted);font-size:13px}
.launching .focus-icon{width:36px;height:36px;border:0;border-radius:var(--r-sm);background:var(--surface-soft);font-size:21px}
.launching .subject-wrap{display:grid;gap:6px;flex-shrink:0;margin-top:6px;min-height:0;padding:0;border:0;background:transparent;box-shadow:none}
.launch-field-label{font-size:13px;color:var(--muted);font-weight:400}
.launching .subject-wrap input{height:40px;padding:0 12px;border:1px solid var(--line);border-radius:var(--r-sm);font-size:14px;font-weight:400;text-align:left;background:var(--surface)}
.launching .subject-wrap input:focus{border-color:var(--accent)}
.launching .launch-source{flex-shrink:0;margin:0;min-height:36px;gap:12px;font-size:13px}
.launching .launch-source-picker{width:auto;flex:1;min-width:0}
.launching .launch-source-trigger{min-height:34px;border-color:var(--line);background:var(--surface);font-size:14px;border-radius:var(--r-sm)}
.launch-mode-field{display:grid;gap:6px;flex-shrink:0}
.launching .mode-tabs{margin:0;padding:3px;gap:4px;background:var(--surface-soft);border-radius:var(--r-md)}
.launching .mode-tab{min-height:32px;font-size:13px;font-weight:500;color:var(--muted);box-shadow:none;transform:none}
.launching .mode-tab::before{display:none}
.launching .mode-tab[aria-pressed=true]{color:var(--accent);background:var(--accent-soft);border-color:var(--launch-selected-border);box-shadow:none}
.launching .mode-tab:active{transform:none}
.launch-preview{flex:1 0 64px;display:grid;place-items:center;padding:8px 0;font:500 52px/1 var(--focus-font-latin);font-variant-numeric:tabular-nums;letter-spacing:-.025em;color:var(--text)}
.launching .launch-metrics{flex-shrink:0;gap:12px;margin:0}
.launching .launch-metrics .metric{min-height:0;padding:0;border:0;background:transparent;gap:4px}
.launching .launch-metrics .metric-title{font-size:13px;font-weight:400;color:var(--muted);letter-spacing:0}
.launching .launch-metrics .value-box{min-height:32px;justify-content:flex-start}
.launching .launch-metrics .value-box input[type=number]{width:4ch;border:1px solid var(--line);border-radius:var(--r-sm);font-size:14px;font-weight:500;text-align:center;padding:4px}
.launching .launch-metrics[data-mode=classic]{grid-template-columns:minmax(130px,180px);justify-content:center}
.launching .launch-advanced{flex-shrink:0;margin:0;overflow:visible;font-size:13px}
.launching .launch-advanced summary{padding:2px 0}
.launching #options{min-height:0;padding:0}
.launching .inline-options{margin-top:6px;gap:18px}
.launching .footer{flex-shrink:0;margin-top:auto;padding-top:8px;border:0}
.launching .footer-actions{width:100%;justify-content:space-between}
.launching .btn.primary{background:#222;color:#fff;font-weight:500;box-shadow:none}
.launching .btn.primary:hover{background:#333;filter:none}
.launching.dark .btn.primary{border:1px solid var(--line)}
.launching .unit{font-size:12px}
@media(max-width:480px){.launching .shell{padding:16px}.launching .launch-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.launching .launch-heading h1{font-size:24px}}

/* Infinite stopwatch: four moving ten-minute cells, one cumulative count. */
body.stopwatch-active #compact{grid-template-columns:24px minmax(0,1fr) max-content max-content max-content;gap:6px}
body.stopwatch-active #compact-pin,body.stopwatch-active #compact-round{display:none}
body.stopwatch-active #compact-clock{font-size:20px;color:var(--text);padding:0}
.stopwatch-trace-count{font:650 10px/1 var(--focus-font-latin);color:var(--accent);background:var(--accent-soft);border-radius:6px;padding:4px;white-space:nowrap}
#compact-pause{width:25px;height:27px;border:0;border-radius:7px;background:var(--surface-soft);color:var(--text);padding:0;display:none;-webkit-app-region:no-drag}
body.stopwatch-active #compact-pause:focus-visible{outline:2px solid var(--accent)}
.is-trace{display:flex!important;gap:3px;background:transparent!important;overflow:hidden}
.is-trace .trace-cell{flex:1;min-width:0;height:100%;border-radius:4px;background:var(--surface-soft-2);overflow:hidden}
.is-trace .trace-cell i{display:block;height:100%;background:color-mix(in srgb,var(--accent) 68%,transparent);border-radius:4px}
body.stopwatch-active #sidebar-trace-count{font-size:10px;color:var(--accent)}
body.reminder-visible{display:flex;flex-direction:column;overflow-y:auto;scrollbar-width:none}
body.reminder-visible #compact{flex:none;height:${FOCUS_RAIL_THICKNESS}px}
body.reminder-visible .shell{flex:none;height:168px}
#focus-reminder{order:1;flex:none;width:100%;padding:12px 14px 13px;overflow-wrap:anywhere;background:var(--surface);border-top:1px solid var(--line);-webkit-app-region:no-drag}
#focus-reminder strong{display:block;font-size:13px;font-weight:680;color:var(--text)}
#focus-reminder p{margin:4px 0 10px;color:var(--muted);font-size:11px;white-space:normal}
.reminder-actions{display:flex;flex-wrap:wrap;gap:7px;justify-content:flex-end}
.reminder-actions button{flex:0 0 auto;max-width:100%;white-space:normal;min-height:28px;border-radius:7px;border:1px solid var(--line);background:var(--surface-soft);padding:4px 10px;font:inherit;font-size:11px;line-height:1.4;color:var(--text)}
.reminder-actions button.primary{border-color:var(--accent);background:var(--accent-soft);color:var(--accent);font-weight:650}

/* Focus Island — compact visual contract. All timer modes share one control. */
body:not(.launching) #compact{display:flex;gap:7px;align-items:center;padding:0 9px 2px 11px;min-width:0;background:linear-gradient(160deg,var(--surface),color-mix(in srgb,var(--surface) 90%,var(--surface-soft)));user-select:none;-webkit-app-region:drag;cursor:grab}
/* Electron moves the frameless card natively, with no JS polling or jitter.
   Interactive buttons remain no-drag; native cursor tracking reveals hover controls. */
body:not(.launching) #compact-pin{display:none!important}
#compact-glyph{display:inline-flex;align-items:center;justify-content:center;flex:0 0 24px;line-height:1;font-size:21px;filter:drop-shadow(0 1px 1px rgba(110,46,59,.10))}
#compact-info{display:flex;flex-direction:column;justify-content:center;gap:2px;min-width:0;max-width:none;flex:1 1 auto;overflow:hidden}
#compact-info .compact-subject{font-family:var(--focus-font-cjk);font-size:${FOCUS_TITLE_SIZE}px;font-weight:${FOCUS_TITLE_WEIGHT};line-height:1.3;text-align:left;max-width:100%;letter-spacing:-.01em}
/* Hover actions must not take the task's space: give the task two lines
   instead of forcing an ellipsis, and temporarily collapse secondary status. */
body.compact-native-hover #compact-info .compact-subject{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;white-space:normal;overflow:hidden;overflow-wrap:anywhere;max-height:37px}
#compact-state{max-height:0;opacity:0;overflow:hidden;color:var(--muted);font-size:10px;white-space:nowrap;line-height:1.25;transition:opacity 120ms ease,max-height 120ms ease}
#compact-state::before{content:"";display:inline-block;vertical-align:middle;width:5px;height:5px;border-radius:50%;background:color-mix(in srgb,var(--accent) 55%,transparent);margin-right:6px}
body.compact-native-hover #compact-state,body.is-timer-paused #compact-state{max-height:16px;opacity:1}
/* During hover, the title takes priority over the secondary status even if paused. */
body.compact-native-hover #compact-state{max-height:0;opacity:0}
body:not(.launching) #compact-round{display:none!important}
body:not(.launching) #compact-clock{margin-left:auto;flex:0 0 auto;justify-self:auto;font-family:var(--focus-font-latin),ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums;color:var(--text);font-size:27px;font-weight:660;letter-spacing:-.045em;padding:0;text-align:right}
body:not(.launching) #compact-clock.is-text{font-family:var(--focus-font-cjk);font-size:15px;letter-spacing:0}
body.stopwatch-active #compact-clock{font-size:26px;color:var(--text);padding:0}
body.compact-native-hover #compact-clock,body.compact-native-hover.stopwatch-active #compact-clock{font-size:23px}
#compact .stopwatch-trace-count{flex:0 0 auto;margin-left:0;font:650 10px/1 var(--focus-font-latin);color:color-mix(in srgb,var(--accent) 86%,var(--text));background:var(--accent-soft);padding:6px 8px;border:1px solid color-mix(in srgb,var(--accent) 12%,transparent);border-radius:8px;white-space:nowrap}
/* Preserve the ten-minute count without spending a full text-column on it. */
body.compact-native-hover #compact .stopwatch-trace-count:not([hidden]){position:absolute;top:2px;left:15px;z-index:2;padding:2px 4px;font-size:9px;line-height:1;border:0;box-shadow:none;pointer-events:none}
#compact-controls{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex:0 0 0px;min-width:0;width:0;max-width:0;opacity:0;overflow:hidden;pointer-events:none;transition:flex-basis 140ms ease,width 140ms ease,max-width 140ms ease,opacity 130ms ease;-webkit-app-region:no-drag}
body.compact-native-hover #compact-controls,#compact-controls:has(:focus-visible){flex-basis:98px;width:98px;max-width:98px;opacity:1;overflow:visible;pointer-events:auto}
#compact-controls .compact-divider{display:none}
#compact-clock{-webkit-app-region:no-drag}
#compact-pause:not([hidden]){width:29px;height:30px;min-width:29px;border:0;border-radius:9px;background:var(--surface-soft-2);color:color-mix(in srgb,var(--text) 76%,var(--muted));display:grid;place-items:center;padding:0;cursor:pointer;transition:background 130ms ease,color 130ms ease;-webkit-app-region:no-drag}
#compact-pause svg{width:16px;height:16px;display:block}
#compact-pause:hover{background:var(--accent-soft);color:var(--accent)}
#compact-pause:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
#compact-stop:not([hidden]){display:grid;place-items:center;flex:0 0 29px;width:29px;height:30px;border:0;border-radius:9px;background:var(--surface-soft-2);color:color-mix(in srgb,var(--text) 76%,var(--muted));padding:0;-webkit-app-region:no-drag}
#compact-stop svg{width:16px;height:16px}
#compact-stop:hover{background:color-mix(in srgb,var(--danger) 7%,var(--surface-soft-2));color:var(--danger)}
#compact-stop:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
body:not(.launching) #compact-progress{bottom:1px;left:17px;right:17px;height:3px;background:color-mix(in srgb,var(--line) 57%,transparent);border-radius:999px}
body:not(.launching) #compact-progress .trace-cell{background:color-mix(in srgb,var(--accent) 11%,var(--surface-soft-2));border-radius:999px}
body:not(.launching) #compact-progress .trace-cell i{background:linear-gradient(90deg,color-mix(in srgb,var(--accent) 52%,white),color-mix(in srgb,var(--accent) 78%,transparent));border-radius:999px}

/* Vertical controls participate in layout: the bottom clock is never covered. */
.sidebar{display:flex;flex-direction:column;justify-content:flex-start;align-items:center}
.sidebar .sidebar-subject{flex:1 1 auto;max-height:none;min-height:0}
.sidebar #sidebar-clock{flex:0 0 auto;margin-top:auto}
#sidebar-controls{position:relative;left:auto;bottom:auto;z-index:3;display:flex;flex:0 0 0px;flex-direction:column;align-items:center;gap:4px;width:38px;height:0;max-height:0;margin-top:-7px;padding:0;border:0;border-radius:11px;background:var(--surface);box-shadow:none;transform:none;overflow:hidden;opacity:0;visibility:hidden;pointer-events:none;transition:opacity 110ms ease,height 110ms ease,max-height 110ms ease;-webkit-app-region:no-drag}
body.compact-native-hover #sidebar-controls,#sidebar-controls:has(:focus-visible){flex-basis:80px;height:80px;max-height:80px;margin-top:0;padding:4px 2px;border:1px solid var(--line);box-shadow:0 3px 12px rgba(25,16,41,.11);opacity:1;visibility:visible;overflow:visible;pointer-events:auto}
#sidebar-controls button:not([hidden]){display:grid;place-items:center;width:30px;height:30px;flex:0 0 30px;border:1px solid var(--line);border-radius:8px;padding:0;background:var(--surface-soft-2);color:var(--text);-webkit-app-region:no-drag}
#sidebar-controls button svg{width:15px;height:15px}
#sidebar-pause:hover,#sidebar-pause:focus-visible{background:var(--accent-soft);color:var(--accent)}
#sidebar-stop:hover,#sidebar-stop:focus-visible{background:color-mix(in srgb,var(--danger) 9%,var(--surface));color:var(--danger)}
/* Sidebar progress is a continuous rail. */
#sidebar-progress.sidebar-progress{display:block;border-radius:999px;background:color-mix(in srgb,var(--accent) 14%,var(--surface-soft))}
#sidebar-progress.sidebar-progress > #sidebar-progress-fill{display:block;width:100%;border-radius:999px;background:var(--accent);transition:height 120ms linear}
body.launching .shell{padding:12px 22px 10px;overflow:hidden}
body.launching .launcher{height:calc(100% - 32px);min-height:0;overflow:hidden auto;scrollbar-width:thin;gap:6px;padding-bottom:5px}
body.launching .launcher .footer-actions .btn { flex-shrink:0;outline-offset:-2px }
body.launching .launch-heading{margin-top:0;gap:8px}
body.launching .launch-heading .focus-icon{width:34px;height:34px;flex-shrink:0;border-radius:10px;background:var(--accent-soft)}
body.launching .launch-heading h1{font-size:21px;font-weight:650;letter-spacing:-.02em}
body.launching .launch-heading-copy p{display:none}
body.launching .subject-wrap{display:grid;grid-template-columns:minmax(0,1fr);align-items:stretch;gap:4px;width:100%;min-height:0;margin-top:2px;padding:7px 11px;border:1px solid var(--line);border-radius:10px;background:var(--surface-soft);box-shadow:none;transition:border-color 100ms ease}
body.launching .subject-wrap:focus-within{border-color:color-mix(in srgb,var(--accent) 38%,var(--line));box-shadow:none}
body.launching .subject-wrap .launch-field-label{display:block;line-height:1.25;text-align:left}
body.launching .subject-wrap input{display:block;width:100%;min-width:0;max-width:100%;height:34px;margin:0;padding:0 5px;box-sizing:border-box;border:0;border-radius:0;outline:none;background:transparent;box-shadow:none;text-align:left;font-size:14px;font-weight:500;line-height:1.35}
body.launching .subject-wrap input:focus-visible{outline:none;box-shadow:none}
body.launching .launch-source{margin-top:3px;margin-bottom:1px;min-height:28px}
body.launching .launch-mode-field{margin-top:4px;gap:5px}
body.launching .mode-tabs{margin-top:3px;padding:4px;border:0;border-radius:10px;background:var(--surface-soft);gap:4px}
body.launching .mode-tab{min-height:34px;border:1px solid transparent;border-radius:8px;font-size:13px;font-weight:620;letter-spacing:.01em}
body.launching .mode-tab[aria-pressed=true]{border-color:transparent;background:var(--surface);color:var(--accent);box-shadow:none}
body.launching .launch-time-card{display:grid;grid-template-columns:minmax(145px,.95fr) minmax(180px,1.05fr);gap:4px 22px;align-items:center;min-height:0;margin-top:8px;padding:9px 13px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface-soft);box-shadow:none;flex-shrink:0}
body.launching .launch-time-card:has(#launch-metrics[hidden]){grid-template-columns:minmax(0,1fr)}
body.launching .launch-time-lead{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:15px;min-height:17px;color:var(--muted);font-size:11px}
body.launching #launch-time-label{font-weight:650;color:var(--text);font-size:12px}
body.launching #launch-time-hint{display:none}
body.launching .launch-time-card .launch-preview{grid-column:1;display:flex;align-items:center;justify-content:flex-start;flex:none;min-height:40px;padding:2px 0;margin:0;font:520 42px/1.1 var(--focus-font-latin);font-variant-numeric:tabular-nums;letter-spacing:-.045em;color:var(--accent)}
body.launching .launch-time-card .launch-metrics{grid-column:2;margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
body.launching .launch-time-card .launch-metrics[data-mode=classic]{grid-template-columns:minmax(130px,1fr);justify-content:stretch}
body.launching .launch-time-card .launch-metrics .metric{display:flex;flex-direction:column;justify-content:center;min-height:0;gap:3px;padding:4px 0;border:0;border-radius:0;background:transparent}
body.launching .launch-time-card .launch-metrics .metric-title{font-size:10px;color:var(--muted);font-weight:520}
body.launching .launch-time-card .launch-metrics .value-box{display:flex;align-items:center;gap:5px;min-height:29px;padding:0 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
body.launching .launch-time-card .launch-metrics .value-box input[type=number]{width:4ch;border:0;border-radius:0;outline:none;background:transparent;box-shadow:none;padding:0;font-family:var(--focus-font-latin);font-size:17px;font-weight:650;text-align:left;line-height:1.3}
body.launching .launch-time-card .unit{font-size:11px;color:var(--muted)}
body.launching .launch-advanced{position:relative;overflow:visible;margin:0;border:0;padding:0;font-size:12px}
body.launching .launch-advanced summary{min-height:22px;padding:0 2px;color:var(--muted);font-size:12px}
body.launching .launch-advanced[open] #options{position:absolute;right:0;bottom:calc(100% + 6px);z-index:30;min-width:220px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--surface);box-shadow:0 10px 28px rgba(38,29,57,.16)}
body.launching #options{min-height:0;padding:0}
body.launching .inline-options{display:grid;gap:2px;margin:0}
body.launching .advanced-toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:var(--text);text-align:left}
body.launching .advanced-toggle:hover{background:var(--surface-soft)}
body.launching .advanced-toggle-state{color:var(--muted);font-size:11px}
body.launching .advanced-toggle[aria-pressed=true] .advanced-toggle-state{color:var(--accent)}
body.launching .footer{flex-shrink:0;margin-top:auto;padding-top:5px;border-top:1px solid var(--line)}
body.launching .footer-actions .btn{min-height:35px;padding:0 15px}
body.launching .footer-actions .btn.primary{border-radius:9px;box-shadow:0 2px 8px color-mix(in srgb,var(--accent) 17%,transparent);transition:transform 100ms ease,box-shadow 100ms ease}
body.launching .footer-actions .btn.primary:active{transform:translateY(1px);box-shadow:none}
body.launching:not(.dark) .subject-wrap { background: var(--surface); }
body.launching:not(.dark) .mode-tab[aria-pressed=true] {
  background: var(--accent-soft);
  border-color: var(--launch-selected-border);
}
body.launching:not(.dark) .launch-time-card {
  background: #f8f6fb;
  border-color: #e6e0ee;
}
body.launching:not(.dark) .launch-time-card .value-box:focus-within {
  border-color: var(--accent);
}
body.launching:not(.dark) .footer-actions .btn.primary {
  background: var(--accent);
  color: white;
  box-shadow: none;
}
body.launching:not(.dark) .footer-actions .btn.primary:hover { background: #574178; }
@media(max-width:480px){
  body.launching .shell{padding:13px 16px}
  body.launching .launch-time-card{grid-template-columns:minmax(120px,.85fr) minmax(160px,1.15fr);gap:4px 8px;padding:8px 10px}
  body.launching .launch-time-card .launch-preview{grid-column:1;min-height:38px;font-size:35px}
  body.launching .launch-time-card .launch-metrics{grid-column:2;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}
}
@media(max-height:520px){
  body.launching .shell{padding-top:10px;padding-bottom:8px}
  body.launching .launcher{gap:4px}
  body.launching .launch-heading .focus-icon{width:32px;height:32px}
  body.launching .subject-wrap{padding:6px 11px}
  body.launching .subject-wrap input{height:32px}
  body.launching .launch-source{min-height:27px}
  body.launching .launch-mode-field{gap:4px}
  body.launching .mode-tab{min-height:32px}
  body.launching .launch-time-card{padding:7px 12px 7px;gap:3px}
  body.launching .launch-time-card .launch-preview{min-height:38px}
  body.launching .launch-time-card .launch-metrics{gap:5px}
  body.launching .launch-advanced summary{min-height:20px}
  body.launching .footer{padding-top:8px}
  body.launching .footer-actions .btn{min-height:34px}
}
@media(prefers-reduced-motion:reduce){#compact-state,#compact-controls,#compact-pause,#compact-stop{transition:none}}



/* D1: the original warm-white timer material translated into a single-edge ring. */
html,html:has(body.is-orb),body.is-orb{background:transparent!important}
#orb{position:absolute;inset:0 auto auto 0;width:${FOCUS_ORB_SIZE}px;height:${FOCUS_ORB_SIZE}px;padding:0;border:0;outline:0;border-radius:50%;background:transparent;box-shadow:none;-webkit-app-region:no-drag;user-select:none;-webkit-user-select:none;touch-action:none;cursor:grab;overflow:hidden;transition:background-color 140ms ease}
#orb::before{content:none}
#orb:hover::before{background:#fdfcfe}
body.dark #orb::before{background:#292832}
body.dark #orb:hover::before{background:#302e38}
#orb:active{cursor:grabbing}
#orb-content{position:absolute;left:0;top:0;width:60px;height:60px;transform-origin:top left}#orb-arc{position:absolute;inset:0;width:60px;height:60px;pointer-events:none}
#orb-arc circle,#orb-arc path{shape-rendering:geometricPrecision}
#orb-track{stroke:color-mix(in srgb,var(--orb-accent,#b9a0e6) 16%,var(--orb-edge,#e5dfea) 84%)}
#orb-ring{stroke:color-mix(in srgb,var(--orb-accent,#a58add) 83%,#b6a6e8 17%);stroke-width:4.3;stroke-linecap:round;transition:stroke-dasharray 180ms linear,opacity 150ms ease}
body.is-timer-paused #orb-ring{opacity:.45}
body.break #orb-ring{stroke:color-mix(in srgb,var(--orb-accent,#a58add) 44%,#b7b3cd 56%)}
#orb-glyph{position:absolute;top:11px;left:8px;right:8px;height:14px;display:grid;place-items:center;font-size:12.5px;line-height:1;color:color-mix(in srgb,var(--orb-accent,#9f83d2) 70%,var(--orb-text,#413b4a) 30%);pointer-events:none}
#launch-glyph img,#active-icon img,#compact-glyph img,#sidebar-glyph img,#orb-glyph img,
#compact-glyph svg,#sidebar-glyph svg,#launch-glyph svg{width:1em;height:1em;object-fit:contain}
#orb-glyph svg{width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
#orb-clock{position:absolute;top:29px;left:5px;width:calc(100% - 10px);height:16px;border:0;padding:0;border-radius:50%;background:transparent;display:grid;place-items:center;font-family:"Times New Roman","Liberation Serif",serif;font-feature-settings:"tnum" 1,"lnum" 1;font-variant-numeric:tabular-nums lining-nums;font-size:15.1px;font-weight:700;line-height:1;letter-spacing:-.05em;color:#201b26;white-space:nowrap;-webkit-app-region:no-drag;cursor:inherit}
body.dark #orb-clock{color:#f2f0f5}
#orb-clock.is-long{font-size:11.2px;letter-spacing:-.05em}
#orb-clock:focus-visible{outline:1.5px solid var(--orb-accent,#a58add);outline-offset:-3px}

/* Controls take space from the title within the fixed native window. */
body:not(.launching) #compact{gap:0}
#compact-info{margin:0 6px}
body:not(.launching) #compact-info .compact-subject,
body.compact-native-hover #compact-info .compact-subject{
  display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;
  white-space:normal;overflow-wrap:anywhere;line-height:1.21;max-height:2.42em;
  font-size:var(--focus-title-size,14px);text-align:center
}
body:not(.launching) #compact-controls{
  flex-basis:0;width:0;max-width:0;margin-left:0;visibility:hidden;
  overflow:hidden;transform:translateX(8px);
  transition:flex-basis 160ms ease,width 160ms ease,max-width 160ms ease,margin-left 160ms ease,
    transform 160ms ease,opacity 120ms ease,visibility 0s 160ms
}
body.compact-native-hover:not(.launching) #compact-controls{
  flex-basis:63px;width:63px;max-width:63px;margin-left:6px;visibility:visible;transform:none;
  transition-delay:0s
}
body:not(.launching) #compact-clock,body.compact-native-hover #compact-clock,
#sidebar #sidebar-clock,#orb #orb-clock{
  font-family:var(--focus-timer-font);font-weight:var(--focus-timer-weight,700);
  font-variant-numeric:tabular-nums lining-nums;color:var(--text)
}
body:not(.launching) #compact-clock,body.compact-native-hover #compact-clock{font-size:23px}
#sidebar #sidebar-clock{font-size:18px}
body:not(.launching) #compact-clock.is-long{font-size:15px}
#sidebar #sidebar-clock.is-long{font-size:11px}
#compact-clock:not(.is-text),#sidebar-clock:not(.is-text){-webkit-app-region:drag;cursor:grab}
#orb,#orb #orb-clock{-webkit-app-region:drag}
#orb #orb-clock{color:var(--orb-text);pointer-events:none}
#sidebar-subject.sidebar-subject{
  display:-webkit-box;-webkit-box-orient:vertical;-webkit-box-pack:center;-webkit-line-clamp:5;
  flex:1 1 auto;min-width:0;min-height:0;max-width:100%;max-height:none;align-self:stretch;
  writing-mode:horizontal-tb;text-orientation:mixed;width:auto;line-height:1.25;white-space:normal;
  overflow:hidden;overflow-wrap:anywhere;word-break:break-word;text-overflow:ellipsis;text-align:center;
  font-family:var(--focus-font-cjk);font-size:var(--focus-title-size,${FOCUS_TITLE_SIZE}px);font-weight:${FOCUS_TITLE_WEIGHT};letter-spacing:-.01em
}
#sidebar #sidebar-controls{
  order:2;
  flex-basis:0;width:29px;height:0;max-height:0;margin-top:-7px;padding:0;gap:4px;
  border:0;background:transparent;box-shadow:none;overflow:hidden;visibility:hidden;
  transform:translateY(8px);
  transition:flex-basis 160ms ease,height 160ms ease,max-height 160ms ease,margin-top 160ms ease,
    transform 160ms ease,opacity 120ms ease,visibility 0s 160ms
}
body.compact-native-hover #sidebar #sidebar-controls{
  flex-basis:62px;height:62px;max-height:62px;margin-top:0;visibility:visible;transform:none;
  transition-delay:0s
}
#sidebar #sidebar-budget{order:1;flex:0 0 auto;width:100%;max-width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:2px;font:600 9px/1.1 var(--focus-timer-font);font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--muted);text-align:center;margin-top:auto;overflow:hidden}
#sidebar #sidebar-budget[data-overtime=true]{color:var(--danger)}
#sidebar #sidebar-budget svg,#compact-state[data-budget=true] svg{display:block;width:11px;height:11px;flex:0 0 11px;opacity:.82}
#compact-state[data-budget=true]{display:flex;align-items:center;justify-content:center;gap:3px}
#sidebar #sidebar-budget{font-size:10px;gap:3px}
#compact-info{align-items:center;text-align:center;gap:3px}
#sidebar-info{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:5px;flex:1 1 0;min-height:0;width:100%;overflow:hidden}
#sidebar.sidebar{padding-inline:3px;gap:4px}
#sidebar #sidebar-subject.sidebar-subject{
  display:block;align-self:center;writing-mode:vertical-rl;text-orientation:mixed;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;
  min-height:0;width:auto;font-size:13px;line-height:1.25;letter-spacing:.02em
}
#sidebar #sidebar-clock{font-size:15px}
#sidebar #sidebar-clock.is-long{font-size:10px}
#sidebar #sidebar-budget,#sidebar #sidebar-clock{margin-top:0}
#sidebar #sidebar-controls{order:3}
#compact-state[data-budget=true]{font-family:var(--focus-timer-font);font-variant-numeric:tabular-nums;color:var(--muted)}
#compact-state[data-budget=true][data-overtime=true]{color:var(--danger)}
#sidebar #sidebar-clock{order:2}
#sidebar:has(#sidebar-budget:not([hidden])) #sidebar-clock{margin-top:0}
#sidebar #sidebar-controls{order:3}
@media(prefers-reduced-motion:reduce){
  body:not(.launching) #compact-controls,#sidebar #sidebar-controls{transition:none}
}
#sidebar #sidebar-controls button:not([hidden]){
  width:29px;height:29px;flex:0 0 29px;border:0;border-radius:9px;background:var(--surface-soft-2);
  color:color-mix(in srgb,var(--text) 76%,var(--muted));transition:background 130ms ease,color 130ms ease
}
#sidebar #sidebar-pause svg{width:16px;height:16px}
#sidebar #sidebar-stop svg{width:16px;height:16px}
#compact .stopwatch-trace-count:not([hidden]),body.compact-native-hover #compact .stopwatch-trace-count:not([hidden]){
  position:absolute;top:2px;left:15px;padding:2px 4px;font-size:9px;pointer-events:none
}
#sidebar-trace-count:not([hidden]){position:absolute;top:2px;right:4px}
body.todo-budget-present:not(.compact-native-hover) #compact-state{max-height:16px;opacity:1}
body{--smart-focus-warning:#a96943}
body.dark{--smart-focus-warning:#e4b18b}
body.smart-focus-interrupted{--smart-focus-warning:var(--danger)}
body.smart-focus-grace #compact-state,body.smart-focus-interrupted #compact-state{max-height:16px;opacity:1;color:var(--smart-focus-warning)}

body.smart-focus-interrupted #orb #orb-clock,body.smart-focus-interrupted #compact-clock,body.smart-focus-interrupted #sidebar #sidebar-clock{color:var(--smart-focus-warning)}
body.smart-focus-grace #orb #orb-clock,body.smart-focus-grace #sidebar #sidebar-clock{color:var(--smart-focus-warning)}
body.todo-budget-over:not(.break):not(.is-timer-paused) #orb #orb-clock,body.todo-budget-over:not(.break):not(.is-timer-paused) #compact-clock,body.todo-budget-over:not(.break):not(.is-timer-paused) #sidebar #sidebar-clock,body.todo-budget-over .metric-live{color:var(--danger)}
@media(max-width:360px){
  body.launching .launch-time-card{grid-template-columns:minmax(108px,.9fr) minmax(0,1.1fr);gap:3px 6px;padding:5px 8px 4px}
  body.launching .launch-time-card .launch-preview{grid-column:1;min-height:32px;font-size:39px}
  body.launching .launch-time-card .launch-metrics{grid-column:2;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px}
  body.launching .launch-time-card .launch-metrics[data-mode=classic]{grid-template-columns:minmax(0,1fr)}
  body.launching .launch-time-card .launch-metrics .metric{min-height:36px;padding:4px 6px}
  body.launching .launch-time-card .launch-metrics .value-box{gap:3px}
  body.launching .launch-time-card .launch-metrics .value-box input[type=number]{width:3ch;font-size:14px}
  body.launching .launch-time-card .unit{font-size:10px}
}
body.launching .launch-time-card .launch-preview .metric{display:block;border:0;background:transparent;padding:0}
body.launching .launch-preview .metric-title{display:none}
body.launching .launch-time-card .launch-preview .value-box{display:flex;align-items:baseline;gap:6px;border:0;padding:0;background:none}
body.launching .launch-time-card .launch-preview .value-box input[type=number]{
  width:3.45ch;min-width:0;padding:1px 3px;appearance:textfield;box-shadow:none;background:var(--surface);
  font:inherit;font-size:36px;line-height:1.22;letter-spacing:-.02em;color:var(--accent);text-align:center;
  border:1px solid var(--line);border-radius:9px;-webkit-app-region:no-drag
}
body.launching .launch-preview input::-webkit-inner-spin-button{appearance:none}
body.launching .launch-time-card input[type=number]:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
body.launching .launch-time-card .launch-preview .unit{font:500 14px/1 var(--focus-font-cjk);letter-spacing:normal}
body.launching .launch-time-card .launch-metrics[hidden]{display:none}
body.launching .launch-time-card .launch-metrics .metric:last-child:nth-child(odd){grid-column:1/-1}
</style></head><body><section id="compact" hidden><span id="compact-glyph" class="compact-glyph" aria-hidden="true"></span><span id="compact-round" class="compact-round" hidden></span><span id="compact-info" class="compact-info"><span id="compact-subject" class="compact-subject"></span><span id="compact-state" class="compact-state" hidden></span></span><span id="compact-trace-count" class="stopwatch-trace-count" hidden></span><button id="compact-clock" class="compact-clock" aria-label="${label("专注时间", "Focus time")}"></button><span id="compact-controls" class="compact-controls"><span class="compact-divider" aria-hidden="true"></span><button id="compact-pause" class="compact-pause" data-action="pause" aria-label="${label("暂停或继续计时", "Pause or resume timer")}" hidden></button><button id="compact-stop" class="compact-stop" data-action="end" aria-label="${label("结束专注", "End focus")}" hidden>${FOCUS_COMPACT_STOP_SVG}</button></span><div id="compact-progress" class="compact-progress" aria-hidden="true"><span id="compact-progress-fill"></span></div></section><section id="sidebar" class="sidebar is-dock-right" hidden aria-label="${label("侧边专注缩略窗", "Focus sidebar")}"><div id="sidebar-progress" class="sidebar-progress" aria-hidden="true"><span id="sidebar-progress-fill"></span></div><span id="sidebar-glyph" class="sidebar-glyph" aria-hidden="true"></span><span id="sidebar-round" class="sidebar-round" hidden></span><span id="sidebar-trace-count" hidden></span><div id="sidebar-info"><div id="sidebar-subject" class="sidebar-subject"></div><span id="sidebar-budget" hidden></span><button id="sidebar-clock" class="sidebar-clock" aria-label="${label("专注时间", "Focus time")}"></button></div><span id="sidebar-controls" aria-label="${label("侧边专注控制", "Sidebar focus controls")}"><button id="sidebar-pause" data-action="pause" aria-label="${label("暂停或继续计时", "Pause or resume timer")}" hidden></button><button id="sidebar-stop" data-action="end" aria-label="${label("结束专注", "End focus")}" hidden>${FOCUS_COMPACT_STOP_SVG}</button></span></section><section id="orb" hidden aria-label="${label("极简圆球专注窗", "Minimal focus orb")}"><div id="orb-content"><svg id="orb-arc" viewBox="0 0 60 60" aria-hidden="true"></svg><span id="orb-glyph" aria-hidden="true">🍅</span><span id="orb-clock" aria-label="${label("专注时间", "Focus time")}">00:00</span></div></section><aside id="focus-reminder" hidden><strong id="reminder-heading"></strong><p id="reminder-description"></p><div class="reminder-actions"><button data-action="reminder-snooze">${label("10 分钟后提醒", "Remind me in 10 minutes")}</button><button id="reminder-primary" class="primary" data-action="reminder-done">${label("我已起身", "I’m up")}</button></div></aside><div class="shell" id="shell">
<header id="header" class="topbar"><div id="brand" class="brand">${label("Smart WorkSpace · 专注", "Smart WorkSpace · Focus")}</div><div class="window-actions"><button id="pin" class="icon-btn pin" data-action="pin" aria-label="${label("切换桌面置顶", "Toggle always on top")}"></button><span id="window-action-divider" class="window-action-divider" aria-hidden="true"></span><button id="minimize" class="icon-btn" data-action="minimize" aria-label="${label("最小化到任务栏", "Minimize to taskbar")}"></button><button id="hide" class="icon-btn close" data-action="hide" aria-label="${label("隐藏专注窗口", "Hide focus window")}"></button></div></header>
<form id="launch" class="launcher" hidden><div class="launch-heading"><div id="launch-glyph" class="focus-icon" aria-hidden="true"></div><div class="launch-heading-copy"><h1>${label("开始专注", "Start focus")}</h1></div></div><label class="subject-wrap"><span class="launch-field-label">${label("本次专注事项", "Focus subject")}</span><input id="subject" type="text" maxlength="500" required autocomplete="off" aria-label="${label("本次专注事项", "Focus subject")}" placeholder="${label("输入专注事项", "Enter a focus subject")}"></label><div id="launch-source" class="launch-source"><span class="launch-source-label">${label("关联项目", "Related project")}</span><div id="launch-source-picker" class="launch-source-picker" hidden><button id="launch-source-trigger" class="launch-source-trigger" type="button" aria-haspopup="listbox" aria-expanded="false"><span id="launch-source-trigger-text" class="launch-source-trigger-text"></span><span class="launch-source-trigger-icon" aria-hidden="true">⌄</span></button><div id="launch-source-popover" class="launch-source-popover" role="dialog" aria-label="${label("选择专注归属", "Choose a focus association")}" hidden><input id="launch-source-search" class="launch-source-search" type="search" autocomplete="off" placeholder="${label("搜索待办、项目或指标…", "Search tasks, projects, or metrics…")}" aria-label="${label("搜索专注归属", "Search focus associations")}"><div id="launch-source-tabs" class="launch-source-tabs"><button type="button" data-tab="recent">${label("最近", "Recent")}</button><button type="button" data-tab="today">${label("今日待办", "Today’s tasks")}</button><button type="button" data-tab="projects">${label("项目", "Projects")}</button></div><div id="launch-source-results" class="launch-source-results" role="listbox" aria-label="${label("可选专注归属", "Available focus associations")}"></div></div></div><span id="launch-context" class="launch-context"></span></div><div class="launch-mode-field"><span class="launch-field-label">${label("模式", "Mode")}</span><nav id="modes" class="mode-tabs" aria-label="${label("专注方案", "Focus plan")}"></nav></div><section id="launch-time-card" class="launch-time-card"><div class="launch-time-lead"><span id="launch-time-label">${label("本次专注", "This session")}</span><span id="launch-time-hint">${label("设置这一段的计时目标", "Set a timer for this session")}</span></div><div id="launch-preview" class="launch-preview" aria-label="${label("计时预览", "Timer preview")}">00:00</div><div id="launch-metrics" class="launch-metrics"></div></section><details id="launch-advanced" class="launch-advanced"><summary>${label("高级设置", "Advanced settings")}</summary><div id="options"></div></details><footer class="footer"><div class="footer-actions"><button class="btn ghost" type="button" data-action="hide">${label("取消", "Cancel")}</button><button class="btn primary" type="submit">${label("开始专注", "Start focus")}</button></div></footer></form>
<main id="active" hidden><div class="active-grid"><div class="subject-block"><div id="active-icon" class="active-icon" aria-hidden="true"></div><div class="subject-copy"><div id="subjectLabel" class="active-title"></div><div id="context" class="active-meta"></div></div></div><div class="clock-wrap"><div id="clock" class="clock"></div><div id="state" class="active-state"></div></div></div><div id="progress" class="progress"><span id="progress-fill"></span></div><div id="metric-live" class="metric-live" hidden></div><div class="actions"><button id="pause" class="action-btn" data-action="pause">${label("暂停", "Pause")}</button><button id="continue" class="action-btn" data-action="continue" hidden>${label("继续专注", "Resume focus")}</button><button id="next" class="action-btn" data-action="next">${label("休息", "Break")}</button><button id="end" class="action-btn danger" type="button">${label("结束", "End")}</button></div><button id="checkpoint-open" class="action-btn" data-action="checkpoint" hidden>${label("查看本轮记录", "View round record")}</button><div id="secondary" class="secondary" hidden><button data-action="context">${label("打开关联事项", "Open related item")}</button></div></main>
<div id="error" role="status"></div>
</div><script>
${FOCUS_ORB_RENDER_SCRIPT}
function paintTimerIcon(el,p,fallback) {
  const key=p.orbProjectIcon||p.iconImage||fallback;
  if(el.timerIconKey===key)return;
  el.timerIconKey=key;
  if(p.orbProjectIcon)el.innerHTML=p.orbProjectIcon;
  else if(p.iconImage){const image=document.createElement('img');image.alt='';image.src=p.iconImage;el.replaceChildren(image)}
  else el.textContent=fallback;
}
const fields=${JSON.stringify(fields)},modes=${JSON.stringify(modes)};
const $=id=>document.getElementById(id);window.commands=[];const send=(action,extra={})=>{if(window.commands.length<30)window.commands.push({action,...extra})};
// The panel has intrinsic height. Only wrapping/font changes need a new native size.
if(typeof ResizeObserver==='function'){
  const panel=$('focus-reminder');
  new ResizeObserver(()=>{
    if(!panel.hidden&&panel.offsetHeight)send('reminder-size',{height:panel.getBoundingClientRect().height});
  }).observe(panel);
}
document.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{if(b.dataset.action==='end'){if(stopping)return;stopping=true}send(b.dataset.action)});
const icon=(markup,label)=>'<svg viewBox="0 0 24 24" aria-label="'+label+'" role="img">'+markup+'</svg>';
const icons={pin:'<path d="M12 17v5"/><path d="M5 17h14"/><path d="M6 17v-2a5 5 0 0 1 5-5V5a2 2 0 0 0-2-2"/><path d="M15 3a2 2 0 0 0-2 2v5a5 5 0 0 1 5 5v2"/>',min:'<path d="M6 12h12"/>',max:'<rect x="6.5" y="6.5" width="11" height="11" rx="1"/>',chevronUp:'<path d="m6 15 6-6 6 6"/>',chevronDown:'<path d="m6 9 6 6 6-6"/>',close:'<path d="M6.5 6.5l11 11"/><path d="m17.5 6.5-11 11"/>'};
$('minimize').innerHTML=icon(icons.min,${scriptLabel("最小化到任务栏", "Minimize to taskbar")});$('hide').innerHTML=icon(icons.close,${scriptLabel("隐藏专注窗口", "Hide focus window")});
let draft=null,starting=false,stopping=false,launcherTouched=false,targetGroups={todos:[],projects:[]};const publish=()=>send('draft',{subject:draft.subject,source:draft.source,plan:{...draft.plan}});
function syncLaunchClock(){if(!draft)return;const mode=draft.plan.mode;$('launch-time-label').textContent=mode==='stopwatch'?${scriptLabel("正计时 · 从零开始", "Stopwatch · Start from zero")}:mode==='pomodoro'?${scriptLabel("每轮专注目标", "Goal per round")}:${scriptLabel("本次专注目标", "Session goal")};$('launch-time-hint').textContent=mode==='stopwatch'?${scriptLabel("不设终点 · 时间持续积累", "Time counts up with no end goal")}:mode==='pomodoro'?${scriptLabel("完成一轮后决定下一步", "Choose what to do after each round")}:${scriptLabel("可以随时暂停或继续计时", "Pause or resume the timer at any time")}}
function numberMetric(field,parent){const metric=document.createElement('label');metric.className='metric';const title=document.createElement('span');title.className='metric-title';title.textContent=field.label;const box=document.createElement('div');box.className='value-box';const input=document.createElement('input');input.type='number';input.min='1';input.max=String(field.max);input.step='1';input.value=String(draft.plan[field.key]);input.required=true;input.dataset.field=field.key;input.setAttribute('aria-label',field.label);input.onfocus=()=>input.select();input.onchange=()=>{draft.plan[field.key]=Math.max(1,Math.min(field.max,Math.round(Number(input.value))||1));input.value=String(draft.plan[field.key]);syncLaunchClock();publish()};box.append(input);if(field.unit){const unit=document.createElement('span');unit.className='unit';unit.textContent=field.unit;box.append(unit)}metric.append(title,box);parent.append(metric)}
function renderOptions(){if(!draft)return;$('modes').replaceChildren();modes.forEach(mode=>{const b=document.createElement('button');b.type='button';b.className='mode-tab';b.dataset.mode=mode.value;b.textContent=mode.label;b.setAttribute('aria-pressed',String(draft.plan.mode===mode.value));b.onclick=()=>{draft.plan.mode=mode.value;$('launch-advanced').open=false;publish();renderOptions()};$('modes').append(b)});const mode=draft.plan.mode,modeFields=fields.filter(f=>f.mode===mode),metrics=$('launch-metrics'),advanced=$('launch-advanced'),options=$('options');metrics.replaceChildren();options.replaceChildren();metrics.dataset.mode=mode;syncLaunchClock();const numeric=modeFields.filter(f=>f.type==='number'),behavior=modeFields.filter(f=>f.type==='checkbox');const preview=$('launch-preview');
preview.replaceChildren();
metrics.hidden=mode!=='pomodoro';
advanced.hidden=behavior.length===0;
if(mode==='stopwatch')preview.textContent='00:00';
else for(const f of numeric)numberMetric(f,f.key==='classicMinutes'||f.key==='focusMinutes'?preview:metrics);
if(behavior.length){const inline=document.createElement('div');inline.className='inline-options';behavior.forEach(f=>{const toggle=document.createElement('button');toggle.type='button';toggle.className='advanced-toggle';toggle.setAttribute('aria-label',f.label);toggle.setAttribute('aria-pressed',String(Boolean(draft.plan[f.key])));const label=document.createElement('span');label.textContent=f.label;const state=document.createElement('span');state.className='advanced-toggle-state';state.textContent=draft.plan[f.key]?${scriptLabel("开启", "On")}:${scriptLabel("关闭", "Off")};toggle.append(label,state);toggle.onclick=()=>{draft.plan[f.key]=!Boolean(draft.plan[f.key]);toggle.setAttribute('aria-pressed',String(Boolean(draft.plan[f.key])));state.textContent=draft.plan[f.key]?${scriptLabel("开启", "On")}:${scriptLabel("关闭", "Off")};publish()};inline.append(toggle)});options.append(inline)}}
const sourceContext=s=>s?.kind==='todo'?(s.projectNameSnapshot?${scriptLabel("今日待办 · ", "Today’s tasks · ")}+s.projectNameSnapshot:${scriptLabel("今日待办", "Today’s tasks")}):s?.kind==='weekly-focus'?(s.projectNameSnapshot?${scriptLabel("本周推进 · ", "Weekly focus · ")}+s.projectNameSnapshot:${scriptLabel("本周推进", "Weekly focus")}):s?.kind==='project'?(s.projectNameSnapshot?${scriptLabel("项目 · ", "Project · ")}+s.projectNameSnapshot:${scriptLabel("项目", "Project")}):${scriptLabel("自由专注", "Unlinked focus")};const sourceChoices=()=>[...(targetGroups.todos||[]),...(targetGroups.projects||[])];const sourceChoiceId=()=>{const choices=sourceChoices(),match=choices.find(choice=>((draft?.source?.kind==='todo'&&choice.source?.kind==='todo'&&choice.source.todoId===draft.source.todoId&&choice.source.metricId===draft.source.metricId)||((draft?.source?.kind==='project'||draft?.source?.kind==='weekly-focus')&&choice.source?.kind==='project'&&choice.source.projectId===draft.source.projectId&&choice.source.metricId===draft.source.metricId)));return match?.id||'free'};const sourceOptions=()=>[...$('launch-source-results').querySelectorAll('.launch-source-option')];
let sourceTab=null,sourceDetail=null;
const recentSourceChoices=()=>{const ids=targetGroups.recentIds||[],choices=sourceChoices();return ids.map(id=>choices.find(c=>c.id===id)).filter(Boolean).slice(0,6)};
const groupedProjects=()=>{const map=new Map();for(const c of targetGroups.projects||[]){const id=c.source?.projectId;if(!id)continue;if(!map.has(id))map.set(id,{id,title:c.source.projectNameSnapshot||c.subject||c.title,choices:[]});map.get(id).choices.push(c)}return [...map.values()]};
function closeSourcePopover(focusTrigger=false){$('launch-source-popover').hidden=true;$('launch-source-trigger').setAttribute('aria-expanded','false');if(focusTrigger)$('launch-source-trigger').focus()}
function placeSourcePopover(){const panel=$('launch-source-popover');if(panel.hidden)return;const rect=$('launch-source-trigger').getBoundingClientRect(),width=Math.min(460,innerWidth-28),below=innerHeight-rect.bottom-12,above=below<280&&rect.top>below;panel.style.width=width+'px';panel.style.left=Math.max(12,Math.min(rect.left,innerWidth-width-12))+'px';panel.style.maxHeight=Math.max(140,Math.min(410,above?rect.top-12:below))+'px';panel.style.top=above?'auto':rect.bottom+5+'px';panel.style.bottom=above?innerHeight-rect.top+5+'px':'auto'}
function sourceOption(id,title,meta){const option=document.createElement('button');option.type='button';option.className='launch-source-option';option.dataset.id=id;option.setAttribute('role','option');option.setAttribute('aria-selected',String(sourceChoiceId()===id));if(sourceChoiceId()===id)option.classList.add('is-selected');const copy=document.createElement('span');copy.className='launch-source-option-copy';const name=document.createElement('span');name.className='launch-source-option-title';name.textContent=title;copy.append(name);if(meta){const detail=document.createElement('span');detail.className='launch-source-option-meta';detail.textContent=meta;copy.append(detail)}option.append(copy);option.onclick=()=>chooseSource(id);return option}
function renderSourceChoices(){const results=$('launch-source-results'),search=$('launch-source-search'),query=search.value.trim().toLowerCase(),recent=recentSourceChoices(),projects=groupedProjects();results.replaceChildren();for(const button of ($('launch-source-tabs').querySelectorAll?.('button')||[]))button.setAttribute('aria-pressed',String(button.dataset.tab===sourceTab));const option=(id,title,meta)=>results.append(sourceOption(id,title,meta));if(sourceDetail&&!query){const group=projects.find(p=>p.id===sourceDetail);if(group){const back=document.createElement('button');back.className='launch-source-back';back.type='button';back.textContent='‹  '+group.title;back.onclick=()=>{sourceDetail=null;renderSourceChoices();search.focus()};results.append(back);for(const choice of group.choices){const metricTitle=choice.title.includes(' · ')?choice.title.split(' · ').slice(1).join(' · '):choice.title;option(choice.id,metricTitle,choice.meta||${scriptLabel("计入此时间指标", "Count toward this time metric")})}}}else if(query){for(const c of sourceChoices()){if([c.title,c.meta,c.subject,c.source?.projectNameSnapshot].some(v=>(v||'').toLowerCase().includes(query)))option(c.id,c.title,c.meta||'')}}else if(sourceTab==='recent'||sourceTab==='today'){option('free',${scriptLabel("自由专注", "Unlinked focus")},${scriptLabel("不关联项目或待办", "No related project or task")});for(const c of sourceTab==='recent'?recent:targetGroups.todos||[])option(c.id,c.title,c.meta||'')}else{option('free',${scriptLabel("自由专注", "Unlinked focus")},${scriptLabel("不关联项目或待办", "No related project or task")});for(const group of projects){if(group.choices.length===1){const c=group.choices[0];option(c.id,group.title,c.source.metricId?${scriptLabel("累计 · ", "Track · ")}+(c.title.includes(' · ')?c.title.split(' · ').slice(1).join(' · '):c.title):'')}else{const button=document.createElement('button');button.type='button';button.className='launch-source-option';const copy=document.createElement('span');copy.className='launch-source-option-copy';const title=document.createElement('span');title.className='launch-source-option-title';title.textContent=group.title;const meta=document.createElement('span');meta.className='launch-source-option-meta';meta.textContent=group.choices.length+${scriptLabel(" 个时间指标", " time metrics")};copy.append(title,meta);const arrow=document.createElement('span');arrow.className='launch-source-chevron';arrow.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';button.append(copy,arrow);button.onclick=()=>{sourceDetail=group.id;renderSourceChoices();search.focus()};results.append(button)}}}if(!results.childElementCount){const empty=document.createElement('div');empty.className='launch-source-empty';empty.textContent=query?${scriptLabel("没有匹配的项目或待办", "No matching projects or tasks")}:${scriptLabel("暂无记录", "No results")};results.append(empty)}results.scrollTop=0}
function renderSourceControl(){if(!draft)return;const picker=$('launch-source-picker'),context=$('launch-context'),choices=sourceChoices();if(!choices.length){picker.hidden=true;context.hidden=false;context.textContent=sourceContext(draft.source);return}picker.hidden=false;context.hidden=true;if(!sourceTab)sourceTab=recentSourceChoices().length?'recent':'projects';const current=sourceChoiceId(),match=choices.find(c=>c.id===current),ambiguous=draft.source?.projectId&&!draft.source.metricId&&new Set(choices.filter(c=>c.source?.projectId===draft.source.projectId&&c.source?.metricId).map(c=>c.source.metricId)).size>1;$('launch-source-trigger-text').textContent=match?.title||(ambiguous?${scriptLabel("请选择累计指标", "Select a time metric")}:sourceContext(draft.source));renderSourceChoices()}
function chooseSource(value){launcherTouched=true;if(value==='free')draft.source={kind:'free'};else{const choice=sourceChoices().find(c=>c.id===value);if(!choice)return;const sameProject=draft.source?.projectId&&draft.source.projectId===choice.source.projectId&&choice.source.metricId;const sameTodo=draft.source?.kind==='todo'&&choice.source.kind==='todo'&&draft.source.todoId===choice.source.todoId;const keep=sameProject&&(choice.source.kind==='project'||sameTodo);const preserve=keep&&choice.source.kind==='project'&&(draft.source.kind==='todo'||draft.source.kind==='weekly-focus');draft.source=preserve?{...draft.source,metricId:choice.source.metricId}:structuredClone(choice.source);if(!keep){draft.subject=choice.subject;$('subject').value=choice.subject}}publish();renderSourceControl();closeSourcePopover(true)}
function openSourcePopover(){sourceDetail=null;$('launch-source-search').value='';$('launch-source-popover').hidden=false;$('launch-source-trigger').setAttribute('aria-expanded','true');renderSourceChoices();placeSourcePopover();$('launch-source-search').focus()}
$('launch-source-search').oninput=()=>{sourceDetail=null;renderSourceChoices()};
for(const button of ($('launch-source-tabs').querySelectorAll?.('button')||[]))button.onclick=()=>{sourceTab=button.dataset.tab;sourceDetail=null;$('launch-source-search').value='';renderSourceChoices();$('launch-source-search').focus()};
$('launch-source-trigger').onclick=()=>$('launch-source-popover').hidden?openSourcePopover():closeSourcePopover();
$('launch-source-trigger').onkeydown=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();openSourcePopover()}};
$('launch-source-popover').onkeydown=e=>{const options=sourceOptions(),index=options.indexOf(document.activeElement);if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!options.length)return;const next=index<0?0:(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;options[next]?.focus()}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(sourceDetail){sourceDetail=null;renderSourceChoices();$('launch-source-search').focus()}else closeSourcePopover(true)}else if(e.key==='Enter'&&document.activeElement===$('launch-source-search')){e.preventDefault();options[0]?.click()}};
window.addEventListener?.('resize',placeSourcePopover);
$('subject').oninput=()=>{launcherTouched=true;draft.subject=$('subject').value;publish()};$('launch').onsubmit=e=>{e.preventDefault();if(starting||!$('subject').value.trim())return;if(draft.source?.projectId&&!draft.source.metricId&&new Set(sourceChoices().filter(c=>c.source?.projectId===draft.source.projectId&&c.source?.metricId).map(c=>c.source.metricId)).size>1){$('error').textContent=${scriptLabel("请先选择本次累计的项目时间指标", "Choose a project time metric before starting focus")};return}draft.subject=$('subject').value;starting=true;send('start',{subject:draft.subject,source:draft.source,plan:{...draft.plan}})};$('end').onclick=()=>{if(stopping)return;stopping=true;send('end',{note:''})};
document.addEventListener('pointerdown',e=>{if(!$('launch-source-picker').hidden&&!$('launch-source-picker').contains(e.target))closeSourcePopover()});document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.isComposing){e.preventDefault();return}if(e.key==='Escape'){if(!$('launch-source-popover').hidden){closeSourcePopover(true);return}send('hide')}});
function progress(p){if(p.checkpoint||p.roundCompleted)return 100;const clock=String(p.clock).replace(/^(?:休息|Break) · /,'');if(!p.active||p.phaseMinutes<=0||clock.startsWith('+')||(p.mode==='stopwatch'&&!p.break))return 0;const m=/^([0-9]+):([0-9]{2})$/.exec(clock);if(!m)return 0;const remaining=Number(m[1])*60+Number(m[2]),total=Number(p.phaseMinutes)*60;return Math.max(0,Math.min(100,(total-remaining)/total*100))}
window.render=p=>{const fontBody=p.fontBody||'"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif',fontNumeric=p.fontNumeric||'Calibri,Carlito,Arial,sans-serif';const orbTheme=p.orbTheme||{};const orbColors={'--orb-surface':orbTheme.surface|| (p.dark?'#29262f':'#f9f8fa'),'--orb-text':orbTheme.ink||(p.dark?'#e9e6ef':'#35303d'),'--orb-muted':orbTheme.muted||(p.dark?'#aea6b8':'#8c8593'),'--orb-accent':orbTheme.accent||(p.dark?'#aa91d8':'#967cc7'),'--orb-edge':orbTheme.divider||(p.dark?'#4f485b':'#e3dee8')};for(const [name,value] of Object.entries(orbColors))document.body.style.setProperty?.(name,value);document.body.style.fontFamily=fontBody;document.body.style.setProperty?.('--focus-font-display',fontBody);document.body.style.setProperty?.('--focus-font-cjk',fontBody);document.body.style.setProperty?.('--focus-font-latin',fontNumeric);document.body.style.setProperty?.('--focus-timer-font',fontNumeric);$('brand').style.fontFamily=fontBody;$('clock').style.fontFamily=fontNumeric;if(p.initialize&&p.draft&&!p.active){draft=structuredClone(p.draft);targetGroups=p.targets||{todos:[],projects:[]};launcherTouched=false;$('subject').value=draft.subject;renderSourceControl();renderOptions();starting=false;stopping=false}else if(p.targetsChanged&&!p.active){targetGroups=p.targets||{todos:[],projects:[]};if(p.draftChanged&&!launcherTouched&&!$('subject').value.trim()&&p.draft){draft=structuredClone(p.draft);$('subject').value=draft.subject}renderSourceControl()}if(p.active||p.error)starting=false;if(!p.active||p.error)stopping=false;const manualPaused=p.manualPaused??p.paused;const compact=p.active&&p.density==='compact',sidebar=p.active&&p.density==='sidebar',orb=p.active&&p.density==='orb';const nativeHover=(compact||sidebar)&&document.body.className.split(' ').includes('compact-native-hover');document.body.className=(p.active?'':'launching ')+(p.dark?'dark ':'')+(p.break?'break ':'')+(p.checkpoint?'target-reached ':'')+(p.roundCompleted?'round-completed ':'')+(p.breakAttention?'break-ended ':'')+(p.mode==='stopwatch'&&!p.break?'stopwatch-active ':'')+(p.paused?'is-timer-paused ':'')+(p.smartFeedback?'smart-focus-'+p.smartFeedback+' ':'')+(p.reminder?'reminder-visible ':'')+(nativeHover?'compact-native-hover ':'')+(orb?'is-orb ':'')+(p.todoBudget?'todo-budget-present ':'')+(p.todoBudget?.overtime?'todo-budget-over ':'');$('shell').hidden=compact||sidebar||orb;$('compact').hidden=!compact;$('sidebar').hidden=!sidebar;$('orb').hidden=!orb;$('header').hidden=compact||sidebar||orb;$('launch').hidden=p.active;$('active').hidden=true;$('pin').hidden=!p.active;$('minimize').hidden=!p.active;$('window-action-divider').hidden=!p.active;$('secondary').hidden=p.density!=='expanded'||!p.hasContext||p.checkpoint;const glyph=p.glyph||'🍅',breakLabel=p.phaseKind==='long-break'?${scriptLabel("长休息", "Long break")}:${scriptLabel("短休息", "Short break")};paintTimerIcon($('launch-glyph'),p,glyph);for(const id of ['active-icon','compact-glyph','sidebar-glyph']){const el=$(id);if(p.roundCompleted||p.break||(id==='active-icon'&&p.paused&&p.stateIcon)){el.timerIconKey=null;el.textContent=p.roundCompleted?'✓':p.break?'☕':glyph;if(id==='active-icon'&&p.stateIcon)el.innerHTML=p.stateIcon}else paintTimerIcon(el,p,glyph)}$('subjectLabel').textContent=p.subject;$('subjectLabel').title=p.subject;$('compact-subject').textContent=p.subject;$('compact-subject').title=p.subject;const compactState=p.recovery?${scriptLabel("待恢复", "Needs recovery")}:p.smartLabel?p.smartLabel:p.paused?${scriptLabel("已暂停", "Paused")}:p.break?${scriptLabel("休息中", "On break")}:p.awaiting?${scriptLabel("等待下一轮", "Next round pending")}:p.roundCompleted?${scriptLabel("本轮完成", "Round complete")}:p.mode==='stopwatch'?${scriptLabel("持续积累中", "Counting up")}:${scriptLabel("专注进行中", "Focusing")};$('compact-state').textContent=p.smartLabel||p.paused||p.recovery||p.break?compactState:p.todoBudget?.text||compactState;$('compact-state').hidden=false;$('sidebar-subject').textContent=p.subject;$('sidebar-subject').title=[p.subject,p.smartLabel].filter(Boolean).join(' · ');const round=p.roundNumber?${scriptLabel("第", "Round ")}+p.roundNumber+${scriptLabel("轮", "")}:'';
// The dial always carries time. Status belongs to the glyph and the detail bubble.
const orbClock=$('orb-clock'),orbGlyph=$('orb-glyph');
const roundSeconds=Math.max(0,Math.floor(p.completedSeconds||0));
const orbValue=p.roundCompleted
  ? String(Math.floor(roundSeconds/60)).padStart(2,'0')+':'+String(roundSeconds%60).padStart(2,'0')
  : String(p.clock).match(/[0-9]+:[0-9]{2}$/)?.[0]||'00:00';
orbClock.textContent=orbValue;
orbClock.className=orbValue.length>5?'is-long':'';
const stateGlyph=(p.recovery||p.paused||p.roundCompleted||p.awaiting)&&p.stateIcon;
if(stateGlyph)paintTimerIcon(orbGlyph,{orbProjectIcon:stateGlyph},glyph);
else paintTimerIcon(orbGlyph,p,glyph);
const orbElapsed=p.mode==='stopwatch'?String(p.clock).replace(/^(?:休息|Break) · /,'').replace(/^[+]/,''):p.phaseMinutes>0?(()=>{const seconds=Math.round(p.phaseMinutes*60*progress(p)/100);return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')})():'';const orbCycleHint=p.mode==='stopwatch'&&!p.break?p.orbProgressHint||'':'';const orbHint=[p.subject||${scriptLabel("自由专注", "Unlinked focus")},compactState,p.todoBudget?.text,orbElapsed?${scriptLabel("本轮已用 ", "Elapsed ")}+orbElapsed:'',orbCycleHint,round,p.metric].filter(Boolean).join(' · ');$('orb').setAttribute('aria-label',orbHint+${scriptLabel("，可拖动，右键打开专注菜单", ". Drag to move, right-click for the focus menu.")});$('compact-round').hidden=!round;$('compact-round').textContent=round;$('sidebar-round').hidden=!round;$('sidebar-round').textContent=p.roundNumber?p.roundNumber+${scriptLabel("轮", "")}:'';$('clock').textContent=p.roundCompleted?Math.floor((p.completedSeconds||0)/60)+' min':p.break?String(p.clock).replace(/^(?:休息|Break) · /,''):p.clock;const clockText=String(p.clock).replace(/^(?:休息|Break) · /,'');
const clockAction=p.recovery?'recover':p.roundCompleted?(p.roundFallback?'round-continue':'checkpoint'):p.awaiting?'next':null;
const clockLabel=p.recovery?${scriptLabel("恢复专注", "Recover focus")}:p.roundCompleted?(p.roundFallback?${scriptLabel("继续下一轮专注", "Start next focus round")}:${scriptLabel("查看本轮记录", "View round record")}):p.awaiting?${scriptLabel("继续下一轮专注", "Start next focus round")}:clockText;
const sidebarBudget=$('sidebar-budget'),budgetText=p.todoBudget?.text||'';
sidebarBudget.hidden=!p.todoBudget||!p.active;
sidebarBudget.textContent=p.todoBudget?.compact||'';
sidebarBudget.setAttribute('aria-label',budgetText);sidebarBudget.title=budgetText;sidebarBudget.dataset.overtime=String(Boolean(p.todoBudget?.overtime));
sidebarBudget.dataset.kind=p.todoBudget?.remainingSeconds>0?'remaining':p.todoBudget?.overtime?'overtime':'other';
const budgetValue=sidebarBudget.textContent;
if(p.todoBudget)sidebarBudget.insertAdjacentHTML?.('afterbegin',${JSON.stringify(FOCUS_BUDGET_ICON)});
const compactBudget=$('compact-state'),showCompactBudget=Boolean(p.todoBudget&&!p.smartLabel&&!p.paused&&!p.recovery&&!p.break);
compactBudget.dataset.budget=String(showCompactBudget);
compactBudget.dataset.overtime=String(Boolean(p.todoBudget?.overtime));
if(showCompactBudget){compactBudget.textContent=budgetValue;compactBudget.insertAdjacentHTML?.('afterbegin',${JSON.stringify(FOCUS_BUDGET_ICON)});compactBudget.title=budgetText;compactBudget.setAttribute('aria-label',budgetText)}
else{compactBudget.title='';compactBudget.removeAttribute?.('aria-label')}
document.body.style.setProperty?.('--focus-timer-font',p.fontNumeric||'Calibri,Carlito,Arial,sans-serif');
document.body.style.setProperty?.('--focus-timer-weight',String(p.orbAppearance?.clockWeight||700));
document.body.style.setProperty?.('--focus-title-size',Array.from(p.subject||'').length>9?'${FOCUS_TITLE_SMALL_SIZE}px':'${FOCUS_TITLE_SIZE}px');
for(const density of ['compact','sidebar']){
  const el=$(density+'-clock');
  el.textContent=p.recovery?${scriptLabel("恢复", "Recover")}:p.roundCompleted?(p.roundFallback?${scriptLabel("继续", "Resume")}:${scriptLabel("已记", "Saved")}):p.awaiting?${scriptLabel("继续", "Resume")}:clockText;
  el.className=density+'-clock'+(clockAction?' is-text':'')+(clockText.length>6?' is-long':'');
  el.tabIndex=clockAction?0:-1;
  el.onclick=clockAction?()=>send(clockAction):null;
  el.setAttribute('aria-label',clockLabel);
}
const contextText=p.context;$('context').textContent=round?round+' · '+contextText:contextText;const metricLive=$('metric-live');const details=[p.todoBudget?.text,p.metric].filter(Boolean).join(' · ');metricLive.hidden=!details;metricLive.textContent=details;const stateDetails=[p.smartLabel,details].filter(Boolean).join(' · ');$('compact').setAttribute('aria-description',stateDetails);$('sidebar').setAttribute('aria-description',stateDetails);$('state').className='active-state'+(p.paused?' is-paused':'')+(p.awaiting?' is-awaiting':'');$('state').textContent=p.smartLabel?p.smartLabel:p.breakAttention?${scriptLabel("休息结束", "Break ended")}:p.awaiting&&!p.roundCompleted?${scriptLabel("待继续", "Ready to resume")}:p.roundCompleted?${scriptLabel("本轮已保存", "Round saved")}:p.checkpoint?${scriptLabel("目标已到 · 仍在计时", "Goal reached · timer still running")}:p.paused?(p.break?${scriptLabel("休息暂停", "Break paused")}:${scriptLabel("暂停中", "Paused")}):p.break?${scriptLabel("休息中", "On break")}:p.state;if($('launch-source-picker').hidden)$('launch-context').textContent=sourceContext(draft?.source);$('pause').textContent=p.break?(manualPaused?${scriptLabel("继续休息", "Resume break")}:${scriptLabel("暂停休息", "Pause break")}):(manualPaused?${scriptLabel("继续", "Resume")}:${scriptLabel("暂停", "Pause")});$('pause').disabled=p.recovery;$('next').disabled=p.recovery||p.breakAlreadyEnded;$('end').disabled=p.recovery;$('next').textContent=p.roundCompleted?(p.breakAlreadyEnded?${scriptLabel("休息已结束", "Break ended")}:p.break?${scriptLabel("休息中", "On break")}:${scriptLabel("开始休息", "Start break")}):p.awaiting?${scriptLabel("继续专注", "Resume focus")}:p.break?${scriptLabel("跳过休息", "Skip break")}:${scriptLabel("休息", "Break")};
$('continue').textContent=p.checkpoint?${scriptLabel("继续计时", "Keep timing")}:${scriptLabel("继续专注", "Resume focus")};
$('continue').dataset.action=p.roundCompleted?'round-continue':'continue';
$('next').dataset.action=p.roundCompleted?'round-break':'next';
$('continue').hidden=!p.checkpoint&&!(p.roundCompleted&&p.roundFallback);
$('pause').hidden=p.checkpoint||p.awaiting||p.roundCompleted;
$('next').hidden=p.checkpoint||(p.roundCompleted&&!p.roundFallback);
$('end').hidden=p.roundCompleted&&!p.roundFallback;
$('end').textContent=p.checkpoint?${scriptLabel("结束并保存", "End and save")}:${scriptLabel("结束", "End")};
$('end').className='action-btn'+(p.checkpoint?' primary':' danger');
$('next').className='action-btn'+(!p.checkpoint&&(p.awaiting||p.break||p.roundCompleted)?' primary':'');
$('checkpoint-open').hidden=!p.roundCompleted||p.roundFallback;
const progressValue=progress(p);const orbArc=p.mode==='stopwatch'&&!p.break?(p.active?Math.max(0,Math.min(100,Number(p.orbProgress)||0)):0):p.active?100-Math.max(0,Math.min(100,progressValue)):0;drawFocusOrb(p, orbArc, orbValue);const traceActive=p.active&&p.mode==='stopwatch'&&!p.break&&p.trace,compactProgressVisible=p.roundCompleted||p.checkpoint||(p.active&&p.phaseMinutes>0&&!String(p.clock).replace(/^(?:休息|Break) · /,'').startsWith('+')&&(p.mode!=='stopwatch'||p.break));
if(traceActive){
  const cells=()=>p.trace.slots.map(f=>'<span class="trace-cell"><i style="width:'+Math.max(0,Math.min(100,Math.round(f*100)))+'%"></i></span>').join('');
  for(const id of ['progress','compact-progress']){const el=$(id);el.innerHTML=cells();el.className=(id==='compact-progress'?'compact-progress':'progress')+' is-trace'+(p.paused?' is-paused':'');el.hidden=false;}
  // The vertical rail represents the same completed time continuously: trace
  // slot boundaries must never create visual gaps down the side of the island.
  const sidebarRail=$('sidebar-progress');
  if(!$('sidebar-progress-fill'))sidebarRail.innerHTML='<span id="sidebar-progress-fill"></span>';
  const sidebarTotal=p.trace.slots.reduce((sum,value)=>sum+Math.max(0,Math.min(1,value)),0);
  const sidebarPercent=100*sidebarTotal/Math.max(1,p.trace.slots.length);
  $('sidebar-progress-fill').style.height=sidebarPercent.toFixed(2)+'%';
  sidebarRail.className='sidebar-progress'+(p.paused?' is-paused':'');
  sidebarRail.hidden=false;
}else{
  for(const [id,fill] of [['progress','progress-fill'],['compact-progress','compact-progress-fill'],['sidebar-progress','sidebar-progress-fill']]){const el=$(id);if(!String(el.innerHTML||'').includes('id="'+fill+'"'))el.innerHTML='<span id="'+fill+'"></span>';el.className=String(el.className||'').replace(/\\bis-trace\\b/g,'').trim();}
  $('progress-fill').style.width=progressValue+'%';$('compact-progress-fill').style.width=progressValue+'%';$('compact-progress').hidden=!compactProgressVisible;$('compact-progress').className='compact-progress'+(p.paused?' is-paused':'');$('sidebar-progress-fill').style.height=progressValue+'%';$('sidebar-progress').hidden=!compactProgressVisible;$('sidebar-progress').className='sidebar-progress'+(p.paused?' is-paused':'');
}
$('compact-trace-count').hidden=!traceActive||p.trace.completed<1;
$('compact-trace-count').textContent=traceActive?'✦ '+p.trace.completed:'';
$('compact-trace-count').title=traceActive?${scriptLabel("累计完成 ", "Completed ")}+p.trace.completed+${scriptLabel(" 枚十分钟时间印记", " ten-minute marks")}:'';
$('sidebar-trace-count').hidden=!traceActive||p.trace.completed<1;
$('sidebar-trace-count').textContent=traceActive?'✦ '+p.trace.completed:'';
$('compact-pause').hidden=Boolean(!p.active||p.recovery||p.awaiting||p.roundCompleted||p.checkpoint);$('compact-pause').innerHTML=manualPaused?${JSON.stringify(FOCUS_COMPACT_PLAY_SVG)}:${JSON.stringify(FOCUS_COMPACT_PAUSE_SVG)};
$('compact-pause').setAttribute('aria-label',manualPaused?${scriptLabel("继续专注计时", "Resume focus timer")}:${scriptLabel("暂停专注计时", "Pause focus timer")});
$('sidebar-pause').hidden=$('compact-pause').hidden;
$('sidebar-pause').innerHTML=$('compact-pause').innerHTML;
$('sidebar-pause').setAttribute('aria-label',manualPaused?${scriptLabel("继续专注计时", "Resume focus timer")}:${scriptLabel("暂停专注计时", "Pause focus timer")});
$('compact-stop').hidden=Boolean(!p.active||p.recovery||(p.roundCompleted&&!p.roundFallback));
$('sidebar-stop').hidden=$('compact-stop').hidden;
const n=$('focus-reminder');n.hidden=!p.reminder;
if(p.reminder){$('reminder-heading').textContent=p.reminder==='stand'?${scriptLabel("起身活动一下", "Stand and stretch")}:${scriptLabel("考虑休息 5 分钟", "Consider a five-minute break")};$('reminder-description').textContent=p.reminder==='stand'?${scriptLabel("已连续积累一段有效专注时间。活动 1–2 分钟，无须结束计时。", "You’ve been focusing for a while. Move for 1–2 minutes while the timer runs.")}:${scriptLabel("你已积累较长时间的专注。可以继续，也可以主动开始短休息。", "You’ve been focusing for a while. You can keep going or start a short break.")};$('reminder-primary').dataset.action=p.reminder==='stand'?'reminder-done':'reminder-break';$('reminder-primary').textContent=p.reminder==='stand'?${scriptLabel("我已起身", "I’m up")}:${scriptLabel("开始休息", "Start break")};}
$('sidebar').className='sidebar is-dock-'+(p.dockSide==='left'?'left':'right');$('pin').setAttribute('aria-pressed',String(p.topmost));$('pin').innerHTML=p.pinIcon||icon(icons.pin,p.topmost?${scriptLabel("已置顶", "Pinned")}:${scriptLabel("未置顶", "Unpinned")});$('error').textContent=p.error||'';if(p.initialize&&!p.active)$('subject').focus()};
</script></body></html>`;
}

export const FOCUS_FLOAT_HTML = focusFloatHtml();
