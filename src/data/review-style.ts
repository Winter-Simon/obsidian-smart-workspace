export interface ReviewStructureExtras {
  list?: string;
  row?: string;
  main?: string;
}

export function reviewSectionTitleClasses(kind: "decision" | "project"): string {
  return `smart-review-section-title is-${kind}`;
}

export function reviewStructureClasses(extras: ReviewStructureExtras = {}): { list: string; row: string; main: string } {
  return {
    list: ["smart-homepage-decision-list", extras.list].filter(Boolean).join(" "),
    row: ["smart-homepage-decision", extras.row].filter(Boolean).join(" "),
    main: ["smart-homepage-decision-main", extras.main].filter(Boolean).join(" ")
  };
}
