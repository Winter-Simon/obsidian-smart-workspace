import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";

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

/** Insert a real blank separator in the Markdown document as soon as a user
 * completes '- ' after a paragraph. This is an atomic, undoable edit. It
 * prevents a hidden Setext heading in the saved file, not just the UI.
 */
export function thoughtPendingListBoundary(
  state: EditorState, from: number, to: number, inserted: string
): TransactionSpec | null {
  if (from !== to || state.selection.ranges.length !== 1) return null;
  const line = state.doc.lineAt(from);
  if (line.number <= 1 || !state.doc.line(line.number - 1).text.trim()) return null;
  if (inserted === " " && /^[ \t]{0,3}-$/.test(line.text) && from === line.to &&
      isProvisionalSetextList(state, state.doc.line(line.number - 1).from, line.to)) {
    return { changes: [{from: line.from, insert: "\n"}, {from, insert: inserted}],
      selection: {anchor: from + inserted.length + 1} };
  }
  // Pasting a complete empty list marker into a fresh line has the same
  // ambiguity; keep it a list in the canonical Markdown as well.
  if (inserted === "- " && line.text.length === 0 && from === line.from) {
    return {changes: {from, insert: "\n" + inserted},
      selection: {anchor: from + inserted.length + 1}};
  }
  return null;
}
