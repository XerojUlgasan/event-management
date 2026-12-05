import type { Profile } from "../../data/auth/session";
import { workspaceError, workspaceRequest } from "../http/workspace-request";

export async function loadWorkspaceProfile(
  request: Request,
  url: URL,
): Promise<Profile | Response> {
  const response = await workspaceRequest(request, "/me");

  if (response.status === 401) {
    const next = `${url.pathname}${url.search}`;

    return new Response(null, {
      status: 302,
      headers: {
        Location: `/login?next=${encodeURIComponent(next)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (!response.ok) return workspaceError(response.status);

  const profile: Profile = await response.json();

  const organizerMemberships = [
    ...profile.organizerMemberships,
    ...(profile.organizerInquiryMemberships ?? []),
  ];

  if (!organizerMemberships.length) return workspaceError(403);

  return { ...profile, organizerMemberships };
}
