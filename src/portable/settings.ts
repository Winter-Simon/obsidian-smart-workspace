import { canonical } from '../todo/model';
import { normalizeReminderData } from '../todo/reminder-config';
import { normalizeSmartFocusCatalog } from '../focus/smart-focus-catalog';
import { CATALOG, PortableError, SETTINGS, TRIAL_ROOT } from './format';
import type { PortableWorkspace } from './workspace';
import type { DataAdapter } from 'obsidian';
import { bindLocalDeviceStorage } from '../data/device-settings';
import { normalizeDiaryFolder } from '../settings/diary-folder';
import { isBrandingImagePath } from '../data/branding';

type Data = Record<string, unknown>;
const plain = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {};
const inheritedPaths = ['projectFolder', 'projectCoverImageFolder', 'diaryTemplatePath', 'flashnoteFilename'] as const;
const fields = [...inheritedPaths, 'diaryLocation', 'diaryFolder', 'quickCaptureIdentityImagePath', 'quickCaptureIdentityMode'] as const;

/** Older installations sometimes resolved project paths from the embedded
 * host. Respect explicit workspace choices, then per-device and host defaults.
 * Never import the host's unrelated preferences into the business stream. */
export function withInheritedPaths(data: Data, device: unknown): Data {
  const settings = { ...plain(plain(data.focusSettingsFallback).settings), ...plain(plain(device).settings) };
  const appearance = { ...plain(data.activeWorkspaceAppearance) };
  for (const key of inheritedPaths) {
    if (appearance[key] !== undefined) continue;
    const value = normalizeDiaryFolder(settings[key]);
    if (value) appearance[key] = value;
  }
  const identity = normalizeDiaryFolder(settings.quickCaptureIdentityImagePath);
  if (identity && isBrandingImagePath(identity)) {
    appearance.quickCaptureIdentityImagePath ??= identity;
    appearance.quickCaptureIdentityMode ??= settings.quickCaptureIdentityMode;
  }
  return { ...data, activeWorkspaceAppearance: appearance };
}
function paths(appearance: Data): Data {
  const result: Data = {};
  for (const key of fields) {
    const value = appearance[key];
    if (value === undefined) continue;
    if (
      typeof value !== 'string' ||
      /[\\:\0]/.test(value) ||
      (value && value.split('/').some((p) => !p || p === '..' || p === '.')) ||
      (key === 'diaryLocation' && !['root', 'custom', 'obsidian'].includes(value)) ||
      (key === 'quickCaptureIdentityMode' && !['default', 'custom', 'hidden'].includes(value)) ||
      (key === 'quickCaptureIdentityImagePath' && !!value && (
        !isBrandingImagePath(value) || normalizeDiaryFolder(value) !== value ||
        value.split('/').some(segment => segment.startsWith('.') || /[ .]$/.test(segment)) ||
        value.split('/')[0].toLowerCase() === TRIAL_ROOT.toLowerCase()
      ))
    )
      throw new PortableError('invalid');
    result[key] = value;
  }
  return result;
}
function reminderFacts(raw: unknown) {
  const { overrides, deliveries, systemDeliveries } = normalizeReminderData(raw);
  // A malformed persisted receipt must not disappear and allow re-delivery.
  for (const [key, kept] of Object.entries({ overrides, deliveries, systemDeliveries })) {
    const source = plain(raw)[key];
    if (
      source !== undefined &&
      (!source ||
        typeof source !== 'object' ||
        Array.isArray(source) ||
        Object.keys(source).length !== Object.keys(kept).length)
    )
      throw new PortableError('invalid');
  }
  return { overrides, deliveries, systemDeliveries };
}
export function portableSettings(value: Data): string {
  return canonical({
    version: 1,
    paths: paths(plain(value.activeWorkspaceAppearance)),
    reminders: reminderFacts(value.sw020Reminders),
  });
}
export function validateSettings(raw: string): void {
  const data = JSON.parse(raw) as Data;
  if (portableSettings({ activeWorkspaceAppearance: data.paths, sw020Reminders: data.reminders }) !== raw)
    throw new PortableError('invalid');
}
export function localSettings(value: Data): Data {
  const appearance = { ...plain(value.activeWorkspaceAppearance) };
  for (const key of fields) delete appearance[key];
  const { overrides, deliveries, systemDeliveries, ...localReminders } = plain(value.sw020Reminders);
  return { ...value, activeWorkspaceAppearance: appearance, sw020Reminders: localReminders };
}
export function loadPreferences(workspace: PortableWorkspace, initial: Data): Data {
  const saved = workspace.disk.readPreferences();
  const local = saved ?? localSettings(initial);
  if (!saved) workspace.disk.savePreferences(local);
  const facts = JSON.parse(workspace.get(SETTINGS)!) as { paths: Data; reminders: Data };
  return {
    ...local,
    activeWorkspaceAppearance: { ...plain(local.activeWorkspaceAppearance), ...facts.paths },
    sw020Reminders: {
      ...plain(local.sw020Reminders),
      ...facts.reminders,
      version: 1,
      ...(workspace.asyncMode
        ? { systemDeliveries: plain(local.sw020Reminders).systemDeliveries ?? facts.reminders.systemDeliveries }
        : {}),
    },
  };
}
export function savePreferences(workspace: PortableWorkspace, value: Data): void {
  const local = localSettings(value);
  let shared = value;
  if (workspace.asyncMode) {
    // Receipts for desktop notifications are private to each device.
    const systemDeliveries = plain(value.sw020Reminders).systemDeliveries ?? {};
    local.sw020Reminders = { ...plain(local.sw020Reminders), systemDeliveries };
    const original = JSON.parse(workspace.get(SETTINGS)!).reminders;
    const disk = workspace.disk;
    shared = {
      ...value,
      sw020Reminders: {
        ...plain(value.sw020Reminders),
        systemDeliveries: original.systemDeliveries,
        ...(disk.asyncMode && !disk.owner ? { deliveries: original.deliveries } : {}),
      },
    };
  }
  const next = portableSettings(shared);
  workspace.put(SETTINGS, next, undefined, { name: 'preferences.json', raw: JSON.stringify(local) });
}
export function portableCatalog(value: unknown): string {
  return canonical(normalizeSmartFocusCatalog(value));
}
export function initialCatalog(data: Data, device: unknown): string | undefined {
  const catalog =
    plain(plain(device).settings).smartFocusCatalog ??
    plain(plain(data.focusSettingsFallback).settings).smartFocusCatalog;
  return catalog === undefined ? undefined : portableCatalog(catalog);
}
export function readCatalog(workspace: PortableWorkspace) {
  const raw = workspace.get(CATALOG);
  return raw === undefined ? undefined : normalizeSmartFocusCatalog(JSON.parse(raw));
}

export function attachDevice(adapter: DataAdapter, workspace: PortableWorkspace): void {
  bindLocalDeviceStorage(adapter, {
    read() {
      const raw = workspace.disk.readPrivate('device.json');
      const local = raw === undefined ? {} : plain(JSON.parse(raw));
      const catalog = readCatalog(workspace);
      if (!catalog) return raw === undefined ? null : local;
      return { ...local, settings: { ...plain(local.settings), smartFocusCatalog: catalog } };
    },
    write(data) {
      const { smartFocusCatalog, ...settings } = plain(plain(data).settings);
      const local = JSON.stringify({ ...data, settings });
      if (smartFocusCatalog !== undefined) {
        const raw = portableCatalog(smartFocusCatalog);
        if (workspace.get(CATALOG) !== undefined || raw !== portableCatalog({}))
          return workspace.put(CATALOG, raw, undefined, { name: 'device.json', raw: local });
      }
      workspace.disk.savePrivate('device.json', local);
    },
  });
}
