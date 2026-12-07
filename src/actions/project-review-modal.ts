import { App, Modal, Setting } from "obsidian";
import type { NumericMetricDefinition } from "../data/project-metrics";
import { createMetricStableId, metricIsMaintenance } from "../data/project-metrics";
import { focusMetricUnitSeconds } from "../data/project-focus-time";
import { metricRuleSummary } from "../data/project-metric-presentation";
import type { ProjectItem } from "../data/projects";
import { cumulativeQuotaRecommendation, incompleteChecklistCandidates, type ProjectReviewSelection } from "../data/project-review";
import { addModalActions, createButton, createModalHeader, createModalSection } from "../ui/primitives";

export interface ProjectEstablishmentResult { metrics: NumericMetricDefinition[]; checklistTitles: string[]; }

export class ProjectReviewModal extends Modal {
  private selected = new Set<string>();
  private adHocTitle = "";
  private quotaMetricId = "";
  private quotaValue = "";
  private submitted = false;

  constructor(app: App, private project: ProjectItem, private onSubmit: (value: ProjectReviewSelection) => Promise<void> | void, private onDismiss?: (submitted: boolean) => void) {
    super(app);
    const first = project.metrics.map((metric) => ({ metric, value: cumulativeQuotaRecommendation(project, metric) })).find((item) => item.value !== null);
    if (first) this.quotaMetricId = first.metric.id;
  }

  onOpen(): void {
    this.modalEl.addClass("smart-workspace-modal", "sws-project-review-modal");
    this.contentEl.empty();
    createModalHeader(this.contentEl, {
      title: this.project.name,
      meta: "今日项目调度",
      description: "只留下今天真正要推进的行动。什么都不选，也表示已经明确决定今天不推进。",
      className: "sws-project-dispatch-modal-header"
    });
    const actionSection = createModalSection(this.contentEl, { className: "sws-project-dispatch-body" });

    const candidates = incompleteChecklistCandidates(this.project);
    const summary = actionSection.createDiv("sws-project-dispatch-summary");
    summary.createSpan({ text: `${candidates.length} 项可选清单` });
    summary.createSpan({ text: "可留空", cls: "sws-project-dispatch-optional" });

    const checklist = actionSection.createEl("details", { cls: "sws-project-review-section sws-project-dispatch-block is-checklist" });
    checklist.open = candidates.length > 0;
    const checklistHead = checklist.createEl("summary", { cls: "sws-project-dispatch-block-head" });
    const checklistCopy = checklistHead.createDiv("sws-project-dispatch-block-copy");
    checklistCopy.createSpan({ text: "项目清单", cls: "sws-project-dispatch-block-title" });
    checklistCopy.createSpan({ text: candidates.length ? "从长期项目清单中选入今天" : "当前没有未完成清单项", cls: "sws-project-dispatch-block-note" });
    checklistHead.createSpan({ text: String(candidates.length), cls: "sws-project-dispatch-count" });
    if (candidates.length) {
      const list = checklist.createDiv("sws-project-dispatch-checklist");
      candidates.forEach(({ item, source, displayNumber, depth }) => {
        const row = list.createEl("label", { cls: "sws-project-review-choice sws-project-dispatch-choice" });
        row.style.setProperty("--sws-dispatch-depth", String(depth));
        row.dataset.order = displayNumber;
        const input = row.createEl("input", { type: "checkbox", attr: { "aria-label": `选择项目待办 ${displayNumber} ${item.text}` } });
        input.checked = this.selected.has(source.fingerprint);
        input.addEventListener("change", () => input.checked ? this.selected.add(source.fingerprint) : this.selected.delete(source.fingerprint));
        row.createSpan({ text: displayNumber, cls: "sws-project-dispatch-order", attr: { "aria-hidden": "true" } });
        row.createSpan({ text: item.text, cls: "sws-project-dispatch-item-text" });
      });
    }

    const adHoc = actionSection.createDiv("sws-project-dispatch-block");
    const adHocHead = adHoc.createDiv("sws-project-dispatch-block-head is-static");
    const adHocCopy = adHocHead.createDiv("sws-project-dispatch-block-copy");
    adHocCopy.createSpan({ text: "临时行动", cls: "sws-project-dispatch-block-title" });
    adHocCopy.createSpan({ text: "只属于今天，不写回长期项目清单", cls: "sws-project-dispatch-block-note" });
    const adHocInput = adHoc.createEl("input", { type: "text", cls: "sws-project-dispatch-input", attr: { placeholder: "例如：联系受访者确认时间" } });
    adHocInput.value = this.adHocTitle;
    adHocInput.addEventListener("input", () => { this.adHocTitle = adHocInput.value; });

    const quotaCandidates = this.project.metrics.map((metric) => ({ metric, value: cumulativeQuotaRecommendation(this.project, metric) })).filter((item) => item.value !== null);
    if (quotaCandidates.length) {
      const quota = actionSection.createDiv("sws-project-dispatch-block");
      const quotaHead = quota.createDiv("sws-project-dispatch-block-head is-static");
      const quotaCopy = quotaHead.createDiv("sws-project-dispatch-block-copy");
      quotaCopy.createSpan({ text: "今日配额", cls: "sws-project-dispatch-block-title" });
      quotaCopy.createSpan({ text: "按截止日期计算建议量，可直接改写", cls: "sws-project-dispatch-block-note" });
      const controls = quota.createDiv("sws-project-dispatch-quota-controls");
      const select = controls.createEl("select", { cls: "sws-project-dispatch-select", attr: { "aria-label": "选择累计指标" } });
      quotaCandidates.forEach(({ metric }) => select.createEl("option", { text: metric.name, attr: { value: metric.id } }));
      select.value = this.quotaMetricId;
      const amount = controls.createEl("input", { type: "number", cls: "sws-project-dispatch-quota-input", attr: { step: "any", "aria-label": "今日配额" } });
      amount.value = this.quotaValue;
      const unit = controls.createSpan({ cls: "sws-project-dispatch-unit" });
      const suggestion = createButton(controls, {
        text: "采用建议",
        label: "将建议量加入今日调度",
        className: "sws-project-dispatch-quota-suggest",
        onClick: () => {
          const value = quotaCandidates.find((item) => item.metric.id === this.quotaMetricId)?.value;
          if (value === null || value === undefined) return;
          this.quotaValue = formatNumber(value);
          amount.value = this.quotaValue;
          amount.focus();
        }
      });
      const updateQuotaMeta = () => {
        const candidate = quotaCandidates.find((item) => item.metric.id === this.quotaMetricId);
        unit.setText(candidate?.metric.unit ?? "");
        amount.placeholder = candidate?.value === null || candidate?.value === undefined ? "" : "建议 " + formatNumber(candidate.value);
        suggestion.disabled = candidate?.value === null || candidate?.value === undefined;
      };
      updateQuotaMeta();
      select.addEventListener("change", () => {
        this.quotaMetricId = select.value;
        this.quotaValue = "";
        amount.value = "";
        updateQuotaMeta();
      });
      amount.addEventListener("input", () => { this.quotaValue = amount.value.trim(); });
    }

    addModalActions(this.contentEl, [
      { label: "完成调度", cta: true, onClick: () => this.submit(candidates) },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async submit(candidates: ReturnType<typeof incompleteChecklistCandidates>): Promise<void> {
    if (this.submitted) return;
    const quota = Number(this.quotaValue);
    const metric = this.project.metrics.find((item) => item.id === this.quotaMetricId);
    this.submitted = true;
    await this.onSubmit({
      checklistSources: candidates.filter(({ source }) => this.selected.has(source.fingerprint)).map(({ source }) => source),
      adHocTitle: this.adHocTitle,
      metricQuota: metric && Number.isFinite(quota) && quota > 0 ? { metricId: metric.id, quota, unit: metric.unit } : undefined
    });
    this.close();
  }

  onClose(): void {
    this.onDismiss?.(this.submitted);
    this.contentEl.empty();
  }
}

export class NumericMetricRecordModal extends Modal {
  private value = "";
  private note = "";
  private submitted = false;
  private mode: "add" | "set" = "add";

  constructor(app: App, private project: ProjectItem, private metric: NumericMetricDefinition, private onSubmit: (value: number, note: string, mode: "add" | "set") => Promise<void> | void, private options: { allowSetToday?: boolean; todayValue?: number } = {}) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-project-metric-record-modal");
    this.contentEl.createEl("h2", { text: `记录 · ${this.metric.name}` });
    this.contentEl.createDiv({ text: this.project.name, cls: "smart-homepage-modal-hint" });
    const inputSetting = new Setting(this.contentEl);
    const unit = this.metric.unit ? `（${this.metric.unit}）` : "";
    let updateInput = (_value: string): void => undefined;
    inputSetting.addText((text) => {
      updateInput = (value) => { text.setValue(value); };
      text.inputEl.type = "number";
      text.inputEl.step = "any";
      if (this.metric.aggregate === "sum") text.inputEl.min = "0";
      text.inputEl.required = true;
      text.onChange((value) => { this.value = value.trim(); });
    });
    const updateLabel = () => inputSetting.setName(`${this.options.allowSetToday ? (this.mode === "set" ? "修改今日当前值" : "本次增量") : this.metric.aggregate === "sum" ? "本次增量" : "数值"}${unit}`);
    updateLabel();
    if (this.options.allowSetToday && this.metric.aggregate === "sum") {
      const modeSetting = new Setting(this.contentEl).setName("录入方式").addDropdown((dropdown) => {
        dropdown.addOption("add", "增加本次增量");
        dropdown.addOption("set", "设置今日当前值");
        dropdown.setValue("add");
        dropdown.onChange((value) => {
          this.mode = value === "set" ? "set" : "add";
          const nextValue = this.mode === "set" ? String(this.options.todayValue ?? 0) : "";
          updateInput(nextValue);
          this.value = nextValue;
          updateLabel();
        });
      });
      // Decide whether to add or replace before entering a number.
      this.contentEl.insertBefore(modeSetting.settingEl, inputSetting.settingEl);
    }
    new Setting(this.contentEl).setName("备注").addText((text) => text.onChange((value) => { this.note = value; }));
    addModalActions(this.contentEl, [
      { label: "保存记录", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.submitted) return;
    const value = Number(this.value);
    if (this.value.trim() === "" || !Number.isFinite(value) || (this.metric.aggregate === "sum" && value < 0)) {
      this.contentEl.querySelectorAll(".smart-workspace-modal-error").forEach((item) => item.remove());
      this.contentEl.createDiv({ text: "请输入有效数值。", cls: "smart-workspace-modal-error" });
      return;
    }
    this.submitted = true;
    try {
      await this.onSubmit(value, this.note.trim(), this.mode);
    } catch (error) {
      this.submitted = false;
      this.contentEl.querySelectorAll(".smart-workspace-modal-error").forEach((item) => item.remove());
      this.contentEl.createDiv({ text: error instanceof Error ? error.message : "保存记录失败。", cls: "smart-workspace-modal-error" });
      return;
    }
    this.close();
  }
}

export class ProjectMetricEditModal extends Modal {
  private metrics: NumericMetricDefinition[];
  private selectedMetricId: string;
  private submitted = false;
  private expandedOptions = false;

  constructor(
    app: App,
    private project: ProjectItem,
    metricId: string | null,
    private onSubmit: (metrics: NumericMetricDefinition[], primaryMetricId: string | null) => Promise<void> | void,
    private onDelete?: (metric: NumericMetricDefinition) => void
  ) {
    super(app);
    this.metrics = project.metrics.map((metric) => ({ ...metric, window: { ...metric.window } }));
    if (!metricId) {
      const metric = defaultMetric();
      this.metrics.push(metric);
      this.selectedMetricId = metric.id;
    } else this.selectedMetricId = metricId;
  }

  onOpen(): void {
    this.modalEl.addClass("smart-workspace-modal", "sws-project-review-modal", "sws-project-metric-editor-modal");
    this.render();
  }

  private render(): void {
    this.contentEl.empty();
    createModalHeader(this.contentEl, { title: this.project.metrics.some((item) => item.id === this.selectedMetricId) ? "编辑指标" : "新建指标", meta: this.project.name });
    const metric = this.metrics.find((item) => item.id === this.selectedMetricId);
    if (metric) {
      renderMetricEditorForm(this.contentEl, metric, () => this.render(), true, this.expandedOptions);
      const advanced = this.contentEl.querySelector<HTMLDetailsElement>(".sws-metric-compact-more");
      advanced?.addEventListener("toggle", () => {
        this.expandedOptions = advanced.open;
      });
    }
    if (metric && this.project.metrics.some((item) => item.id === metric.id) && this.onDelete) {
      const danger = this.contentEl.createDiv("sws-modal-danger-zone");
      createButton(danger, {
        text: "删除指标",
        label: "删除指标定义及其全部历史 records",
        className: "mod-warning",
        onClick: () => this.onDelete?.(metric)
      });
    }
    renderMetricModalFooter(this.contentEl, [
      { text: "取消", onClick: () => this.close() },
      { text: "保存指标", cta: true, onClick: () => void this.submit() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.submitted || !this.metrics.every(validMetric)) {
      if (!this.metrics.every(validMetric)) this.contentEl.createDiv({ text: "请完整填写指标名称、基线与目标。", cls: "smart-workspace-modal-error" });
      return;
    }
    this.submitted = true;
    const saveButton = this.contentEl.querySelector<HTMLButtonElement>("button.mod-cta");
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.setText("正在保存…");
      saveButton.setAttr("aria-busy", "true");
    }
    try {
      await this.onSubmit(this.metrics, this.selectedMetricId || null);
      this.close();
    } catch (error) {
      this.submitted = false;
      if (saveButton) {
        saveButton.disabled = false;
        saveButton.setText("保存指标");
        saveButton.setAttr("aria-busy", "false");
      }
      this.contentEl.querySelectorAll(".smart-workspace-modal-error").forEach((node) => node.remove());
      this.contentEl.createDiv({
        text: `保存失败：${error instanceof Error ? error.message : String(error)}`,
        cls: "smart-workspace-modal-error"
      });
    }
  }
}

export class ProjectEstablishmentModal extends Modal {
  private metrics: NumericMetricDefinition[];
  private selectedMetricId = "";
  private checklistTitles: string[];
  private submitted = false;
  constructor(app: App, private project: ProjectItem, private onSubmit: (value: ProjectEstablishmentResult) => Promise<void> | void) {
    super(app); this.metrics = project.metrics.map((metric) => ({ ...metric, window: { ...metric.window } })); this.selectedMetricId = this.metrics[0]?.id ?? ""; this.checklistTitles = project.projectTodos.filter((task) => task.completionCondition).map((task) => task.text);
  }
  onOpen(): void { this.modalEl.addClass("smart-workspace-modal", "sws-project-review-modal", "sws-project-establishment-modal"); this.render(); }
  private render(): void {
    this.contentEl.empty(); createModalHeader(this.contentEl, { title: "立项审议", meta: this.project.name, description: "至少设置一个必要数值指标或一个结项清单项，方可完成立项。" });
    const selector = new Setting(this.contentEl).setName("指标");
    selector.addDropdown((dropdown) => {
      if (!this.metrics.length) dropdown.addOption("", "尚未添加指标");
      for (const metric of this.metrics) {
        dropdown.addOption(metric.id, metric.name || "未命名指标");
      }
      dropdown.setValue(this.selectedMetricId).onChange((value) => { this.selectedMetricId = value; this.render(); });
    }).addButton((button) => button.setButtonText("＋ 新建指标").onClick(() => {
      const metric = defaultMetric(); this.metrics.push(metric); this.selectedMetricId = metric.id; this.render();
    }));
    const selected = this.metrics.find((metric) => metric.id === this.selectedMetricId);
    if (selected) {
      const card = this.contentEl.createDiv("sws-project-review-metric");
      renderMetricEditorForm(card, selected, () => this.render());
      createButton(card, { text: "移除当前指标", onClick: () => {
        const index = this.metrics.findIndex((metric) => metric.id === selected.id);
        this.metrics.splice(index, 1);
        this.selectedMetricId = this.metrics[Math.min(index, this.metrics.length - 1)]?.id ?? "";
        this.render();
      } });
    }
    this.contentEl.createEl("h3", { text: "结项清单" });
    this.checklistTitles.forEach((title, index) => {
      new Setting(this.contentEl)
        .addText((text) => text.setValue(title).onChange((value) => { this.checklistTitles[index] = value; }))
        .addExtraButton((button) => button.setIcon("trash-2").onClick(() => {
          this.checklistTitles.splice(index, 1);
          this.render();
        }));
    });
    new Setting(this.contentEl).addButton((button) => button.setButtonText("新增清单项").onClick(() => { this.checklistTitles.push(""); this.render(); }));
    renderMetricModalFooter(this.contentEl, [
      { text: "稍后继续", onClick: () => this.close() },
      { text: "完成立项审议", cta: true, onClick: () => void this.submit() }
    ]);
  }
  private async submit(): Promise<void> {
    const metrics = this.metrics.filter((metric) => metric.name.trim()); const checklistTitles = this.checklistTitles.map((title) => title.trim()).filter(Boolean);
    if (!metrics.every(validMetric) || (!metrics.some((metric) => metric.required) && checklistTitles.length === 0)) { this.contentEl.createDiv({ text: "立项门槛未满足：需要至少一个必要数值指标或一个结项清单项。", cls: "smart-workspace-modal-error" }); return; }
    if (this.submitted) return; this.submitted = true; await this.onSubmit({ metrics, checklistTitles }); this.close();
  }
}

export function renderMetricEditorForm(parent: HTMLElement, metric: NumericMetricDefinition, rerender: () => void, compact = false, compactExpanded = false): void {
  const form = parent.createDiv("sws-metric-editor-form");
  let summary: HTMLElement | null = null;
  let maintenanceHint: HTMLElement | null = null;
  const unitTokens: HTMLElement[] = [];
  const updatePresentation = () => {
    unitTokens.forEach((token) => token.setText(metric.unit.trim() || "单位"));
    summary?.setText(metricRuleSummary(metric));
    if (maintenanceHint) {
      maintenanceHint.setText(metricIsMaintenance(metric)
        ? "当前基线已经满足目标：该指标按维护型指标处理；保持达标显示 100%，若项目有计划日期则需维持至计划日期后才可结项。"
        : "");
      maintenanceHint.toggleClass("is-visible", metricIsMaintenance(metric));
    }
  };

  const basic = metricSection(form, "基本信息", "sws-metric-basic");
  const grid = basic.createDiv("sws-metric-basic-grid");
  textField(grid, "名称", metric.name, (value) => { metric.name = value.trim(); updatePresentation(); });
  textField(grid, "单位", metric.unit, (value) => { metric.unit = value.trim(); updatePresentation(); });
  requiredField(grid, metric.required, (value) => { metric.required = value; });
  numberField(grid, "初始值", metric.baseline, (value) => { metric.baseline = value; metric.needsBaselineConfirmation = value === null; updatePresentation(); });
  numberField(grid, "进度权重", metric.weight, (value) => { metric.weight = Math.max(0, value ?? (metric.required ? 1 : 0)); updatePresentation(); });

  if (metric.focusAutoTrack || focusMetricUnitSeconds(metric.unit) !== null || !metric.unit.trim()) {
  const source = metricSection(form, "时间记录来源", "sws-metric-record-source");
  selectField(source, "记录方式", metric.focusAutoTrack ? "focus" : "manual", [
    ["manual", "手动记录"],
    ["focus", "Focus 自动累计有效专注时间"]
  ], (value) => {
    metric.focusAutoTrack = value === "focus";
    if (metric.focusAutoTrack) {
      if (!metric.unit.trim()) metric.unit = "h";
      metric.dataKind = "record";
      metric.aggregate = "sum";
      metric.window = { kind: "all-history" };
      metric.comparator = ">=";
      metric.sustain = 1;
      metric.sampleFrequency = "manual";
    }
    rerender();
  });
  if (metric.focusAutoTrack) source.createDiv({
    cls: "smart-homepage-muted",
    text: focusMetricUnitSeconds(metric.unit) === null
      ? "自动累计只支持 h、小时、min 或 分钟。请先修改单位。"
      : "从绑定此指标的 Focus 归档会话提取有效专注时间；暂停、休息不计入，保留原有人工作业记录。"
  });
  }

  const condition = metricSection(form, "达标条件", "sws-metric-condition");
  const conditionLine = condition.createDiv("sws-metric-rule-line sws-metric-condition-line");
  const comparatorSelect = selectControl(conditionLine, "达标方式", metric.comparator, [
    [">=", "至少达到"],
    ["<=", "不高于"],
    ["between", "介于"]
  ], (value) => { metric.comparator = value as NumericMetricDefinition["comparator"]; rerender(); });
  comparatorSelect.disabled = metric.focusAutoTrack === true;
  numberControl(conditionLine, metric.comparator === "between" ? "下限" : "目标", metric.target, (value) => { metric.target = value; updatePresentation(); });
  if (metric.comparator === "between") {
    conditionLine.createSpan({ text: "～", cls: "sws-metric-rule-joiner" });
    numberControl(conditionLine, "上限", metric.targetMax, (value) => { metric.targetMax = value; updatePresentation(); });
  }
  unitTokens.push(conditionLine.createSpan({ text: metric.unit.trim() || "单位", cls: "sws-metric-unit-token" }));

  if (!metric.focusAutoTrack) {
    const record = metricSection(form, "记录规则", "sws-metric-record-rule");
    const ruleLine = record.createDiv("sws-metric-rule-line");
    selectControl(ruleLine, "统计窗口", metric.window.kind === "rolling-days" ? "rolling" : metric.window.kind, [
      ["rolling", "最近"],
      ["natural-week", "本自然周的"],
      ["all-history", "全部历史的"]
    ], (value) => {
      metric.window = value === "rolling"
        ? { kind: "rolling-days", days: 7 }
        : { kind: value as "all-history" | "natural-week" };
      rerender();
    });
    if (metric.window.kind === "rolling-days") {
      numberControl(ruleLine, "最近天数", metric.window.days, (value) => {
        metric.window = { kind: "rolling-days", days: Math.max(1, Math.trunc(value ?? 7)) };
        updatePresentation();
      }, "1");
      ruleLine.createSpan({ text: "天的", cls: "sws-metric-rule-joiner" });
    }
    selectControl(ruleLine, "汇总方式", metric.aggregate, [
      ["latest", "最新值"],
      ["average", "平均值"],
      ["sum", "合计"],
      ["max", "最高值"],
      ["min", "最低值"]
    ], (value) => { metric.aggregate = value as NumericMetricDefinition["aggregate"]; updatePresentation(); });

    const recordMeta = record.createDiv("sws-metric-record-meta");
    selectField(recordMeta, "采样频率", metric.sampleFrequency, [
      ["daily", "每日"],
      ["weekly", "每周"],
      ["manual", "手动"]
    ], (value) => { metric.sampleFrequency = value as NumericMetricDefinition["sampleFrequency"]; updatePresentation(); });

    const advanced = form.createEl("details", { cls: "sws-metric-advanced" });
    advanced.open = metric.sustain > 1;
    advanced.createEl("summary", { text: "高级条件" });
    const sustainLine = advanced.createDiv("sws-metric-rule-line");
    sustainLine.createSpan({ text: "连续满足", cls: "sws-metric-rule-joiner" });
    numberControl(sustainLine, "连续统计周期", metric.sustain, (value) => {
      metric.sustain = Math.max(1, Math.trunc(value ?? 1));
      updatePresentation();
    }, "1");
    sustainLine.createSpan({ text: "个统计周期", cls: "sws-metric-rule-joiner" });
  }

  if (compact) {
    form.addClass("is-compact");
    const more = form.createEl("details", { cls: "sws-metric-compact-more" });
    more.createEl("summary", { text: "更多设置 · 指标性质、权重与记录规则" });
    const moreGrid = more.createDiv("sws-metric-basic-grid");
    // Keep the existing data model and field listeners. Move only the optional
    // controls into disclosure without ever rebuilding their values.
    const fields = Array.from(grid.children);
    [fields[2], fields[4]].forEach((field) => {
      if (field) moreGrid.appendChild(field);
    });
    const record = form.querySelector<HTMLElement>(".sws-metric-record-rule");
    if (record) more.appendChild(record);
    const sustain = form.querySelector<HTMLDetailsElement>(".sws-metric-advanced");
    if (sustain) more.appendChild(sustain);
    // Complicated existing rules stay discoverable, rather than silently hidden.
    more.open = compactExpanded || metric.sustain > 1;
    form.insertBefore(more, form.querySelector(".sws-metric-maintenance-hint"));
  }

  maintenanceHint = form.createDiv({ cls: `sws-metric-maintenance-hint${metricIsMaintenance(metric) ? " is-visible" : ""}`, text: metricIsMaintenance(metric) ? "已处于达标基线：需持续满足条件直至计划日期。" : "" });
  summary = form.createDiv({ cls: "sws-metric-rule-summary", text: metricRuleSummary(metric) });
}

interface MetricFooterAction {
  text: string;
  cta?: boolean;
  warning?: boolean;
  onClick: () => void;
}

function renderMetricModalFooter(parent: HTMLElement, actions: MetricFooterAction[]): void {
  const footer = parent.createDiv("sws-project-review-modal-footer");
  actions.forEach((action) => createButton(footer, {
    text: action.text,
    className: [action.cta ? "mod-cta" : "", action.warning ? "mod-warning" : ""].filter(Boolean).join(" "),
    onClick: action.onClick
  }));
}

function metricSection(parent: HTMLElement, title: string, className: string): HTMLElement {
  const section = parent.createDiv(`sws-metric-section ${className}`);
  section.createEl("h3", { text: title });
  return section;
}

function fieldShell(parent: HTMLElement, label: string, className = ""): HTMLLabelElement {
  const field = parent.createEl("label", { cls: `sws-metric-field${className ? ` ${className}` : ""}` });
  field.createSpan({ text: label, cls: "sws-metric-field-label" });
  return field;
}

function textField(parent: HTMLElement, label: string, value: string, onInput: (value: string) => void): HTMLInputElement {
  const input = fieldShell(parent, label).createEl("input");
  input.type = "text";
  input.value = value;
  input.addEventListener("input", () => onInput(input.value));
  return input;
}

function numberField(parent: HTMLElement, label: string, value: number | null, onInput: (value: number | null) => void): HTMLInputElement {
  const input = fieldShell(parent, label).createEl("input");
  configureNumberInput(input, label, value, onInput);
  return input;
}

function selectField(parent: HTMLElement, label: string, value: string, options: ReadonlyArray<readonly [string, string]>, onChange: (value: string) => void): HTMLSelectElement {
  const select = fieldShell(parent, label).createEl("select");
  configureSelect(select, label, value, options, onChange);
  return select;
}

function requiredField(parent: HTMLElement, checked: boolean, onChange: (value: boolean) => void): void {
  const field = fieldShell(parent, "指标性质", "sws-metric-required-field");
  const control = field.createSpan({ cls: "sws-metric-required-control" });
  const input = control.createEl("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  control.createSpan({ text: "必需指标" });
}

function selectControl(parent: HTMLElement, label: string, value: string, options: ReadonlyArray<readonly [string, string]>, onChange: (value: string) => void): HTMLSelectElement {
  const select = parent.createEl("select");
  configureSelect(select, label, value, options, onChange);
  return select;
}

function numberControl(parent: HTMLElement, label: string, value: number | null, onInput: (value: number | null) => void, min?: string): HTMLInputElement {
  const input = parent.createEl("input");
  configureNumberInput(input, label, value, onInput);
  if (min) input.min = min;
  return input;
}

function configureSelect(select: HTMLSelectElement, label: string, value: string, options: ReadonlyArray<readonly [string, string]>, onChange: (value: string) => void): void {
  select.setAttribute("aria-label", label);
  options.forEach(([optionValue, text]) => select.createEl("option", { value: optionValue, text }));
  select.value = value;
  select.addEventListener("change", () => onChange(select.value));
}

function configureNumberInput(input: HTMLInputElement, label: string, value: number | null, onInput: (value: number | null) => void): void {
  input.type = "number";
  input.step = "any";
  input.value = value === null ? "" : String(value);
  input.setAttribute("aria-label", label);
  input.addEventListener("input", () => {
    const raw = input.value.trim();
    const parsed = raw === "" ? null : Number(raw);
    onInput(parsed !== null && Number.isFinite(parsed) ? parsed : null);
  });
}

function validMetric(metric: NumericMetricDefinition): boolean {
  return Boolean(metric.id && metric.name.trim() && metric.baseline !== null && metric.target !== null
    && (metric.comparator !== "between" || metric.targetMax !== null)
    && (!metric.focusAutoTrack || (focusMetricUnitSeconds(metric.unit) !== null
      && metric.dataKind === "record" && metric.aggregate === "sum"
      && metric.window.kind === "all-history" && metric.comparator === ">=" && metric.sustain === 1)));
}

function defaultMetric(): NumericMetricDefinition {
  return {
    id: createMetricStableId(), name: "", dataKind: "record", unit: "", required: true,
    current: null, aggregate: "latest", window: { kind: "all-history" }, comparator: ">=",
    target: null, targetMax: null, sustain: 1, sampleFrequency: "manual", legacy: false,
    baseline: null, weight: 1, needsBaselineConfirmation: true
  };
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}
