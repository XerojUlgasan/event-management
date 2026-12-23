import type { Profile } from "../../data/auth/session";
import { loginRedirect } from "../auth/login-redirect";
import { workspaceError, workspaceRequest } from "../http/workspace-request";

export async function loadWorkspaceProfile(
  request: Request,
  url: URL,
): Promise<Profile | Response> {
  const response = await workspaceRequest(request, "/me");

  if (response.status === 401) {
    const next = `${url.pathname}${url.search}`;

    return loginRedirect(url, next);
  }

  if (!response.ok) return workspaceError(response.status);

  return response.json();
}
