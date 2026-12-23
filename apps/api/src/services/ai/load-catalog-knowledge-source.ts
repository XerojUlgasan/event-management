import { loadKnowledgeSourcesData } from "../../data/ai/load-knowledge-sources.js";
import type {
  Database,
  CatalogKnowledgeOwner,
} from "../../data/ai/catalog-knowledge-types.js";

export async function loadCatalogKnowledgeSource(
  db: Database,
  owner: CatalogKnowledgeOwner,
) {
  const { packages, services, sections, serviceNames, venueNames } =
    await loadKnowledgeSourcesData(db, owner);

  if (owner.kind === "package") {
    const record = packages[0];

    if (!record) return null;

    return {
      kind: "package" as const,
      record,
      sections: sections(record.canvas),
      serviceNames,
      venueNames,
    };
  }

  const record = services[0];

  if (!record) return null;

  return {
    kind: "service" as const,
    record,
    sections: sections(record.canvas),
  };
}
