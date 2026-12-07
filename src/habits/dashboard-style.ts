export const HABIT_DASHBOARD_CSS = `
.sws-habits-route { min-width:0; width:100%; min-height:0; flex:1; overflow:auto; color:var(--smart-text,var(--text-normal)); font-family:var(--sws-font-body,var(--font-interface)); }
.sws-hb-page { width:100%; max-width:880px; box-sizing:border-box; margin-inline:auto; padding:12px clamp(12px,2vw,24px) 24px; }
.smart-homepage-root .smart-homepage-header.is-habits-header > .sws-page-context.is-habits-context { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:6px; min-width:0; max-width:100%; margin-inline:4px; overflow:visible; }
.sws-page-context.is-habits-context .sws-page-context-title { flex:none; }
.sws-page-context.is-habits-context .sws-hb-weekbar { display:inline-flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:4px; min-width:0; max-width:100%; padding-inline-start:6px; border-inline-start:1px solid color-mix(in srgb,var(--sws-border-soft) 65%,transparent); }
.sws-page-context.is-habits-context .sws-hb-nav { display:inline-flex; align-items:center; justify-content:center; gap:2px; min-width:0; }
.sws-page-context.is-habits-context .sws-hb-range { text-align:center; white-space:nowrap; color:var(--text-muted); font:500 .9em var(--sws-font-numeric,var(--sws-font-body)); font-variant-numeric:tabular-nums; padding-inline:3px; }
.smart-homepage-root .sws-page-context.is-habits-context .sws-hb-weekbar button.sws-icon-button { display:inline-grid; place-items:center; flex:0 0 26px; width:26px; height:26px; min-width:26px; padding:0; border:1px solid transparent; border-radius:var(--sws-radius-control,7px); background:transparent!important; color:var(--text-muted)!important; box-shadow:none!important; }
.sws-page-context.is-habits-context .sws-hb-weekbar button svg { width:15px; height:15px; }
.smart-homepage-root .sws-page-context.is-habits-context .sws-hb-weekbar button.sws-icon-button:not(:disabled):is(:hover,:focus-visible) { background:color-mix(in srgb,var(--text-normal) 4%,transparent)!important; color:var(--text-normal)!important; }
.smart-homepage-root .sws-page-context.is-habits-context .sws-hb-weekbar button.sws-icon-button:focus-visible { outline:1px solid var(--sws-border-soft)!important; outline-offset:1px; }
.sws-page-context.is-habits-context .sws-hb-weekbar button:disabled { opacity:.34; }
.smart-homepage-root .sws-page-context.is-habits-context .sws-hb-filter[aria-pressed=true] { color:var(--smart-accent)!important; background:color-mix(in srgb,var(--smart-accent) 7%,transparent)!important; }
.sws-hb-page .sws-icon-button { background:transparent; border:0; box-shadow:none; color:var(--text-muted); border-radius:var(--sws-radius-control,7px); }
.sws-hb-page .sws-icon-button:not(:disabled):is(:hover,:focus-visible) { background:var(--sws-surface-hover,var(--background-modifier-hover)); color:var(--text-normal); }
.sws-hb-page .sws-icon-button:disabled { opacity:.34; }
@container smart-homepage-page (max-width: 1040px) {
 .smart-homepage-root .smart-homepage-header:has(> .is-habits-context) { grid-template-columns:minmax(0,1fr) auto; }
 .smart-homepage-root .smart-homepage-header:has(> .is-habits-context) > .sws-header-actions { grid-column:2; grid-row:1; }
 .smart-homepage-root .smart-homepage-header > .sws-page-context.is-habits-context { grid-column:1 / -1; grid-row:2; margin-inline:0; }
}
.sws-hb-page .sws-hb-scroll { overflow-x:auto; background:transparent; border:0; border-radius:0; }
.sws-hb-page .sws-hb-grid { display:grid; grid-template-columns:minmax(224px,3.6fr) repeat(7,minmax(44px,1fr)); min-width:550px; align-items:center; column-gap:2px; }
.sws-hb-page .sws-hb-grid > * { min-width:0; }
.sws-hb-page .sws-hb-grid:first-child { padding:4px 0 12px; }
.sws-hb-page .sws-hb-row { padding:5px 0 8px; border-bottom:1px solid var(--sws-border-soft,var(--background-modifier-border)); }
.sws-hb-page .sws-hb-name-heading { padding-inline-start:2px; color:var(--text-muted); font-size:.86em; font-weight:550; }
.sws-hb-page .sws-hb-day { display:flex; flex-direction:column; align-items:center; justify-content:center; color:var(--text-muted); font-size:.86em; font-weight:550; gap:3px; }
.sws-hb-page .sws-hb-day.is-today { color:var(--smart-accent); }
.sws-hb-page .sws-hb-day strong { font-family:var(--sws-font-numeric); color:var(--text-muted); font-size:.9em; font-weight:450; font-variant-numeric:tabular-nums; border-radius:6px; padding:2px 5px; }
.sws-hb-page .sws-hb-day.is-today strong { color:var(--smart-accent); font-weight:600; background:color-mix(in srgb,var(--smart-accent) 9%,transparent); }
.sws-hb-label-cell { display:flex; align-items:center; min-width:0; gap:2px; }
.sws-hb-label-cell { position:relative; padding-inline-end:32px; }
.sws-hb-page .sws-hb-label-cell button.sws-hb-row-menu { position:absolute; inset-inline-end:0; inline-size:28px; block-size:28px; min-inline-size:28px; min-block-size:28px; display:grid; place-items:center; padding:0; border:1px solid transparent; border-radius:var(--sws-radius-md,6px); background:transparent; color:var(--text-muted); box-shadow:none; opacity:0; }
.sws-hb-page .sws-hb-label-cell button.sws-hb-row-menu:is(:hover,:focus-visible,[aria-expanded=true]) { background:var(--sws-surface-hover); border-color:var(--sws-border-soft); color:var(--text-normal); opacity:1; }
.sws-hb-page .sws-hb-row-menu svg { width:16px; height:16px; }
.sws-hb-page .sws-hb-row:hover button.sws-hb-row-menu,.sws-hb-page .sws-hb-label-cell:focus-within button.sws-hb-row-menu { opacity:1; }
@media (hover:none) { .sws-hb-page .sws-hb-label-cell button.sws-hb-row-menu { opacity:.65; } }
.sws-hb-page button.sws-hb-label { flex:1; min-width:0; display:flex; align-items:center; gap:7px; justify-content:flex-start; background:transparent; border:0; box-shadow:none; padding:3px 2px; text-align:left; font-weight:500; width:100%; height:auto; }
.sws-hb-page button.sws-hb-label:hover { background:transparent; color:var(--smart-accent); }
.sws-hb-page .sws-hb-habit-name { flex:1; min-width:0; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; white-space:normal; overflow-wrap:anywhere; line-height:1.35; font-size:.94em; }
.sws-hb-page .sws-hb-habit-icon { flex:0 0 28px; width:28px; height:28px; border-radius:50%; display:grid; place-items:center; color:var(--text-muted); background:color-mix(in srgb,var(--text-normal) 3%,transparent); box-shadow:none!important; }
.sws-hb-page .sws-hb-label svg { width:15px;height:15px;flex-shrink:0; }
.sws-hb-page .sws-hb-cell-wrap { display:flex; justify-content:center; }
.sws-hb-page button.sws-hb-cell { box-shadow:none; border:0; background:transparent; width:40px; height:40px; min-width:0; border-radius:50%; padding:1px; color:var(--text-muted); }
.sws-hb-page button.sws-hb-cell svg { width:100%; height:100%; display:block; }
.sws-hb-page button.sws-hb-cell:not(:disabled):hover { color:var(--smart-accent); background:color-mix(in srgb,var(--smart-accent) 5%,transparent); }
.sws-hb-page button.sws-hb-cell:disabled { opacity:.30; }
.sws-hb-page button.sws-hb-cell.is-history-locked:is(.is-completed,.is-partial) { opacity:1; }
.sws-hb-page button.sws-hb-cell.is-history-locked.is-missed { opacity:.58; }
.sws-hb-page button.sws-hb-cell.is-inactive { opacity:.18; }
.sws-hb-page button.sws-hb-cell.is-future { opacity:.24; }
.sws-hb-page button.sws-hb-cell.is-not-due { opacity:.42; }
.sws-hb-page button.sws-hb-cell.is-completed,.sws-hb-page button.sws-hb-cell.is-partial { color:var(--smart-accent); }
.sws-hb-ring { fill:none;stroke:currentColor;stroke-width:1.25; }
.sws-hb-liquid-fill { fill:color-mix(in srgb,var(--smart-accent) 43%,transparent); stroke:none; transform-box:view-box; transform-origin:0 0; animation:sws-hb-liquid-drift 3.2s steps(32,end) infinite; }
@keyframes sws-hb-liquid-drift { from{transform:translateX(0)} to{transform:translateX(-32px)} }
.sws-hb-cell.is-partial .sws-hb-ring { stroke:color-mix(in srgb,var(--text-muted) 45%,transparent); stroke-width:1.15; }
.sws-hb-done { fill:var(--smart-accent);stroke:var(--smart-accent); }
.sws-hb-check { fill:none;stroke:var(--text-on-accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round; }
.sws-hb-footer { display:flex; justify-content:center; margin-top:18px; }
.sws-hb-page .sws-hb-add { width:36px; height:36px; }
.sws-hb-page .sws-hb-add svg { width:20px;height:20px; }
.sws-hb-empty { text-align:center; padding:16px 0 4px; }
.sws-hb-error:empty { display:none; }
.sws-hb-error { color:var(--text-error); font-size:.85em; padding:4px 0; }
.sws-hb-meta { color:var(--text-muted); font-size:.85em; padding-block:6px; }
.sws-habits-modal.smart-workspace-modal { width:min(390px,calc(100vw - 28px)); max-width:calc(100vw - 28px); height:auto; min-height:0; max-height:calc(100vh - 40px); overflow:auto; display:block; padding:var(--sws-space-4); border-radius:var(--sws-radius-lg); font-family:var(--sws-font-body,var(--font-interface)); font-size:clamp(12px,calc(var(--smart-base-font-size,14px) * .86),15px); color:var(--smart-text,var(--text-normal)); border:1px solid var(--sws-border-soft,var(--background-modifier-border)); --sws-hb-control:transparent; --sws-hb-line:color-mix(in srgb,var(--sws-border-soft) 72%,transparent); --sws-hb-selected:color-mix(in srgb,var(--smart-accent) 5%,transparent); --sws-hb-hover:color-mix(in srgb,var(--text-normal) 4%,transparent); --sws-hb-focus:color-mix(in srgb,var(--smart-accent) 38%,var(--sws-border-soft)); --sws-hb-icon-selected:color-mix(in srgb,var(--smart-accent) 55%,var(--text-muted)); box-shadow:0 2px 10px rgba(0,0,0,.035) !important; }
.sws-habits-modal .modal-content { padding:0; font:inherit; background:transparent!important; }
.sws-habits-modal .sws-hb-editor-header { margin:0 0 8px; padding:0 0 8px; border-bottom:1px solid var(--sws-hb-line); }
.sws-habits-modal .sws-hb-editor-header h2 { font:600 1.15em/1.35 var(--sws-font-display,var(--sws-font-body)); }
.sws-habits-modal .sws-hb-editor { display:grid; gap:0; }
.sws-habits-modal .sws-hb-section { display:grid; gap:8px; padding:var(--sws-space-2) 2px var(--sws-space-3); border:0; border-radius:0; background:transparent; }
.sws-habits-modal .sws-hb-schedule { border-top:1px solid var(--sws-hb-line); padding-top:var(--sws-space-3); }
.sws-habits-modal .sws-hb-identity { gap:9px; }
.sws-habits-modal .sws-hb-target { display:grid; gap:0; }
.sws-habits-modal .sws-hb-quantity-expand { display:grid; grid-template-rows:0fr; opacity:0; pointer-events:none; transition:grid-template-rows 200ms cubic-bezier(.2,.75,.25,1),opacity 160ms ease; }
.sws-habits-modal .sws-hb-quantity-expand.is-expanded { grid-template-rows:1fr; opacity:1; pointer-events:auto; }
.sws-habits-modal .sws-hb-quantity-expand > .sws-hb-quantity { min-height:0; overflow:hidden; padding-block:0; transition:padding-block 200ms cubic-bezier(.2,.75,.25,1); }
.sws-habits-modal .sws-hb-quantity-expand.is-expanded > .sws-hb-quantity { padding-block:8px 2px; }
.sws-habits-modal .sws-hb-row-label { font-size:.9em; font-weight:500; color:var(--text-muted); flex:1 1 auto; min-width:0; }
.sws-habits-modal .sws-hb-icon-head,.sws-habits-modal .sws-hb-kind { display:flex; align-items:center; gap:var(--sws-space-2); }
.sws-habits-modal .sws-hb-kind { justify-content:space-between; flex-wrap:wrap; }
.sws-habits-modal .sws-hb-setting-glyph { display:inline-flex; align-items:center; color:var(--text-muted); }
.sws-habits-modal .sws-hb-setting-glyph svg { width:15px;height:15px; }
.sws-habits-modal .sws-segmented-control { width:fit-content; flex:0 0 auto; background:transparent!important; border:1px solid var(--sws-hb-line); box-shadow:none; padding:2px; }
.sws-habits-modal .sws-segmented-control-button { flex:0 0 30px; width:30px; min-width:30px; padding:4px; display:grid; place-items:center; }
.sws-habits-modal .sws-segmented-control-button svg { width:16px;height:16px; }
.sws-habits-modal .sws-hb-icon-head > button { flex:0 0 var(--sws-control-height-standard); height:var(--sws-control-height-standard); width:var(--sws-control-height-standard); background:var(--sws-hb-control); border-radius:var(--sws-radius-md); border:1px solid var(--sws-border-soft); box-shadow:none; }
.sws-habits-modal .sws-hb-icon-head > button:hover { color:var(--smart-accent); background:var(--sws-hb-hover); }
.sws-habits-modal .sws-hb-name-input { flex:1; width:0; min-width:0; }
.sws-habits-modal .sws-hb-field-label,.sws-habits-modal .sws-definition-fields > label > span { font-size:.86em; color:var(--text-muted); font-weight:500; }
.sws-habits-modal .sws-modal-section-head { margin:0; padding:0; }
.sws-habits-modal .sws-modal-section-head h3 { margin:0; font:550 .86em/1.35 var(--sws-font-body); color:var(--text-muted); }
.sws-habits-modal input,.sws-habits-modal select,.sws-habits-modal button { font-family:var(--sws-font-body); font-size:.9em; }
.sws-habits-modal input:not([type=checkbox]),.sws-habits-modal select,.sws-habits-modal .sws-hb-date-control { min-height:var(--sws-control-height); border:1px solid var(--sws-border-soft); border-radius:var(--sws-radius-md); background:var(--sws-hb-control); color:var(--text-normal); box-shadow:none; padding-inline:var(--sws-space-2); }
.sws-habits-modal.smart-workspace-modal input:not([type=checkbox]):focus,.sws-habits-modal.smart-workspace-modal select:focus { border-color:var(--sws-hb-focus)!important; outline:0!important; box-shadow:none!important; }
.sws-habits-modal.smart-workspace-modal input:not([type=checkbox]):focus-visible,.sws-habits-modal.smart-workspace-modal select:focus-visible { outline:1px solid var(--sws-hb-focus)!important; outline-offset:0!important; }
.sws-habits-modal .sws-hb-name-input { min-height:var(--sws-control-height-standard)!important; font-size:1em; }
.sws-habits-modal .sws-hb-icon-browser { display:grid; gap:var(--sws-space-2); padding:var(--sws-space-2); margin-top:var(--sws-space-2); border:1px solid var(--sws-border-soft); border-radius:var(--sws-radius-md); }
.sws-habits-modal .sws-hb-icons { display:grid; grid-template-columns:repeat(auto-fill,minmax(32px,1fr)); gap:4px; max-height:150px; overflow-y:auto; }
.sws-habits-modal .sws-hb-icons button { width:32px;height:32px;padding:5px;box-shadow:none; }
.sws-habits-modal.smart-workspace-modal .sws-hb-icons button.sws-hb-icon-choice { border:1px solid transparent!important; box-shadow:none!important; outline:none!important; background:transparent!important; }
.sws-habits-modal.smart-workspace-modal .sws-hb-icons button.sws-hb-icon-choice:hover { background:var(--sws-hb-hover)!important; }
.sws-habits-modal.smart-workspace-modal .sws-hb-icons button.sws-hb-icon-choice[aria-pressed=true] { background:var(--sws-hb-selected)!important; color:var(--sws-hb-icon-selected)!important; border-color:transparent!important; }
.sws-habits-modal.smart-workspace-modal .sws-hb-icons button.sws-hb-icon-choice:focus-visible { outline:1px solid var(--sws-hb-focus)!important; outline-offset:-2px!important; box-shadow:none!important; }
.sws-habits-modal .sws-hb-icons button[aria-pressed=true],.sws-habits-modal .sws-recurrence-weekdays button[aria-pressed=true],.sws-habits-modal .sws-segmented-control-button.is-active { color:var(--smart-accent); background:color-mix(in srgb,var(--smart-accent) 12%,transparent); }
.sws-habits-modal .sws-hb-quantity { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:6px; align-items:center; }
.sws-habits-modal .sws-hb-quantity label { display:flex; align-items:center; justify-content:space-between; gap:6px; min-width:0; }
.sws-habits-modal .sws-hb-quantity input { width:8ch; max-width:100%; min-width:0; text-align:center; font-family:var(--sws-font-numeric); }
.sws-habits-modal .sws-hb-amount-control { display:inline-flex; align-items:center; justify-content:flex-end; gap:4px; min-width:0; max-width:100%; }
.sws-habits-modal .sws-hb-amount-control input { flex:0 1 8ch; min-width:3ch; }
.sws-habits-modal .sws-hb-unit-label { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.sws-habits-modal .sws-hb-checkin-quantity input { width:100%; }
.sws-habits-modal .sws-hb-checkin-quantity { grid-template-columns:minmax(0,1fr) auto; }
.sws-habits-modal .sws-recurrence-editor { display:grid; gap:6px; }
.sws-habits-modal .sws-recurrence-sentence { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
.sws-habits-modal .sws-recurrence-sentence select { flex:0 1 auto; width:fit-content; min-width:0; max-width:100%; }
.sws-habits-modal .sws-recurrence-sentence input { width:7ch; }
.sws-habits-modal .sws-hb-kind-control { display:inline-flex; align-items:center; gap:6px; width:fit-content; max-width:100%; background:var(--sws-hb-control); border:1px solid var(--sws-border-soft); border-radius:var(--sws-radius-md); box-shadow:none; }
.sws-habits-modal .sws-hb-kind-control svg { width:14px;height:14px; color:var(--text-muted); }
.sws-habits-modal .sws-recurrence-weekdays { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:4px; }
.sws-habits-modal .sws-recurrence-weekdays button { min-width:0; padding:0; height:var(--sws-control-height-compact); border:1px solid var(--sws-border-soft); border-radius:var(--sws-radius-md); box-shadow:none; }
.sws-habits-modal .sws-definition-fields { grid-template-columns:minmax(0,1fr); gap:6px; }
.sws-habits-modal .sws-hb-date-range > label { display:flex; justify-content:space-between; align-items:center; gap:6px; min-width:0; }
.sws-habits-modal .sws-hb-date-control { display:flex; align-items:center; gap:6px; width:fit-content; max-width:100%; justify-content:flex-start; font-family:var(--sws-font-numeric); font-variant-numeric:tabular-nums; white-space:nowrap; overflow:hidden; }
.sws-habits-modal .sws-hb-date-control svg { flex:0 0 14px; width:14px;height:14px;color:var(--text-muted); }
.sws-habits-modal .sws-hb-date-control span { overflow:hidden;text-overflow:ellipsis; }
.sws-habits-modal .sws-recurrence-editor .smart-homepage-modal-hint { font-size:.8em; color:var(--text-muted); }
.sws-habits-modal .sws-hb-edit-meta { display:flex; gap:6px; align-items:center; border-top:1px solid var(--sws-border-soft); padding-top:var(--sws-space-2); }
.sws-habits-modal .sws-hb-edit-meta .sws-hb-meta { padding:2px 0; line-height:1.5; }
.sws-habits-modal .sws-hb-footer-actions { display:flex; flex-direction:row; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; margin-top:4px; padding:10px 0 0; border-top:1px solid var(--sws-hb-line); }
.sws-habits-modal.smart-workspace-modal button.sws-hb-action { flex:0 0 auto!important; width:fit-content!important; min-width:0!important; max-width:100%; min-height:var(--sws-control-height); padding:5px 12px; border:1px solid transparent; border-radius:var(--sws-radius-md); background:transparent!important; color:var(--text-muted)!important; box-shadow:none!important; font-weight:500; }
.sws-habits-modal.smart-workspace-modal button.sws-hb-action.is-primary { background:transparent!important; color:var(--text-normal)!important; border-color:transparent!important; font-weight:500; }
.sws-habits-modal.smart-workspace-modal button.sws-hb-action:is(:hover,:active,:focus-visible) { background:var(--sws-hb-hover)!important; color:var(--text-normal)!important; box-shadow:none!important; }
.sws-habits-modal.smart-workspace-modal button.sws-hb-action.is-primary:is(:hover,:active,:focus-visible) { background:var(--sws-hb-hover)!important; border-color:transparent!important; }
.sws-habits-modal.smart-workspace-modal :is(button.sws-hb-kind-control,button.sws-hb-date-control,.sws-hb-icon-head>button,.sws-hb-icons button,.sws-segmented-control-button,.sws-recurrence-weekdays button) { background:transparent!important; color:var(--text-muted)!important; border-color:var(--sws-hb-line); box-shadow:none!important; }
.sws-habits-modal.smart-workspace-modal :is(button.sws-hb-kind-control,button.sws-hb-date-control) { color:var(--text-normal)!important; }
.sws-habits-modal.smart-workspace-modal :is(button.sws-hb-kind-control,button.sws-hb-date-control,.sws-hb-icon-head>button,.sws-hb-icons button,.sws-segmented-control-button,.sws-recurrence-weekdays button):is(:hover,:active,:focus-visible) { background:var(--sws-hb-hover)!important; color:var(--text-normal)!important; }
.sws-habits-modal.smart-workspace-modal :is(.sws-segmented-control-button.is-active,.sws-segmented-control-button[aria-pressed=true],.sws-hb-icons button[aria-pressed=true],.sws-recurrence-weekdays button[aria-pressed=true]) { background:var(--sws-hb-selected)!important; color:var(--sws-hb-icon-selected)!important; border-color:transparent; }
.sws-habits-modal.smart-workspace-modal :is(button.sws-hb-action,button.sws-hb-kind-control,button.sws-hb-date-control,.sws-hb-icon-head>button,.sws-hb-icons button,.sws-segmented-control-button,.sws-recurrence-weekdays button):focus-visible { outline:1px solid var(--sws-hb-focus)!important; outline-offset:2px!important; box-shadow:none!important; }
.sws-habits-modal.smart-workspace-modal button.sws-hb-action:focus-visible { outline:1px solid var(--sws-border-soft)!important; }
.sws-habits-modal.smart-homepage-density-compact { padding:var(--sws-space-4); }
.sws-habits-modal.smart-homepage-density-compact .sws-hb-section { padding:6px 2px 10px; }
.sws-habits-modal.smart-homepage-density-compact .sws-hb-schedule { padding-top:10px; }
.sws-habits-modal [hidden],.sws-habits-route [hidden] { display:none!important; }
.smart-workspace-content[data-smart-workspace-level=habits] > :not(.sws-habits-route) { display:none!important; }
.smart-homepage-root [data-sws-header-action=habits][aria-current=page] { color:var(--smart-accent);background:color-mix(in srgb,var(--smart-accent) 12%,transparent); }
@media (max-width:480px) { .sws-hb-page {padding:20px 8px}.sws-hb-page .sws-hb-weekbar{justify-content:flex-start;gap:4px}.sws-hb-page .sws-hb-nav{gap:3px}.sws-hb-page .sws-hb-nav .sws-hb-range{min-width:96px}.sws-hb-page .sws-hb-filter{position:static;transform:none;margin-left:auto}.sws-habits-modal.smart-workspace-modal {padding:var(--sws-space-4)} }
@media (prefers-reduced-motion:reduce){.sws-habits-modal .sws-hb-quantity-expand,.sws-habits-modal .sws-hb-quantity-expand > .sws-hb-quantity{transition:none}.sws-hb-liquid-fill{animation:none}}
`;
