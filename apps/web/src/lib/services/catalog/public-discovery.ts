import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";

export async function collectPublicOrganizerCatalogs(
  organizers: readonly { slug: string }[],
  loadCatalog: (slug: string) => Promise<OrganizerCatalog | null>,
) {
  const results = await Promise.allSettled(
    organizers.map(({ slug }) => loadCatalog(slug)),
  );

  return {
    catalogs: results.flatMap((result) =>
      result.status === "fulfilled" && result.value ? [result.value] : [],
    ),
    catalogFailed: results.some((result) => result.status === "rejected"),
  };
}
