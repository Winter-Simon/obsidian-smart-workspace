import { Setting, setIcon } from 'obsidian';
import { projectPriorityLabel } from '../render/project-priority-picker';
import { projectToneLabel } from '../render/project-tone';
import type { ProjectPriority, ProjectTone } from './model';
import { statisticsFields, STATISTICS_DEFAULTS } from './statistics-appearance';
import { t, type MessageKey } from '../i18n/messages';
import { UI_LANGUAGES } from '../i18n/language';
import { providerLabels } from '../render/reminder-settings-draft';
import { orderedWorkspacePages } from '../render/primary-ribbon-navigation';
import { directory, preferences, pages, searchPreferences, modifiedPreferences, prerequisite,
  type Preference, type PreferenceValues, type PreferencePage } from './preference-directory';

const choiceNames: Record<string, Record<string, MessageKey>> = {
  'mail.smtp.provider':providerLabels,
  projectOverviewLayout:{focus:'projects.focusLayout',cards:'projects.cardLayout',list:'projects.listLayout'},
  workspaceRibbonMode:{single:'prefs.homeIcon', all:'settings.ribbonAll', custom:'settings.ribbonCustom', hidden:'settings.ribbonHidden'},
  startupOpenMode:{keep:'settings.keepTabs','replace-current':'settings.replaceCurrent','replace-all':'settings.replaceAll'},
  interfaceDensity:{compact:'settings.compactDensity',comfortable:'settings.comfortableDensity'},
  quantityTodoIcon:{growth:'settings.growthIcon',ruler:'settings.rulerIcon',gauge:'settings.gaugeIcon'},
  brandingMode:{default:'settings.defaultIllustration',custom:'settings.vaultImage',hidden:'settings.hide'},
  quickCaptureIdentityMode:{default:'prefs.default', custom:'prefs.custom',hidden:'settings.hide'},
  flashnoteTimeStyle:{bold:'settings.boldTime',plain:'settings.plainTime',none:'settings.noTime'},
  focusIconMode:{project:'settings.preferProjectIcon',default:'settings.alwaysDefaultIcon'},
  'focusJournalRule.when':{ask:'diary.ask',auto:'diary.automatic',never:'diary.never'},
  'focusJournalRule.interruptions':{omit:'prefs.noInterruptions',total:'diary.total',each:'diary.each'},
  'focusJournalRule.format':{simple:'diary.simple',segmented:'diary.segmented',detailed:'settings.journalDetailed'},
  diaryLocation:{obsidian:'settings.useObsidianJournal',root:'settings.useVaultRoot'},
};
choiceNames.manualOpenMode = choiceNames.startupOpenMode;
export function choiceLabels(id: string): Record<string,string> {
  return Object.fromEntries(Object.entries(choiceNames[id]).map(([key,label])=>[key,t(label)]));
}
const countLabel = (count:number) => t('prefs.count',{ count });
const yes = (v:unknown) => t(v ? 'prefs.on' : 'prefs.off');
export function orbValueText(key: string, value: number): string {
  if (key === 'angularGapDegrees') return value+'°';
  if (key === 'unfilledTrackOpacity') return value+'%';
  if (key === 'clockWeight') return String(value);
  return value+' px';
}
export function displayValue(id: string, values: PreferenceValues): string {
  const value = values[id];
  if (id === 'projectPriority') return projectPriorityLabel(value as ProjectPriority);
  if (id === 'projectTone' && value) return projectToneLabel(value as ProjectTone);
  if (id === 'uiLanguage') return UI_LANGUAGES[value as keyof typeof UI_LANGUAGES];
  if (id === 'smartFocusBrowserKey') return t(value ? 'prefs.connected':'settings.notPaired');
  if (id === 'focusIconImage') return t(value ? 'prefs.custom':'prefs.default');
  if (id === 'mail.credential') return t('prefs.admin');
  if (id === 'mail.smtp.provider' && value === 'custom' && !values['mail.smtp.host']) return t('reminder.unset');
  if (id === 'mail.smtp.security' && typeof value === 'string') return value.toUpperCase();
  if (id === 'mail.contacts' || id === 'smartFocusCatalog' || id === 'templates') return countLabel(Number(value));
  if (id.startsWith('mail.') && typeof value === 'boolean' && id !== 'mail.enabled' && id !== 'mail.systemNotificationsEnabled')
    return t(value ? 'prefs.shown':'prefs.unused');
  if (typeof value === 'boolean') return yes(value);
  if (Array.isArray(value)) {
    if (id === 'globalFocusShortcut' || id === 'globalFlashnoteShortcut') return [yes(value[0]),value[1]].filter(Boolean).join(' · ');
    if (id.startsWith('plannerCapacityByWeekday.')) return value[0] ? String(value[1])+' min' : t('prefs.capacityOff');
    if (id === 'defaultRules') return t(value[0]==='allow'?'settings.permissive':'settings.strict')+' · '+countLabel(Number(value[1]));
    if (id === 'workspaceRibbonPages' || id === 'workspacePageOrder')
      return orderedWorkspacePages(value).filter(p=>value.includes(p.id)).map(p=>p.label).join(' · ');
    return t('prefs.countSources',{count:value.length});
  }
  if (id === 'smartFocusGraceMs') return t('prefs.wait',{value:Number(value)/1000});
  if (id === 'focusJournalRule.minSeconds') return t('prefs.wait',{value:Number(value)});
  if (id === 'plannerColumnWidth' && !value) return t('settings.autoFit');
  if (id === 'accentColor' || id === 'railFillColor') return String(value || t('settings.followTheme'));
  if (value === undefined) return t('prefs.admin');
  const label = choiceNames[id]?.[String(value)];
  if (label) return t(label);
  if (typeof value === 'number' && statisticsFields.some(field => field.key === id)) return value.toFixed(1)+' px';
  if (typeof value === 'number' && id.startsWith('focusOrbAppearance.'))
    return orbValueText(id.slice('focusOrbAppearance.'.length),value);
  if (typeof value === 'number' && /Size$|Width$|Height$/.test(id)) return value+' px';
  if (typeof value === 'number' && id === 'progressAnimationDuration') return value+' ms';
  return value === '' || value === null ? t('prefs.unused') : String(value).slice(0,100);
}

function summary(fold: MessageKey, v: PreferenceValues): string {
  const show = (id:string) => displayValue(id,v);
  switch(fold) {
    case 'prefs.chartAppearance': return statisticsFields.every(({key}) => v[key] === STATISTICS_DEFAULTS[key])
      ? t('prefs.default') : statisticsFields.map(({key}) => Number(v[key]).toFixed(1)).join(' / ')+' px';
    case 'prefs.pinned': return countLabel((v.workspaceRibbonPages as string[]).length);
    case 'prefs.timer': return show('focusIconMode');
    case 'prefs.orb': return show('focusOrbSize');
    case 'prefs.journal': return show('focusJournalRule.format')+' · '+show('focusJournalRule.interruptions');
    case 'prefs.appRules': return show('smartFocusGraceMs');
    case 'prefs.browser': return show('smartFocusBrowserKey');
    case 'prefs.titleHelp': return show('titlePrimary');
    case 'prefs.planner': return t('prefs.dayCount',{count:Object.keys(v).filter(k=>k.startsWith('plannerCapacityByWeekday.') && (v[k] as boolean[])[0]).length});
    case 'prefs.order': return countLabel((v.workspacePageOrder as string[]).length);
    case 'prefs.review': return show('calendarReviewDisplayLayers');
    case 'prefs.activity': return show('interactionTraceEnabled');
    case 'settings.captureAppearance': return show('flashnoteDisplayName');
    case 'settings.journalCapture': return show('flashnoteHeadings');
    case 'settings.fonts': return String(v.workspaceUiFontFamily || t('settings.followTheme')).split(',')[0].replaceAll('"','');
    case 'settings.fullBackup': return '';
    default: return '';
  }
}
const button = (host: HTMLElement, cls: string, action: () => void, text='') => {
  const el = host.createEl('button',{cls,text,attr:{type:'button'}});
  el.addEventListener('click',action);
  return el;
};
function icon(parent: HTMLElement, name: string, cls='') {
  const el = parent.createSpan({cls,attr:{'aria-hidden':'true'}});
  setIcon(el,name);
  return el;
}
function copy(host: HTMLElement, label: string, description: string) {
  const target = host.createSpan('sws-pref-copy');
  target.createSpan({cls:'sws-pref-label',text:label});
  target.createSpan({cls:'sws-pref-description',text:description});
}

interface Group {
  root: HTMLElement;
  heading: HTMLElement;
  reset: HTMLButtonElement;
  resetFold?: MessageKey;
}
interface Fold {
  trigger: HTMLButtonElement;
  summary: HTMLElement;
  body: HTMLElement;
  onOpen?: () => void;
}
let panelId = 0;

export class PreferencePanel {
  readonly root: HTMLElement;
  private readonly groups = new Map<MessageKey,Group>();
  private readonly folds = new Map<MessageKey,Fold>();
  private controlled?: Array<{node:HTMLElement; item:Preference}>;
  private readonly hooks: Array<()=>void> = [];
  private readonly cleanup: Array<()=>void> = [];
  constructor(readonly page: PreferencePage, private readonly shell: PreferenceSurface) {
    this.root = shell.content.createDiv({cls:'sws-active-settings-pane',attr:{role:'region','aria-label':t(pages[page][0]),'data-category':page}});
  }
  group(key: MessageKey): HTMLElement {
    let group = this.groups.get(key);
    if (!group) {
      const root = this.root.createEl('section',{cls:'sws-pref-group'});
      const heading = root.createDiv('sws-pref-group-head');
      heading.createEl('h3',{text:t(key)});
      const reset = button(heading,'sws-pref-reset',()=>this.shell.confirm(reset.parentElement ?? heading,
        item=>item.page===this.page && item.group===key && (!group?.resetFold || group.resetFold===item.fold)));
      reset.setAttribute('aria-label',t('prefs.resetGroupNamed',{group:t(key)}));
      icon(reset,'rotate-ccw');
      reset.createSpan({text:t('prefs.reset')});
      reset.hidden = true;
      group = {root,heading,reset};
      this.groups.set(key,group);
    }
    return group.root;
  }
  fold(key: MessageKey, group: MessageKey): HTMLElement {
    const existing = this.folds.get(key);
    if (existing) return existing.body;
    const parent = this.group(group);
    const trigger = button(parent,'sws-pref-tail',()=>this.expand(key,trigger.getAttribute('aria-expanded')!=='true'));
    trigger.createSpan({cls:'sws-pref-label',text:t(key)});
    const pair = trigger.createSpan('sws-pref-pair');
    const summary = pair.createSpan();
    icon(pair,'chevron-right');
    const id = 'sws-preferences-'+ ++panelId;
    const body = parent.createDiv({cls:'sws-pref-extra',attr:{id,role:'group','aria-label':t(key)}});
    body.hidden = true;
    trigger.dataset.fold = key;
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-controls',id);
    this.folds.set(key,{trigger,summary,body});
    return body;
  }
  slot(id: string): HTMLElement {
    const item = preferences.get(id);
    if (!item || item.page !== this.page) throw Error('Unknown workspace preference '+id);
    return item.fold ? this.fold(item.fold,item.group) : this.group(item.group);
  }
  row(id: string, label?: string, parent = this.slot(id)) {
    const setting = new Setting(parent).setName(label ?? t(preferences.get(id)!.name));
    setting.settingEl.dataset.pref = id;
    return setting;
  }
  jump(id:string) { this.shell.jump(id); }
  reset(anchor: HTMLElement, prefix: string) {
    this.shell.confirm(anchor, item => item.page===this.page && (item.id===prefix || item.id.startsWith(prefix+'.')));
  }
  foldReset(key: MessageKey, group: MessageKey, footer: HTMLElement) {
    const section = this.groups.get(group)!;
    section.resetFold = key;
    section.reset.setAttribute('aria-label',t('prefs.resetGroupNamed',{group:t(key)}));
    section.reset.hidden = false;
    footer.append(section.reset);
  }
  refreshState() { this.shell.refresh(); }
  notify(label:string) { this.shell.notify(label); }
  onRefresh(callback:()=>void) { this.hooks.push(callback); }
  onDispose(callback:()=>void) { this.cleanup.push(callback); }
  onExpand(key:MessageKey,callback:()=>void) { this.folds.get(key)!.onOpen=callback; }
  previewSummary(key: MessageKey, values: PreferenceValues) {
    const fold = this.folds.get(key);
    if (fold) fold.summary.setText(summary(key,values));
  }
  expanded(key:MessageKey) { return this.folds.get(key)?.trigger.getAttribute('aria-expanded')==='true'; }
  expand(key: MessageKey, open = true) {
    const f=this.folds.get(key);
    if(!f || open===this.expanded(key)) return;
    f.body.hidden = !open;
    f.trigger.setAttribute('aria-expanded', String(open));
    if (open) f.onOpen?.();
  }
  openFolds() {
    return [...this.folds.keys()].filter(key=>this.expanded(key));
  }
  focus(id:string, values: PreferenceValues) {
    const entry = preferences.get(id);
    if (!entry) return;
    const needs = prerequisite(entry, values);
    if (needs) {
      if (preferences.get(needs)?.page !== this.page) this.shell.jump(needs);
      else this.focus(needs,values);
      // Changing pages clears notices. Show the prerequisite after navigation,
      // including when a secondary option points back to the home panel.
      this.shell.notify(needs === 'mail.smtp.provider' ? t('prefs.verify') : t('prefs.before',{label:t(preferences.get(needs)!.name)}),3400);
      return;
    }
    if (entry.fold) this.expand(entry.fold);
    const node = this.root.querySelector<HTMLElement>('[data-pref="'+id+'"]');
    if (!node) return;
    for (let detail=node.closest('details');detail;detail=detail.parentElement?.closest('details') ?? null) detail.open=true;
    if (node.matches('details')) node.setAttribute('open','');
    const active = Array.from(node.querySelectorAll<HTMLElement>('input:not([type=hidden]),select,textarea,button,summary,[tabindex="0"]'))
      .find(e=>!e.matches(':disabled,input[type=radio]:not(:checked)') && !e.closest('[hidden]') && e.getClientRects().length);
    if (!active) node.tabIndex = -1;
    (active ?? node).focus({preventScroll:true});
    node.scrollIntoView({block:node.clientHeight > this.shell.win.innerHeight/2 ? 'start' : 'nearest'});
    if(!node.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches)
      node.animate([{backgroundColor:'var(--sws-pref-soft)',offset:0},{backgroundColor:'var(--sws-pref-soft)',offset:.35},{backgroundColor:'transparent'}],{duration:1800,easing:'ease-out'});
    else {
      node.classList.add('sws-pref-mark');
      this.shell.win.setTimeout(()=>node.classList.remove('sws-pref-mark'),1600);
    }
  }
  refresh(values: PreferenceValues, changed: readonly Preference[]) {
    for(const [key,group] of this.groups) {
      if(group.resetFold) {
        group.reset.disabled=!changed.some(r=>r.page===this.page && r.fold===group.resetFold);
        continue;
      }
      const hide=!changed.some(r=>r.page===this.page && r.group===key && r.owner!=='protected');
      if(group.reset.hidden!==hide) group.reset.hidden=hide;
    }
    for(const [key,f] of this.folds) {
      const available=directory.some(r=>r.page===this.page && r.fold===key && !prerequisite(r,values));
      if(!available) this.expand(key,false);
      if (f.trigger.hidden===available) f.trigger.hidden=!available;
      const text=summary(key,values) || (key==='settings.fullBackup'?'':t(changed.some(r=>r.fold===key)?'prefs.custom':'prefs.default'));
      if (f.summary.textContent!==text) f.summary.textContent=text;
    }
    // Resolve only conditional native rows once. Resource editors and the
    // SMTP form update their own children independently.
    if(!this.controlled || this.controlled.some(({node})=>!node.isConnected)) {
      this.controlled = [];
      for(const node of Array.from(this.root.querySelectorAll<HTMLElement>('.setting-item[data-pref]'))) {
        const item=preferences.get(node.dataset.pref!);
        if(item) this.controlled.push({node,item});
      }
    }
    for(const {node,item} of this.controlled) {
      const hide=!!prerequisite(item,values);
      if(node.hidden!==hide) node.hidden=hide;
    }
    for(const callback of this.hooks) callback();
    for(const group of this.groups.values()) {
      const visible = Array.from(group.root.children).some(node=>node!==group.heading && !node.hasAttribute('hidden') && !node.classList.contains('sws-pref-confirm'));
      if(group.root.hidden===visible) group.root.hidden=!visible;
    }
  }
  dispose() {
    for(const cancel of this.cleanup) cancel();
    this.root.remove();
  }
}


type Mode = 'normal' | 'search' | 'diff';
interface SurfaceHost {
  values(): PreferenceValues;
  defaults: PreferenceValues;
  build(panel: PreferencePanel): void;
  reset(items: Preference[]): Promise<boolean>;
}

/** A single native tab. Keep the toolbar and visited pages mounted so edits,
 * scroll and keyboard focus survive a search or an asynchronous save. */
export class PreferenceSurface {
  readonly win: Window;
  readonly content: HTMLElement;
  private readonly title: HTMLElement;
  private readonly find: HTMLInputElement;
  private readonly diff: HTMLButtonElement;
  private readonly count: HTMLElement;
  private readonly feedback: HTMLElement;
  private readonly results: HTMLElement;
  private readonly scroll: HTMLElement;
  private readonly panels = new Map<PreferencePage,PreferencePanel>();
  private readonly positions = new Map<string,number>();
  private readonly restoredFolds=new Map<PreferencePage,MessageKey[]>();
  private view: PreferencePage = 'home';
  private mode: Mode = 'normal';
  private fromResults?: {page:PreferencePage; mode:Mode; query:string; id:string};
  private prompt?: HTMLElement;
  private noticeTimer?: number;
  private animation?: Animation;
  private resetBusy = false;
  private disposed = false;
  constructor(private readonly root: HTMLElement, private readonly host: SurfaceHost, initial: PreferencePage='home', id?:string) {
    this.win = root.ownerDocument.defaultView!;
    this.scroll = root.closest<HTMLElement>('.vertical-tab-content') ?? root.parentElement!;
    const surface = root.createDiv('sws-pref-surface');
    const header = surface.createEl('header',{cls:'sws-pref-head'});
    this.title = header.createDiv('sws-pref-title');
    const actions = header.createDiv('sws-pref-actions');
    const search = actions.createEl('label',{cls:'sws-pref-search'});
    icon(search,'search');
    this.find=search.createEl('input',{type:'search',cls:'sws-active-settings-search',placeholder:t('settings.search'),
      attr:{'aria-label':t('settings.search'),autocomplete:'off',spellcheck:'false','aria-keyshortcuts':'/'}});
    search.createEl('kbd',{text:'/',attr:{'aria-hidden':'true'}});
    this.diff=button(actions,'sws-pref-modified',()=>{
      this.find.value='';
      this.fromResults=undefined;
      this.switchTo(this.view,this.mode==='diff'?'normal':'diff');
    });
    icon(this.diff,'sliders-horizontal');
    this.diff.createSpan({text:t('prefs.changed')});
    this.count=this.diff.createSpan('sws-pref-count');
    this.content=surface.createDiv('sws-pref-content');
    this.results=this.content.createDiv('sws-pref-results');
    this.results.hidden=true;
    this.feedback=surface.createDiv({cls:'sws-active-settings-status',attr:{role:'status','aria-live':'polite'}});
    this.feedback.hidden=true;
    this.find.addEventListener('input',()=>{
      this.fromResults=undefined;
      this.switchTo(this.view,this.find.value.trim()?'search':'normal',false);
    });
    root.ownerDocument.addEventListener('keydown',this.key,true);
    root.parentElement?.addEventListener('focus',this.nativeResult);
    this.switchTo(initial,'normal',false,id);
  }

  // A native search hit focuses our one registered setting row. Read only its
  // own settings dialog, without intercepting typing or navigating other tabs.
  private readonly nativeResult = (event:FocusEvent) => {
    // Native row focus is also used by Escape. A remembered query alone
    // does not imply another search request.
    const previous=event.relatedTarget;
    if (previous && 'nodeType' in previous && this.root.contains(previous as Node)) return;
    const input=this.root.closest('.mod-settings')?.querySelector<HTMLInputElement>('.setting-search-container input[type=search]');
    const query=input?.value.trim();
    if (!query) return;
    const matches=searchPreferences(query);
    if (!matches.length) return;
    if (matches.length===1) this.jump(matches[0].id);
    else {
      this.find.value=query;
      this.switchTo(this.view,'search',false);
      this.find.focus({preventScroll:true});
    }
  };
  private readonly key=(ev:KeyboardEvent)=>{
    if(ev.isComposing||ev.altKey||ev.ctrlKey||ev.metaKey) return;
    const target=ev.target as HTMLElement;
    // Obsidian's switch handles Escape on the target. Intercept only keys owned
    // by this visible editor, even when the native window initially focuses body.
    const doc=this.root.ownerDocument;
    const inside=this.root.contains(target);
    // Desktop settings can intercept Escape on the window and focus the
    // surrounding row. Dismiss the picker in that case without changing its value.
    const picker=inside && target.matches('option') && target.closest('select');
    if (picker) {
      if (ev.key==='Escape') {
        ev.stopPropagation();
        if (ev.defaultPrevented) {
          picker.classList.add('is-dismissing');
          picker.focus({preventScroll:true});
          this.win.requestAnimationFrame(()=>picker.classList.remove('is-dismissing'));
        }
      }
      return;
    }
    // In the native settings window Escape may already have moved the focus
    // from a control to its parent row. Still finish the inner navigation.
    if (ev.defaultPrevented && (ev.key!=='Escape' || !inside || doc.querySelector('dialog[open],.menu,.suggestion-container'))) return;
    if (!inside) {
      if (target!==doc.body && target!==this.root.parentElement) return;
      if (!this.root.isConnected || !this.root.getClientRects().length || doc.querySelector('dialog[open],.menu')) return;
    }
    if(target.closest('dialog,[contenteditable=true],.sws-shortcut-recording')) return;
    if(ev.key==='/'&&!target.closest('input,select,textarea')) {
      ev.preventDefault();ev.stopPropagation();this.find.focus();this.find.select();
    } else if(ev.key==='Escape' && (this.prompt||this.mode!=='normal'||this.view!=='home'||this.fromResults)) {
      ev.preventDefault();ev.stopPropagation();
      if(this.prompt) this.cancelReset(true);
      else this.back();
    } else if(ev.key==='Enter'&&target===this.find&&this.mode==='search') {
      ev.preventDefault();ev.stopPropagation();
      this.results.querySelector<HTMLButtonElement>('.sws-pref-result')?.click();
    }
  };
  private navigation(parent:HTMLElement, title:MessageKey, links:PreferencePage[]) {
    const group=parent.createEl('section',{cls:'sws-pref-group'});
    group.createDiv('sws-pref-group-head').createEl('h3',{text:t(title)});
    const grid=group.createDiv('sws-pref-grid');
    for(const page of links) {
      const [label,glyph,desc]=pages[page];
      const b=button(grid,'sws-pref-nav',()=>this.open(page));
      b.dataset.prefPage=page;
      icon(b,glyph,'sws-pref-tag');copy(b,t(label),t(desc));icon(b,'chevron-right','sws-pref-arrow');
    }
  }
  private mount(view:PreferencePage) {
    const panel = new PreferencePanel(view,this);
    this.panels.set(view,panel);
    this.host.build(panel);
    if(view==='home') {
      this.navigation(panel.root,'prefs.features',['tasks','calendar','projects','habits','focus','flashnote']);
      this.navigation(panel.root,'prefs.other',['appearance','data']);
    }
    for (const row of Array.from(panel.root.querySelectorAll<HTMLElement>('.setting-item[data-pref]'))) {
      const name = row.querySelector('.setting-item-name')?.textContent;
      for (const control of Array.from(row.querySelectorAll<HTMLSelectElement>(':scope > .setting-item-control > select.dropdown:not(.is-measuring)'))) {
        const holder=control.parentElement!.createSpan('sws-pref-select');
        control.before(holder);
        holder.append(control);
        icon(holder,'chevron-down');
      }
      if (name) for(const input of Array.from(row.querySelectorAll<HTMLElement>('input:not([aria-label]),select:not([aria-label]),.checkbox-container:not([aria-label])'))) {
        if (input.closest('.sws-sf-catalog') || input.getAttribute('aria-hidden')==='true') continue;
        if (!input.closest('label') || input.closest('.checkbox-container')) input.setAttribute('aria-label',name);
      }
    }
    // Desktop's ToggleComponent focuses the label and keeps its value in
    // is-enabled. The hidden checkbox does not track setValue() or Space.
    const switches=panel.root.querySelectorAll<HTMLElement>('.checkbox-container');
    if(switches.length) {
      const sync=(node:Element)=>{
        node.setAttribute('aria-checked',String(node.classList.contains('is-enabled')));
        node.setAttribute('aria-disabled',String(node.classList.contains('is-disabled')));
      };
      const observer=new MutationObserver(changes=>{
        for(const change of changes)sync(change.target as Element);
      });
      for (const control of Array.from(switches)) {
        control.setAttribute('role','switch');
        control.querySelector('input[tabindex="-1"]')?.setAttribute('aria-hidden','true');
        sync(control);
        observer.observe(control,{attributes:true,attributeFilter:['class']});
      }
      panel.onDispose(()=>observer.disconnect());
    }
    for(const key of this.restoredFolds.get(view)??[]) panel.expand(key);
    this.restoredFolds.delete(view);
    return panel;
  }
  open(page:PreferencePage, id?:string) {
    if(this.mode!=='normal') this.fromResults={page:this.view,mode:this.mode,query:this.find.value,id:id??''};
    this.find.value='';
    this.switchTo(page,'normal',true,id);
  }
  jump(id:string) {
    const pref=preferences.get(id);
    if(pref) this.open(pref.page,id);
  }
  private back() {
    const previous=this.view;
    const prior=this.fromResults;
    this.fromResults=undefined;
    this.find.value='';
    if(this.mode!=='normal') {
      this.switchTo(this.view,'normal',true,undefined,true);
    } else if(prior) {
      this.find.value=prior.query;
      this.switchTo(prior.page,prior.mode,true,undefined,true);
      const target=prior.mode==='search'?this.find:this.results.querySelector<HTMLElement>('[data-jump="'+prior.id+'"]');
      target?.focus({preventScroll:true});
      return;
    } else this.switchTo('home','normal',true,undefined,true);
    const nav=this.view==='home' && this.mode==='normal' && this.content.querySelector<HTMLElement>('[data-pref-page="'+previous+'"]');
    (nav || this.title.querySelector('button') || this.find).focus({preventScroll:true});
  }
  private switchTo(page:PreferencePage, mode:Mode, animate=true, id?:string, back=false) {
    this.cancelReset();
    this.feedback.hidden=true;
    this.positions.set(this.view+'/'+this.mode,this.scroll.scrollTop);
    const replaceTitle=this.view!==page || this.mode!==mode || !this.title.childElementCount;
    this.view=page;this.mode=mode;
    if(replaceTitle) {
      this.title.empty();
      if(page!=='home'||mode!=='normal'||this.fromResults) {
        const back=button(this.title,'sws-pref-back',()=>this.back());
        back.setAttribute('aria-label',t('prefs.back'));icon(back,'chevron-left');
      } else icon(this.title,'sun','sws-pref-sun');
      this.title.createEl('h2',{text:t(pages[mode==='normal'?page:'home'][0])});
    }
    this.diff.setAttribute('aria-pressed',String(mode==='diff'));
    this.results.hidden=mode==='normal';
    for (const section of this.panels.values()) section.root.hidden=section.page!==page||mode!=='normal';
    if (mode==='normal'&&!this.panels.has(page)) this.mount(page);
    this.refresh(true);
    this.scroll.scrollTop=back?(this.positions.get(page+'/'+mode)??0):0;
    this.animation?.cancel();
    if(animate&&!this.win.matchMedia('(prefers-reduced-motion: reduce)').matches)
      this.animation=this.content.animate([{opacity:.4,transform:'translateX('+(back?-6:6)+'px)'},{opacity:1,transform:'none'}],
        {duration:155,easing:'cubic-bezier(.2,.7,.25,1)'});
    if(id) this.panels.get(page)?.focus(id,this.host.values());
    else if(animate && mode==='normal' && !back) this.title.querySelector('button')?.focus({preventScroll:true});
  }
  private renderResults(values: PreferenceValues, changed:Preference[]) {
    const diff=this.mode==='diff';
    const matches=diff?changed:searchPreferences(this.find.value);
    this.results.empty();
    if (!matches.length) {
      const empty=this.results.createDiv('sws-pref-empty');
      icon(empty,diff?'check':'search');
      empty.createSpan({text:t(diff?'prefs.none':'settings.noMatches')});
      button(empty,'sws-pref-action',()=>this.back(),t('prefs.backSettings'));
      return;
    }
    const group=this.results.createEl('section',{cls:'sws-pref-group'});
    const head=group.createDiv('sws-pref-group-head');
    head.createEl('h3',{text:t(diff?'prefs.changed':'prefs.searchResults')+' · '+matches.length});
    if(diff&&matches.some(m=>m.owner!=='protected')) {
      const reset=button(head,'sws-pref-reset',()=>this.confirm(head,()=>true));
      icon(reset,'rotate-ccw');reset.createSpan({text:t('prefs.reset')});
    }
    for(const item of matches) {
      const row=group.createDiv('sws-pref-match');
      const entry=button(row,'sws-pref-result',()=>this.open(item.page,item.id));
      entry.dataset.jump=item.id;
      const [page,glyph]=pages[item.page];
      icon(entry,glyph,'sws-pref-tag');
      const path=[t(page),item.fold?t(item.fold):t(item.group)];
      const label = t(item.name);
      const value=displayValue(item.id,values);
      if(diff && item.owner==='protected') path.push(t('prefs.protected'));
      copy(entry,label,path.join(' › '));
      entry.createSpan({cls:'sws-pref-value',text:value,attr:{title:value}});
      icon(entry,'chevron-right','sws-pref-arrow');
      if(diff && item.owner!=='protected') {
        const reset=button(row,'sws-pref-reset',()=>this.confirm(row,target=>target.id===item.id));
        reset.setAttribute('aria-label',t('prefs.resetGroupNamed',{group:label}));
        icon(reset,'rotate-ccw');
      }
    }
  }
  refresh(results=false) {
    if(this.disposed) return;
    const values=this.host.values(),changes=modifiedPreferences(values,this.host.defaults);
    const total=changes.length?String(changes.length):'';
    if(this.count.textContent!==total) this.count.textContent=total;
    if(this.count.hidden===!!total) this.count.hidden=!total;
    this.diff.setAttribute('aria-label',t('prefs.changed')+(total?' · '+total:''));
    if(this.mode==='normal') this.panels.get(this.view)?.refresh(values,changes);
    else if(results) this.renderResults(values,changes);
  }
  notify(text:string, duration=1350) {
    if(this.disposed) return;
    if(this.noticeTimer!==undefined) this.win.clearTimeout(this.noticeTimer);
    this.feedback.classList.toggle('is-saved',text===t('settings.saved'));
    this.feedback.textContent=text;
    this.feedback.hidden=!text;
    if(text&&duration) this.noticeTimer=this.win.setTimeout(()=>{this.feedback.hidden=true;},duration);
  }
  private cancelReset(focus=false) {
    if (!this.prompt) return;
    if(focus) this.prompt.previousElementSibling?.querySelector('button')?.focus({preventScroll:true});
    this.prompt.remove();this.prompt=undefined;
  }
  confirm(heading: HTMLElement,choose:(item:Preference)=>boolean) {
    if(this.resetBusy) return;
    this.cancelReset();
    const candidates=modifiedPreferences(this.host.values(),this.host.defaults).filter(choose);
    const eligible=candidates.filter(item=>item.owner!=='protected');
    if(!eligible.length) { this.notify(t('prefs.protect')); return; }
    const origin=heading.ownerDocument.activeElement as HTMLElement | null;
    const fold=heading.closest<HTMLElement>('.sws-pref-extra')?.previousElementSibling?.getAttribute('data-fold');
    const restoreOn=this.view;
    const restoreMode=this.mode;
    const prompt=heading.createDiv({cls:'sws-pref-confirm',attr:{role:'group'}});
    this.prompt=prompt;
    heading.after(prompt);
    prompt.createSpan({text:eligible.length===1 ? t('prefs.resetOne',{label:t(eligible[0].name)}) :
      t(this.mode==='diff'?'prefs.resetAll':'prefs.resetGroup')});
    if((this.mode==='diff'&&eligible.length>1)||candidates.length!==eligible.length) prompt.createSpan({cls:'sws-pref-description',text:t('prefs.protect')});
    const cancel=button(prompt,'sws-pref-reset',()=>this.cancelReset(true),t('create.cancel'));
    const apply=button(prompt,'sws-pref-action',()=>{
      if(this.resetBusy) return;
      this.resetBusy=true;
      cancel.disabled=apply.disabled=true;
      void this.host.reset(eligible).then(saved=>{
        if(this.disposed) return;
        this.cancelReset();
        const top=this.scroll.scrollTop;
        for(const page of new Set(eligible.map(item=>item.page))) {
          // The reminder editor owns a separate unsaved SMTP draft. A reset
          // of delivery preferences is reflected through its own subscription.
          if(page==='tasks') continue;
          const panel=this.panels.get(page);
          if(!panel)continue;
          this.restoredFolds.set(page,panel.openFolds());
          panel.dispose();
          this.panels.delete(page);
        }
        if(this.mode==='normal'&&!this.panels.has(this.view)) this.mount(this.view);
        this.refresh(true);
        this.scroll.scrollTop=top;
        this.notify(t(saved?'prefs.resetDone':'prefs.resetError'),saved?1350:4000);
        if (this.view!==restoreOn || this.mode!==restoreMode) return;
        const activePanel=this.panels.get(this.view)?.root;
        const trigger=fold && activePanel?.querySelector<HTMLElement>('[data-fold="'+fold+'"]');
        const nearby=activePanel?.querySelector<HTMLElement>('[data-pref="'+eligible[0].id+'"]')?.closest('section')?.querySelector('h3');
        const target=origin?.isConnected && origin.getClientRects().length ? origin :
          (this.mode==='normal' && (trigger||nearby)) || this.results.querySelector<HTMLElement>('.sws-pref-result') || this.diff;
        if(target.matches('h3')) target.tabIndex=-1;
        target.focus({preventScroll:true});
      }).catch(()=>{this.cancelReset();this.notify(t('prefs.resetError'),4000);}).finally(()=>{this.resetBusy=false;});
    },t('prefs.reset'));
    cancel.focus({preventScroll:true});
  }
  dispose() {
    if(this.disposed)return;
    this.disposed=true;
    this.root.ownerDocument.removeEventListener('keydown',this.key,true);
    this.root.parentElement?.removeEventListener('focus',this.nativeResult);
    if(this.noticeTimer!==undefined)this.win.clearTimeout(this.noticeTimer);
    this.animation?.cancel();
    for(const panel of this.panels.values()) panel.dispose();
    this.panels.clear();
  }
}
