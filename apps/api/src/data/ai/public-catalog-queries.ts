import { publiclyVisibleOrganizer } from "../organizer-subscriptions/subscription-expiry.js";
import type { Database } from "../catalog/catalog-types.js";
import {
  publishedPackages,
  publishedServices,
} from "../organizers/organizers.js";
import { pricedService } from "../services/priced-service-filter.js";

export function publicCatalogPackages(db: Database, organizerId?: string) {
  const packages = organizerId
    ? publishedPackages(db, organizerId)
    : db
        .selectFrom("packages")
        .where("packages.package_type", "=", "catalog")
        .where("packages.archived_at", "is", null)
        .where("packages.published_at", "is not", null);

  return packages.where((eb) =>
    eb.exists(
      eb
        .selectFrom("organizers as public_organizer")
        .select("public_organizer.id")
        .whereRef("public_organizer.id", "=", "packages.organizer_id")
        .where(publiclyVisibleOrganizer("public_organizer")),
    ),
  );
}

export function publicCatalogServices(db: Database, organizerId?: string) {
  const services = organizerId
    ? publishedServices(db, organizerId)
    : db.selectFrom("services").where("archived_at", "is", null);

  return services
    .where(pricedService())
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers as public_organizer")
          .select("public_organizer.id")
          .whereRef("public_organizer.id", "=", "services.organizer_id")
          .where(publiclyVisibleOrganizer("public_organizer")),
      ),
    );
}
