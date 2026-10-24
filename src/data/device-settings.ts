import type { DataAdapter } from "obsidian";
import { localDeviceKey } from "./sync-device";

/** Device settings are not a cross-device business fact. This file only
 * belongs to the Obsidian profile/device that writes it; legacy plugin
 * data.json remains an immutable compatibility baseline. */
const DEVICE_ROOT = ".smart-workspace/device-state";
export function deviceStatePath(device = localDeviceKey()): string {
  if (!/^[a-z0-9-]{8,64}$/i.test(device)) throw new Error("Invalid device key");
  return `${DEVICE_ROOT}/${device}.json`;
}
export async function readDeviceSettings<T extends object>(adapter: DataAdapter): Promise<T | null> {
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

export function writeDeviceSettings<T extends object>(adapter: DataAdapter, data: T): Promise<void> {
  // Snapshot at invocation, serialize all callers sharing the atomic .tmp path.
  const serialized = JSON.stringify({ schemaVersion: 1, data }, null, 2) + "\n";
  const write = (pendingWrites.get(adapter) ?? Promise.resolve()).catch(() => {}).then(() => writeDeviceSnapshot(adapter, serialized));
  pendingWrites.set(adapter, write);
  void write.finally(() => { if (pendingWrites.get(adapter) === write) pendingWrites.delete(adapter); }).catch(() => {});
  return write;
}

async function writeDeviceSnapshot(adapter: DataAdapter, serialized: string): Promise<void> {
  for (const folder of [".smart-workspace", DEVICE_ROOT])
    if (!await adapter.exists(folder)) await adapter.mkdir(folder);
  const path = deviceStatePath();
  // The stable path belongs to one device, never another. Avoid remote
  // consumers accidentally seeing a partly written JSON on the same device.
  const temp = path + ".tmp";
  await adapter.write(temp, serialized);
  const rename = (adapter as DataAdapter & { rename?: (from: string, to: string) => Promise<void> }).rename;
  if (rename) {
    try { await rename.call(adapter, temp, path); }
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
