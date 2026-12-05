import type { ReactNode } from "react";
import type { PublicService } from "../../../lib/data/catalog/services";
import { ServiceCanvas } from "../../catalog/CatalogContent";

export function PublicServiceDetail({
  item,
  children,
}: {
  item: PublicService;
  children?: ReactNode;
}) {
  return <ServiceCanvas item={item} bookingAction={children} />;
}
