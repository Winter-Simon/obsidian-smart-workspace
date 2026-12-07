import { isRendererRecord } from "./desktop-runtime";

export function assertFrontmatter(value: unknown): asserts value is Record<string, unknown> {
  if (!isRendererRecord(value)) throw new Error("笔记属性应为键值表，未修改笔记。");
}
