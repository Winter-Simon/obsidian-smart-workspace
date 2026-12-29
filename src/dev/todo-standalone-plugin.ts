import { t } from '../i18n/messages';
import SmartHomepagePlugin from '../main';
import IsolatedTodoPlugin from './todo-plugin';
import type { ProjectCreateDraft } from '../data/project-create';
import { ProjectCreateModal } from '../actions/modals';
import { createStandaloneProject, type ProjectCreationAttempt } from './standalone-project-create';
import { includeCreatedProject } from '../data/workspace';
import { Notice, getIcon } from 'obsidian';
import { bindProjectMetadata } from '../todo/project-metadata-adapter';
import { resolveFocusProjectIcon } from '../focus/project-icon';
import type { FocusSource } from '../focus/types';
import type { SmartHomepageSettings } from '../settings/model';
declare const __SWS_BUNDLED_IMAGES__: Readonly<Record<string, string>>;
const focusAppearanceKeys = ['flashnoteFilename','flashnoteTimeStyle','flashnoteHeadings','diaryTemplatePath','projectCoverImageFolder','flashnoteEnabled','flashnoteDisplayName','quickCaptureIdentityMode','quickCaptureIdentityImagePath','focusIconMode', 'focusIconImage', 'focusOrbSize','focusOrbFollowTheme','focusOrbAppearance','focusCompactWidth','focusSidebarHeight','focusFontCjk','focusFontNumeric'] as const;
function applyFocusAppearance(target: SmartHomepageSettings, source: Partial<SmartHomepageSettings>): void {
  for (const key of focusAppearanceKeys) if (source[key] !== undefined) Object.assign(target, { [key]: source[key] });
}

/** The existing Focus and flashnote implementation runs inside the V1 plugin's
 * lifecycle and keeps using the Vault's existing Focus and diary stores. */
class EmbeddedFocusRuntime extends SmartHomepagePlugin {
  ready: Promise<void> = Promise.resolve();
  constructor(private readonly workspace: StandaloneTodoPlugin, folder: string, previous: boolean) {
    super(workspace.app, workspace.manifest);
    this.attachDesktopStorage(folder, previous);
  }

  override onload(): Promise<void> {
    this.ready = super.onload();
    return this.ready;
  }

  override recordInteractionTrace(input: Parameters<SmartHomepagePlugin['recordInteractionTrace']>[0]): void {
    this.workspace.recordInteractionTrace(input);
  }

  protected override rememberDiary(preferences: import('../notes/diary-write').DiaryPreferences): Promise<void> {
    return this.workspace.rememberDiary(preferences);
  }
  protected override hasFlashnoteDiary(): boolean { return this.workspace.hasFlashnoteDiary(); }
  protected override openFlashnoteDiarySettings(): void { this.workspace.openFocusSettingsTab('data'); }
  protected override openFocusSettings(): void { this.workspace.openFocusSettingsTab(); }

  protected override async resolveEmbeddedFocusProjectIcon(source: FocusSource): Promise<string | null> {
    if (!source.projectId) return null;
    const data = await this.workspace.ensureProjectWorkspaceData();
    return resolveFocusProjectIcon(source.projectId, bindProjectMetadata(data.projects), getIcon);
  }

  override async loadData(): Promise<unknown> {
    return this.workspace.readEmbeddedFocusSettings();
  }

  override async loadSettings(): Promise<void> {
    await super.loadSettings();
    const display = this.workspace.workspaceSettings();
    this.settings.uiLanguage = display.uiLanguage;
    this.settings.accentColor = display.accentColor;
    this.settings.flashnoteDisplayName = display.flashnoteDisplayName;
    this.settings.diaryFolder = display.diaryFolder;
    this.settings.diaryLocation = display.diaryLocation;
    this.settings.diaryConfirmation = display.diaryConfirmation;
    this.settings.projectFolder = this.workspace.visualProfile.appearance.projectFolder ?? this.settings.projectFolder;
    applyFocusAppearance(this.settings, this.workspace.visualProfile.appearance);
  }
}

export default class StandaloneTodoPlugin extends IsolatedTodoPlugin {
  private embeddedFocus: EmbeddedFocusRuntime | null = null;
  readonly standalone = true;
  private createModal: ProjectCreateModal | null = null;
  private pendingCreate: Promise<void> | null = null;
  override readonly openProjectCreation = () => {
    if (this.createModal || this.pendingCreate) return;
    const projects = this.projectWorkspaceData?.projects ?? [];
    const projectFolder = this.workspaceSettings().projectFolder;
    const root = projectFolder + '/';
    const folders = projects.map(p => p.file.path.slice(0, p.file.path.lastIndexOf('/')))
      .filter(path => path.startsWith(root)).map(path => path.slice(root.length));
    const modal = new ProjectCreateModal(this.app, {
      allowRoot: true, rootLabel: projectFolder, types: [...new Set(projects.map(p => p.type))],
      folders: [...new Set(folders)], coverFolder: this.workspaceSettings().projectCoverImageFolder,
    }, async value => {
      const task = save(value);
      this.pendingCreate = task;
      const flush = () => task;
      this.flushers.add(flush);
      try { await task; } finally { this.flushers.delete(flush); this.pendingCreate = null; }
    });
    const attempt: ProjectCreationAttempt = {};
    const save = async (value: ProjectCreateDraft) => {
      const data = await this.ensureProjectWorkspaceData();
      if (this.createModal !== modal) return;
      const file = await createStandaloneProject(this.app, projectFolder, value, attempt);
      try {
        await includeCreatedProject(this.app, this.projectSettings, data, file);
        this.notifyProjectViews();
        new Notice(t('projects.created', { name: file.basename }));
      } catch (error) {
        // Creation is verified. Do not treat a refresh failure as a retryable save.
        new Notice(t('projects.createRefreshFailed', { path: file.path }));
        console.error('[Smart WorkSpace] project projection failed', error);
      }
    };
    this.createModal = modal;
    modal.onClose = () => { if (this.createModal === modal) this.createModal = null; };
    modal.open();
  };

  override onunload(): void {
    this.createModal?.close();
    super.onunload();
  }

  protected override get ownsFocusRuntime(): boolean { return true; }

  readEmbeddedFocusSettings(): Promise<unknown> { return this.readFocusSettingsFallback(); }

  override get legacyProjectHost(): SmartHomepagePlugin | null { return this.embeddedFocus; }

  protected override validateFocusRuntime(): void {
    const plugins = (this.app as unknown as {
      plugins: { enabledPlugins: Set<string>; plugins: Record<string, unknown> };
    }).plugins;
    if (['smart-workspace', 'sws-todo-v1-local', 'sws-todo-v1-test'].some(id => plugins.enabledPlugins.has(id) || plugins.plugins[id]))
      throw new Error('独立工作台需要先停用旧 Smart WorkSpace，避免同时运行两个 Focus 引擎。');
  }

  protected override async startFocusRuntime(): Promise<void> {
    // Native Windows notifications and the capture window need file paths.
    // Community installations receive just main.js, manifest.json and styles.css.
    const folder = (this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`) + '/assets';
    const adapter = this.app.vault.adapter;
    if (!await adapter.exists(folder)) await adapter.mkdir(folder);
    for (const [name, encoded] of Object.entries(__SWS_BUNDLED_IMAGES__)) {
      const path = folder + '/' + name;
      if (!(await adapter.stat(path))?.size) {
        const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
        await adapter.writeBinary(path, bytes.buffer);
      }
    }
    const storage = this.portable!.workspace.disk;
    const host = new EmbeddedFocusRuntime(this, storage.localRoot, storage.hasPrevious);
    this.embeddedFocus = host;
    this.addChild(host);
    host.load();
    try {
      await host.ready;
    } catch (error) {
      this.removeChild(host);
      this.embeddedFocus = null;
      await host.backgroundShutdown;
      throw error;
    }
  }

  protected override stopFocusRuntime(): Promise<void> {
    const host = this.embeddedFocus;
    if (!host) return Promise.resolve();
    this.embeddedFocus = null;
    this.removeChild(host);
    return host.backgroundShutdown;
  }

  protected override onWorkspaceSettingsChanged(): void {
    if (this.embeddedFocus) {
      const { diaryFolder, diaryLocation, diaryConfirmation, projectFolder, accentColor } = this.workspaceSettings();
      Object.assign(this.embeddedFocus.settings, { diaryFolder, diaryLocation, diaryConfirmation, projectFolder, accentColor });
      const wasEnabled = this.embeddedFocus.settings.flashnoteEnabled;
      applyFocusAppearance(this.embeddedFocus.settings, this.visualProfile.appearance);
      if (wasEnabled !== this.embeddedFocus.settings.flashnoteEnabled) this.embeddedFocus.syncFlashnoteShortcut();
      this.embeddedFocus.refreshFocusPresentation();
    }
  }
}
