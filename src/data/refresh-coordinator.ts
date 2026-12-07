export type DirtyDomain = "diary" | "projects" | "decisions" | "habits" | "journey" | "calendar";

export interface RefreshPaths {
  diaryFolder: string;
  projectFolder: string;
  decisionFolder: string;
  reviewFolder: string;
  opinionFolder?: string;
  dailyTaskTemplatePath: string;
  journeyFilePath?: string;
  achievementDefinitionPath?: string;
  calendarInboxPath?: string;
}

interface ManagedWriteToken { expiresAt: number; remainingEvents: number; }

function normalizePath(path: string): string { return path.replace(/\\/g, "/").replace(/\/+/g, "/"); }

export class WorkspaceRefreshCoordinator {
  private domains = new Set<DirtyDomain>();
  private paths = new Set<string>();
  private managed = new Map<string, ManagedWriteToken>();

  beginManagedWrite(path: string, now = Date.now(), expectedEvents = 2): void {
    if (!path) return;
    this.managed.set(normalizePath(path), { expiresAt: now + 2000, remainingEvents: Math.max(1, expectedEvents) });
  }

  consumeManagedEvent(path: string, now = Date.now()): boolean {
    const normalized = normalizePath(path);
    const token = this.managed.get(normalized);
    if (!token) return false;
    if (token.expiresAt < now) {
      this.managed.delete(normalized);
      return false;
    }
    token.remainingEvents--;
    if (token.remainingEvents <= 0) this.managed.delete(normalized);
    return true;
  }

  mark(path: string, settings: RefreshPaths): boolean {
    const normalized = normalizePath(path);
    if (this.consumeManagedEvent(normalized)) return false;
    const inFolder = (folder?: string) => Boolean(folder) && normalized.startsWith(`${normalizePath(folder!).replace(/\/$/, "")}/`);
    const dailyTemplate = normalizePath(settings.dailyTaskTemplatePath);
    const templateFolder = dailyTemplate.split("/").slice(0, -1).join("/");
    const habitRegistry = normalizePath(`${templateFolder ? `${templateFolder}/` : ""}习惯库.md`);
    let domain: DirtyDomain | null = null;
    if (inFolder(settings.diaryFolder)) domain = "diary";
    else if (inFolder(settings.projectFolder)) domain = "projects";
    else if (inFolder(settings.decisionFolder) || inFolder(settings.reviewFolder) || inFolder(settings.opinionFolder) || normalized.startsWith(".smart-workspace/review/")) domain = "decisions";
    else if (normalized === normalizePath(settings.calendarInboxPath ?? "")) domain = "calendar";
    else if (normalized === dailyTemplate || normalized === habitRegistry) domain = "habits";
    else if (normalized === normalizePath(settings.journeyFilePath ?? "") || normalized === normalizePath(settings.achievementDefinitionPath ?? "")) domain = "journey";
    if (!domain) return false;
    this.paths.add(normalized);
    this.domains.add(domain);
    return true;
  }

  flush(): { domains: Set<DirtyDomain>; paths: Set<string> } {
    const result = { domains: new Set(this.domains), paths: new Set(this.paths) };
    this.domains.clear();
    this.paths.clear();
    return result;
  }
}

export class LazyRootRefreshState<Root, Module> {
  private modules = new Map<Root, Set<Module>>();
  private full = new Set<Root>();

  markModules(root: Root, values: Iterable<Module>): void {
    if (this.full.has(root)) return;
    const pending = this.modules.get(root) ?? new Set<Module>();
    for (const value of values) pending.add(value);
    this.modules.set(root, pending);
  }

  markFull(root: Root): void {
    this.modules.delete(root);
    this.full.add(root);
  }

  take(root: Root): { full: boolean; modules: Set<Module> } {
    const full = this.full.delete(root);
    const modules = this.modules.get(root) ?? new Set<Module>();
    this.modules.delete(root);
    return { full, modules: new Set(modules) };
  }

  remove(root: Root): void {
    this.modules.delete(root);
    this.full.delete(root);
  }
}
