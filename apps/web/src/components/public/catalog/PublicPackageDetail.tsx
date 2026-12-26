import type { ComponentProps, ReactNode } from "react";
import type { PublicPackage } from "../../../lib/data/catalog/packages";
import { PackageDetail } from "../../catalog/CatalogContent";
import { PublicCatalogInquiry } from "./PublicCatalogInquiry";

export function PublicPackageDetail({
  item,
  inquiry,
  autoOpen,
  children,
}: {
  item: PublicPackage;
  inquiry?: ComponentProps<typeof PublicCatalogInquiry> | null;
  autoOpen?: boolean;
  children?: ReactNode;
}) {
  return (
    <PackageDetail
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
