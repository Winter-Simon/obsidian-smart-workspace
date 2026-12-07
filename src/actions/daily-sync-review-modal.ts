import { App, Modal, Notice, Setting } from "obsidian";
import { listDailySyncConflicts, resolveDailySyncConflicts, type DailySyncConflictCase } from "../data/daily-sync-resolution";
import { listMachineSyncConflicts, resolveMachineSyncConflicts, type MachineSyncCase } from "../data/machine-sync-store";

/** Explicit arbitration surface. Neither branch is deleted: a new immutable
 * resolution event records the exact files the user reviewed. */
export class DailySyncReviewModal extends Modal {
  private busy = false;
  constructor(app: App, private readonly afterResolution: () => void | Promise<void> = () => {}) {
    super(app);
  }
  onOpen(): void {
    this.modalEl.addClass("sws-sync-review-modal");
    this.titleEl.setText("多设备同步复核");
    void this.render();
  }
  private async render(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: "逐项确认两台设备的不同修改。未选择的内容不会被覆盖；所有原始变更文件都会保留。" });
    try {
      const [cases, machine] = await Promise.all([
        listDailySyncConflicts(this.app),
        listMachineSyncConflicts(this.app.vault.adapter)
      ]);
      if (!cases.length && !machine.length) {
        this.contentEl.createDiv({ cls: "sws-gap-history-empty", text: "当前没有已发现的多设备数据分歧。" });
        return;
      }
      for (const item of cases) this.renderCase(item);
      for (const item of machine) this.renderMachineCase(item);
    } catch (error) {
      this.contentEl.createEl("p", {
        cls: "sws-sync-review-error",
        text: `暂时无法读取全部同步变更，请等待同步完成并保留原文件：${String(error)}`
      });
      new Setting(this.contentEl).addButton(button => button.setButtonText("重试读取").onClick(() => void this.render()));
    }
  }
  private renderCase(item: DailySyncConflictCase): void {
    const group = this.contentEl.createDiv({ cls: "sws-sync-review-day" });
    group.createEl("h3", { text: `${item.date} · ${item.conflicts.length} 项分歧` });
    const selected: Record<string, "current" | "incoming"> = {};
    for (const conflict of item.conflicts) {
      const row = group.createDiv({ cls: "sws-sync-review-row" });
      row.createEl("div", { text: conflict.path, cls: "sws-sync-review-path" });
      const compare = row.createDiv({ cls: "sws-sync-review-compare" });
      compare.createEl("pre", { text: `原合并内容\n${shortValue(conflict.current)}` });
      compare.createEl("pre", { text: `另一端修改\n${shortValue(conflict.incoming)}` });
      new Setting(row).setName("采用哪一份？").addDropdown(dropdown => dropdown
        .addOption("", "尚未选择")
        .addOption("current", "保留原合并内容")
        .addOption("incoming", "采用另一端修改")
        .setValue("")
        .onChange(value => {
          if (value === "current" || value === "incoming") selected[conflict.key] = value;
          else delete selected[conflict.key];
        }));
    }
    new Setting(group).addButton(button => button
      .setButtonText("保存本日复核决议")
      .setCta()
      .onClick(async () => {
        if (this.busy) return;
        if (Object.keys(selected).length !== item.conflicts.length) {
          new Notice("请先为每项分歧作出选择。");
          return;
        }
        this.busy = true;
        try {
          await resolveDailySyncConflicts(this.app, item, selected);
          await this.afterResolution();
          new Notice(`${item.date} 的多设备分歧已解决，原始记录已保留。`);
          await this.render();
        } catch (error) {
          new Notice(`复核没有写入：${String(error)}`, 10000);
        } finally {
          this.busy = false;
        }
      }));
  }
  private renderMachineCase(item: MachineSyncCase): void {
    const group = this.contentEl.createDiv({ cls: "sws-sync-review-day" });
    group.createEl("h3", { text: `${item.path} · ${item.conflicts.length} 项分歧` });
    const chosen: Record<string, "current" | "incoming"> = {};
    for (const conflict of item.conflicts) {
      const row = group.createDiv({ cls: "sws-sync-review-row" });
      row.createEl("div", { cls: "sws-sync-review-path", text: conflict.field });
      const compare = row.createDiv({ cls: "sws-sync-review-compare" });
      compare.createEl("pre", { text: `当前合并内容\n${shortValue(conflict.current)}` });
      compare.createEl("pre", { text: `另一设备的修改\n${shortValue(conflict.incoming)}` });
      new Setting(row).setName("选择最终内容").addDropdown(dropdown => dropdown
        .addOption("", "尚未选择")
        .addOption("current", "保留当前合并结果")
        .addOption("incoming", "采用另一设备修改")
        .setValue("")
        .onChange(value => {
          if (value === "current" || value === "incoming") chosen[conflict.key] = value;
          else delete chosen[conflict.key];
        }));
    }
    new Setting(group).addButton(button => button.setButtonText("保存共享数据复核").onClick(async () => {
      if (this.busy) return;
      if (Object.keys(chosen).length !== item.conflicts.length) {
        new Notice("请为全部分歧作出选择。");
        return;
      }
      this.busy = true;
      try {
        await resolveMachineSyncConflicts(this.app.vault.adapter, item, chosen);
        await this.afterResolution();
        new Notice("共享数据分歧已生成独立决议，原始记录保留。");
        await this.render();
      } catch (error) {
        new Notice(`复核未写入：${String(error)}`, 10000);
      } finally {
        this.busy = false;
      }
    }));
  }
}
function shortValue(value: unknown): string {
  if (value === undefined) return "（该字段未设置）";
  const result = JSON.stringify(value, null, 2);
  return result.length > 620 ? result.slice(0, 620) + "\n…（内容较长）" : result;
}
