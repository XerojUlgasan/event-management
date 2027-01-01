import { randomUUID } from "node:crypto";
import {
  packageAddonChoicesSchema,
  type BookingDraftFields,
} from "@event-management/contracts/booking-draft";
import { venueExcessMinutes } from "@event-management/contracts/booking-day-choices";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Booking = { id: string; organizer_id: string };

type Days = NonNullable<BookingDraftFields["requestedDays"]>;

type InputDay = Omit<Days[number], "eventDayId" | "services"> & {
  eventDayId?: string;
  packageVersionId?: string;
  venueVersionId?: string;
  venueIncludedMinutes?: number | null;
  services?: Array<
    NonNullable<Days[number]["services"]>[number] & { serviceVersionId: string }
  >;
};

export async function readBookingIntakeData(db: Kysely<DB>, booking: Booking) {
  const days = await db
    .selectFrom("event_days as d")
    .leftJoin("event_days_venue as v", "v.event_day_id", "d.id")
    .leftJoin("event_days_package as p", "p.event_day_id", "d.id")
    .leftJoin("venue_versions as listing", "listing.id", "v.venue_version_id")
    .select([
      "d.id",
      sql<string>`d.event_date::text`.as("date"),
      "d.starts_at",
      "d.ends_at",
      "d.guest_count",
      "d.customer_venue_name",
      "d.customer_venue_address",
      "d.customer_venue_instructions",
      sql<
        | "none"
        | "included"
        | "separate"
        | "customer_provided"
        | "help_requested"
        | null
      >`d.venue_kind`.as("venue_kind"),
      "d.setup",
      "d.notes",
      "v.venue_id",
      "v.venue_version_id",
      "v.excess_minutes",
      "listing.included_minutes",
      "p.package_id",
      "p.package_version_id",
      "p.addon_quantities",
    ])
    .where("d.booking_request_id", "=", booking.id)
    .where("d.status", "=", "requested")
    .orderBy("d.event_date")
    .orderBy("d.created_at")
    .orderBy("d.id")
    .execute();

  const services = days.length
    ? await db
        .selectFrom("event_days_services")
        .select([
          "event_day_id",
          "service_id",
          "service_version_id",
          sql<unknown>`addon_quantities`.as("addon_quantities"),
          "requested_hours",
          "requested_pax",
          "notes",
        ])
        .where(
          "event_day_id",
          "in",
          days.map((day) => day.id),
        )
        .orderBy("created_at")
        .orderBy("id")
        .execute()
    : [];

  return {
    days: days.map((day) => ({
      eventDayId: day.id,
      date: day.date,
      startsAt: day.starts_at?.toISOString() ?? null,
      endsAt: day.ends_at?.toISOString() ?? null,
      guestCount: day.guest_count,
      setup: day.setup,
      notes: day.notes,
      venueId: day.venue_id,
      venueKind: day.venue_kind,
      customerVenue:
        day.venue_kind === "customer_provided"
          ? {
              name: day.customer_venue_name!,
              address: day.customer_venue_address!,
              instructions: day.customer_venue_instructions,
            }
          : undefined,
      venueVersionId: day.venue_version_id,
      packageId: day.package_id,
      packageVersionId: day.package_version_id,
      packageAddons: packageAddonChoicesSchema.parse(
        day.addon_quantities ?? [],
      ),
      venueMinutes:
        !day.venue_id ||
        day.venue_kind === "included" ||
        day.included_minutes === null
          ? null
          : !day.package_id && day.starts_at && day.ends_at
            ? (day.ends_at.getTime() - day.starts_at.getTime()) / 60_000
            : day.included_minutes + (day.excess_minutes ?? 0),
      services: services
        .filter((service) => service.event_day_id === day.id)
        .map((service) => ({
          serviceId: service.service_id,
          serviceVersionId: service.service_version_id,
          addonQuantities: packageAddonChoicesSchema.parse(
            service.addon_quantities ?? [],
          ),
          ...(service.requested_hours == null
            ? {}
            : { requestedHours: Number(service.requested_hours) }),
          ...(service.requested_pax == null
            ? {}
            : { requestedPax: service.requested_pax }),
          ...(service.notes == null ? {} : { notes: service.notes }),
        })),
    })),
  };
}

// Called inside the transaction for a new booking or its locked draft.
export async function writeBookingIntakeData(
  trx: Transaction<DB>,
  booking: Booking,
  days: InputDay[],
  editingDraft: boolean,
  newDraftDayIds?: ReadonlySet<string>,
) {
  const prior = editingDraft
    ? (await readBookingIntakeData(trx, booking)).days
    : [];

  const byId = new Map(prior.map((day) => [day.eventDayId, day]));

  const byDate = new Map(prior.map((day) => [day.date, day]));

  const retained = new Set<string>();

  const entries = days.map((day) => {
    const old = day.eventDayId
      ? byId.get(day.eventDayId)
      : byDate.get(day.date);

    if (
      editingDraft &&
      day.eventDayId &&
      !old &&
      !newDraftDayIds?.has(day.eventDayId)
    )
      throw new Error("Choose a day on the current draft");

    const id = old?.eventDayId ?? day.eventDayId ?? randomUUID();

    if (retained.has(id)) throw new Error("Duplicate requested day");

    retained.add(id);

    return { day, id, old };
  });

  const removed = prior.filter((day) => !retained.has(day.eventDayId));

  if (removed.length)
    await trx
      .deleteFrom("event_days")
      .where("booking_request_id", "=", booking.id)
      .where(
        "id",
        "in",
        removed.map((day) => day.eventDayId),
      )
      .execute();

  // Temporarily move changed dates to unused dates so date swaps preserve IDs.
  const occupied = new Set([
    ...prior.map((day) => day.date),
    ...days.map((day) => day.date),
  ]);

  let temporary = Date.UTC(1000, 0, 1);

  for (const { id, day, old } of entries) {
    if (!old || old.date === day.date) continue;

    let date = new Date(temporary).toISOString().slice(0, 10);

    while (occupied.has(date)) {
      temporary += 86_400_000;
      date = new Date(temporary).toISOString().slice(0, 10);
    }

    occupied.add(date);
    await trx
      .updateTable("event_days")
      .set({ event_date: date })
      .where("id", "=", id)
      .where("booking_request_id", "=", booking.id)
      .execute();
  }

  for (const { id, day, old } of entries) {
    const values = {
      event_date: day.date,
      starts_at: day.startsAt ? new Date(day.startsAt) : null,
      ends_at: day.endsAt ? new Date(day.endsAt) : null,
      guest_count: day.guestCount ?? null,
      venue_kind: day.venueKind ?? null,
      customer_venue_name:
        day.venueKind === "customer_provided"
          ? (day.customerVenue?.name ?? null)
          : null,
      customer_venue_address:
        day.venueKind === "customer_provided"
          ? (day.customerVenue?.address ?? null)
          : null,
      customer_venue_instructions:
        day.venueKind === "customer_provided"
          ? (day.customerVenue?.instructions ?? null)
          : null,
      setup: day.setup ?? null,
      notes: day.notes ?? null,
      status: "requested" as const,
    };

    if (old)
      await trx
        .updateTable("event_days")
        .set(values)
        .where("id", "=", id)
        .where("booking_request_id", "=", booking.id)
        .execute();
    else
      await trx
        .insertInto("event_days")
        .values({ id, booking_request_id: booking.id, ...values })
        .execute();

    if (old?.venueId && old.venueId !== day.venueId)
      await trx
        .deleteFrom("event_days_venue")
        .where("event_day_id", "=", id)
        .execute();

    if (old?.packageId && old.packageId !== day.packageId)
      await trx
        .deleteFrom("event_days_package")
        .where("event_day_id", "=", id)
        .execute();

    const previousServices = new Map(
      old?.services?.map((service) => [service.serviceId, service]),
    );

    const selected = new Set(day.services?.map((service) => service.serviceId));

    const removedServices = [...previousServices.keys()].filter(
      (serviceId) => !selected.has(serviceId),
    );

    if (removedServices.length)
      await trx
        .deleteFrom("event_days_services")
        .where("event_day_id", "=", id)
        .where("service_id", "in", removedServices)
        .execute();

    if (day.venueId) {
      const excess_minutes =
        day.venueKind === "included"
          ? 0
          : venueExcessMinutes(
              day.venueMinutes,
              day.venueIncludedMinutes ?? null,
            );

      await trx
        .insertInto("event_days_venue")
        .values({
          event_day_id: id,
          venue_id: day.venueId,
          venue_version_id: day.venueVersionId!,
          added_by: "customer",
          notes: null,
          excess_minutes,
        })
        .onConflict((oc) =>
          oc.column("event_day_id").doUpdateSet({
            excess_minutes,
            venue_version_id: day.venueVersionId!,
          }),
        )
        .execute();
    }

    if (day.packageId) {
      const addon_quantities = JSON.stringify(day.packageAddons ?? []);

      await trx
        .insertInto("event_days_package")
        .values({
          event_day_id: id,
          package_id: day.packageId,
          package_version_id: day.packageVersionId!,
          added_by: "customer",
          notes: null,
          addon_quantities,
        })
        .onConflict((oc) =>
          oc.column("event_day_id").doUpdateSet({ addon_quantities }),
        )
        .execute();
    }

    for (const service of day.services ?? []) {
      const previous = previousServices.get(service.serviceId);

      if (
        !previous ||
        (service.serviceVersionId === previous.serviceVersionId &&
          service.requestedHours === previous.requestedHours &&
          service.requestedPax === (previous.requestedPax ?? undefined) &&
          service.notes === previous.notes &&
          JSON.stringify(service.addonQuantities ?? []) ===
            JSON.stringify(previous.addonQuantities))
      )
        continue;

      await trx
        .updateTable("event_days_services")
        .set({
          service_version_id: service.serviceVersionId,
          requested_hours: service.requestedHours?.toString() ?? null,
          requested_pax: service.requestedPax ?? null,
          addon_quantities: JSON.stringify(service.addonQuantities ?? []),
          notes: service.notes ?? null,
          updated_at: sql<Date>`clock_timestamp()`,
        })
        .where("event_day_id", "=", id)
        .where("service_id", "=", service.serviceId)
        .execute();
    }

    const additions = day.services?.filter(
      (service) => !previousServices.has(service.serviceId),
    );

    if (additions?.length)
      await trx
        .insertInto("event_days_services")
        .values(
          additions.map((service) => ({
            event_day_id: id,
            service_id: service.serviceId,
            service_version_id: service.serviceVersionId,
            requested_hours: service.requestedHours?.toString() ?? null,
            requested_pax: service.requestedPax ?? null,
            addon_quantities: JSON.stringify(service.addonQuantities ?? []),
            notes: service.notes ?? null,
            added_by: "customer" as const,
          })),
        )
        .execute();
  }
}
