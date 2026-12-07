export type BrandingOrientation = "landscape" | "square" | "portrait";
export type BrandingMode = "default" | "custom" | "hidden";

export function classifyBrandingAspect(width: number, height: number): BrandingOrientation {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "square";
  const ratio = width / height;
  if (ratio >= 1.6) return "landscape";
  if (ratio < 0.8) return "portrait";
  return "square";
}

export function brandingImageExtensions(): RegExp {
  return /\.(?:png|jpe?g|webp|gif|svg|ico)$/i;
}

export function isBrandingImagePath(path: string): boolean {
  const value = path.trim();
  const segments = value.replace(/\\/g, "/").split("/");
  return Boolean(value) &&
    !/^[A-Za-z]:[\\/]/.test(value) &&
    !/^[\\/]/.test(value) &&
    !/:\/\//.test(value) &&
    !segments.some((segment) => segment === "..") &&
    brandingImageExtensions().test(value);
}

export function resolveBrandingVaultPath(
  mode: BrandingMode,
  customPath: string,
  defaultPath: string,
  isAvailable: (path: string) => boolean
): string | null {
  if (mode === "hidden") return null;
  const selected = mode === "custom" ? customPath.trim() : defaultPath.trim();
  return isBrandingImagePath(selected) && isAvailable(selected) ? selected : null;
}
