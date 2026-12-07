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


export function closeoutExampleMaterials(): CloseoutMaterial[] { return []; }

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
