import { organizerPath } from "../../../lib/services/organizers/branding";
import { PackageCard, ServiceCard } from "../../catalog/CatalogListingCards";
import type { PublicPackage } from "../../../lib/data/catalog/packages";
import type { PublicService } from "../../../lib/data/catalog/services";

export function PackageCards({
  items,
  organizer,
}: {
  items: PublicPackage[];
  organizer?: string;
}) {
  return (
    <div className="catalog-grid">
      {items.map((item) => (
        <PackageCard
          key={item.id}
          item={item}
          href={organizerPath(
            organizer,
            `/packages/${encodeURIComponent(item.slug)}`,
          )}
          organizer={organizer}
        />
      ))}
    </div>
  );
}

export function ServiceCards({
  items,
  organizer,
}: {
  items: PublicService[];
  organizer?: string;
}) {
  return (
    <div className="catalog-grid">
      {items.map((item) => (
        <ServiceCard
          key={item.id}
          item={item}
          href={organizerPath(
            organizer,
            `/services/${encodeURIComponent(item.slug)}`,
          )}
          organizer={organizer}
        />
      ))}
    </div>
  );
}
