export type WorkspaceRoute = "dispatch" | "week" | "review" | "calendar" | "projects" | "dossiers" | "statistics" | "collection" | "journey" | "closeout";

export interface RouteLoaderPlan {
  dispatch: boolean;
  projects: boolean;
  decisions: boolean;
  dossier: boolean;
  statistics: boolean;
  achievement: boolean;
  calendar: boolean;
}

/** Deterministic domain-loading contract for a primary route. */
export function routeLoaderPlan(level: WorkspaceRoute, dossierKind?: string): RouteLoaderPlan {
  return {
    // Journey owns its own cache-aware dispatch decision.  It must not force a
    // full Today payload merely because the user opened Achievements.
    dispatch: level === "dispatch",
    projects: level === "projects" || level === "review" || (level === "dossiers" && dossierKind === "项目"),
    decisions: level === "review" || (level === "dossiers" && (dossierKind === "决议" || dossierKind === "审议")),
    dossier: level === "dossiers",
    statistics: level === "statistics",
    achievement: level === "journey",
    calendar: level === "calendar" || level === "week"
  };
}
