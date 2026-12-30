import { randomUUID } from "node:crypto";
import type { Insertable, Kysely, Selectable } from "kysely";
import { currentCatalog } from "../../src/data/catalog/catalog-version.js";
import type { DB } from "../../src/db/types.js";

type FixtureIdentity<T extends "packages" | "services" | "venues"> = Omit<
  Insertable<DB[T]>,
  "current_version_id"
>;

type PackageFixture = FixtureIdentity<"packages"> &
  Omit<
    Insertable<DB["package_versions"]>,
    "id" | "organizer_id" | "package_id" | "version_no" | "venue_version_id"
  >;

export function insertPackageFixture(db: Kysely<DB>, input: PackageFixture) {
  return db.transaction().execute(async (trx) => {
    const {
      id,
      organizer_id,
      slug,
      thumbnail_media_id,
      gallery_media_ids,
      updated_at,
      archived_at,
      deleted_at,
      created_at,
      custom_for_booking_request_id,
      package_type,
      ...details
    } = input;
    const versionId = randomUUID();
    const root = await trx
      .insertInto("packages")
      .values({
        id,
        organizer_id,
        slug,
        thumbnail_media_id,
        gallery_media_ids,
        updated_at,
        archived_at,
        deleted_at,
        created_at,
        custom_for_booking_request_id,
        package_type,
        current_version_id: versionId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("package_versions")
      .values({
        ...details,
        id: versionId,
        organizer_id: root.organizer_id,
        package_id: root.id,
        version_no: 1,
        created_at,
        venue_version_id: details.venue_id
          ? (
              await trx
                .selectFrom("venues")
                .select("current_version_id")
                .where("id", "=", details.venue_id)
                .executeTakeFirstOrThrow()
            ).current_version_id
          : null,
        published_at:
          details.published_at === undefined
            ? new Date()
            : details.published_at,
      })
      .execute();

    if (details.venue_id) {
      const { current_version_id } = await trx
        .selectFrom("venues")
        .select("current_version_id")
        .where("id", "=", details.venue_id)
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("package_version_venues")
        .values({
          organizer_id: root.organizer_id,
          package_version_id: versionId,
          venue_id: details.venue_id,
          venue_version_id: current_version_id,
          sort_order: 0,
        })
        .execute();
    }

    return trx
      .selectFrom(currentCatalog("packages", "item"))
      .selectAll()
      .where("id", "=", root.id)
      .executeTakeFirstOrThrow();
  });
}

type ServiceFixture = FixtureIdentity<"services"> &
  Omit<
    Insertable<DB["service_versions"]>,
    "id" | "organizer_id" | "service_id" | "version_no"
  >;

export function insertServiceFixture(db: Kysely<DB>, input: ServiceFixture) {
  return db.transaction().execute(async (trx) => {
    const {
      id,
      organizer_id,
      slug,
      thumbnail_media_id,
      gallery_media_ids,
      updated_at,
      archived_at,
      deleted_at,
      created_at,
      ...details
    } = input;
    const versionId = randomUUID();
    const root = await trx
      .insertInto("services")
      .values({
        id,
        organizer_id,
        slug,
        thumbnail_media_id,
        gallery_media_ids,
        updated_at,
        archived_at,
        deleted_at,
        created_at,
        current_version_id: versionId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("service_versions")
      .values({
        ...details,
        id: versionId,
        organizer_id: root.organizer_id,
        service_id: root.id,
        version_no: 1,
        created_at,
      })
      .execute();

    return trx
      .selectFrom(currentCatalog("services", "item"))
      .selectAll()
      .where("id", "=", root.id)
      .executeTakeFirstOrThrow();
  });
}

type VenueFixture = FixtureIdentity<"venues"> & { max_guests?: number } & Omit<
    Insertable<DB["venue_versions"]>,
    "id" | "organizer_id" | "venue_id" | "version_no" | "max_guests"
  >;

export function insertVenueFixture(db: Kysely<DB>, input: VenueFixture) {
  return db.transaction().execute(async (trx) => {
    const {
      id,
      organizer_id,
      slug,
      thumbnail_media_id,
      gallery_media_ids,
      updated_at,
      archived_at,
      created_at,
      ...details
    } = input;
    const versionId = randomUUID();
    const root = await trx
      .insertInto("venues")
      .values({
        id,
        organizer_id,
        slug,
        thumbnail_media_id,
        gallery_media_ids,
        updated_at,
        archived_at,
        created_at,
        current_version_id: versionId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("venue_versions")
      .values({
        ...details,
        max_guests: details.max_guests ?? 300,
        id: versionId,
        organizer_id: root.organizer_id,
        venue_id: root.id,
        version_no: 1,
        created_at,
      })
      .execute();

    return trx
      .selectFrom(currentCatalog("venues", "item"))
      .selectAll()
      .where("id", "=", root.id)
      .executeTakeFirstOrThrow();
  });
}

/**
 * Pins the current versions. A row without price terms follows the service;
 * any other row holds its own settings, prefilled from the service the way the
 * package editor prefills them.
 */
export async function insertPackageServiceFixture(
  db: Kysely<DB>,
  row: Omit<
    Insertable<DB["package_version_services"]>,
    "package_version_id" | "service_version_id" | "use_standalone_config"
  >,
) {
  const pkg = await db
    .selectFrom("packages")
    .select("current_version_id")
    .where("id", "=", row.package_id)
    .executeTakeFirstOrThrow();
  const service = await db
    .selectFrom(currentCatalog("services", "s"))
    .selectAll()
    .where("id", "=", row.service_id)
    .executeTakeFirstOrThrow();
  const follows =
    service.pricing_mode !== "rate" &&
    row.included_pax == null &&
    row.included_minutes == null &&
    !row.allow_extra_guests &&
    !row.allow_extra_hours;
  const rate = service.pricing_mode === "rate";

  const extra = (
    allowed: boolean | undefined,
    own: typeof row.extra_pax_rate_minor,
    inherited: string | null,
  ) => (allowed && !rate ? (own ?? inherited) : null);

  await db
    .insertInto("package_version_services")
    .values({
      ...row,
      package_version_id: pkg.current_version_id,
      service_version_id: service.version_id,
      use_standalone_config: follows,
      ...(follows
        ? {}
        : {
            // A fixed service has no included amounts, so a row with them
            // uses the package's own base plus excess settings.
            pricing_mode:
              service.pricing_mode === "fixed" &&
              (row.included_pax != null || row.included_minutes != null)
                ? ("base_excess" as const)
                : service.pricing_mode,
            rate_unit: service.rate_unit,
            base_price_minor: service.base_price_minor,
            extra_pax_rate_minor: extra(
              row.allow_extra_guests,
              row.extra_pax_rate_minor,
              service.extra_pax_rate_minor,
            ),
            extra_hour_rate_minor: extra(
              row.allow_extra_hours,
              row.extra_hour_rate_minor,
              service.extra_hour_rate_minor,
            ),
          }),
    })
    .execute();
}

export async function insertDayPackageFixture(
  db: Kysely<DB>,
  row: Omit<Insertable<DB["event_days_package"]>, "package_version_id">,
) {
  const root = await db
    .selectFrom("packages")
    .select("current_version_id")
    .where("id", "=", row.package_id)
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days_package")
    .values({
      ...row,
      package_version_id: root.current_version_id,
    })
    .execute();
}

export async function insertDayServiceFixture(
  db: Kysely<DB>,
  row: Omit<Insertable<DB["event_days_services"]>, "service_version_id">,
) {
  const root = await db
    .selectFrom("services")
    .select("current_version_id")
    .where("id", "=", row.service_id)
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days_services")
    .values({
      ...row,
      service_version_id: root.current_version_id,
    })
    .execute();
}

export async function insertDayVenueFixture(
  db: Kysely<DB>,
  row: Omit<Insertable<DB["event_days_venue"]>, "venue_version_id">,
) {
  const root = await db
    .selectFrom("venues")
    .select("current_version_id")
    .where("id", "=", row.venue_id)
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days_venue")
    .values({
      ...row,
      venue_version_id: root.current_version_id,
    })
    .execute();
}

export async function revisePackageFixture(
  db: Kysely<DB>,
  id: string,
  input: Partial<PackageFixture>,
  editTerms: (
    terms: Selectable<DB["package_version_services"]>[],
  ) => Selectable<DB["package_version_services"]>[] = (terms) => terms,
) {
  return db.transaction().execute(async (trx) => {
    const {
      slug,
      archived_at,
      thumbnail_media_id,
      gallery_media_ids,
      updated_at,
      created_at: _created,
      id: _id,
      organizer_id: _owner,
      deleted_at,
      custom_for_booking_request_id: _bookingId,
      package_type: _kind,
      ...changes
    } = input;
    const root = await trx
      .selectFrom("packages")
      .select("current_version_id")
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const { id: previousId, ...previous } = await trx
      .selectFrom("package_versions")
      .selectAll()
      .where("id", "=", root.current_version_id)
      .executeTakeFirstOrThrow();
    const venueId =
      changes.venue_id === undefined ? previous.venue_id : changes.venue_id;
    const venueVersion = venueId
      ? await trx
          .selectFrom("venues")
          .select("current_version_id")
          .where("id", "=", venueId)
          .executeTakeFirstOrThrow()
      : undefined;
    const row = await trx
      .insertInto("package_versions")
      .values({
        ...previous,
        addons: JSON.stringify(previous.addons),
        contents: JSON.stringify(previous.contents),
        ...changes,
        venue_version_id: venueVersion?.current_version_id ?? null,
        version_no: previous.version_no + 1,
        created_at: new Date(),
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    if (venueId && venueVersion) {
      await trx
        .insertInto("package_version_venues")
        .values({
          organizer_id: previous.organizer_id,
          package_version_id: row.id,
          venue_id: venueId,
          venue_version_id: venueVersion.current_version_id,
          sort_order: 0,
        })
        .execute();
    }

    const terms = editTerms(
      await trx
        .selectFrom("package_version_services")
        .selectAll()
        .where("package_version_id", "=", previousId)
        .execute(),
    );

    if (terms.length) {
      const services = await trx
        .selectFrom("services")
        .select(["id", "current_version_id"])
        .where(
          "id",
          "in",
          terms.map(({ service_id }) => service_id),
        )
        .execute();

      const versions = new Map(
        services.map(({ id, current_version_id }) => [id, current_version_id]),
      );

      await trx
        .insertInto("package_version_services")
        .values(
          terms.map((term) => ({
            ...term,
            package_version_id: row.id,
            service_version_id: versions.get(term.service_id)!,
          })),
        )
        .execute();
    }

    await trx
      .updateTable("packages")
      .set({
        slug,
        archived_at,
        thumbnail_media_id,
        gallery_media_ids,
        deleted_at,
        current_version_id: row.id,
        updated_at: updated_at ?? new Date(),
      })
      .where("id", "=", id)
      .execute();

    return row.id;
  });
}

export async function reviseServiceFixture(
  db: Kysely<DB>,
  id: string,
  input: Partial<ServiceFixture>,
) {
  return db.transaction().execute(async (trx) => {
    const {
      slug,
      archived_at,
      thumbnail_media_id,
      gallery_media_ids,
      updated_at,
      created_at: _created,
      id: _id,
      organizer_id: _owner,
      deleted_at,
      ...changes
    } = input;
    const root = await trx
      .selectFrom("services")
      .select("current_version_id")
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const { id: _previousId, ...previous } = await trx
      .selectFrom("service_versions")
      .selectAll()
      .where("id", "=", root.current_version_id)
      .executeTakeFirstOrThrow();
    const row = await trx
      .insertInto("service_versions")
      .values({
        ...previous,
        addons: JSON.stringify(previous.addons),
        contents: JSON.stringify(previous.contents),
        ...changes,
        version_no: previous.version_no + 1,
        created_at: new Date(),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .updateTable("services")
      .set({
        slug,
        archived_at,
        thumbnail_media_id,
        gallery_media_ids,
        deleted_at,
        current_version_id: row.id,
        updated_at: updated_at ?? new Date(),
      })
      .where("id", "=", id)
      .execute();

    return row.id;
  });
}

export async function reviseVenueFixture(
  db: Kysely<DB>,
  id: string,
  input: Partial<VenueFixture>,
) {
  return db.transaction().execute(async (trx) => {
    const {
      slug,
      archived_at,
      thumbnail_media_id,
      gallery_media_ids,
      updated_at,
      created_at: _created,
      id: _id,
      organizer_id: _owner,
      ...changes
    } = input;
    const root = await trx
      .selectFrom("venues")
      .select("current_version_id")
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const { id: _previousId, ...previous } = await trx
      .selectFrom("venue_versions")
      .selectAll()
      .where("id", "=", root.current_version_id)
      .executeTakeFirstOrThrow();
    const row = await trx
      .insertInto("venue_versions")
      .values({
        ...previous,
        house_rules: JSON.stringify(previous.house_rules),
        ...changes,
        version_no: previous.version_no + 1,
        created_at: new Date(),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .updateTable("venues")
      .set({
        slug,
        archived_at,
        thumbnail_media_id,
        gallery_media_ids,
        current_version_id: row.id,
        updated_at: updated_at ?? new Date(),
      })
      .where("id", "=", id)
      .execute();

    return row.id;
  });
}

export async function insertQuoteItemFixture(
  db: Kysely<DB>,
  item: Omit<
    Insertable<DB["event_days_quotations_items"]>,
    "package_version_id" | "venue_version_id" | "service_version_id"
  >,
) {
  const { package_id, venue_id, service_id } = item;
  const pkg = package_id
    ? await db
        .selectFrom("packages")
        .select("current_version_id")
        .where("id", "=", package_id)
        .executeTakeFirstOrThrow()
    : undefined;
  const venue = venue_id
    ? await db
        .selectFrom("venues")
        .select("current_version_id")
        .where("id", "=", venue_id)
        .executeTakeFirstOrThrow()
    : undefined;
  const service = service_id
    ? await db
        .selectFrom("services")
        .select("current_version_id")
        .where("id", "=", service_id)
        .executeTakeFirstOrThrow()
    : undefined;

  return db
    .insertInto("event_days_quotations_items")
    .values({
      ...item,
      package_version_id: pkg?.current_version_id ?? null,
      venue_version_id: venue?.current_version_id ?? null,
      service_version_id: service?.current_version_id ?? null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}
