export interface SmartWorkspaceProtocolHandlers {
  openFlashnote: (contextToken: string) => void;
  revealHomepage: () => void;
  revealReview: () => void;
}

export function handleSmartWorkspaceProtocol(
  params: Record<string, string>,
  handlers: SmartWorkspaceProtocolHandlers
): "flashnote" | "homepage" | "review" {
  if (params.target === "flashnote") {
    handlers.openFlashnote(params.context ?? "");
    return "flashnote";
  }

  if (params.target === "review") {
    handlers.revealReview();
    return "review";
  }

  handlers.revealHomepage();
  return "homepage";
}
