import type { ComponentProps, ReactNode } from "react";
import type { PublicPackage } from "../../../lib/data/catalog/packages";
import { PackageDetail } from "../../catalog/CatalogContent";
import { readCatalogEstimate } from "../../../lib/services/salikha/storefront-intent";
import { PublicCatalogInquiry } from "./PublicCatalogInquiry";

export function PublicPackageDetail({
  item,
  inquiry,
  autoOpen,
  resume,
  catalogEstimate,
  children,
}: {
  item: PublicPackage;
  inquiry?: ComponentProps<typeof PublicCatalogInquiry> | null;
  autoOpen?: boolean;
  resume?: boolean;
  catalogEstimate?: string | null;
  children?: ReactNode;
}) {
  return (
    <PackageDetail
      item={item}
      organizerName={inquiry?.organizer?.name}
      bookingAction={
        inquiry
          ? (estimateChoices, renderActions) => (
              <PublicCatalogInquiry
                {...inquiry}
                autoOpen={autoOpen}
                resume={resume}
                initialEstimate={
                  inquiry.listing &&
                  readCatalogEstimate(catalogEstimate ?? null, inquiry.listing)
                }
                estimateChoices={estimateChoices}
                renderActions={renderActions}
              />
            )
          : children
      }
    />
  );
}
