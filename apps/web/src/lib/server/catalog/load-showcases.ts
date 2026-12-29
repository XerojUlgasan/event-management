import type { ShowcaseRecord } from "@event-management/contracts/showcase";
import type { ShowcasePage } from "../../data/showcases/showcases";
import { getServerApiUrl } from "../http/api-url";

async function serverGet<T>(
  path: string,
  allowMissing = false,
): Promise<T | null> {
  const response = await fetch(`${getServerApiUrl()}${path}`);

  if (allowMissing && (response.status === 404 || response.status === 400))
    return null;

  if (!response.ok)
    throw new Error(`Showcase request failed (${response.status})`);

  return response.json() as Promise<T>;
}

export const loadShowcasesPage = (
  limit?: number,
  cursor?: string,
): Promise<ShowcasePage> => {
  const params = new URLSearchParams();

  if (limit !== undefined) params.set("limit", String(limit));

  if (cursor) params.set("cursor", cursor);

  const qs = params.toString();

  return serverGet<ShowcasePage>(`/showcase-records${qs ? `?${qs}` : ""}`).then(
    (r) => ({
      showcases: r?.showcases ?? [],
      nextCursor: r?.nextCursor ?? null,
    }),
  );
};

export const loadShowcases = async (limit: number): Promise<ShowcaseRecord[]> =>
  (await loadShowcasesPage(limit)).showcases;

export const loadShowcase = (
  slug: string,
  id?: string | null,
): Promise<ShowcaseRecord | null> =>
  serverGet<ShowcaseRecord>(
    `/showcase-records/${encodeURIComponent(slug)}` +
      (id ? "?id=" + encodeURIComponent(id) : ""),
    true,
  );
