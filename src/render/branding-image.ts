import { classifyBrandingAspect, type BrandingOrientation } from "../data/branding";

const ORIENTATION_CLASSES: BrandingOrientation[] = ["landscape", "square", "portrait"];

export function clearBrandingOrientation(container: HTMLElement, image: HTMLImageElement): void {
  ORIENTATION_CLASSES.forEach((orientation) => {
    container.classList.remove(`is-${orientation}`);
    image.classList.remove(`sws-brand-image--${orientation}`);
  });
}

export function applyBrandingOrientation(
  container: HTMLElement,
  image: HTMLImageElement,
  width: number,
  height: number
): BrandingOrientation {
  const orientation = classifyBrandingAspect(width, height);
  clearBrandingOrientation(container, image);
  container.classList.add(`is-${orientation}`);
  image.classList.add(`sws-brand-image--${orientation}`);
  return orientation;
}

export function loadBrandingImage(
  container: HTMLElement,
  image: HTMLImageElement,
  source: string,
  fallbackSource: string
): void {
  const generation = String(Number(image.dataset.smartBrandingGeneration ?? "0") + 1);
  image.dataset.smartBrandingGeneration = generation;
  image.dataset.smartBrandingSource = source;
  image.removeAttribute("data-smart-fallback-applied");
  clearBrandingOrientation(container, image);
  image.classList.add("sws-branding-loading");

  const load = (candidate: string, isFallback: boolean): void => {
    image.dataset.smartBrandingSource = candidate;
    image.onload = () => {
      if (image.dataset.smartBrandingGeneration !== generation || image.dataset.smartBrandingSource !== candidate) return;
      applyBrandingOrientation(container, image, image.naturalWidth, image.naturalHeight);
      image.classList.remove("sws-branding-loading");
    };
    image.onerror = () => {
      if (image.dataset.smartBrandingGeneration !== generation || image.dataset.smartBrandingSource !== candidate) return;
      if (!isFallback && fallbackSource && candidate !== fallbackSource) {
        image.dataset.smartFallbackApplied = "true";
        load(fallbackSource, true);
        return;
      }
      image.onload = null;
      image.onerror = null;
      container.remove();
    };
    image.src = candidate;
    if (image.complete && image.naturalWidth > 0) image.onload?.(new Event("load"));
  };

  load(source, source === fallbackSource);
}
