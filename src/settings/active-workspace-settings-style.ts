/** SW-024 isolated settings tab presentation; no legacy plugin data writes. */
export const activeWorkspaceSettingsStyle = `
.sws-active-settings {
  --sws-settings-group:#f7f6f9;
  --sws-settings-ink:var(--text-normal);
  --sws-settings-muted:var(--text-muted);
  --sws-settings-surface:var(--background-primary);
  color:var(--sws-settings-ink);
  font:13px var(--sws-font-body, var(--font-interface));
  max-width:100%; width:100%; container-type:inline-size;
}
.theme-dark .sws-active-settings { --sws-settings-group:var(--background-secondary); --sws-settings-surface:var(--background-primary,#303139); }
.sws-active-settings * { box-sizing:border-box; }
.sws-active-settings [hidden] { display:none!important; }
.sws-active-settings-header { display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px; padding:0 0 12px; }
.sws-active-settings-header h2.sws-active-settings-title { margin:0; padding:0; font-size:18px; line-height:1.3; }
.sws-active-settings-toolbar { display:flex; align-items:center; gap:8px; margin-inline-start:auto; min-width:0; }
.sws-active-settings-search { width:clamp(105px,24cqw,230px); max-width:100%; }
.sws-active-settings-status { color:var(--sws-settings-muted); font-size:11px; }
.sws-active-settings-shell { display:block; }
.sws-active-settings-nav { display:flex; align-items:center; overflow-x:auto; padding:3px 0 7px; gap:3px;
  border-bottom:0; margin-bottom:8px; scrollbar-width:thin; }
.sws-active-settings-nav button { flex:none; padding:4px 9px; height:29px; border:0; border-radius:6px;
  background:transparent; color:var(--text-muted); box-shadow:none; font:inherit; white-space:nowrap; }
.sws-active-settings-nav button:hover { color:var(--text-normal); background:var(--background-modifier-hover); }
.sws-active-settings-nav button.is-current { color:var(--sws-settings-accent); font-weight:650;
  background:color-mix(in srgb,var(--sws-settings-accent) 9%,transparent); }
.sws-active-settings-nav button:focus-visible { outline:2px solid var(--sws-settings-accent); outline-offset:-2px; }
.sws-active-settings .sws-settings-with-index { display:block; }
.sws-setting-fields { min-width:0; }
.sws-active-settings .sws-settings-with-index > h3.sws-active-settings-pane-title { padding-inline-start:54px; min-height:26px; }
.sws-setting-sections { position:sticky; top:3px; z-index:2; height:0; width:max-content; }
.sws-section-menu { position:absolute; inset:28px auto auto 0; display:grid; gap:2px;
  width:max-content; max-width:min(220px,90cqw); max-height:55vh; overflow:auto;
  padding:4px; border:1px solid var(--background-modifier-border); border-radius:8px;
  background:var(--sws-settings-group); }
.sws-setting-fields :is(.setting-item-heading,h4,.sws-focus-orb-preview-heading,summary) { scroll-margin-top:32px; }
.sws-active-settings .sws-setting-sections button,
.sws-active-settings .sws-setting-sections button:is(:hover,:focus,:active) {
  display:block; width:100%; height:auto; white-space:normal; text-align:start; padding:5px 7px;
  font:inherit; font-size:12px; line-height:1.45; color:var(--text-muted); border:0; border-radius:5px;
  background:transparent; box-shadow:none; text-decoration:none; }
.sws-active-settings .sws-setting-sections .sws-section-toggle { width:auto; padding:3px 8px; background:var(--sws-settings-group); }
.sws-active-settings .sws-setting-sections button:hover { background:var(--background-modifier-hover); }
.sws-active-settings .sws-setting-sections button[aria-current=location] {
  color:var(--text-normal); font-weight:620; background:color-mix(in srgb,var(--sws-settings-accent) 6%,var(--background-primary)); }
.sws-active-settings .sws-setting-sections button:focus-visible { outline:1px solid var(--text-muted); outline-offset:-1px; }
.sws-active-settings.is-searching .sws-settings-with-index { display:block; }
.sws-active-settings.is-searching .sws-setting-sections { display:none; }
.sws-active-settings-content { min-width:0; width:100%; padding:0 4px 20px; }
.sws-active-settings-no-match { padding:32px 12px; text-align:center; color:var(--sws-settings-muted); }
.sws-active-settings-pane { display:flex; flex-direction:column; gap:0; min-width:0; }
.sws-active-settings-pane[hidden] { display:none!important; }
.sws-active-settings-pane h3.sws-active-settings-pane-title { padding:0; margin:12px 0 2px; font-size:15px; font-weight:670; color:inherit; letter-spacing:-.015em; }
.sws-active-settings-pane .setting-item { display:flex; align-items:flex-start; min-width:0; gap:10px;
  padding:10px 2px; border:0; border-bottom:1px solid color-mix(in srgb,var(--text-normal) 7%,transparent); border-radius:0; background:var(--sws-settings-surface);
  box-shadow:none; }
.sws-active-settings-pane .setting-item.setting-item-heading { padding:8px 10px; margin:10px 0 3px; border:0; border-radius:7px;
  background:var(--sws-settings-group); box-shadow:none; }
.sws-active-settings-pane .setting-item .setting-item-info { min-width:0; flex:1 1 auto; }
.sws-active-settings-pane .setting-item .setting-item-name { color:inherit; font-size:12.5px; font-weight:590; line-height:1.45; }
.sws-active-settings-pane .setting-item .setting-item-description { color:var(--sws-settings-muted); font-size:11px; }
.sws-active-settings-pane .setting-item .setting-item-info { overflow-wrap:anywhere; }
.sws-active-settings-pane .setting-item .setting-item-control {
  display:flex; flex-wrap:wrap; justify-content:flex-end; flex:0 1 auto; min-width:0; max-width:58%; gap:6px; }
.sws-active-settings-pane .sws-focus-catalog-setting > .setting-item-control { max-width:100%; }
.sws-active-settings-pane .setting-item-heading .setting-item-name { color:var(--text-muted); font-size:12px; font-weight:650; }
.sws-active-settings-pane .setting-item.sws-stacked-setting { display:grid; grid-template-columns:minmax(0,1fr); gap:7px; }
.sws-active-settings-pane .sws-stacked-setting .setting-item-control { justify-content:flex-start; max-width:100%; }
.sws-active-settings-pane .sws-stacked-setting input[type=text] { width:min(20em,100%); min-width:0; }
.sws-page-order { list-style:none; display:grid; gap:2px; margin:0; padding:0; width:100%; }
.sws-page-order li { display:grid; align-items:center; grid-template-columns:20px 1fr auto auto; gap:6px;
  padding:3px 6px; border-radius:4px; cursor:grab; }
.sws-page-order li:hover, .sws-page-order li:focus-within { background:var(--background-modifier-hover); }
.sws-order-grip { color:var(--text-faint); text-align:center; }
.sws-page-order button { background:transparent; box-shadow:none; border:0; min-width:28px; height:26px; }
.sws-page-order li[data-drop=before] { box-shadow:inset 0 2px var(--sws-settings-accent); }
.sws-page-order li[data-drop=after] { box-shadow:inset 0 -2px var(--sws-settings-accent); }
.sws-active-settings-pane button[aria-pressed=true] { color:var(--sws-settings-accent); }

.sws-active-settings-pane :is(input,select) { max-width:100%; font-family:inherit; }
.sws-active-settings-pane .setting-item .slider { max-width:165px; }
.sws-active-settings-slider-value { min-width:3.8em; color:var(--sws-settings-muted); font-size:11px;
  font-variant-numeric:tabular-nums; text-align:end; white-space:nowrap; }
.sws-active-settings-pane .sws-p3-reminder-settings { min-width:0; }
.sws-active-settings-pane .sws-p3-reminder-body .sws-p3-reminder-row > :is(input:not([type="checkbox"]),select,textarea) {
  background:var(--background-primary); border:1px solid var(--background-modifier-border); border-radius:7px; min-width:0; }
.sws-active-settings-pane .sws-p3-reminder-smtp { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:11px; }
.sws-active-settings-pane .sws-p3-reminder-group { border-top:1px solid #e6e8ea; padding-top:14px; }
.sws-active-settings-empty { font-size:12px; padding:24px; text-align:center; color:var(--sws-settings-muted); }
.sws-active-settings-pane :is(.setting-item,.sws-p3-reminder-settings)[hidden] { display:none!important; }
@container (max-width:480px) {
  .sws-active-settings .sws-setting-sections button { padding-inline:4px; font-size:11px; }
  .sws-active-settings-pane .setting-item { flex-wrap:wrap; padding:12px; }
  .sws-active-settings-pane .setting-item .setting-item-control { flex:1 1 100%; max-width:100%; justify-content:flex-start; }
  .sws-active-settings-pane .sws-p3-reminder-smtp { grid-template-columns:minmax(0,1fr); }
}
/* SW-040: the orb editor exists only in the modern workspace settings. */
.sws-focus-orb-preview-section { padding:16px; border:1px solid var(--background-modifier-border);
  border-radius:12px; background:var(--background-primary); margin:7px 0 17px; }
.sws-focus-orb-preview-heading { display:flex; align-items:baseline; justify-content:space-between;
  gap:14px; flex-wrap:wrap; font-size:13px; }
.sws-focus-orb-preview-heading span { color:var(--text-muted); font-size:11px; }
.sws-focus-orb-preview-stages { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; margin-top:12px; }
.sws-focus-orb-preview-stage { min-height:164px; display:flex; flex-direction:column; gap:9px;
  align-items:center; justify-content:space-between; border-radius:10px; padding:12px 8px 15px; overflow:hidden; }
.sws-focus-orb-preview-stage.is-dark { background:#202025; color:#aaa5b5; }
.sws-focus-orb-preview-stage.is-light { background:#f3f3f7; color:#686470; }
.sws-focus-orb-preview-stage-caption { font-size:11px; align-self:flex-start; }
.sws-focus-orb-preview-svg { min-height:123px; width:100%; display:flex; align-items:center; justify-content:center; }
.sws-focus-orb-preview-value { min-width:49px; color:var(--text-accent); font-variant-numeric:tabular-nums; text-align:right; font-size:12px; }
.sws-focus-orb-advanced { margin-top:12px; border:1px solid var(--background-modifier-border);
  border-radius:10px; background:var(--sws-settings-group); padding:8px 12px; }
.sws-focus-orb-advanced > summary { cursor:pointer; padding:7px 2px; font-size:13px; font-weight:620; }
.sws-focus-orb-advanced-description { margin:4px 2px 13px; font-size:11px; color:var(--text-muted); }
.sws-focus-orb-advanced .setting-item { padding:10px 0; }
.sws-focus-orb-advanced .setting-item-control { gap:9px; }
.sws-focus-orb-advanced .setting-item .setting-item-name { font-size:12px; }
@container (max-width:500px) {
  .sws-focus-orb-preview-stages { grid-template-columns:1fr; }
  .sws-focus-orb-preview-stage { min-height:140px; }
}
`;
