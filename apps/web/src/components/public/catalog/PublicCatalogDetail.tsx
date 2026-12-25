import type { ComponentProps, ReactNode } from "react";
import type { PublicService } from "../../../lib/data/catalog/services";
import { ServiceDetail } from "../../catalog/CatalogContent";
import { PublicCatalogInquiry } from "./PublicCatalogInquiry";

export function PublicServiceDetail({
  item,
  inquiry,
  autoOpen,
  children,
}: {
  item: PublicService;
  inquiry?: ComponentProps<typeof PublicCatalogInquiry> | null;
  autoOpen?: boolean;
  children?: ReactNode;
}) {
  return (
    <ServiceDetail
      item={item}
      organizerName={inquiry?.organizer?.name}
      bookingAction={
        inquiry ? (
          <PublicCatalogInquiry {...inquiry} autoOpen={autoOpen} />
        ) : (
          children
        )
      }
    />
  );
}
