import { pinnedCatalog } from "../catalog/catalog-version.js";
import { publishedVenueLocation } from "../venues/published-venue-location.js";
import { effectiveVenueId } from "./effective-day-venue.js";
import {
  bookingEventDaySchema,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { sql, type Kysely } from "kysely";
import {
  packageAddonsSchema,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { packageAddonChoicesSchema } from "@event-management/contracts/booking-draft";
import { countUnavailablePackageAddons } from "@event-management/contracts/booking-day-choices";
import type { DB } from "../../db/types.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import { loadPackageServices } from "../packages/load-package-services.js";
import { packageServiceTerms } from "../../services/packages/package-service-card.js";

export type PlanningDay = BookingEventDay;

export const publicEventDay = (day: PlanningDay) =>
  bookingEventDaySchema.parse(day);

export const quotedEventDay = publicEventDay;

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
    .leftJoin(
      pinnedCatalog("venues", "v"),
      "v.version_id",
      "dv.venue_version_id",
    )
    .leftJoin("event_days_package as dp", "dp.event_day_id", "d.id")
    .leftJoin(
      pinnedCatalog("packages", "p"),
      "p.version_id",
      "dp.package_version_id",
    )
    .select([
      "d.id",
      "d.booking_request_id",
      sql<string>`d.event_date::text`.as("date"),
      "d.starts_at",
      "d.ends_at",
      "d.guest_count",
      "d.customer_venue_name",
      "d.customer_venue_address",
      "d.customer_venue_instructions",
      sql<string | null>`d.venue_kind`.as("venue_kind"),
      sql<
        string[]
      >`coalesce((select array_agg(pvv.venue_id::text order by pvv.sort_order) from package_version_venues pvv where pvv.package_version_id = dp.package_version_id), array[]::text[])`.as(
        "package_venue_ids",
      ),
      "d.setup",
      "d.notes",
      "d.status",
      "d.decline_reason",
      "d.replacement_event_day_id",
      utcTimestampSql("d.updated_at").as("day_revision"),
      "b.time_zone",
      "dv.venue_id",
      "dv.venue_version_id",
      "v.current_version_id as latest_venue_version_id",
      "v.name as venue_name",
      publishedVenueLocation(sql.ref("b.organizer_id"), effectiveVenueId).as(
        "venue_location",
      ),
      "v.max_guests as venue_max_guests",
      "v.included_minutes as venue_included_minutes",
      "v.overtime_rate_minor as venue_overtime_rate_minor",
      "dv.excess_minutes as venue_excess_minutes",
      "dp.package_id",
      "dp.package_version_id",
      "p.current_version_id as latest_package_version_id",
      "p.name as package_name",
      "p.max_guests as package_max_guests",
      "p.duration_minutes as package_included_minutes",
      "p.addons",
      "dp.addon_quantities",
    ])
    .where("d.booking_request_id", "in", bookingIds)
    .orderBy("d.event_date")
    .orderBy("d.created_at")
    .orderBy("d.id")
    .execute();

  const assignments = days.length
    ? await db
        .selectFrom("event_days_services as ds")
        .innerJoin(
          pinnedCatalog("services", "s"),
          "s.version_id",
          "ds.service_version_id",
        )
        .select([
          "ds.event_day_id",
          "ds.id as service_line_id",
          "ds.service_id",
          "ds.service_version_id",
          "s.current_version_id as latest_service_version_id",
          "ds.requested_hours",
          sql<unknown>`ds.addon_quantities`.as("service_addon_quantities"),
          sql<unknown>`(select sv.addons from service_versions sv where sv.id = coalesce((select ps.service_version_id from package_version_services ps join event_days_package dp2 on dp2.package_version_id = ps.package_version_id where dp2.event_day_id = ds.event_day_id and ps.service_id = ds.service_id), ds.service_version_id))`.as(
            "service_addons",
          ),
          "ds.requested_pax",
          "ds.notes",
          "s.name",
          "s.included_pax",
          "s.included_minutes",
          "s.pricing_mode",
          "s.base_price_minor",
          "s.rate_unit",
          "s.extra_pax_rate_minor",
          "s.extra_hour_rate_minor",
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
    ...new Set(
      days.flatMap((day) =>
        day.package_version_id ? [day.package_version_id] : [],
      ),
    ),
  ]);

  for (const row of days) {
    const venueId = row.venue_id;
    const addons = packageAddonsSchema.safeParse(row.addons).data ?? [];
    const choices = packageAddonChoicesSchema.parse(row.addon_quantities ?? []);

    const packageAddons = choices.flatMap(({ addonId, quantity }) => {
      const addon = addons.find(({ id }) => id === addonId);

      return addon ? [{ ...addon, quantity }] : [];
    });

    const included = new Map(
      packageServices
        .filter(
          (service) => service.package_version_id === row.package_version_id,
        )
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
      venueKind: row.venue_kind,
      customerVenue:
        row.venue_kind === "customer_provided"
          ? {
              name: row.customer_venue_name!,
              address: row.customer_venue_address!,
              instructions: row.customer_venue_instructions,
            }
          : null,
      packageVenueIds: row.package_venue_ids,
      venueVersionId: row.venue_version_id,
      latestVenueVersionId: row.latest_venue_version_id,
      venueName: venueId ? row.venue_name : null,
      venueLocation: row.venue_location,
      venueIsSeparate: Boolean(
        venueId && !row.package_venue_ids.includes(venueId),
      ),
      venueMaxGuests: venueId ? row.venue_max_guests : null,
      venueIncludedMinutes: venueId ? row.venue_included_minutes : null,
      venueExcessMinutes: venueId ? row.venue_excess_minutes : 0,
      venueOvertimeRateMinor:
        venueId && row.venue_overtime_rate_minor !== null
          ? Number(row.venue_overtime_rate_minor)
          : null,
      packageId: row.package_id,
      packageVersionId: row.package_version_id,
      latestPackageVersionId: row.latest_package_version_id,
      packageName: row.package_name,
      packageMaxGuests: row.package_max_guests,
      packageIncludedMinutes: row.package_included_minutes,
      packageAddons,
      unavailablePackageAddonCount: countUnavailablePackageAddons(
        choices,
        addons,
      ),
      packageVenueId:
        venueId && row.package_venue_ids.includes(venueId) ? venueId : null,
      packageVenueName:
        venueId && row.package_venue_ids.includes(venueId)
          ? row.venue_name
          : null,
      packageVenueMaxGuests:
        venueId && row.package_venue_ids.includes(venueId)
          ? row.venue_max_guests
          : null,
      replacementEventDayId: row.replacement_event_day_id,
      updatedAt: row.day_revision,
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
          };
          const terms = packageRow
            ? packageServiceTerms(packageRow)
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
            serviceLineId: service.service_line_id,
            serviceId: service.service_id,
            addonQuantities: packageAddonChoicesSchema.parse(
              service.service_addon_quantities ?? [],
            ),
            addons:
              packageAddonsSchema.safeParse(service.service_addons).data ?? [],
            serviceVersionId: service.service_version_id,
            latestServiceVersionId: service.latest_service_version_id,
            name: packageRow?.name ?? service.name,
            requestedHours:
              service.requested_hours == null
                ? null
                : Number(service.requested_hours),
            requestedPax: service.requested_pax,
            notes: service.notes,
            included: Boolean(packageRow),
            ...terms,
          };
        }),
    });

    const group = result.get(row.booking_request_id) ?? [];
    group.push(day);
    result.set(row.booking_request_id, group);
  }

  return result;
}
