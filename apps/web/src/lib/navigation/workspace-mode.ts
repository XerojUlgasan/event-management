export type WorkspaceMode = "customer" | "organizer";

const preferenceKey = (accountId: string) =>
  `salikha:workspace-mode:v1:${accountId}`;

export function readWorkspaceMode(accountId?: string): WorkspaceMode | null {
  if (!accountId || typeof window === "undefined") return null;

  try {
    const value = window.localStorage.getItem(preferenceKey(accountId));

    return value === "customer" || value === "organizer" ? value : null;
  } catch {
    return null;
  }
}

export function rememberWorkspaceMode(accountId: string, mode: WorkspaceMode) {
  try {
    window.localStorage.setItem(preferenceKey(accountId), mode);
  } catch {
    // Switching workspaces still works when browser storage is unavailable.
  }
}
