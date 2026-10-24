import type { CloseoutMaterial, CloseoutMaterialGroup } from "./closeout-materials";

export interface CloseoutAutodraft {
  text: string;
  materialIds: string[];
}

/** Only describe what the existing source proves. Never turn an unfinished task into an accomplishment. */
export function closeoutSentence(material: CloseoutMaterial): string | null {
  const title = material.title.replace(/\s+/g, " ").trim().replace(/[。！!；;]+$/, "");
  if (!title) return null;
  const name = title.slice(0, 140);
  switch (material.kind) {
    case "todo":
      return material.status === "已完成" ? `今天完成了「${name}」。` : null;
    case "project":
      return `今天推进了${material.status ? `「${material.status}」项目中的` : ""}「${name}」。`;
    case "focus": {
      const count = /^(\d+)\s*次专注/.exec(material.status ?? "")?.[1];
      return `今天围绕「${name}」进行了${count ? `${count} 次` : ""}专注。`;
    }
    case "thought":
      return `今天围绕「${name}」留下了思考。`;
    case "flashnote":
      return `今天记下了「${name}」。`;
  }
}

/** Source order favors completed actions. Cap the starting manuscript, not the available material drawer. */
export function buildCloseoutAutodraft(groups: readonly CloseoutMaterialGroup[], limit = 6): CloseoutAutodraft {
  const priority = ["project", "todo", "focus", "thought", "flashnote"] as const;
  const candidates = priority.flatMap((kind) => groups.filter((group) => group.kind === kind).flatMap((group) => group.items));
  const sentences: string[] = [];
  const materialIds: string[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (sentences.length >= limit) break;
    const sentence = closeoutSentence(item);
    if (!sentence) continue;
    const signature = item.title.replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();
    if (!signature || seen.has(signature)) continue;
    seen.add(signature);
    sentences.push(sentence);
    materialIds.push(item.id);
  }
  return { text: sentences.join("\n\n"), materialIds };
}


/** Test-vault-only, transient coverage of every currently supported closeout material kind.
 *  IDs can never collide with real source IDs. No journal or sidecar writes are performed. */
export function closeoutExampleMaterials(): CloseoutMaterial[] {
  return [
    // 浮记：独立记录、观察与无时间记录；Focus 自动事实归专注。
    { id: "example:flashnote:idea", kind: "flashnote", title: "11:08 想到了一个更直接的角动量图像", time: "11:08" },
    { id: "example:flashnote:observation", kind: "flashnote", title: "测量仪器校准时发现温度漂移", time: "15:24" },
    { id: "example:flashnote:comparison", kind: "flashnote", title: "比较了两种分块对角化的思路", time: "17:35" },
    { id: "example:flashnote:untimed", kind: "flashnote",
      title: "灵感：把每日进度与学习记录分开，让复盘只保留真正值得回看的事" },

    // 思论：多段落、换行/长原文、短想法、带小标题的记录。
    { id: "example:thought:quantum", kind: "thought", title: "为什么选择本征基能够简化问题",
      subtitles: ["对称性", "分块对角化"],
      body: "先找出与哈密顿量对易的算符，再使用它们的本征空间分解希尔伯特空间。\n\n在每个不变子空间中求解会降低矩阵的耦合程度，并不意味着原本的坐标表象消失。" },
    { id: "example:thought:experiment", kind: "thought", title: "实验数据与误差的思考",
      subtitles: ["测量", "系统误差"],
      body: "应该区分测量误差、系统漂移与理论假设的不确定性。\n\n记录环境温度、仪器零点与采样条件，分析时才有条件追查偏差来源。" },
    { id: "example:thought:short", kind: "thought", title: "重新理解量子力学中的态与表象",
      body: "表象改变的是描述态的坐标，不是物理态本身。" },
    { id: "example:thought:long", kind: "thought", title: "球谐函数为什么能用于分离变量",
      body: "问题：中心势具有三维旋转不变性，为何选择角动量本征函数而非直接在直角坐标中求解？\n\n观察一：角动量的本征函数为角向自由度提供了更适合的基。\n\n观察二：哈密顿量与角动量平方对易，使得不同角动量扇区可以分别处理。\n\n下一步：用有限维块对角矩阵写出对应关系，再回到球坐标中的径向方程。" },

    // 待办：完成/未完成两种事实，覆盖简短及跨行标题。
    { id: "example:todo:completed", kind: "todo", title: "整理角动量对易关系", status: "已完成" },
    { id: "example:todo:planned", kind: "todo", title: "复核实验室记录", status: "今日要事" },
    { id: "example:todo:done-long", kind: "todo",
      title: "核对球谐函数展开推导，补充不同基之间的变换步骤与备注", status: "已完成" },
    { id: "example:todo:pending-long", kind: "todo", title: "整理明日实验中待检查的温度与磁场参数", status: "今日要事" },

    // 项目：只有实际推进过的行动才进入该类素材。
    { id: "example:project:theory", kind: "project", title: "梳理球谐函数的本征值推导", status: "示例项目Ⅱ" },
    { id: "example:project:experiment", kind: "project", title: "更新超导测量实验步骤", status: "凝聚态实验" },
    { id: "example:project:analysis", kind: "project", title: "完成测量数据初步清洗与绘图", status: "低温测量" },
    { id: "example:project:notes", kind: "project", title: "整理实验报告中的方法与结果结构", status: "学术写作" },

    // 专注：单次、番茄钟多次、长时专注、无备注的真实可出现状态。
    { id: "example:focus:pomodoro", kind: "focus", title: "量子力学复习", status: "2 次专注",
      body: "09:30 番茄钟 25 分钟 · 球谐函数\n10:15 番茄钟 25 分钟 · 角动量对易" },
    { id: "example:focus:session", kind: "focus", title: "凝聚态论文精读", status: "1 次专注",
      body: "16:20 专注 45 分钟 · 记录实验方法与主要结论" },
    { id: "example:focus:multi", kind: "focus", title: "实验报告整理", status: "3 次专注",
      body: "13:10 番茄钟 25 分钟 · 整理表格\n13:50 番茄钟 25 分钟 · 核对图注\n14:30 番茄钟 25 分钟 · 校对结果段落" },
    { id: "example:focus:no-note", kind: "focus", title: "晨间阅读", status: "1 次专注" }
  ];
}

/** Remove only a uniquely identifiable, unchanged, whole paragraph managed by the UI.
 * If the user edited or duplicated it, preserve their text and just unlink the source. */
export function removeManagedCloseoutParagraph(record: string, sentence: string): string {
  if (!sentence) return record;
  const hits: number[] = [];
  for (let index = record.indexOf(sentence); index !== -1; index = record.indexOf(sentence, index + sentence.length)) {
    const before = index === 0 || record.slice(index - 2, index) === "\n\n";
    const end = index + sentence.length;
    const after = end === record.length || record.slice(end, end + 2) === "\n\n";
    if (before && after) hits.push(index);
  }
  if (hits.length !== 1) return record;
  const position = hits[0];
  const end = position + sentence.length;
  if (position > 0) return record.slice(0, position - 2) + record.slice(end);
  return record.slice(end + (record.slice(end, end + 2) === "\n\n" ? 2 : 0));
}

/** Never require rewriting a title supplied by a trusted existing material owner. */
export function closeoutEventTitle(material: CloseoutMaterial): string {
  const title = material.title.replace(/\s+/g, " ").trim().slice(0, 100);
  if (!title) return "";
  if (material.kind === "todo" && material.status === "已完成") return `完成：${title}`;
  if (material.kind === "project") return `推进：${title}`;
  if (material.kind === "focus") return `专注：${title}`;
  return title;
}
