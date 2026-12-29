import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

/** A pending unordered-list marker has exactly the same CommonMark parse as
 * a Setext level-two underline when it immediately follows a paragraph.
 * Treat one or two dashes as provisional while the user is still typing;
 * a completed '---' underline keeps the ordinary Markdown meaning.
 */
export function isProvisionalSetextList(state: EditorState, from: number, to: number): boolean {
  const end = state.doc.lineAt(Math.max(from, to - 1));
  if (end.number < 2 || !/^[ \t]{0,3}-{1,2}[ \t]*$/.test(end.text)) return false;
  const previous = state.doc.line(end.number - 1);
  if (!previous.text.trim()) return false;
  const node = syntaxTree(state).resolveInner(end.from, 1);
  for (let parent: typeof node | null = node; parent; parent = parent.parent) {
    if (parent.name === "SetextHeading2" && parent.from === from) return true;
  }
  return false;
}
