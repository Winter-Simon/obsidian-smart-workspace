export interface FocusProjectIconBinding {
  status: string;
  projectId: string | null;
  metadata: {
    cover: {
      kind: string;
      icon?: string | null;
    };
  };
}

/** Resolve only a current, valid preset icon; every other state uses Focus's own glyph. */
export function resolveFocusProjectIcon(
  projectId: string | null | undefined,
  bindings: readonly FocusProjectIconBinding[],
  renderIcon: (name: string) => { outerHTML: string } | null | undefined,
): string | null {
  if (!projectId) return null;
  const binding = bindings.find(item => item.status === "bound" && item.projectId === projectId);
  if (binding?.metadata.cover?.kind !== "preset") return null;
  const iconName = typeof binding.metadata.cover.icon === "string" ? binding.metadata.cover.icon.trim() : "";
  if (!iconName) return null;
  return renderIcon(iconName)?.outerHTML ?? null;
}
