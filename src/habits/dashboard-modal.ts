import { Modal, Menu, getIconIds, setIcon, type App } from 'obsidian';
import { createButton, createIconButton, createSegmentedControl, createModalHeader, createModalSection } from '../ui/primitives';
import { filterProjectIconIds } from '../actions/modals';
import { applyRootAppearance } from '../render/workspace-shell';
import { applyWorkspaceTypography } from '../settings/workspace-typography';
import type { SmartHomepageSettings } from '../settings/model';
import { RecurrenceEditor } from '../actions/recurrence-editor';
import { addDateOnlyDays, dateOnlyOrdinal, todayDateOnly, endOfDateOnlyWeek } from '../utils/date';
import { habitStatistics, normalizeHabitRule, projectHabitCell, canEditHabitCell, type HabitCell, type HabitDefinition, type HabitGoal, type HabitSnapshot } from './model';
import type { HabitDraft, HabitStore } from './store';
import { HABIT_DASHBOARD_CSS } from './dashboard-style';
import { habitLiquidPath } from './liquid-progress';

const icons = ['sprout', 'book-open', 'dumbbell', 'moon', 'droplet', 'languages', 'footprints', 'heart', 'pen-line', 'repeat'];
const dayLabel = (date: string) => date.slice(5).replace('-', '/');
const statuses: Record<HabitCell['status'], string> = {
  inactive:'未生效/停用', 'not-due':'非计划日', future:'未来日期', pending:'待完成', missed:'未完成', partial:'部分完成', completed:'已完成'
};
const SVG = 'http://www.w3.org/2000/svg';
let liquidClipSequence = 0;

class HabitEditModal extends Modal {
  constructor(app: App, private settings: SmartHomepageSettings, private dismiss: () => void) { super(app); }
  onOpen(): void {
    this.modalEl.addClass('sws-habits-modal','smart-workspace-modal');
    applyRootAppearance({settings:this.settings}, this.modalEl);
    applyWorkspaceTypography(this.modalEl, this.settings);
    this.modalEl.style.setProperty('--sws-modal-opacity', String(this.settings.modalOpacity ?? 100)+'%');
    if(this.settings.accentColor) this.modalEl.style.setProperty('--interactive-accent', this.settings.accentColor);
    this.contentEl.addClass('sws-hb-modal-content');
  }
  onClose(): void { this.contentEl.empty(); this.dismiss(); }
}

export class HabitDashboardPage {
  private snapshot: HabitSnapshot | null = null;
  private end = endOfDateOnlyWeek(todayDateOnly())!;
  private modal: HabitEditModal | null = null;
  private recurrence: RecurrenceEditor | null = null;
  private showInactive = false;
  private busy = false;
  private opened = false;
  private errorEl: HTMLElement | null = null;
  private dashboardEl: HTMLElement | null = null;
  private readonly headerToolbar: HTMLElement;
  private headerContext: HTMLElement | null = null;
  constructor(private readonly app: App, private readonly store: HabitStore, private readonly parent: HTMLElement, private readonly back: () => void, private readonly settings: () => SmartHomepageSettings) {
    this.opened = true;
    parent.createEl('style', { text: HABIT_DASHBOARD_CSS });
    this.dashboardEl = parent.createDiv('sws-hb-page');
    this.headerToolbar = parent.ownerDocument.createElement('div');
    this.headerToolbar.className = 'sws-hb-weekbar';
    this.headerToolbar.setAttribute('role','group');
    this.headerToolbar.setAttribute('aria-label','习惯周次与筛选');
    void this.load();
  }
  attachHeader(context: HTMLElement): void {
    if (!this.opened) return;
    if (this.headerContext !== context) this.detachHeader();
    this.headerContext = context;
    context.classList.add('is-habits-context');
    context.closest('.smart-homepage-header')?.classList.add('is-habits-header');
    if (this.headerToolbar.parentElement !== context) context.append(this.headerToolbar);
  }
  private detachHeader(): void {
    this.headerToolbar.remove();
    this.headerContext?.classList.remove('is-habits-context');
    this.headerContext?.closest('.smart-homepage-header')?.classList.remove('is-habits-header');
    this.headerContext=null;
  }
  dispose(): void { this.opened = false; this.detachHeader(); this.closeEditor(); this.parent.empty(); }
  refresh(): void { if (!this.busy && !this.modal && this.opened) void this.load(); }
  private closeEditor(): void { this.recurrence?.dispose(); this.recurrence = null; const modal=this.modal; this.modal=null; modal?.close(); }
  private editFrame(title: string): HTMLElement {
    const previouslyFocused = this.parent.ownerDocument.activeElement as HTMLElement | null;
    this.closeEditor();
    const modal = new HabitEditModal(this.app, this.settings(), () => {
      this.recurrence?.dispose(); this.recurrence=null;
      if(this.modal===modal)this.modal=null;
      if(this.opened&&!this.busy){this.render(); if(previouslyFocused?.isConnected)previouslyFocused.focus();}
    });
    this.modal=modal;
    modal.open();
    createModalHeader(modal.contentEl,{title,className:'sws-hb-editor-header'});
    this.errorEl=modal.contentEl.createDiv({cls:'sws-hb-error',attr:{role:'alert'}});
    return modal.contentEl;
  }
  private async load(): Promise<void> {
    try { this.snapshot = await this.store.read(); if (this.opened) this.render(); }
    catch (error) {
      if (!this.opened || !this.dashboardEl) return;
      const root=this.frame();
      this.errorEl?.setText('习惯档案读取失败：'+String(error));
      createButton(this.dashboardEl,{text:'重试',onClick:()=>this.load()});
    }
  }
  private frame(): HTMLElement {
    const root = this.dashboardEl!;
    root.empty();
    this.errorEl = root.createDiv({ cls:'sws-hb-error', attr:{role:'alert'} });
    return root;
  }
  private iconAction(parent: HTMLElement, icon: string, label: string, action: () => void, disabled = false, active = false): HTMLButtonElement {
    const button = createIconButton(parent, {icon, label, onClick:action, disabled, active});
    button.title = label;
    return button;
  }
  private dates(): string[] { return Array.from({length:7},(_,i)=>addDateOnlyDays(this.end,i-6)!); }
  private render(): void {
    if (!this.opened || !this.snapshot || !this.dashboardEl) return;
    if (this.modal) this.closeEditor();
    const today = todayDateOnly(), weekEnd=endOfDateOnlyWeek(today)!, root = this.frame();
    const days = this.dates();
    this.renderHeaderControls(days,weekEnd);
    const scroll = root.createDiv('sws-hb-scroll');
    const header = scroll.createDiv('sws-hb-grid');
    header.createDiv({cls:'sws-hb-name-heading',text:'习惯名称'});
    for (const date of days) {
      const day = header.createDiv('sws-hb-day'+(date===today?' is-today':''));
      day.createSpan({text:'周'+['日','一','二','三','四','五','六'][new Date(dateOnlyOrdinal(date)*86400000).getUTCDay()]});
      day.createEl('strong',{text:date.slice(-2).replace(/^0/,'')});
      day.title=date;
    }
    const habits = this.snapshot.definitions.filter(h=>this.showInactive || h.revisions.at(-1)?.lifecycle==='active');
    for(const habit of habits) {
      const row=scroll.createDiv('sws-hb-grid sws-hb-row');
      const labelCell=row.createDiv('sws-hb-label-cell');
      const name=createButton(labelCell,{text:'',label:habit.name+'，编辑习惯',className:'sws-hb-label',onClick:()=>{if(!this.busy)this.editor(habit);}});
      const icon=name.createSpan({cls:'sws-hb-habit-icon'}); setIcon(icon,habit.icon); name.createSpan({text:habit.name,cls:'sws-hb-habit-name'}); name.title=habit.name+' · 编辑';
      const rowMenu=(event:MouseEvent)=>{event.preventDefault();if(this.busy)return;const last=habit.revisions.at(-1)!;const menu=new Menu();menu.addItem(item=>item.setTitle('编辑习惯').setIcon('pencil').onClick(()=>this.editor(habit)));menu.addItem(item=>item.setTitle(last.lifecycle==='active'?'停用':'重新启用').setIcon(last.lifecycle==='active'?'pause':'play').onClick(()=>this.run(()=>this.store.setLifecycle(habit.habitId,last.lifecycle==='active'?'paused':'active'),()=>this.render())));if(last.lifecycle!=='archived')menu.addItem(item=>item.setTitle('归档').setIcon('archive').onClick(()=>this.run(()=>this.store.setLifecycle(habit.habitId,'archived'),()=>this.render())));menu.showAtMouseEvent(event);};
      name.addEventListener('contextmenu',rowMenu);
      const rowAction=createIconButton(labelCell,{icon:'ellipsis',label:habit.name+' 的操作',className:'sws-hb-row-menu',onClick:rowMenu}); rowAction.title=habit.name+' 的操作';
      for(const date of days) {
        const wrap=row.createDiv('sws-hb-cell-wrap');
        const button=createButton(wrap,{text:'',className:'sws-hb-cell',onClick:()=>this.onCell(habit.habitId,date,button)});
        this.paintCell(button,habit.habitId,date);
      }
    }
    if(!habits.length) root.createDiv({cls:'sws-hb-meta sws-hb-empty',text:this.showInactive?'暂无习惯记录':'还没有习惯'});
    const footer=root.createDiv('sws-hb-footer');
    const add=this.iconAction(footer,'plus','新建习惯',()=>this.editor(),this.busy); add.classList.add('sws-hb-add');
  }
  private renderHeaderControls(days:string[],weekEnd:string):void {
    const toolbar = this.headerToolbar;
    const focused = toolbar.contains(toolbar.ownerDocument.activeElement) ? (toolbar.ownerDocument.activeElement as HTMLElement).dataset.habitHeaderAction : undefined;
    toolbar.empty();
    const nav = toolbar.createDiv('sws-hb-nav');
    this.iconAction(nav,'chevron-left','上一周',()=>this.navigate(-7),this.busy).dataset.habitHeaderAction='previous';
    nav.createSpan({cls:'sws-hb-range',text:dayLabel(days[0])+' – '+dayLabel(days[6])});
    this.iconAction(nav,'chevron-right','下一周',()=>this.navigate(7),this.busy||this.end>=weekEnd).dataset.habitHeaderAction='next';
    this.iconAction(nav,'calendar-days','返回本周',()=>{if(!this.busy){this.end=endOfDateOnlyWeek(todayDateOnly())!;this.render();}},this.busy||this.end===weekEnd).dataset.habitHeaderAction='current';
    const filter = this.iconAction(toolbar,this.showInactive?'archive-restore':'archive',this.showInactive?'隐藏停用及归档习惯':'显示停用及归档习惯',()=>{if(!this.busy){this.showInactive=!this.showInactive;this.render();}},this.busy);
    filter.classList.add('sws-hb-filter');
    filter.dataset.habitHeaderAction='archive';
    filter.setAttribute('aria-pressed',String(this.showInactive));
    if(focused) toolbar.querySelector<HTMLButtonElement>('[data-habit-header-action='+focused+']:not(:disabled)')?.focus();
  }
  private navigate(delta: number): void {
    if(this.busy)return;
    this.end=[addDateOnlyDays(this.end,delta)!,endOfDateOnlyWeek(todayDateOnly())!].sort()[0];
    this.render();
  }
  private cell(id:string,date:string): HabitCell {
    const h=this.snapshot!.definitions.find(h=>h.habitId===id)!;
    const rec=this.snapshot!.records.find(r=>r.habitId===id&&r.date===date);
    return projectHabitCell(h,date,todayDateOnly(),rec);
  }
  private paintCell(button:HTMLButtonElement,id:string,date:string):void {
    const cell=this.cell(id,date), h=this.snapshot!.definitions.find(h=>h.habitId===id)!;
    button.empty();
    button.className='sws-button sws-hb-cell is-'+cell.status;
    const backfill=this.settings().habitAllowBackfill===true;
    button.disabled=!canEditHabitCell(h,date,todayDateOnly(),backfill);
    button.classList.toggle('is-history-locked',date<todayDateOnly() && !backfill && ['completed','partial','missed'].includes(cell.status));
    const amount=cell.goal?.kind==='quantity' ? ' · '+(cell.value??0)+'/'+cell.goal.target+' '+cell.goal.unit : '';
    const label=h.name+' · '+date+' · '+statuses[cell.status]+amount;
    const hint=label+(button.classList.contains('is-history-locked')?' · 历史锁定（系统设置中开启自由打卡）':'');
    button.setAttr('aria-label',hint);button.title=hint; if(button.parentElement)button.parentElement.title=hint;
    if(cell.goal?.kind==='boolean')button.setAttr('aria-pressed',String(cell.status==='completed'));else button.removeAttribute('aria-pressed');
    const doc=button.ownerDocument,svg=doc.createElementNS(SVG,'svg');
    svg.setAttribute('viewBox','0 0 32 32');svg.setAttribute('aria-hidden','true');button.append(svg);
    const shape=(tag:string,attrs:Record<string,string>,parent:SVGElement=svg)=>{const el=doc.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);parent.append(el);return el;};
    if(cell.status==='completed'){
      shape('circle',{cx:'16',cy:'16',r:'13',class:'sws-hb-done'});
      shape('path',{d:'M10 16l4 4 8-8',class:'sws-hb-check'});
      return;
    }
    if(cell.goal?.kind==='quantity' && cell.status==='partial'){
      const clipId='sws-hb-liquid-'+ ++liquidClipSequence;
      const clip=shape('clipPath',{id:clipId},shape('defs',{}));
      shape('circle',{cx:'16',cy:'16',r:'12.6'},clip);
      const liquid=shape('g',{'clip-path':'url(#'+clipId+')'});
      const wave=habitLiquidPath(cell.value??0,cell.goal.target);
      if(wave)shape('path',{d:wave,class:'sws-hb-liquid-fill'},liquid);
    }
    shape('circle',{cx:'16',cy:'16',r:'13',class:'sws-hb-ring'});
    if(cell.status==='not-due')shape('path',{d:'M12 16h8',class:'sws-hb-ring'});
  }
  private async run(action:()=>Promise<unknown>,success:()=>void):Promise<void> {
    if(this.busy||!this.opened)return;
    this.busy=true;this.errorEl?.setText('');
    try{await action();this.snapshot=await this.store.read();this.busy=false;if(this.opened)success();}
    catch(error){if(this.opened)this.errorEl?.setText(String(error));}
    finally{this.busy=false;}
  }
  private onCell(id:string,date:string,button:HTMLButtonElement):void {
    if(this.busy||button.disabled)return;
    const cell=this.cell(id,date);
    if(cell.goal?.kind==='quantity'){this.quantityEditor(id,date);return;}
    button.disabled=true;
    void this.run(()=>this.store.setValue(id,date,cell.status==='completed'?null:1),()=>this.paintCell(button,id,date)).finally(()=>{if(button.isConnected)this.paintCell(button,id,date);});
  }
  private editorActions(root:HTMLElement, actions: {label:string; cta?:boolean; onClick:()=>void}[]):void {
    const footer=root.createDiv({cls:'sws-hb-footer-actions',attr:{role:'group','aria-label':'操作'}});
    for(const action of actions) {
      createButton(footer,{text:action.label,className:'sws-hb-action '+(action.cta?'is-primary':'is-secondary'),onClick:action.onClick});
    }
  }

  private quantityEditor(id:string,date:string):void {
    const cell=this.cell(id,date);if(cell.goal?.kind!=='quantity')return;
    const goal=cell.goal;
    const root=this.editFrame(this.snapshot!.definitions.find(h=>h.habitId===id)!.name+' · '+date);
    const section=createModalSection(root,{className:'sws-hb-section'});
    const field=section.createDiv('sws-hb-quantity sws-hb-checkin-quantity');
    const input=field.createEl('input',{type:'number',value:String(cell.value??0),attr:{min:'0',step:'any','aria-label':'当前数量'}});
    field.createSpan({text:' / '+goal.target+' '+goal.unit});
    const submit=()=>{if(!input.value.trim()||!input.validity.valid){this.errorEl?.setText('请输入有效数量');return;}void this.run(()=>this.store.setValue(id,date,input.valueAsNumber),()=>this.render());};
    this.editorActions(root,[{label:'取消',onClick:()=>{if(!this.busy)this.render();}},{label:'清除打卡',onClick:()=>this.run(()=>this.store.setValue(id,date,null),()=>this.render())},{label:'保存',cta:true,onClick:submit}]);
    input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();submit();}});input.focus();input.select();
  }
  private editor(habit?:HabitDefinition):void {
    if(this.busy||!this.snapshot)return;
    const today=todayDateOnly(), prior=habit?.revisions.at(-1);
    const root=this.editFrame(habit?'编辑习惯':'新建习惯');
    const body=root.createDiv('sws-hb-editor');
    const identity=createModalSection(body,{className:'sws-hb-section sws-hb-identity'});
    const iconRow=identity.createDiv('sws-hb-icon-picker');
    const iconHead=iconRow.createDiv('sws-hb-icon-head');
    let icon=habit?.icon??'sprout';
    const iconPreview=createIconButton(iconHead,{icon,label:'选择习惯图标',onClick:()=>{browser.hidden=!browser.hidden;iconPreview.setAttribute('aria-expanded',String(!browser.hidden));if(!browser.hidden)search.focus();}});
    iconPreview.title='选择习惯图标';
    iconPreview.setAttribute('aria-expanded','false');
    const nameInput=iconHead.createEl('input',{type:'text',value:habit?.name??'',cls:'sws-hb-name-input',attr:{'aria-label':'习惯名称',placeholder:'习惯名称',maxlength:'160'}});
    const browser=iconRow.createDiv('sws-hb-icon-browser');browser.hidden=true;
    const search=browser.createEl('input',{type:'search',attr:{placeholder:'搜索图标','aria-label':'搜索图标'}});
    const grid=browser.createDiv('sws-project-icon-grid sws-hb-icons');
    const draw=()=>{grid.empty();const choices=search.value.trim()?filterProjectIconIds(getIconIds(),'all',search.value).slice(0,80):[...new Set([...icons,...filterProjectIconIds(getIconIds(),'common',''),icon])];for(const choice of choices){const btn=createIconButton(grid,{icon:choice,label:choice,className:'sws-hb-icon-choice',onClick:()=>{icon=choice;iconPreview.empty();setIcon(iconPreview,choice);browser.hidden=true;iconPreview.setAttribute('aria-expanded','false');iconPreview.focus();}});btn.setAttribute('aria-pressed',String(choice===icon));}};
    search.addEventListener('input',draw);draw();
    const target=identity.createDiv('sws-hb-target');
    const kind=target.createDiv('sws-hb-kind');
    const modeLabel=kind.createSpan({cls:'sws-hb-row-label',text:'完成方式'});
    let goalKind:'boolean'|'quantity'=prior?.goal.kind??'boolean';
    const switcher=createSegmentedControl<'boolean'|'quantity'>(kind,{label:'完成方式',active:goalKind,items:[{id:'boolean',label:'普通'},{id:'quantity',label:'数量型'}],onChange:next=>{goalKind=next;setQuantityExpanded(next==='quantity');for(const [id,btn] of switcher.buttons){btn.toggleClass('is-active',id===next);btn.setAttr('aria-pressed',String(id===next));}}});
    for(const [id,btn] of switcher.buttons){ const label=id==='boolean'?'普通打卡':'数量型目标'; btn.empty(); setIcon(btn,id==='boolean'?'circle-check':'trending-up'); btn.setAttribute('aria-label',label); btn.title=label; }
    const expansion=target.createDiv('sws-hb-quantity-expand');
    const quantities=expansion.createDiv('sws-hb-quantity');
    const setQuantityExpanded=(expanded:boolean)=>{
      expansion.classList.toggle('is-expanded',expanded);
      expansion.inert=!expanded;
      expansion.setAttribute('aria-hidden',String(!expanded));
      quantities.querySelectorAll('input').forEach(input=>{input.disabled=!expanded;});
    };
    const amountField=quantities.createEl('label'); amountField.createSpan({text:'目标',cls:'sws-hb-field-label'});
    const amountControl=amountField.createSpan({cls:'sws-hb-amount-control'});
    const amount=amountControl.createEl('input',{type:'number',value:String(prior?.goal.kind==='quantity'?prior.goal.target:1),attr:{min:'0',step:'any','aria-label':'目标数量'}});
    const unitField=quantities.createEl('label'); const unitLabel=unitField.createSpan({text:'单位',cls:'sws-hb-field-label sws-hb-unit-label'});
    const unit=unitField.createEl('input',{type:'text',value:prior?.goal.kind==='quantity'?prior.goal.unit:'',attr:{placeholder:'单位','aria-label':'单位'}});
    const syncUnit=()=>{const text=unit.value.trim()||'单位';unitLabel.setText(text);unitLabel.title=text;};
    unit.addEventListener('input',syncUnit);syncUnit();
    setQuantityExpanded(goalKind==='quantity');
    const schedule=createModalSection(body,{title:'执行计划',className:'sws-hb-section sws-hb-schedule'});
    const recurrence=this.recurrence=new RecurrenceEditor(schedule,prior?.rule??normalizeHabitRule({kind:'daily'},today),today,false,true);
    if(habit){
      const stats=habitStatistics(habit,this.snapshot!.records,addDateOnlyDays(today,-29)!,today);
      const meta=body.createDiv('sws-hb-edit-meta');
      meta.createDiv({cls:'sws-hb-meta',text:'最近30天 '+stats.completed+'/'+stats.due+' · '+(stats.rate===null?'暂无统计':Math.round(stats.rate*100)+'%')});
      const hint=meta.createSpan({cls:'sws-hb-setting-glyph',attr:{title:'修改周期和目标不重算历史记录；今天已有记录时明日起生效','aria-label':'目标修订规则'}});setIcon(hint,'info');
    }
    const submit=()=>{
      if(this.busy)return;
      let draft: HabitDraft;
      try{
        const rule=recurrence.value();
        const goal:HabitGoal=goalKind==='quantity'?{kind:'quantity',target:amount.valueAsNumber,unit:unit.value}:{kind:'boolean'};
        draft={name:nameInput.value,icon,goal,rule,start:rule.activeFrom||rule.anchorDate};
      }catch(error){this.errorEl?.setText(String(error));return;}
      void this.run(()=>habit?this.store.edit(habit.habitId,draft):this.store.create(draft),()=>this.render());
    };
    this.editorActions(root,[{label:'取消',onClick:()=>{if(!this.busy)this.render();}},{label:habit?'保存':'创建习惯',cta:true,onClick:submit}]);
    nameInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();submit();}});nameInput.focus();
  }
}
