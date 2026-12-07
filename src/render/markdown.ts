import { MarkdownRenderChild, MarkdownRenderer, TFile } from "obsidian";
import SmartHomepagePlugin from "../main";
import { hasMeaningfulText } from "../utils/display";

const renderers = new WeakMap<HTMLElement, MarkdownRenderChild>();

export function disposeMarkdownPanes(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".smart-dossier-markdown").forEach(pane => {
    renderers.get(pane)?.unload();
    renderers.delete(pane);
  });
}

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
  const renderer = new MarkdownRenderChild(pane);
  renderers.set(pane, renderer);
  renderer.load();
  await MarkdownRenderer.render(plugin.app, content, pane, file.path, renderer);
  renderer.registerDomEvent(pane, "click", (event) => {
    const link = event.targetNode?.instanceOf(Element) ? event.targetNode.closest<HTMLAnchorElement>("a.internal-link") : null;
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
