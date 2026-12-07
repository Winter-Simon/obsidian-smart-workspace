import { MarkdownRenderer, TFile } from "obsidian";
import SmartHomepagePlugin from "../main";
import { hasMeaningfulText } from "../utils/display";

export async function renderMarkdownPane(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  markdown: string,
  file: TFile,
  className = ""
): Promise<HTMLElement> {
  const pane = parent.createDiv(`smart-dossier-markdown markdown-rendered${className ? ` ${className}` : ""}`);
  const content = markdown.trim();
  if (!hasMeaningfulText(content)) {
    pane.createDiv("smart-homepage-empty").setText("暂无正文。");
    return pane;
  }
  await MarkdownRenderer.render(plugin.app, content, pane, file.path, plugin);
  pane.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a.internal-link") : null;
    if (!link) return;
    const linkpath = link.dataset.href || link.getAttribute("href") || "";
    const target = plugin.app.metadataCache.getFirstLinkpathDest(linkpath, file.path);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    void plugin.openFile(target);
  }, { capture: true });
  return pane;
}

export function withoutFrontmatter(source: string): string {
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}
