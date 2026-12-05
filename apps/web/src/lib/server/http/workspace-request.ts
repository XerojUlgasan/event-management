import { getServerApiUrl } from "./api-url";

export async function workspaceRequest(
  request: Request,
  path: string,
  organizerSlug?: string,
  organizerId?: string,
) {
  const cookie = request.headers.get("cookie");
  const headers = new Headers();

  if (cookie) headers.set("cookie", cookie);

  if (organizerSlug) headers.set("X-Organizer-Slug", organizerSlug);

  if (organizerId) headers.set("X-Organizer-Id", organizerId);

  try {
    return await fetch(`${getServerApiUrl()}${path}`, {
      headers,
      cache: "no-store",
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}

export function workspaceError(status: number) {
  const message =
    status === 403
      ? "You don’t have access to this workspace."
      : status === 404
        ? "This workspace or record could not be found."
        : "The workspace is temporarily unavailable.";

  return new Response(message, {
    status: status === 403 || status === 404 ? status : 503,
    headers: { "Cache-Control": "private, no-store" },
  });
}
