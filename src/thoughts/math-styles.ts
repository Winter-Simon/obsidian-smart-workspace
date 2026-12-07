/** MathJax injects separate style elements for CHTML and SVG output.
 * A Thought BrowserWindow uses a data: document and does not share either.
 */
export function collectThoughtMathStyles(doc: Pick<Document,"querySelectorAll">): string {
  const styles=Array.from(doc.querySelectorAll("style")) as HTMLStyleElement[];
  return styles.filter(style=>{
    const id=style.id || "";
    const css=style.textContent || "";
    return /^MJX-|^MathJax/i.test(id) ||
      (css.includes("mjx-container") && /(?:\bmjx-\w+|@font-face)/.test(css));
  }).map(style=>style.textContent || "").filter(Boolean).join("\n");
}
