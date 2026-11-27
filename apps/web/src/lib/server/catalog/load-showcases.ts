import type { ShowcaseRecord } from "@event-management/contracts/showcase";
import type { ShowcasePage } from "../../data/showcases/showcases";
import { ORGANIZER_SLUG_HEADER } from "../../services/organizers/branding";
import { getServerApiUrl } from "../http/api-url";

async function serverGet<T>(
  path: string,
  organizer?: string,
  allowMissing = false,
): Promise<T | null> {
  const response = await fetch(
    `${getServerApiUrl()}${path}`,
    organizer ? { headers: { [ORGANIZER_SLUG_HEADER]: organizer } } : undefined,
  );

  if (allowMissing && response.status === 404) return null;

  if (!response.ok)
    throw new Error(`Showcase request failed (${response.status})`);

  return response.json() as Promise<T>;
}

export const loadShowcasesPage = (
  limit?: number,
  cursor?: string,
  organizer?: string,
): Promise<ShowcasePage> => {
  const params = new URLSearchParams();

  if (limit !== undefined) params.set("limit", String(limit));

  if (cursor) params.set("cursor", cursor);

  const qs = params.toString();

  return serverGet<ShowcasePage>(
    `/showcase-records${qs ? `?${qs}` : ""}`,
    organizer,
  ).then((r) => ({
    showcases: r?.showcases ?? [],
    nextCursor: r?.nextCursor ?? null,
  }));
};

export const loadShowcases = async (
  limit: number,
  organizer?: string,
): Promise<ShowcaseRecord[]> =>
  (await loadShowcasesPage(limit, undefined, organizer)).showcases;

export const loadShowcase = (
  slug: string,
  organizer?: string,
): Promise<ShowcaseRecord | null> =>
  serverGet<ShowcaseRecord>(
    `/showcase-records/${encodeURIComponent(slug)}`,
    organizer,
    true,
  );
