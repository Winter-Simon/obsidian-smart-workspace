import type { ChangeDesc, Text } from "@codemirror/state";
import type { ThoughtRenderedBlock } from "./markdown";

/**
 * Retain a rendered block only if a transaction edits strictly outside its
 * source span. An insertion exactly at either boundary also invalidates it:
 * leaving a block widget at the old end forces new text onto a second line
 * until the asynchronous Markdown preview arrives.
 */
export function mapUnchangedThoughtPreviews(
  blocks: readonly ThoughtRenderedBlock[],
  changes: ChangeDesc,
  doc: Text
): ThoughtRenderedBlock[] {
  const edited: { from: number; to: number }[] = [];
  changes.iterChangedRanges((fromA, toA) => {
    edited.push({ from: fromA, to: toA });
  });
  return blocks.flatMap((block) => {
    // Inclusive boundary check is critical for zero-width insertions.
    if (edited.some((range) => range.from <= block.to && range.to >= block.from)) return [];
    const from = changes.mapPos(block.from, 1);
    const to = changes.mapPos(block.to, -1);
    return to > from && to <= doc.length && doc.sliceString(from, to) === block.source
      ? [{ ...block, from, to }]
      : [];
  });
}
