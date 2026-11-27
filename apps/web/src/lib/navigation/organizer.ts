import { isOrganizerSlug } from "../services/organizers/branding";

export function organizerFromPath(path: string): string | null {
  const segment = path.split("/")[1];

  if (!segment) return null;

  try {
    const slug = decodeURIComponent(segment);

    return isOrganizerSlug(slug) ? slug : null;
  } catch {
    return null;
  }
}

export function currentOrganizer(): string | null {
  return typeof window === "undefined"
    ? null
    : organizerFromPath(window.location.pathname);
}

export function organizerPath(path: string, slug = currentOrganizer()): string {
  return slug &&
    (path === "/app" ||
      path.startsWith("/app/") ||
      path === "/login" ||
      path.startsWith("/login?"))
    ? `/${encodeURIComponent(slug)}${path}`
    : path;
}

export function unscopedPath(path: string, slug: string | null): string {
  const prefix = slug ? `/${encodeURIComponent(slug)}` : "";

  return prefix &&
    (path === `${prefix}/login` ||
      path === `${prefix}/app` ||
      path.startsWith(`${prefix}/app/`) ||
      path.startsWith(`${prefix}/app?`))
    ? path.slice(prefix.length)
    : path;
}
