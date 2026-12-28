import {
  bookingEventDaySchema,
  bookingDayServiceSchema,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import {
  packageAddonsSchema,
  resolvePackageServiceTerms,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { packageAddonChoicesSchema } from "@event-management/contracts/booking-draft";
import {
  countUnavailablePackageAddons,
  isSeparateVenue,
} from "@event-management/contracts/booking-day-choices";
import type { DB } from "../../db/types.js";
import { loadPackageServices } from "../packages/load-package-services.js";

export type PlanningDay = BookingEventDay;

export const publicEventDay = (day: PlanningDay) =>
  bookingEventDaySchema.parse(day);

export const quotedEventDay = publicEventDay;

const confirmedServiceSchema = bookingDayServiceSchema.pick({
  serviceId: true,
  name: true,
  included: true,
  includedPax: true,
  includedMinutes: true,
  maximumPax: true,
  maximumMinutes: true,
});

const confirmedDayCatalogSchema = bookingEventDaySchema.pick({
  packageName: true,
  packageMaxGuests: true,
  packageIncludedMinutes: true,
  packageAddons: true,
  packageVenueId: true,
  packageVenueName: true,
  packageVenueMaxGuests: true,
  venueId: true,
  venueName: true,
  venueIsSeparate: true,
  venueMaxGuests: true,
  venueIncludedMinutes: true,
  venueExcessMinutes: true,
  venueOvertimeRateMinor: true,
});

const confirmedSelectionsSchema = z.object({
  selections: confirmedDayCatalogSchema.partial().extend({
    services: z.array(
      confirmedServiceSchema.partial().required({
        serviceId: true,
        name: true,
        included: true,
      }),
    ),
  }),
});

export function confirmedBookingDaySelections(day: BookingEventDay) {
  return {
    ...confirmedDayCatalogSchema.parse(day),
    services: day.services.map((service) =>
      confirmedServiceSchema.parse(service),
    ),
  };
}

export async function listBookingEventDaysData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const result = new Map<string, PlanningDay[]>();

  if (!bookingIds.length) return result;

  const days = await db
    .selectFrom("event_days as d")
    .innerJoin("booking_requests as b", "b.id", "d.booking_request_id")
    .leftJoin("event_days_venue as dv", "dv.event_day_id", "d.id")
    .leftJoin("venues as v", "v.id", "dv.venue_id")
    .leftJoin("event_days_package as dp", "dp.event_day_id", "d.id")
    .leftJoin("packages as p", "p.id", "dp.package_id")
    .leftJoin("venues as pv", "pv.id", "p.venue_id")
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("inquiry_event_briefs as history")
          .select("history.rule_snapshot")
          .whereRef("history.event_day_id", "=", "d.id")
          .orderBy("history.confirmed_at", "desc")
          .orderBy("history.id", "desc")
          .limit(1)
          .as("brief"),
      (join) => join.onTrue(),
    )
    .select([
      "d.id",
      "d.booking_request_id",
      sql<string>`d.event_date::text`.as("date"),
      "d.starts_at",
      "d.ends_at",
      "d.guest_count",
      "d.setup",
      "d.notes",
      "d.status",
      "d.decline_reason",
      "d.replacement_event_day_id",
      "d.updated_at",
      "b.time_zone",
      "dv.venue_id",
      "v.name as venue_name",
      "v.max_guests as venue_max_guests",
      "v.included_minutes as venue_included_minutes",
      "v.overtime_rate_minor as venue_overtime_rate_minor",
      "dv.excess_minutes as venue_excess_minutes",
      "dp.package_id",
      "p.name as package_name",
      "p.max_guests as package_max_guests",
      "p.duration_minutes as package_included_minutes",
      "p.addons",
      "dp.addon_quantities",
      "p.venue_id as package_venue_id",
      "pv.name as package_venue_name",
      "pv.max_guests as package_venue_max_guests",
      "brief.rule_snapshot",
    ])
    .where("d.booking_request_id", "in", bookingIds)
    .orderBy("d.event_date")
    .orderBy("d.created_at")
    .orderBy("d.id")
    .execute();

  const assignments = days.length
    ? await db
        .selectFrom("event_days_services as ds")
        .innerJoin("services as s", "s.id", "ds.service_id")
        .select([
          "ds.event_day_id",
          "ds.service_id",
          "ds.requested_hours",
          "ds.requested_pax",
          "ds.notes",
          "s.name",
          "s.included_pax",
          "s.included_minutes",
          "s.pricing_mode",
          "s.base_price_minor",
          "s.rate_unit",
          "s.minimum_pax",
          "s.extra_pax_rate_minor",
          "s.extra_hour_rate_minor",
          "s.maximum_pax",
          "s.maximum_minutes",
        ])
        .where(
          "ds.event_day_id",
          "in",
          days.map((day) => day.id),
        )
        .orderBy("ds.created_at")
        .orderBy("ds.id")
        .execute()
    : [];

  const packageServices = await loadPackageServices(db, [
    ...new Set(days.flatMap((day) => (day.package_id ? [day.package_id] : []))),
  ]);
  for (const row of days) {
    const snapshot = confirmedSelectionsSchema.safeParse(row.rule_snapshot);
    const { services: frozenServices = [], ...frozenCatalog } = snapshot.data
      ?.selections ?? { services: [] };

    const confirmedServices = new Map(
      frozenServices.map((service) => [service.serviceId, service]),
    );

    const venueId = isSeparateVenue(row.venue_id, {
      venueId: row.package_venue_id,
    })
      ? row.venue_id
      : null;
    const venueIdWasFrozen = frozenCatalog.venueId !== undefined;
    const oldPackageVenueName =
      !venueIdWasFrozen && row.venue_id && !venueId
        ? frozenCatalog.venueName
        : undefined;
    const addons = packageAddonsSchema.safeParse(row.addons).data ?? [];
    const choices = packageAddonChoicesSchema.parse(row.addon_quantities ?? []);

    const packageAddons = choices.flatMap(({ addonId, quantity }) => {
      const addon = addons.find(({ id }) => id === addonId);

      return addon ? [{ ...addon, quantity }] : [];
    });

    const included = new Map(
      packageServices
        .filter((service) => service.package_id === row.package_id)
        .map((service) => [service.service_id, service]),
    );

    const day = bookingEventDaySchema.parse({
      id: row.id,
      date: row.date,
      startsAt: row.starts_at?.toISOString() ?? null,
      endsAt: row.ends_at?.toISOString() ?? null,
      endDate:
        row.ends_at && row.time_zone
          ? calendarDateInTimeZone(row.ends_at, row.time_zone)
          : null,
      guestCount: row.guest_count,
      setup: row.setup,
      notes: row.notes,
      status: row.status,
      declineReason: row.decline_reason,
      venueId,
      venueName: venueId ? row.venue_name : null,
      venueIsSeparate: Boolean(venueId),
      venueMaxGuests: venueId ? row.venue_max_guests : null,
      venueIncludedMinutes: venueId ? row.venue_included_minutes : null,
      venueExcessMinutes: venueId ? row.venue_excess_minutes : 0,
      venueOvertimeRateMinor:
        venueId && row.venue_overtime_rate_minor !== null
          ? Number(row.venue_overtime_rate_minor)
          : null,
      packageId: row.package_id,
      packageName: row.package_name,
      packageMaxGuests: row.package_max_guests,
      packageIncludedMinutes: row.package_included_minutes,
      packageAddons,
      unavailablePackageAddonCount: countUnavailablePackageAddons(
        choices,
        addons,
      ),
      packageVenueId: row.package_venue_id,
      packageVenueName: oldPackageVenueName ?? row.package_venue_name,
      packageVenueMaxGuests: row.package_venue_max_guests,
      ...frozenCatalog,
      ...(!venueIdWasFrozen && !venueId && { venueName: null }),
      replacementEventDayId: row.replacement_event_day_id,
      updatedAt: row.updated_at.toISOString(),
      services: assignments
        .filter((service) => service.event_day_id === row.id)
        .map((service) => {
          const packageRow = included.get(service.service_id);
          const rate = (value: string | null) =>
            value === null ? null : Number(value);
          const standalone = {
            pricingMode: service.pricing_mode,
            basePriceMinor: rate(service.base_price_minor) ?? 0,
            rateUnit: service.rate_unit as ServiceRateUnit | null,
            includedPax: service.included_pax,
            includedMinutes: service.included_minutes,
            extraPaxRateMinor: rate(service.extra_pax_rate_minor),
            extraHourRateMinor: rate(service.extra_hour_rate_minor),
            minimumPax: service.minimum_pax,
            maximumPax: service.maximum_pax,
            maximumMinutes: service.maximum_minutes,
          };
          const terms = packageRow
            ? resolvePackageServiceTerms(standalone, {
                serviceId: packageRow.service_id,
                includedPax: packageRow.included_pax,
                includedMinutes: packageRow.included_minutes,
                allowExtraGuests: packageRow.allow_extra_guests,
                allowExtraHours: packageRow.allow_extra_hours,
                extraPaxRateMinor: rate(packageRow.extra_pax_rate_minor),
                extraHourRateMinor: rate(packageRow.extra_hour_rate_minor),
                sortOrder: packageRow.sort_order,
              })
            : {
                includedPax: standalone.includedPax,
                includedMinutes: standalone.includedMinutes,
                allowExtraGuests:
                  standalone.extraPaxRateMinor !== null ||
                  (standalone.pricingMode === "rate" &&
                    standalone.rateUnit === "pax"),
                allowExtraHours:
                  standalone.extraHourRateMinor !== null ||
                  (standalone.pricingMode === "rate" &&
                    standalone.rateUnit === "hour"),
                extraPaxRateMinor:
                  standalone.pricingMode === "rate" &&
                  standalone.rateUnit === "pax"
                    ? standalone.basePriceMinor
                    : standalone.extraPaxRateMinor,
                extraHourRateMinor:
                  standalone.pricingMode === "rate" &&
                  standalone.rateUnit === "hour"
                    ? standalone.basePriceMinor
                    : standalone.extraHourRateMinor,
              };
          return {
            serviceId: service.service_id,
            name: service.name,
            requestedHours:
              service.requested_hours == null
                ? null
                : Number(service.requested_hours),
            requestedPax: service.requested_pax,
            notes: service.notes,
            included: Boolean(packageRow),
            ...terms,
            maximumPax: service.maximum_pax,
            maximumMinutes: service.maximum_minutes,
            ...confirmedServices.get(service.service_id),
          };
        }),
    });

    const group = result.get(row.booking_request_id) ?? [];
    group.push(day);
    result.set(row.booking_request_id, group);
  }

  return result;
}
