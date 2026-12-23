import type { CatalogSection } from "@event-management/contracts/catalog";
import { CATALOG_COLUMNS } from "@event-management/contracts/catalog";

const uuid = () => crypto.randomUUID();

export const newCatalogSection = (): CatalogSection => ({
  id: uuid(),
  title: "",
  columns: CATALOG_COLUMNS,
  widgets: [],
});
