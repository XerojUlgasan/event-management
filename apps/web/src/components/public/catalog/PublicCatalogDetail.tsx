import type { PublicService } from "../../../lib/data/catalog/services";
import { ServiceCanvas } from "../../catalog/CatalogContent";

export function PublicServiceDetail({
  item,
  organizer,
}: {
  item: PublicService;
  organizer?: string;
}) {
  return <ServiceCanvas item={item} organizer={organizer} />;
}
