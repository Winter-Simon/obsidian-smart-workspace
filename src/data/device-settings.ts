import type { DataAdapter } from "obsidian";
import { localDeviceKey } from "./sync-device";
import { rename as renameFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';

/** Device settings are not a cross-device business fact. This file only
 * belongs to the Obsidian profile/device that writes it; legacy plugin
 * data.json remains an immutable compatibility baseline. */
const DEVICE_ROOT = ".smart-workspace/device-state";
interface DeviceStorage { read():object|null; write(data:object):void; }
const localHosts = new WeakMap<DataAdapter,DeviceStorage>();
/** Portable hosts keep browser keys, shortcuts and other device settings
 * outside the vault, even when a user copies all hidden folders. */
export function bindLocalDeviceStorage(adapter:DataAdapter, storage:DeviceStorage):void {
  localHosts.set(adapter,storage);
}
export function deviceStatePath(device = localDeviceKey()): string {
  if (!/^[a-z0-9-]{8,64}$/i.test(device)) throw new Error("Invalid device key");
  return `${DEVICE_ROOT}/${device}.json`;
}
export async function readDeviceSettings<T extends object>(adapter: DataAdapter): Promise<T | null> {
  const local=localHosts.get(adapter);
  if (local) return local.read() as T|null;
  const path = deviceStatePath();
  if (!await adapter.exists(path)) return null;
  let payload: { schemaVersion: number; data: T };
  try { payload = JSON.parse(await adapter.read(path)) as typeof payload; }
  catch { throw new Error("本机 Smart WorkSpace 设置损坏，请保留 device-state 文件后再恢复。"); }
  if (payload.schemaVersion !== 1 || !payload.data || typeof payload.data !== "object")
    throw new Error("本机 Smart WorkSpace 设置格式不受支持，请保留原文件。");
  return payload.data;
}
const pendingWrites = new WeakMap<DataAdapter, Promise<void>>();

/** Device snapshots may contain only Focus preferences. Retain the other
 * settings from the original profile while giving device values precedence. */
export function mergeFocusHostSettings<T extends { settings?: object }>(legacy: T | null, device: T | null): T | null {
  if (!legacy || !device) return device ?? legacy;
  return { ...legacy, ...device, settings: { ...legacy.settings, ...device.settings } };
}

export const FOCUS_HOST_SETTING_KEYS = [
  'globalFlashnoteShortcutEnabled', 'globalFlashnoteShortcut', 'globalFocusShortcutEnabled', 'globalFocusShortcut',
  'focusDefaultMode', 'focusClassicMinutes', 'focusPomodoroMinutes', 'focusShortBreakMinutes',
  'focusLongBreakMinutes', 'focusLongBreakEvery', 'focusAutoStartBreak', 'focusAutoStartNext',
  'focusStopwatchStandMinutes', 'focusStopwatchRestMinutes', 'focusStopwatchReferenceMinutes', 'focusJournalMode', 'focusJournalRule',
  'smartFocusEnabled', 'smartFocusAllowedApps', 'smartFocusAllowedSites', 'smartFocusGraceMs',
  'smartFocusDeniedApps', 'smartFocusDeniedSites',
  'smartFocusCatalog',
  'smartFocusBrowserKey',
  'focusFloatEnabled', 'focusFloatTopmost', 'focusFloatRememberPosition', 'focusFloatPosition',
  'focusFloatDensity', 'focusFloatDefaultDensity', 'focusFloatLastMiniDensity', 'focusFloatDockSide',
  'focusDisplayGlyph', 'focusFontDisplay', 'focusFontCjk', 'focusFontLatin',
  'focusIconMode', 'focusIconImage', 'focusOrbSize', 'focusOrbFollowTheme', 'focusOrbAppearance', 'focusCompactWidth', 'focusSidebarHeight', 'focusFontNumeric',
] as const;

/** Read/merge inside the same device write queue. Only named Host preferences
 * can change; all unrelated fields come from the latest disk payload. */
export function patchFocusHostDeviceSettings(adapter: DataAdapter, values: object): Promise<void> {
  const snapshot = structuredClone(values) as Record<string, unknown>;
  const write = (pendingWrites.get(adapter) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const previous = await readDeviceSettings<Record<string, unknown>>(adapter) ?? {};
    const settings = previous.settings && typeof previous.settings === 'object' && !Array.isArray(previous.settings)
      ? { ...previous.settings as Record<string, unknown> } : {};
    for (const key of FOCUS_HOST_SETTING_KEYS) {
      if (!Object.hasOwn(snapshot, key)) continue;
      if (snapshot[key] === undefined) delete settings[key];
      else settings[key] = snapshot[key];
    }
    await writeHostDeviceSnapshot(adapter, JSON.stringify({ schemaVersion: 1, data: { ...previous, settings } }, null, 2) + '\n');
  });
  pendingWrites.set(adapter, write);
  void write.finally(() => { if (pendingWrites.get(adapter) === write) pendingWrites.delete(adapter); }).catch(() => {});
  return write;
}

/** Host shortcut updates must never fall back to an in-place stable-file write.
 * A rename may report an error after committing: inspect the stable bytes before
 * returning failure, so the shortcut registration and restart state agree. */
async function writeHostDeviceSnapshot(adapter: DataAdapter, serialized: string): Promise<void> {
  const profile=localHosts.get(adapter);
  if (profile) return profile.write((JSON.parse(serialized) as { data: object }).data);
  const local = adapter as DataAdapter & { getBasePath?(): string; getFullPath?(path: string): string };
  // Obsidian's desktop adapter rejects rename over an existing target. The OS
  // primitive replaces the device-owned file atomically on the same volume.
  const rename = local.getBasePath && local.getFullPath ? async (from: string, to: string) => {
    const root = resolve(local.getBasePath!());
    const inside = (path: string) => {
      const full = resolve(local.getFullPath!(path));
      const child = relative(root, full);
      if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('Device settings path escapes Vault');
      return full;
    };
    await renameFile(inside(from), inside(to));
  } : adapter.rename?.bind(adapter);
  if (typeof rename !== 'function') throw new Error('本机设置不支持原子保存，已保留原设置。');
  for (const folder of ['.smart-workspace', DEVICE_ROOT])
    if (!await adapter.exists(folder)) await adapter.mkdir(folder);
  const path = deviceStatePath(), temp = path + '.tmp';
  const previous = await adapter.exists(path) ? await adapter.read(path) : null;
  try {
    await adapter.write(temp, serialized);
    if (await adapter.read(temp) !== serialized) throw new Error('本机设置临时文件验证失败');
    try { await rename(temp, path); }
    catch (error) {
      if (await adapter.read(path).catch(() => null) !== serialized) throw error;
    }
    // Retry a transient read before reporting an already-committed write failed.
    let confirmed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { confirmed = await adapter.read(path) === serialized; } catch { /* retry */ }
      if (confirmed) return;
    }
    throw new Error('本机设置保存验证失败');
  } catch (error) {
    // If publication reached disk but verification failed, restore the prior
    // snapshot through the same atomic primitive before the Bridge rolls back.
    const current = await adapter.exists(path) ? await adapter.read(path) : null;
    if (current === serialized) {
      if (previous === null) await adapter.remove(path);
      else { await adapter.write(temp, previous); await rename(temp, path); }
    } else if (current !== previous) {
      throw new Error('本机设置出现未知写入状态，已保留文件供恢复。', { cause: error });
    }
    if ((await adapter.exists(path) ? await adapter.read(path) : null) !== previous)
      throw new Error('本机设置恢复验证失败，已保留文件供恢复。', { cause: error });
    throw error;
  } finally {
    // Cleanup failure cannot turn a confirmed stable-file commit into failure.
    try { if (await adapter.exists(temp)) await adapter.remove(temp); } catch { /* stale temp is overwritten on retry */ }
  }
}

export function writeDeviceSettings<T extends object>(adapter: DataAdapter, data: T): Promise<void> {
  // Snapshot at invocation, serialize all callers sharing the atomic .tmp path.
  const serialized = JSON.stringify({ schemaVersion: 1, data }, null, 2) + "\n";
  const write = (pendingWrites.get(adapter) ?? Promise.resolve()).catch(() => {}).then(() => writeDeviceSnapshot(adapter, serialized));
  pendingWrites.set(adapter, write);
  void write.finally(() => { if (pendingWrites.get(adapter) === write) pendingWrites.delete(adapter); }).catch(() => {});
  return write;
}

async function writeDeviceSnapshot(adapter: DataAdapter, serialized: string): Promise<void> {
  const profile=localHosts.get(adapter);
  if (profile) return profile.write((JSON.parse(serialized) as { data: object }).data);
  for (const folder of [".smart-workspace", DEVICE_ROOT])
    if (!await adapter.exists(folder)) await adapter.mkdir(folder);
  const path = deviceStatePath();
  // The stable path belongs to one device, never another. Avoid remote
  // consumers accidentally seeing a partly written JSON on the same device.
  const temp = path + ".tmp";
  await adapter.write(temp, serialized);
  if (typeof adapter.rename === 'function') {
    try { await adapter.rename(temp, path); }
    catch {
      await adapter.write(path, serialized);
      await adapter.remove(temp);
    }
  } else {
    await adapter.write(path, serialized);
    await adapter.remove(temp);
  }
  if (await adapter.read(path) !== serialized)
    throw new Error("本机设置保存验证失败，请勿删除原数据。");
}
