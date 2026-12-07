import { type App, TFile } from "obsidian";

export interface MarkdownChange { path: string; before: string | null; after: string; }

/** Compare-and-swap each source. Roll back only our exact output; never overwrite another edit. */
export async function commitMarkdownBatch(app: App, changes: MarkdownChange[]): Promise<void> {
  const paths = new Set<string>();
  for (const change of changes) {
    if (!change.path || paths.has(change.path)) throw new Error("批次写入路径缺失或重复。");
    paths.add(change.path);
  }
  const applied: Array<{ file: TFile; change: MarkdownChange }> = [];
  try {
    for (const change of changes.filter((item) => item.before !== item.after)) {
      const existing = app.vault.getAbstractFileByPath(change.path);
      let file: TFile;
      if (change.before === null) {
        if (existing) throw new Error(`来源已变化：${change.path}`);
        const folders = change.path.split("/"); folders.pop();
        let path = "";
        for (const folder of folders) { path = path ? `${path}/${folder}` : folder; if (!app.vault.getAbstractFileByPath(path)) await app.vault.createFolder(path); }
        file = await app.vault.create(change.path, change.after);
      } else {
        if (!(existing instanceof TFile)) throw new Error(`来源文件已移动或删除：${change.path}`);
        file = existing;
        await app.vault.process(file, (current) => {
          if (current !== change.before) throw new Error(`来源已变化：${change.path}`);
          return change.after;
        });
      }
      applied.push({ file, change });
    }
  } catch (error) {
    const conflicts: string[] = [];
    for (const { file, change } of applied.reverse()) {
      try {
        await app.vault.process(file, (current) => {
          if (current !== change.after) throw new Error("回退期间来源有新编辑");
          return change.before ?? "";
        });
      } catch { conflicts.push(change.path); }
    }
    throw new Error(`${error instanceof Error ? error.message : String(error)}。${conflicts.length ? `部分回退未能完成，已保留新编辑，请检查：${conflicts.join("、")}` : "本批次内容已回退，可以重新打开后重试。"}`);
  }
}
