import type { PublicPackage } from "../../../lib/data/catalog/packages";
import type { ReactNode } from "react";
import { PackageCanvas } from "../../catalog/CatalogContent";
import { PublicPackageBooking } from "./PublicPackageBooking";

export function PublicPackageDetail({
  item,
  children,
  organizer,
}: {
  item: PublicPackage;
  children?: ReactNode;
  organizer?: string;
}) {
  return (
    <PackageCanvas
      item={item}
      organizer={organizer}
      bookingAction={
        children ?? <PublicPackageBooking item={item} organizer={organizer} />
      }
    />
  );
}
