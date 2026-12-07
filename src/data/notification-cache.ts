import { copyFileSync, existsSync, mkdirSync } from "fs";
import { extname, join } from "path";
import { tmpdir } from "os";
import { isNotificationImagePath } from "./notification-image";
import { filePathToUri } from "./notification-toast";

export interface CachedNotificationImage {
  uri?: string;
  cachedPath?: string;
  sourcePath?: string;
  reason?: string;
}

export function cacheNotificationImage(
  selectedPath?: string,
  fallbackPath?: string,
  cacheRoot = join(tmpdir(), "smart-workspace-notifications")
): CachedNotificationImage {
  const failures: string[] = [];
  const candidates = [selectedPath, fallbackPath]
    .map((path) => path?.trim() ?? "")
    .filter((path, index, all) => Boolean(path) && all.indexOf(path) === index);

  for (const sourcePath of candidates) {
    if (!isNotificationImagePath(sourcePath) || !existsSync(sourcePath)) {
      failures.push(`${sourcePath || "空路径"} 不可用`);
      continue;
    }

    try {
      mkdirSync(cacheRoot, { recursive: true });
      const extension = extname(sourcePath).toLocaleLowerCase();
      const cachedPath = join(cacheRoot, `toast-body${extension}`);
      copyFileSync(sourcePath, cachedPath);
      return { uri: filePathToUri(cachedPath), cachedPath, sourcePath };
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }

  return { reason: failures.join("；") || "没有可用的通知图片" };
}
