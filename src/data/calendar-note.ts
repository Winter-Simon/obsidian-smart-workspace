import { findHeadingSection } from "../utils/markdown";

export function buildMinimalDiaryContent(date: string, todoHeading: string): string {
  return `---\n日期: ${date}\nsws_daily_state: minimal\n---\n\n${todoHeading}\n`;
}

export function isMinimalDiary(content: string): boolean {
  const frontmatterEnd = content.indexOf("---", 3);
  return frontmatterEnd > 0 && /^sws_daily_state\s*:\s*minimal\s*$/m.test(content.slice(0, frontmatterEnd));
}

export function mergeMinimalDiaryRemainder(ready: string, minimal: string, heading: string): string {
  const lines = minimal.split(/\r?\n/);
  const section = findHeadingSection(minimal, heading);
  const frontmatterEnd = minimal.startsWith("---") ? lines.findIndex((line, index) => index > 0 && line.trim() === "---") : -1;
  const remainder = lines.filter((_line, index) => {
    if (frontmatterEnd >= 0 && index <= frontmatterEnd) return false;
    if (section && index >= section.startLine && index < section.endLine) return false;
    return true;
  }).join("\n").trim();
  if (!remainder || ready.includes(remainder)) return ready;
  return `${ready.trimEnd()}\n\n${remainder}\n`;
}
