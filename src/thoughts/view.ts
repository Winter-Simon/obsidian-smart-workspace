/** Paper-first desktop surface. No Vault, filesystem or Node access in this document. */
export const THOUGHT_WINDOW_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<title>思论 · Smart WorkSpace</title>
<style>
:root{--paper:#fdfcfb;--chrome:#f5f5f8;--line:#e5e4eb;--ink:#25252d;--muted:#8a8899;--accent:#7967ce;--selected:#eeebfa}
*{box-sizing:border-box}html,body{height:100%;margin:0}body{color:var(--ink);background:var(--paper);font:14px "Segoe UI","Microsoft YaHei UI",sans-serif;border:1px solid var(--line);border-radius:9px;overflow:hidden}
[hidden]{display:none!important}button,input,textarea{font:inherit;color:inherit}button{cursor:pointer;border:0;background:transparent;border-radius:5px;padding:7px 11px}button:hover{background:#ecebf1}button:disabled{opacity:.5;cursor:default}button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}input:focus,textarea:focus{outline:0}input:focus-visible{border-color:var(--accent)}button svg,header svg{width:18px;height:18px;flex-shrink:0}svg{fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle}
header{height:66px;background:var(--chrome);display:flex;align-items:center;padding:9px 12px 9px 16px;gap:9px;-webkit-app-region:drag;border-bottom:1px solid var(--line)}.document-icon{color:var(--accent)}.heading{min-width:0;flex:1}.heading h1{font-size:15px;font-weight:500;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;margin:0 0 4px}.context{font-size:11px;color:var(--muted)}.window-controls{display:flex;align-self:flex-start;gap:3px;-webkit-app-region:no-drag}.icon-button{padding:6px 8px;width:33px;height:31px;display:grid;place-items:center}.icon-button[aria-pressed=true]{color:var(--accent);background:var(--selected)}.icon-button.close:hover{color:#c13a45;background:#f7e8eb}
#editor{height:100%;display:flex;flex-direction:column}#body{width:100%;flex:1;min-height:80px;resize:none;border:0;padding:23px 27px 18px;line-height:1.9;background:var(--paper);font-size:15px;tab-size:2;overflow:auto;caret-color:var(--accent)}#body::placeholder{color:#b1aebd}footer{display:flex;align-items:center;gap:10px;min-height:43px;padding:6px 13px 6px 19px;border-top:1px solid #eeedf2;background:#faf9fb;font-size:12px;color:var(--muted)}#word-count{margin-right:auto}#save-state::before{content:'';display:inline-block;width:6px;height:6px;border-radius:50%;background:#52b882;margin-right:6px}#save-state.unsaved::before{background:#c99c58}#preview-error{color:var(--thought-warning,#a36a31);font-size:11px;white-space:nowrap;max-width:100px;overflow:hidden;text-overflow:ellipsis;cursor:help}#resident{padding:4px 10px;border:1px solid var(--line);font-size:12px;background:var(--paper)}#resident[aria-pressed=true]{color:var(--accent);background:var(--selected);border-color:#d8d0f3}
.banner{background:#fbf7f0;border-bottom:1px solid #eee5d6;font-size:12px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding:7px 15px}.banner span{flex:1;min-width:100px}.banner button{color:#7b613a;padding:4px 8px}.banner button:hover{background:#f3ebde}#menu{position:absolute;bottom:46px;right:12px;width:184px;padding:5px;background:var(--paper);border:1px solid var(--line);border-radius:7px;box-shadow:0 4px 14px #25252d0e;z-index:3}#menu button{display:flex;gap:10px;align-items:center;width:100%;text-align:left;font-size:13px;padding:9px 10px}#menu svg{width:16px;height:16px}
.rename{position:absolute;top:68px;left:16px;right:16px;padding:12px;display:flex;gap:7px;align-items:center;background:var(--paper);border:1px solid var(--line);border-radius:6px;box-shadow:0 3px 12px #25252d0b;z-index:4}.rename input{flex:1;min-width:0;border:1px solid var(--line);border-radius:5px;padding:8px}
.delete-backdrop{position:absolute;inset:0;z-index:8;display:grid;place-items:center;background:color-mix(in srgb,var(--ink) 16%,transparent);padding:16px}.delete-dialog{width:min(360px,100%);background:var(--paper);border:1px solid var(--line);border-radius:var(--thought-radius,8px);padding:20px;box-shadow:0 10px 36px #0002}.delete-dialog h2{font-size:16px;font-weight:600;margin:0 0 10px}.delete-dialog p{font-size:13px;color:var(--muted);line-height:1.65;margin:0 0 18px}.delete-error{color:var(--thought-error,#c13a45)!important;margin-bottom:12px!important}.delete-actions{display:flex;justify-content:flex-end;gap:8px}.delete-danger{background:var(--thought-error,#c13a45);color:white}.delete-danger:hover{background:var(--thought-error,#c13a45);filter:brightness(.95)}
#launcher{height:100%;padding:13px 12px;background:#faf9fc;display:flex;flex-direction:column}.search{display:flex;align-items:center;gap:10px;padding:7px 9px 13px;color:var(--muted);-webkit-app-region:drag}.search svg{width:19px;height:19px}.search input{flex:1;min-width:0;border:0;background:transparent;font-size:14px;-webkit-app-region:no-drag}.search kbd{font:11px "Segoe UI",sans-serif;white-space:nowrap;background:#f1f0f5;padding:3px 5px;border-radius:4px}.search button{-webkit-app-region:no-drag}.launcher-scroll{overflow:auto;flex:1;min-height:0}.section-label{font-size:12px;color:var(--muted);margin:14px 9px 6px}.choice{width:100%;display:flex;align-items:center;gap:11px;text-align:left;padding:10px 10px;font-size:13px;min-height:39px}.choice .label{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.choice .trailing{color:#aaa5bc;font-size:12px}.choice.selected{background:var(--selected);color:var(--accent)}.choice svg{width:17px;height:17px}.new-choice{color:var(--accent);font-size:14px}.empty{color:var(--muted);padding:18px 10px;font-size:13px}
#create{padding:23px 22px;background:#faf9fc;height:100%;display:flex;flex-direction:column;justify-content:center}#create h2{display:flex;align-items:center;gap:9px;font-size:17px;font-weight:500;margin:0 0 17px;-webkit-app-region:drag}#create h2 svg{color:var(--accent);width:20px;height:20px}#title-input{width:100%;padding:11px 12px;background:var(--paper);border:1px solid var(--line);border-radius:6px}#create-error{font-size:12px;color:#ac6938;margin-top:7px}.create-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.secondary{border:1px solid var(--line)}.primary{color:white;background:var(--accent);padding-left:17px;padding-right:17px}.primary:hover{background:#6d5dc1}kbd{font-size:11px;opacity:.7;margin-left:8px}#launcher-error{font-size:12px;color:#ac6938;padding:6px 10px}
@media(max-width:440px){.context,.search kbd{display:none}#body{padding:17px;font-size:14px}header{padding-left:12px;height:55px}.window-controls{gap:0}.icon-button{width:29px;padding:6px}footer{gap:6px;padding-left:12px}#save-state{font-size:11px}}
:root{--paper:var(--thought-paper,#fdfcfb);--chrome:var(--thought-chrome,#f5f5f8);--line:var(--thought-line,#e5e4eb);--ink:var(--thought-ink,#25252d);--muted:var(--thought-muted,#8a8899);--accent:var(--thought-accent,#7967ce);--selected:color-mix(in srgb,var(--accent) 9%,var(--paper))}
body{font-family:var(--thought-uiFont,system-ui,sans-serif);border-radius:var(--thought-radius,6px)}.heading h1,#create h2{font-family:var(--thought-titleFont,inherit)}button:hover{background:var(--thought-hover,var(--chrome))}.icon-button.close:hover{color:var(--thought-error,#c13a45);background:color-mix(in srgb,var(--thought-error,#c13a45) 9%,var(--paper))}
input,.rename input,#title-input{background:var(--thought-input,var(--paper));border-radius:var(--thought-radius,5px)}button:focus-visible,input:focus-visible{outline-color:var(--thought-focus,var(--accent))}.search kbd{font-family:var(--thought-uiFont,inherit);background:var(--chrome)}.choice .trailing{color:var(--thought-faint,var(--muted))}.resident-mark{font-size:10px;color:var(--accent);opacity:.75}.primary:hover{background:var(--thought-accentHover,var(--accent))}
footer{background:var(--chrome);border-color:var(--line)}#save-state::before{background:var(--thought-success,#52b882)}#save-state.unsaved::before{background:var(--thought-warning,#c99c58)}#resident[aria-pressed=true]{border-color:color-mix(in srgb,var(--accent) 30%,var(--line))}.banner{background:color-mix(in srgb,var(--thought-warning,#c99c58) 8%,var(--paper));border-color:var(--line)}.banner button,#create-error,#launcher-error{color:var(--thought-warning,#c99c58)}.banner button:hover{background:var(--thought-hover,var(--chrome))}#launcher,#create{background:var(--paper)}
.launcher-scroll,.cm-scroller{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--thought-faint,var(--muted)) 35%,transparent) transparent}.launcher-scroll::-webkit-scrollbar,.cm-scroller::-webkit-scrollbar{width:6px;height:6px}.launcher-scroll::-webkit-scrollbar-thumb,.cm-scroller::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--thought-faint,var(--muted)) 35%,transparent);border-radius:4px}.launcher-scroll::-webkit-scrollbar-thumb:hover{background:var(--muted)}
#body{padding:0;overflow:hidden;background:var(--paper)}#body .cm-editor{height:100%;font-size:15px}.cm-editor.cm-focused{outline:0}#body .cm-scroller{overflow:auto;font-family:var(--thought-textFont,var(--thought-uiFont,system-ui));line-height:1.85}#body .cm-content{padding:22px 27px 18px;caret-color:var(--accent)}#body .cm-line{padding:0}
/* Live Preview: native CodeMirror lines retain one stable text and cursor layout. */
#body .cm-line.cm-thought-list{padding-left:1.5em;text-indent:-1.5em}
#body .cm-thought-bullet{display:inline-block;width:1ch;text-indent:0;text-align:center;color:var(--muted);font-family:Arial,sans-serif;font-size:1em;line-height:inherit;vertical-align:baseline}
#body .cm-thought-bullet-2{font-size:1.13em}
#body .cm-thought-bullet-3{font-size:.82em}
#body .cm-line.cm-thought-quote{border-left:2px solid var(--line);padding-left:12px;color:var(--muted)}
#body .cm-line.cm-thought-codeblock{background:var(--chrome);font-family:var(--thought-monoFont,monospace);font-size:.94em}
#body .cm-line.cm-thought-atxheading1{font-size:1.48em;font-weight:650;line-height:1.52}
#body .cm-line.cm-thought-atxheading2{font-size:1.28em;font-weight:630;line-height:1.56}
#body .cm-line.cm-thought-atxheading3{font-size:1.13em;font-weight:610;line-height:1.6}
#body .cm-line.cm-thought-atxheading4,#body .cm-line.cm-thought-atxheading5,#body .cm-line.cm-thought-atxheading6{font-weight:600}
#body .cm-thought-marker{color:var(--thought-faint,var(--muted));opacity:.7}
#body .cm-thought-strong{font-weight:650}
#body .cm-thought-emphasis{font-style:italic}
#body .cm-thought-inlinecode{font-family:var(--thought-monoFont,monospace);font-size:.94em;background:var(--chrome);border-radius:3px}
#body .cm-thought-strike{text-decoration:line-through}
#body .cm-thought-link{color:var(--accent)}
#body .cm-thought-wikilink{color:var(--accent);text-decoration:none;cursor:text}
#body .cm-thought-task-checkbox{width:1em;height:1em;margin:0 .28em 0 0;vertical-align:-.08em;accent-color:var(--accent);cursor:pointer}
#body .cm-thought-highlight{background:color-mix(in srgb,var(--thought-warning,#c99c58) 29%,transparent);border-radius:2px}
#body .thought-inline-math{display:inline;vertical-align:baseline;white-space:nowrap}
#body .thought-inline-math .math-inline{display:inline}
.cm-cursor{border-left-color:var(--accent)}.cm-selectionBackground,.cm-focused .cm-selectionBackground{background:var(--selected)}
.thought-preview-block{white-space:normal;overflow-wrap:anywhere;cursor:text}.thought-preview-block>:first-child{margin-top:0}.thought-preview-block>:last-child{margin-bottom:0}.thought-preview-block p{margin:.55em 0}.thought-preview-block :is(h1,h2,h3,h4,h5,h6){font-family:var(--thought-titleFont,inherit);line-height:1.45;font-weight:600;margin:.5em 0}.thought-preview-block h1{font-size:1.7em}.thought-preview-block h2{font-size:1.45em}.thought-preview-block h3{font-size:1.2em}.thought-preview-block ul,.thought-preview-block ol{margin:.4em 0;padding-left:1.5em}.thought-preview-block blockquote{border-left:2px solid var(--line);padding-left:14px;margin:.5em 0;color:var(--muted)}.thought-preview-block code{font-family:var(--thought-monoFont,monospace);background:var(--chrome);padding:.1em .3em;border-radius:3px;font-size:.9em}.thought-preview-block pre{white-space:pre;background:var(--chrome);padding:12px;overflow:auto;line-height:1.55}.thought-preview-block pre code{padding:0}.thought-preview-block a{color:var(--accent);text-decoration:none}.thought-preview-block a:hover{text-decoration:underline}.thought-preview-block .math-inline{display:inline-block}.thought-preview-block .math-block{text-align:center;overflow-x:auto;margin:.65em 0}.thought-preview-block mjx-container svg{max-width:100%;overflow:visible}.thought-preview-block .task-list-item{list-style:none}.thought-preview-block input[type=checkbox]{accent-color:var(--accent);margin-right:.45em}.thought-preview-block hr{border:0;border-top:1px solid var(--line)}.thought-preview-block table{border-collapse:collapse;max-width:100%}.thought-preview-block td,.thought-preview-block th{border:1px solid var(--line);padding:4px 8px}
@media(max-width:440px){#body{padding:0}#body .cm-content{padding:17px}}
/* The desktop notebook is an extension of Obsidian, not a separate grey app.
   Keep the paper continuous; native editor windows use a precise outline. */
:root{--thought-hairline:color-mix(in srgb,var(--line) 52%,transparent)}
body{border:1px solid color-mix(in srgb,var(--line) 78%,transparent);border-radius:8px}
header{height:54px;flex:0 0 54px;padding:7px 11px 7px 16px;gap:10px;background:var(--paper);border-bottom:1px solid var(--thought-hairline)}
.document-icon{display:grid;place-items:center;color:var(--accent);opacity:.88}
.document-icon svg{width:17px;height:17px;stroke-width:1.55}
.heading h1{font-family:var(--thought-uiFont,system-ui,sans-serif);font-size:14.5px;font-weight:550;line-height:1.35;margin:0 0 2px;letter-spacing:0;color:var(--ink)}
.context{font-family:var(--thought-uiFont,system-ui,sans-serif);font-size:10.5px;line-height:1.35;color:var(--thought-faint,var(--muted))}
.window-controls{align-self:center;gap:3px}
.icon-button{width:30px;height:30px;padding:6px;border-radius:7px}
.icon-button[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 8%,var(--paper))}
.window-controls .icon-button svg{width:16px;height:16px;stroke-width:1.55}
footer{min-height:37px;height:37px;flex:0 0 37px;gap:10px;padding:4px 11px 4px 16px;background:var(--paper);border-top:1px solid var(--thought-hairline);font-size:11.5px}
#save-state::before{width:5px;height:5px;margin-right:6px;opacity:.88}
#resident{border:1px solid transparent;background:transparent;color:var(--muted);border-radius:6px;padding:4px 8px;font-size:11.5px}
#resident:hover{background:var(--thought-hover,var(--chrome))}
#resident[aria-pressed=true]{border-color:transparent;color:var(--accent);background:color-mix(in srgb,var(--accent) 8%,var(--paper))}
#menu{bottom:40px;box-shadow:0 5px 18px color-mix(in srgb,var(--ink) 10%,transparent)}
.rename{top:56px;box-shadow:0 4px 15px color-mix(in srgb,var(--ink) 8%,transparent)}
#body .cm-editor{font-size:15.5px}
#body .cm-scroller{line-height:1.7}
#body .cm-content{padding:20px 23px 16px}
.cm-placeholder{font-style:normal;color:var(--thought-faint,var(--muted));opacity:.7;pointer-events:none}
.thought-preview-block p{margin:.4em 0}
.thought-preview-block :is(h1,h2,h3,h4,h5,h6){margin:.6em 0 .35em;line-height:1.42}
@media(max-width:440px){
 header{height:50px;flex-basis:50px;padding:6px 8px 6px 12px;gap:7px}
 .heading h1{font-size:13.5px}
 .window-controls{gap:0}
 .icon-button{width:28px;height:28px;padding:5px}
 footer{padding-inline:12px;gap:5px}
 #resident{padding-inline:6px}
 #body .cm-content{padding:17px}
}
/* Writing-column gutters belong to the CodeMirror editor container.
   Both the text and drawSelection's overlay share this same geometry.
   Do not clip .cm-selectionLayer: CodeMirror positions its rectangles in
   that layer and clipping it can make Ctrl+A selections disappear. */
#body .cm-editor{
  box-sizing:border-box;
  width:100%;
  max-width:848px;
  margin-inline:auto;
  padding-inline:24px;
}
#body .cm-content{
  box-sizing:border-box;
  flex:0 0 auto;
  width:100%;
  max-width:none;
  margin:0;
  padding:24px 0 18px;
}
#body .cm-selectionLayer .cm-selectionBackground,
#body .cm-editor.cm-focused .cm-selectionLayer .cm-selectionBackground{
  background:color-mix(in srgb,var(--accent) 23%,transparent);
}
#create-project{width:100%;margin-top:12px;border:1px solid var(--line);background:var(--paper);border-radius:6px;padding:9px 10px;color:var(--muted);font-size:12px}
#project-tag{max-width:145px;min-width:74px;border:0;background:transparent;color:var(--muted);font-size:11.5px;text-overflow:ellipsis;padding:3px 4px;cursor:pointer}
#project-tag:hover{color:var(--ink)}
</style></head><body>
<section id="launcher" hidden aria-label="思论启动器">
 <div class="search"><span data-icon="search"></span><input id="search" role="combobox" aria-controls="choices" aria-expanded="true" aria-label="搜索已有思论" placeholder="搜索或新建思论…"><kbd id="accelerator" hidden></kbd><button id="launcher-close" class="icon-button close" aria-label="关闭启动器" data-action="close" data-icon="close"></button></div>
 <div class="launcher-scroll" id="choices" role="listbox" aria-label="思论列表"></div><div id="launcher-error" hidden role="status"></div>
</section>
<section id="create" hidden aria-label="新建思论">
 <h2><span data-icon="document"></span>新建思论</h2><input id="title-input" aria-label="思论标题" placeholder="标题…" autocomplete="off"><select id="create-project" aria-label="关联项目"><option value="">不关联项目</option></select><div id="create-error" hidden role="status"></div>
 <div class="create-actions"><button class="secondary" data-action="cancel-create">取消</button><button id="create-button" class="primary" data-action="create">创建<kbd>Enter</kbd></button></div>
</section>
<section id="editor" hidden aria-label="思论编辑窗口">
 <header><span class="document-icon" data-icon="document"></span><div class="heading"><h1 id="heading"></h1><div id="context" class="context"></div></div><div class="window-controls">
  <button id="pin" class="icon-button" data-action="pin" aria-label="置顶" aria-pressed="false" data-icon="pin"></button><button class="icon-button" data-action="minimize" aria-label="最小化" data-icon="minimize"></button><button class="icon-button" data-action="maximize" aria-label="最大化或还原" data-icon="maximize"></button><button class="icon-button close" data-action="close" aria-label="关闭窗口" data-icon="close"></button>
 </div></header>
 <div id="error-banner" class="banner" hidden role="status"><span id="error-message"></span><button id="retry" data-action="retry">重试保存</button><button id="reload" data-action="reload">重新载入</button><button id="retain" data-action="retain">保留当前草稿</button></div>
 <div id="rename" class="rename" hidden><input id="rename-input" aria-label="重命名思论"><button data-action="rename-submit" class="primary">保存</button><button data-action="rename-cancel">取消</button></div>
 <div id="body" aria-label="思论正文"></div>
 <footer><span id="word-count">字数 0</span><span id="preview-error" hidden title="">公式预览不可用</span><select id="project-tag" aria-label="思论所属项目"><option value="">未关联项目</option></select><span id="save-state">已保存</span><button id="resident" data-action="resident" aria-pressed="false">驻留</button><button id="more" class="icon-button" data-action="menu" aria-label="更多窗口操作" aria-expanded="false" data-icon="more"></button></footer>
 <div id="menu" hidden role="menu" aria-label="窗口操作">
  <button data-action="pin" role="menuitem"><span data-icon="pin"></span><span id="menu-pin">置顶</span></button><button data-action="resident" role="menuitem"><span data-icon="circle"></span><span id="menu-resident">设为驻留思论</span></button><button data-action="rename" role="menuitem"><span data-icon="edit"></span>重命名</button><button data-action="open-plugin" role="menuitem"><span data-icon="external"></span>打开原文</button><button data-action="delete" role="menuitem"><span data-icon="close"></span>删除思论…</button><button data-action="close" role="menuitem"><span data-icon="close"></span>关闭窗口</button>
 </div>
 <div id="delete-confirm" class="delete-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="delete-title">
  <div class="delete-dialog"><h2 id="delete-title">删除这条思论？</h2><p>思论原文件将移入 Obsidian 回收站，可通过回收站恢复。已经写入日记的收卷内容不会随之删除。</p><p id="delete-error" class="delete-error" hidden role="alert"></p><div class="delete-actions"><button class="secondary" data-action="delete-cancel">取消</button><button id="delete-submit" class="delete-danger" data-action="delete-submit">移入回收站</button></div></div>
 </div>
</section>
<!--THOUGHT_EDITOR_SCRIPT-->
<script>
const $=id=>document.getElementById(id), bridge=window.smartThought;
function projectChoices(el, projects, selected, emptyLabel){const prior=el.value;el.replaceChildren();const none=document.createElement('option');none.value='';none.textContent=emptyLabel;el.append(none);for(const p of projects||[]){const option=document.createElement('option');option.value=p.id;option.textContent=p.name;el.append(option)}el.value=selected===undefined?prior:selected;if(el.selectedIndex<0)el.value=''}
const paths={document:'M14 2H5v20h14V7l-5-5z M14 2v5h5 M8 11h8 M8 15h6',search:'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',minimize:'M5 12h14',maximize:'M5 5h14v14H5z',close:'M6 6l12 12 M6 18L18 6',more:'M5 12h.01 M12 12h.01 M19 12h.01',circle:'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0',edit:'M4 16l-1 5 5-1L20 8l-4-4L4 16z M14 6l4 4',external:'M14 3h7v7 M21 3L10 14 M10 3H3v18h18v-7',plus:'M12 5v14 M5 12h14'};
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');if(name==='pin'){svg.dataset.calendarPin='true';return svg}const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',paths[name]||paths.document);svg.append(p);return svg}
document.querySelectorAll('[data-icon]').forEach(el=>el.append(icon(el.dataset.icon)));
let state=null, mode='', rows=[], selected=0, records=[], today='', initialized=false, replacement=-1, savedText='', composing=false, commitPending=false, busy=false, reloading=false;
const send=(action,extra={})=>bridge?.send({action,...extra});
const content=()=>window.thoughtEditor.content;
function edit(){if(!initialized||composing||window.thoughtEditor.composing)return;send('edit',{content:content(),replacement});wordCount();$('save-state').textContent='未保存';$('save-state').className='unsaved'}
window.thoughtUI.edit=edit;window.thoughtUI.replacement=()=>replacement;
function wordCount(){$('word-count').textContent='字数 '+Array.from(content().replace(/\\s/g,'')).length}
function select(index){selected=(index+rows.length)%rows.length;rows.forEach((row,i)=>{row.classList.toggle('selected',i===selected);row.setAttribute('aria-selected',String(i===selected))});rows[selected]?.scrollIntoView({block:'nearest'});$('search').setAttribute('aria-activedescendant','choice-'+selected)}
function choices(){const query=$('search').value.trim().toLocaleLowerCase();$('choices').replaceChildren();rows=[];const add=(label,id,meta,newItem=false)=>{const row=document.createElement('button');row.type='button';row.className='choice'+(newItem?' new-choice':'');row.id='choice-'+rows.length;row.setAttribute('role','option');row.tabIndex=-1;row.append(icon(newItem?'plus':'document'));const name=document.createElement('span');name.className='label';name.textContent=label;row.append(name);const trailing=document.createElement('span');trailing.className='trailing';trailing.textContent=meta;row.append(trailing);row.onclick=()=>id?send('open',{thoughtId:id}):action('new');$('choices').append(row);rows.push(row)};const section=label=>{const el=document.createElement('div');el.className='section-label';el.textContent=label;$('choices').append(el)};
 add('新建思论',null,'Enter',true);const groups=window.thoughtUI.groups(records,today,query);const addRecord=r=>{add(r.title,r.thoughtId,r.projectName||window.thoughtUI.dateLabel(r.path,today));if(r.resident){const mark=document.createElement('span');mark.className='resident-mark';mark.textContent='●';mark.setAttribute('aria-label','驻留');rows[rows.length-1].insertBefore(mark,rows[rows.length-1].querySelector('.trailing'))}};
 if(query){section('搜索结果');groups.matches.forEach(addRecord)}else{section('今天');groups.today.forEach(addRecord);section('最近');groups.recent.forEach(addRecord)}
 if(query&&!groups.matches.length){const el=document.createElement('div');el.className='empty';el.textContent='没有匹配的思论';$('choices').append(el)}select(Math.min(selected,rows.length-1))}
function show(next){const changed=mode!==next;mode=next;['launcher','create','editor'].forEach(id=>$(id).hidden=id!==mode);if(changed){if(mode==='launcher')$('search').focus();if(mode==='create')$('title-input').focus();if(mode==='editor')window.thoughtEditor.focus()}}
function closeMenu(){$('menu').hidden=true;$('more').setAttribute('aria-expanded','false')}
function action(name){
 if(name==='new'){busy=false;show('create');$('title-input').value=$('search').value;$('title-input').select();send('launcher-mode',{create:true});return}
 if(name==='cancel-create'){if(records.length){show('launcher');send('launcher-mode',{create:false})}else send('close');return}
 if(name==='create'){if(busy)return;const title=$('title-input').value.trim();if(!title){$('title-input').focus();return}busy=true;$('create-button').disabled=true;send('create',{title,projectId:$('create-project').value});return}
 if(name==='menu'){const opening=$('menu').hidden;$('menu').hidden=!opening;$('more').setAttribute('aria-expanded',String(opening));if(opening)$('menu').querySelector('button').focus();return}
 if(name==='rename'){$('rename').hidden=false;$('rename-input').value=state?.record.title||'';$('rename-input').focus();$('rename-input').select();closeMenu();return}
 if(name==='rename-cancel'){$('rename').hidden=true;window.thoughtEditor.focus();return}
 if(name==='rename-submit'){send('rename',{title:$('rename-input').value});return}
 if(name==='delete'){closeMenu();$('delete-error').hidden=true;$('delete-submit').disabled=false;$('delete-confirm').hidden=false;$('delete-confirm').querySelector('[data-action="delete-cancel"]').focus();return}
 if(name==='delete-cancel'){$('delete-confirm').hidden=true;window.thoughtEditor.focus();return}
 if(name==='delete-submit'){$('delete-submit').disabled=true;send('delete');return}
 if(name==='reload'){reloading=true;window.thoughtEditor.paused(true)}
 closeMenu();send(name)
}
document.querySelectorAll('[data-action]').forEach(el=>el.onclick=()=>action(el.dataset.action));
$('search').oninput=()=>{selected=0;choices()};
$('project-tag').onchange=()=>send('set-project',{projectId:$('project-tag').value});
document.addEventListener('compositionstart',()=>{composing=true});document.addEventListener('compositionend',()=>{composing=false;commitPending=true;if(mode==='editor')edit();setTimeout(()=>commitPending=false,0)});
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229||composing||commitPending)return;
 if(e.key==='Escape'){
  // Leave Windows Alt+Esc and CodeMirror-owned Escape handling untouched.
  if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey)return;
  e.preventDefault();
  if(!$('delete-confirm').hidden)action('delete-cancel');
  else if(!$('menu').hidden){closeMenu();$('more').focus()}
  else if(!$('rename').hidden)action('rename-cancel');
  else if(mode==='create')action('cancel-create');
  else if(mode==='launcher'||mode==='editor')send('close');
  return;
 }
 if(mode==='editor'){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();edit();send('retry')}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='w'){e.preventDefault();send('close')}if(e.key==='Enter'&&!$('rename').hidden){e.preventDefault();if(!e.repeat)action('rename-submit')}if(!$('menu').hidden&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();const items=Array.from($('menu').querySelectorAll('button'));const i=items.indexOf(document.activeElement);items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus()}return}
 if(mode==='launcher'&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();select(selected+(e.key==='ArrowDown'?1:-1));return}
 if(e.key==='Enter'){e.preventDefault();if(e.repeat)return;if(mode==='create')action('create');else rows[selected]?.click()}
});
document.addEventListener('pointerdown',e=>{if(!$('menu').hidden&&!$('menu').contains(e.target)&&!$('more').contains(e.target))closeMenu()});
window.snapshotThought=()=>({content:content(),replacement});
window.renderThought=p=>{
 if(p.kind==='theme'){window.thoughtUI.theme(p.theme);if(p.pinGlyph)document.querySelectorAll('[data-icon="pin"]').forEach(el=>{el.innerHTML=p.pinGlyph;el.querySelector('svg')?.setAttribute('data-calendar-pin','true')});return}
 if(p.kind==='preview'){if(window.thoughtEditor.accept(p)){$('preview-error').hidden=true;$('preview-error').title='';}return}
 if(p.kind==='preview-error'){if(window.thoughtEditor.previewMatches(p)){$('preview-error').hidden=false;$('preview-error').title=String(p.message||'公式预览失败；Markdown 原文未改变');}return}
 if(p.kind==='launcher'){records=p.records||[];today=p.today||'';projectChoices($('create-project'),p.projects,undefined,'不关联项目');busy=false;$('create-button').disabled=false;const error=p.error||'';$('create-error').textContent=error;$('create-error').hidden=!error;$('launcher-error').textContent=error;$('launcher-error').hidden=!error;show(p.create?'create':mode==='create'?'create':'launcher');choices();return}
 const pathChanged=state&&state.record.path!==p.record.path;state=p;if(!initialized){window.thoughtEditor.initialize(p.content);replacement=p.replacement;savedText=p.status==='saved'?p.content:'';initialized=true}else if(p.replacement!==replacement){if((reloading||content()===savedText)&&!window.thoughtEditor.composing){window.thoughtEditor.replace(p.content);savedText=p.content;replacement=p.replacement}else{send('edit',{content:content(),replacement});replacement=p.replacement}}
 if(pathChanged)window.thoughtEditor.schedule();reloading=false;window.thoughtEditor.paused(p.paused===true);show('editor');$('heading').textContent=p.record.title;document.title=p.record.title+' · 思论 · Smart WorkSpace';const date=p.record.path.match(/\\d{4}-\\d{2}-\\d{2}/)?.[0]||'';$('context').textContent=date+' · 思论';projectChoices($('project-tag'),p.projects,p.projectId||'','未关联项目');
 $('pin').setAttribute('aria-pressed',String(p.record.alwaysOnTop));$('pin').setAttribute('aria-label',p.record.alwaysOnTop?'取消置顶':'置顶');$('menu-pin').textContent=p.record.alwaysOnTop?'取消置顶':'置顶';$('resident').setAttribute('aria-pressed',String(p.record.resident));$('resident').textContent=p.record.resident?'已驻留':'驻留';$('menu-resident').textContent=p.record.resident?'取消驻留':'设为驻留思论';
 const saved=p.status==='saved'&&content()===p.content;if(saved)savedText=p.content;$('save-state').textContent=saved?'已保存':p.status==='saving'?'保存中…':'未保存';$('save-state').className=saved?'':'unsaved';
 const error=p.windowError||p.error||'';$('error-banner').hidden=!error;$('error-message').textContent=error;const conflict=p.status==='conflict';$('reload').hidden=!conflict;$('retain').hidden=!conflict;$('retry').hidden=conflict||p.status==='missing';if(error){$('delete-submit').disabled=false;$('delete-error').textContent=error;$('delete-error').hidden=$('delete-confirm').hidden;}if(p.renamed)$('rename').hidden=true;wordCount();
};
bridge?.onState(window.renderThought);send('ready');
</script></body></html>`;
