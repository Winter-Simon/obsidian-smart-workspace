import { lstatSync, readdirSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { clearInterval, clearTimeout, setTimeout, setInterval } from 'node:timers';
import { PORTABLE_ROOT, PREVIEW_ROOT, TRIAL_ROOT } from './format';
import { EXCHANGE_PATHS } from './shared';
import { hasStandardExchange } from './directory';

// Hidden files are not guaranteed to raise Vault events. Observe a bounded
// set of directories, with no recursive vault scan or writes. Changes and
// timestamps are wake-ups only. The full verifier decides what can be used.
const HISTORY = PORTABLE_ROOT + '/history';
const exchanges = Object.values(EXCHANGE_PATHS);
export function observeWorkspace(
  root: string,
  inspect: (filesChanged: boolean) => Promise<void>,
  needsRepair: () => boolean = () => false
) {
  const watchers = new Map<string, { handle: FSWatcher; file: bigint }>();
  let closed = false,
    running = false;
  let pending: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fingerprint = '';
  let protectedParts = '';
  let fileEvent = false;
  function request(delay = 270) {
    if (closed) return;
    if (running) {
      pending = Math.min(pending ?? delay, delay);
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (closed) return;
      running = true;
      const changed = connect() || fileEvent;
      fileEvent = false;
      void inspect(changed)
        .catch((error) => console.error('[Smart WorkSpace] Could not refresh workspace', error))
        .finally(() => {
          running = false;
          if (pending !== undefined) {
            const delay = pending;
            pending = undefined;
            request(delay);
          }
        });
    }, delay);
    timer.unref();
  }
  function connect() {
    const stamps: string[] = [];
    const parts: string[] = [];
    const recovering = needsRepair();
    let hasRoot = false;
    for (const name of ['', PORTABLE_ROOT, HISTORY, PREVIEW_ROOT, TRIAL_ROOT, ...exchanges]) {
      if (name.startsWith(PORTABLE_ROOT + '/') && !hasRoot) {
        watchers.get(name)?.handle.close();
        watchers.delete(name);
        continue;
      }
      const folder = join(root, name);
      const current = watchers.get(name);
      try {
        const info = lstatSync(folder, { bigint: true, throwIfNoEntry: false });
        if (!info?.isDirectory() || info.isSymbolicLink() || info.ino !== current?.file) {
          current?.handle.close();
          watchers.delete(name);
        }
        if (!info?.isDirectory() || info.isSymbolicLink()) continue;
        if (name === EXCHANGE_PATHS.visible && !hasStandardExchange(root)) {
          current?.handle.close();
          watchers.delete(name);
          continue;
        }
        if (name === PORTABLE_ROOT) hasRoot = true;
        if (name) {
          const manifest =
            name === HISTORY
              ? undefined
              : lstatSync(join(folder, 'manifest.json'), { bigint: true, throwIfNoEntry: false });
          stamps.push(
            [
              name,
              info.ino,
              info.mtimeNs,
              manifest?.ino,
              manifest?.ctimeNs,
              manifest?.mtimeNs,
              manifest?.size,
            ].join('/')
          );
          // Replacing the contents of an existing part need not change the
          // directory timestamp. Cover dropped events while a transfer is
          // incomplete, without enumerating healthy workspaces on every tick.
          if (recovering && (manifest?.isFile() || name === HISTORY)) {
            for (const file of readdirSync(folder).sort()) {
              if (!/^(?:part-\d+\.sws|.+\.jsonl?)$/.test(file)) continue;
              const part = lstatSync(join(folder, file), { bigint: true, throwIfNoEntry: false });
              parts.push([name, file, part?.ino, part?.ctimeNs, part?.mtimeNs, part?.size].join('/'));
            }
          }
        }
        if (watchers.has(name)) continue;
        const handle = watch(folder, { persistent: false, recursive: exchanges.includes(name) }, (_event, filename) => {
          if (!name && filename && ![PORTABLE_ROOT, TRIAL_ROOT.toLowerCase(), EXCHANGE_PATHS.visible.toLowerCase()].includes(filename.toLowerCase()))
            return;
          fileEvent = true;
          request();
        });
        watchers.set(name, { handle, file: info.ino });
        handle.on('error', () => {
          handle.close();
          if (watchers.get(name)?.handle === handle) watchers.delete(name);
          request();
        });
      } catch {
        /* A replace may temporarily make a directory inaccessible. */
      }
    }
    const next = stamps.join(';');
    const contents = parts.join(';');
    const changed = fingerprint !== next || (recovering && protectedParts !== contents);
    fingerprint = next;
    protectedParts = contents;
    return changed;
  }
  connect();
  const fallback = setInterval(() => {
    if (connect()) fileEvent = true;
    if (fileEvent || !watchers.has('') || exchanges.some((name) => watchers.has(name))) request();
  }, 5000);
  fallback.unref();
  return {
    request,
    close() {
      closed = true;
      clearInterval(fallback);
      clearTimeout(timer);
      for (const entry of watchers.values()) entry.handle.close();
      watchers.clear();
    },
  };
}
