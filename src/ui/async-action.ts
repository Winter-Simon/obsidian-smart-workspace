import { Notice } from "obsidian";

/** DOM event dispatch does not await listeners. Surface an action failure in the UI. */
export function handleAsyncAction<Args extends unknown[]>(action: (...args: Args) => Promise<unknown>): (...args: Args) => void {
  return (...args) => {
    void action(...args).catch((error: unknown) => {
      new Notice(error instanceof Error ? error.message : "操作失败，请重试。");
    });
  };
}
