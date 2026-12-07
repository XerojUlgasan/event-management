export type OrganizerCatalogScope = {
  id: string;
  slug: string;
  name: string;
};

export function publicCatalogUrl(
  type: "package" | "service",
  slug: string,
  organizer?: OrganizerCatalogScope,
) {
  const collection = type === "package" ? "packages" : "services";
  const prefix = organizer ? `/o/${encodeURIComponent(organizer.slug)}` : "";

  return `${prefix}/${collection}/${encodeURIComponent(slug)}`;
}
