/** Remove a chapter number only in the Inspector's visible Thought heading. */
export function stripThoughtDisplayOrdinal(title: string): string {
  return title.replace(/^\s*\d+(?:\.\d+)+(?:[.、])?\s+(?=\S)/u, "");
}
