import { pinnedCatalog } from "../../data/catalog/catalog-version.js";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  packageAddonsSchema,
  packageServiceRequestProblems,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { packageAddonChoicesSchema } from "@event-management/contracts/booking-draft";
import {
  packageAddonsError,
  packageEventMinutes,
  packageServiceTimeError,
  deriveDayEndsAt,
  venueFits,
  venueExcessMinutes,
} from "@event-management/contracts/booking-day-choices";
import {
  inquiryPlanningScope,
  noInquiryPlanning,
  type EventDayPlan,
  type EventDayVenuePlan,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Selectable, type Transaction } from "kysely";
import type { BookingRequests, DB, JsonObject } from "../../db/types.js";
import { addStatusHistoryData } from "../../data/booking-requests/add-status-history.js";
import { loadPackageServices } from "../../data/packages/load-package-services.js";
import { packageServiceTerms } from "../packages/package-service-card.js";
import { recordDayQuotationReviews } from "../../data/booking-requests/inquiry-workflow-records.js";
import {
  outdateBookingQuotationData,
  outdateEventDayQuotationData,
} from "../../data/quotations/outdate-event-day-quotation.js";
import { preserveQuotationNotesScope } from "../quotations/daily-quotation.js";
import { endEventDayData } from "../../data/event-days/end-event-day.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import { releaseDaySlotsData } from "../../data/venue-reservations/release-venue-slots.js";
import {
  dayHasSlotHistory,
  syncDaySlot,
} from "../venue-reservations/booking-slots.js";
import { cancelBookingEventDaysService } from "./cancel-booking-event-days.js";
import type { PrivateUpdate } from "./inquiry-workflow-consultations.js";
import {
  requestedDayReadinessError,
  requestedDayTimesError,
} from "./requested-day-times.js";
import { scopeDetail } from "./inquiry-workflow-scope.js";

type Booking = Selectable<BookingRequests>;

type Day = InquiryWorkflow["days"][number];

type DayState = Pick<
  InquiryWorkflow,
  "days" | "dayDecisions" | "bookingTimeZone"
>;

type DayAction = Extract<
  InquiryWorkflowAction,
  {
    kind:
      | "confirm_day"
      | "decline_day"
      | "save_day"
      | "remove_day"
      | "move_day"
      | "postpone_day"
      | "cancel_day"
      | "cancel_booking";
  }
>;

const dayError = <S extends 400 | 404 | 409>(error: string, status: S) => ({
  error,
  status,
});

export function isInquiryDayAction(
  action: InquiryWorkflowAction,
): action is DayAction {
  return [
    "confirm_day",
    "decline_day",
    "save_day",
    "remove_day",
    "move_day",
    "postpone_day",
    "cancel_day",
    "cancel_booking",
  ].includes(action.kind);
}

export async function savePlan(
  trx: Transaction<DB>,
  booking: Booking,
  state: DayState,
  actorId: string,
  day: EventDayPlan | EventDayVenuePlan,
  previous: Day | undefined,
  moving = false,
  editableStatus: "requested" | "scheduled" = "requested",
  addedBy: "customer" | "organizer" = "organizer",
  validateOnly = false,
  strictCustomerPlan = false,
) {
  if (strictCustomerPlan && addedBy === "customer") {
    if (
      day.notes != null ||
      day.services?.some((service) => service.notes != null)
    )
      return dayError("Private notes cannot be edited", 400);

    if (previous && day.setup !== previous.setup)
      return dayError("Setup cannot be edited", 400);

    day = { ...day, notes: previous?.notes ?? null };
  }

  day = {
    ...day,
    startsAt: day.startsAt ? new Date(day.startsAt).toISOString() : null,
    endsAt: day.endsAt ? new Date(day.endsAt).toISOString() : null,
  };

  if (
    state.days.some(
      (row) =>
        row.date === day.date &&
        row.id !== previous?.id &&
        row.status === "requested",
    )
  )
    return dayError("This date is already in the plan", 409);

  const oldServices = previous?.services ?? [];
  type ServiceExtras = {
    addonQuantities?: { addonId: string; quantity: number }[];
  };

  const orderServiceAddons = (
    items: NonNullable<ServiceExtras["addonQuantities"]>,
  ) => [...items].sort((a, b) => a.addonId.localeCompare(b.addonId));

  const extras = (service: unknown) =>
    orderServiceAddons((service as ServiceExtras).addonQuantities ?? []);

  const selectedServices = (
    day.services ??
    oldServices.map(
      ({ serviceId, requestedHours, requestedPax, notes, ...rest }) => ({
        addonQuantities: extras(rest),
        serviceId,
        ...(requestedHours != null && { requestedHours }),
        ...(requestedPax != null && { requestedPax }),
        ...(notes != null && { notes }),
      }),
    )
  ).map((service) => ({
    serviceId: service.serviceId,
    addonQuantities: orderServiceAddons(
      (service as ServiceExtras).addonQuantities ??
        extras(
          oldServices.find((old) => old.serviceId === service.serviceId) ?? {},
        ),
    ),
    requestedHours: service.requestedHours ?? null,
    requestedPax: service.requestedPax ?? null,
    notes:
      strictCustomerPlan && addedBy === "customer"
        ? (oldServices.find((old) => old.serviceId === service.serviceId)
            ?.notes ?? null)
        : (service.notes ?? null),
  }));

  const previousServices = oldServices.map(
    ({ serviceId, requestedHours, requestedPax, notes, ...rest }) => ({
      serviceId,
      addonQuantities: extras(rest),
      requestedHours,
      requestedPax: requestedPax ?? null,
      notes,
    }),
  );

  const sorted = <T extends { serviceId: string }>(items: T[]) =>
    [...items].sort((a, b) => a.serviceId.localeCompare(b.serviceId));

  const venueIds = [
    ...new Set(
      [previous?.venueId, day.venueId].filter((id): id is string => !!id),
    ),
  ];

  const packageIds = [
    ...new Set(
      [previous?.packageId, day.packageId].filter((id): id is string => !!id),
    ),
  ];

  const serviceIds = [
    ...new Set(
      [...previousServices, ...selectedServices].map(
        ({ serviceId }) => serviceId,
      ),
    ),
  ];

  const oldServicePins = new Map(
    oldServices
      .filter(
        (service) => !service.included || previous?.packageId === day.packageId,
      )
      .map((service) => [service.serviceId, service.serviceVersionId]),
  );

  // Lock packages and services before venues, which every slot check locks last.
  const [packages, services, venues] = await Promise.all([
    packageIds.length
      ? trx
          .selectFrom(pinnedCatalog("packages", "packages"))
          .select([
            "id",
            "version_id",
            "name",
            "price",
            "max_guests",
            "duration_minutes",
            "archived_at",
            "deleted_at",
            "published_at",
            "package_type",
            "venue_id",
            "addons",
            "custom_for_booking_request_id",
          ])
          .where("organizer_id", "=", booking.organizer_id)
          .where("id", "in", packageIds)
          .where((eb) =>
            previous?.packageId && previous.packageVersionId
              ? eb.or([
                  eb("version_id", "=", previous.packageVersionId),
                  eb.and([
                    eb("id", "!=", previous.packageId),
                    eb("version_id", "=", eb.ref("current_version_id")),
                  ]),
                ])
              : eb("version_id", "=", eb.ref("current_version_id")),
          )
          .forShare()
          .execute()
      : [],
    serviceIds.length
      ? trx
          .selectFrom(pinnedCatalog("services", "services"))
          .select([
            "id",
            "version_id",
            "name",
            "pricing_mode",
            "base_price_minor",
            "rate_unit",
            "included_pax",
            "included_minutes",
            "extra_pax_rate_minor",
            "extra_hour_rate_minor",
            "archived_at",
            "deleted_at",
            "published_at",
          ])
          .where("organizer_id", "=", booking.organizer_id)
          .where("id", "in", serviceIds)
          .where((eb) =>
            eb.or(
              serviceIds.map((id) =>
                eb.and([
                  eb("id", "=", id),
                  eb(
                    "version_id",
                    "=",
                    oldServicePins.get(id) ?? eb.ref("current_version_id"),
                  ),
                ]),
              ),
            ),
          )
          .forShare()
          .execute()
      : [],
    venueIds.length
      ? trx
          .selectFrom(pinnedCatalog("venues", "venues"))
          .select([
            "id",
            "version_id",
            "name",
            "fixed_price_pesos",
            "included_minutes",
            "max_guests",
            "archived_at",
            "published_at",
          ])
          .where("organizer_id", "=", booking.organizer_id)
          .where("id", "in", venueIds)
          .where((eb) =>
            previous?.venueId && previous.venueVersionId
              ? eb.or([
                  eb("version_id", "=", previous.venueVersionId),
                  eb.and([
                    eb("id", "!=", previous.venueId),
                    eb("version_id", "=", eb.ref("current_version_id")),
                  ]),
                ])
              : eb("version_id", "=", eb.ref("current_version_id")),
          )
          // Keeps the venue row, but never blocks a slot check by another booking.
          .orderBy("id")
          .$if(venueSlotRulesEnabled(), (query) => query.forKeyShare())
          .$if(!venueSlotRulesEnabled(), (query) => query.forShare())
          .execute()
      : [],
  ]);

  const pkg = packages.find(({ id }) => id === day.packageId);

  if (
    strictCustomerPlan &&
    addedBy === "customer" &&
    pkg?.package_type === "custom" &&
    day.packageId !== previous?.packageId
  )
    return dayError("Choose an available package from this organizer", 404);

  const packageServices = await loadPackageServices(
    trx,
    pkg ? [pkg.version_id] : [],
  );

  const packageServiceById = new Map(
    packageServices.map((item) => [item.service_id, item]),
  );

  if (
    strictCustomerPlan &&
    addedBy === "customer" &&
    packageServices.some(
      (item) =>
        Number(item.add_price_minor) === 0 &&
        !selectedServices.some(
          (service) => service.serviceId === item.service_id,
        ),
    )
  )
    return dayError("Included services cannot be removed", 409);

  if (
    day.packageId &&
    (!pkg ||
      (pkg.package_type === "custom" &&
        pkg.custom_for_booking_request_id !== booking.id) ||
      (day.packageId !== previous?.packageId &&
        (pkg.archived_at ||
          pkg.deleted_at ||
          (pkg.package_type === "catalog" && !pkg.published_at))))
  )
    return dayError("Choose an available package from this organizer", 404);

  const packageVenues = pkg
    ? (
        await sql<{
          venue_id: string;
          venue_version_id: string;
          max_guests: number | null;
        }>`select pvv.venue_id, pvv.venue_version_id, vv.max_guests from package_version_venues pvv join venue_versions vv on vv.id = pvv.venue_version_id and vv.organizer_id = pvv.organizer_id where pvv.package_version_id = ${pkg.version_id}::uuid and pvv.organizer_id = ${booking.organizer_id}::uuid order by pvv.sort_order`.execute(
          trx,
        )
      ).rows
    : [];
  const venueId = day.venueId;

  const includedVenue = packageVenues.find((item) => item.venue_id === venueId);

  const venue = venues.find(({ id }) => id === venueId);

  const inputKind =
    day.venueKind ??
    (day.venueId === previous?.venueId ? previous?.venueKind : undefined);
  const venueKind = venueId
    ? includedVenue
      ? "included"
      : "separate"
    : inputKind === "customer_provided" || inputKind === "help_requested"
      ? inputKind
      : "none";
  const customerVenue =
    venueKind === "customer_provided"
      ? "customerVenue" in day
        ? day.customerVenue
        : (previous?.customerVenue ?? null)
      : null;

  if (venueKind === "customer_provided" && !customerVenue)
    return dayError("Enter the venue name and address", 400);

  if (
    ((inputKind === "none" ||
      inputKind === "customer_provided" ||
      inputKind === "help_requested") &&
      !!venueId) ||
    (inputKind === "included" && !includedVenue) ||
    (inputKind === "separate" && (!venueId || includedVenue))
  )
    return dayError("Choose a valid venue option", 400);

  if (
    venueId &&
    (!includedVenue || (strictCustomerPlan && addedBy === "customer")) &&
    (!venue ||
      (venueId !== previous?.venueId &&
        (venue.archived_at || !venue.published_at)))
  )
    return dayError("Choose an available venue from this organizer", 404);

  const capacity = includedVenue ? includedVenue.max_guests : venue?.max_guests;

  if (venueId && !venueFits(capacity, day.guestCount, pkg?.max_guests))
    return dayError(
      "The selected venue cannot accommodate this guest count",
      400,
    );

  const oldVenue = previous
    ? await trx
        .selectFrom("event_days_venue")
        .selectAll()
        .where("event_day_id", "=", previous.id)
        .executeTakeFirst()
    : undefined;
  const oldPackage = previous
    ? await trx
        .selectFrom("event_days_package")
        .selectAll()
        .where("event_day_id", "=", previous.id)
        .executeTakeFirst()
    : undefined;
  const oldPackageAddons = packageAddonChoicesSchema.parse(
    oldPackage?.addon_quantities ?? [],
  );
  const packageAddons =
    day.packageAddons ??
    (day.packageId === oldPackage?.package_id ? oldPackageAddons : []);
  const addonError =
    day.packageAddons &&
    packageAddonsError(
      day.packageAddons,
      packageAddonsSchema.safeParse(pkg?.addons).data ?? [],
    );

  if (addonError) return dayError(addonError, 400);

  const eventMinutes = pkg
    ? packageEventMinutes(
        {
          durationMinutes: pkg.duration_minutes,
          addons: packageAddonsSchema.parse(pkg.addons),
        },
        packageAddons,
      )
    : null;

  if (eventMinutes !== null)
    day = { ...day, endsAt: deriveDayEndsAt(day.startsAt, eventMinutes) };

  const invalid = requestedDayTimesError(
    day.date,
    day.startsAt,
    day.endsAt,
    state.bookingTimeZone,
  );

  if (invalid) return dayError(invalid, 400);

  if (moving && (!day.startsAt || !day.endsAt))
    return dayError("Enter the replacement date, start and end times", 400);

  const oldVenueExcess = oldVenue?.excess_minutes ?? 0;
  const venueExcess =
    !venueId || includedVenue
      ? 0
      : venueId === oldVenue?.venue_id && day.venueMinutes === undefined
        ? oldVenueExcess
        : venueExcessMinutes(day.venueMinutes, venue?.included_minutes ?? null);

  const orderAddons = (items: typeof packageAddons) =>
    [...items].sort((a, b) => a.addonId.localeCompare(b.addonId));

  const addonsChanged = !isDeepStrictEqual(
    orderAddons(oldPackageAddons),
    orderAddons(packageAddons),
  );
  const packageChanged =
    day.packageId !== (oldPackage?.package_id ?? null) || addonsChanged;
  const venueVersionId =
    venueId === oldVenue?.venue_id && previous?.packageId === day.packageId
      ? oldVenue.venue_version_id
      : (includedVenue?.venue_version_id ?? venue?.version_id);
  const venueChanged =
    venueId !== (oldVenue?.venue_id ?? null) ||
    venueExcess !== oldVenueExcess ||
    (venueId !== null && venueVersionId !== oldVenue?.venue_version_id) ||
    !isDeepStrictEqual(customerVenue, previous?.customerVenue ?? null) ||
    venueKind !==
      (previous?.venueKind ??
        (previous?.venueId
          ? previous.venueIsSeparate
            ? "separate"
            : "included"
          : "none"));

  const oldPlan = previous && {
    date: previous.date,
    startsAt: previous.startsAt,
    endsAt: previous.endsAt,
    guestCount: previous.guestCount,
    setup: previous.setup,
    notes: previous.notes,
    services: sorted(previousServices),
  };
  const nextPlan = {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: day.notes,
    services: sorted(selectedServices),
  };

  for (const selected of selectedServices) {
    const service = services.find(({ id }) => id === selected.serviceId);

    if (
      !service ||
      (!previousServices.some(
        ({ serviceId }) => serviceId === selected.serviceId,
      ) &&
        (service.archived_at || service.deleted_at || !service.published_at))
    )
      return dayError("Choose available services from this organizer", 404);
  }

  for (const selected of selectedServices) {
    const included = packageServiceById.get(selected.serviceId);

    if (!included) continue;

    const problem =
      packageServiceTimeError(eventMinutes, selected.requestedHours) ??
      packageServiceRequestProblems(packageServiceTerms(included), selected)[0];

    if (problem) return dayError(`${included.name}: ${problem}`, 400);
  }

  for (const selected of selectedServices) {
    const included = packageServiceById.get(selected.serviceId);

    const service = services.find((item) => item.id === selected.serviceId)!;

    const version = included?.service_version_id ?? service.version_id;
    const result = await sql<{
      addons: unknown;
    }>`select addons from service_versions where id = ${version}::uuid and organizer_id = ${booking.organizer_id}::uuid`.execute(
      trx,
    );
    const addons =
      packageAddonsSchema.safeParse(result.rows[0]?.addons).data ?? [];

    if (
      !packageAddonChoicesSchema.safeParse(selected.addonQuantities).success ||
      selected.addonQuantities.some(
        (item) =>
          !addons.some(
            (addon) => addon.id === item.addonId && addon.unit === "item",
          ),
      )
    )
      return dayError("Choose valid service add-ons only once", 400);
  }

  if (
    !moving &&
    !packageChanged &&
    !venueChanged &&
    oldPlan &&
    isDeepStrictEqual(oldPlan, nextPlan)
  )
    return { unchanged: true as const };

  if (
    (venueKind === "customer_provided" ||
      venueKind === "help_requested" ||
      editableStatus === "scheduled") &&
    !inquiryPlanningScope({ ...day, venueId, services: selectedServices })
      .available
  )
    return dayError("Each event day needs a package, venue, or service", 400);

  if (moving) {
    const error = !inquiryPlanningScope({
      ...day,
      venueId,
      services: selectedServices,
    }).available
      ? noInquiryPlanning
      : requestedDayReadinessError(day, state.bookingTimeZone);

    if (error) return dayError(error, 409);
  }

  if (validateOnly) return { id: previous?.id ?? "" };

  const oldRows = previous
    ? await trx
        .selectFrom("event_days_services")
        .selectAll()
        .where("event_day_id", "=", previous.id)
        .execute()
    : [];

  const serviceVersion = (serviceId: string) =>
    packageServiceById.get(serviceId)?.service_version_id ??
    services.find(({ id }) => id === serviceId)!.version_id;

  if (
    previous?.status === "requested" &&
    editableStatus === "requested" &&
    addedBy === "organizer" &&
    !moving &&
    !packageChanged &&
    !venueChanged &&
    pkg?.version_id === oldPackage?.package_version_id &&
    oldPlan &&
    oldPlan.notes !== nextPlan.notes &&
    isDeepStrictEqual({ ...oldPlan, notes: nextPlan.notes }, nextPlan) &&
    oldRows.length === selectedServices.length &&
    selectedServices.every(({ serviceId }) =>
      oldRows.some(
        (row) =>
          row.service_id === serviceId &&
          row.service_version_id === serviceVersion(serviceId),
      ),
    )
  ) {
    await preserveQuotationNotesScope(
      trx,
      booking.id,
      previous.id,
      actorId,
    );

    const updated = await trx
      .updateTable("event_days")
      .set({
        notes: day.notes,
        // Refresh only an existing valid decision before the AFTER trigger runs.
        decision_snapshot: sql`case
          when decision_snapshot = public.event_day_decision_scope(id)
          then jsonb_set(decision_snapshot, '{notes}', coalesce(to_jsonb(${day.notes}::text), 'null'::jsonb))
          else decision_snapshot end`,
        updated_at: sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 microsecond')`,
      })
      .where("booking_request_id", "=", booking.id)
      .where("id", "=", previous.id)
      .where("status", "=", "requested")
      .returning("id")
      .executeTakeFirstOrThrow();

    return { id: updated.id, notesOnly: true as const };
  }

  const values = {
    event_date: day.date,
    starts_at: day.startsAt,
    ends_at: day.endsAt,
    guest_count: day.guestCount,
    venue_kind: venueKind,
    customer_venue_name: customerVenue?.name ?? null,
    customer_venue_address: customerVenue?.address ?? null,
    customer_venue_instructions: customerVenue?.instructions ?? null,
    ...(!moving && venueChanged
      ? { decision_at: null, decision_by: null, decision_snapshot: null }
      : {}),
    setup: day.setup,
    notes: day.notes,
    updated_at: sql<Date>`clock_timestamp()`,
  };
  const row =
    previous && !moving
      ? await trx
          .updateTable("event_days")
          .set({
            ...values,
            updated_at: sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 microsecond')`,
          })
          .where("booking_request_id", "=", booking.id)
          .where("id", "=", previous.id)
          .where("status", "=", editableStatus)
          .returning("id")
          .executeTakeFirstOrThrow()
      : await trx
          .insertInto("event_days")
          .values({
            ...values,
            booking_request_id: booking.id,
            status: moving ? "scheduled" : "requested",
          })
          .returning("id")
          .executeTakeFirstOrThrow();

  if (!moving && oldVenue && oldVenue.venue_id !== venueId)
    await trx
      .deleteFrom("event_days_venue")
      .where("event_day_id", "=", row.id)
      .execute();

  if (venueId && (venueChanged || moving))
    await trx
      .insertInto("event_days_venue")
      .values({
        event_day_id: row.id,
        venue_id: venueId,
        venue_version_id: venueVersionId!,
        excess_minutes: venueExcess,
        added_by: venueId === oldVenue?.venue_id ? oldVenue.added_by : addedBy,
        notes: venueId === oldVenue?.venue_id ? oldVenue.notes : null,
      })
      .onConflict((oc) =>
        oc.column("event_day_id").doUpdateSet({
          excess_minutes: venueExcess,
          venue_version_id: venueVersionId!,
          updated_at: sql<Date>`clock_timestamp()`,
        }),
      )
      .execute();

  if (!moving && oldPackage && oldPackage.package_id !== day.packageId)
    await trx
      .deleteFrom("event_days_package")
      .where("event_day_id", "=", row.id)
      .execute();

  if (day.packageId && (packageChanged || moving)) {
    const addon_quantities = JSON.stringify(packageAddons);
    await trx
      .insertInto("event_days_package")
      .values({
        event_day_id: row.id,
        package_id: day.packageId,
        package_version_id: pkg!.version_id,
        addon_quantities,
        added_by:
          day.packageId === oldPackage?.package_id
            ? oldPackage.added_by
            : addedBy,
        notes:
          day.packageId === oldPackage?.package_id ? oldPackage.notes : null,
      })
      .onConflict((oc) =>
        oc.column("event_day_id").doUpdateSet({
          addon_quantities,
          updated_at: sql<Date>`clock_timestamp()`,
        }),
      )
      .execute();
  }

  for (const old of oldRows)
    if (
      !selectedServices.some(({ serviceId }) => serviceId === old.service_id) &&
      !moving
    )
      await trx
        .deleteFrom("event_days_services")
        .where("event_day_id", "=", row.id)
        .where("id", "=", old.id)
        .execute();

  for (const selected of selectedServices) {
    const old = oldRows.find(
      ({ service_id }) => service_id === selected.serviceId,
    );

    if (
      !moving &&
      old &&
      (old.requested_hours === null ? null : Number(old.requested_hours)) ===
        selected.requestedHours &&
      old.requested_pax === selected.requestedPax &&
      old.notes === selected.notes &&
      old.service_version_id === serviceVersion(selected.serviceId) &&
      isDeepStrictEqual(
        orderServiceAddons(
          packageAddonChoicesSchema.parse(
            (old as typeof old & { addon_quantities?: unknown })
              .addon_quantities ?? [],
          ),
        ),
        selected.addonQuantities,
      )
    )
      continue;

    await trx
      .insertInto("event_days_services")
      .values({
        event_day_id: row.id,
        service_id: selected.serviceId,
        service_version_id: serviceVersion(selected.serviceId),
        addon_quantities: JSON.stringify(selected.addonQuantities),
        requested_hours: selected.requestedHours,
        requested_pax: selected.requestedPax,
        notes: selected.notes,
        added_by: old?.added_by ?? addedBy,
      })
      .onConflict((oc) =>
        oc.columns(["event_day_id", "service_id"]).doUpdateSet({
          service_version_id: serviceVersion(selected.serviceId),
          addon_quantities: JSON.stringify(selected.addonQuantities),
          requested_hours: selected.requestedHours,
          requested_pax: selected.requestedPax,
          notes: selected.notes,
          updated_at: sql<Date>`clock_timestamp()`,
        }),
      )
      .execute();
  }

  if (previous && !moving) {
    const venueSnapshot = (
      id: string | null,
      excessMinutes: number,
      kind: string | null | undefined,
      privateVenue: { name: string; address: string } | null | undefined,
    ): JsonObject => {
      const v = venues.find((item) => item.id === id);

      if (v)
        return {
          id: v.id,
          name: v.name,
          fixedPricePesos: v.fixed_price_pesos,
          excessMinutes,
        };

      if (kind === "customer_provided" && privateVenue)
        return { kind, name: privateVenue.name, address: privateVenue.address };

      return { kind: kind ?? "none" };
    };

    const packageSnapshot = (
      id: string | null,
      addons: typeof packageAddons,
    ): JsonObject => {
      const p = packages.find((item) => item.id === id);

      return p
        ? { id: p.id, name: p.name, pricePesos: p.price, packageAddons: addons }
        : {};
    };

    const previousPackageServiceById =
      previous.packageVersionId === pkg?.version_id
        ? packageServiceById
        : new Map(
            (
              await loadPackageServices(
                trx,
                previous.packageVersionId ? [previous.packageVersionId] : [],
              )
            ).map((service) => [service.service_id, service]),
          );

    const serviceSnapshot = (
      item: (typeof selectedServices)[number] | undefined,
      includedServices: typeof packageServiceById,
    ): JsonObject => {
      if (!item) return {};

      const included = includedServices.get(item.serviceId);

      const s =
        included ?? services.find((entry) => entry.id === item.serviceId);

      const terms = included && packageServiceTerms(included);

      return s
        ? {
            id: item.serviceId,
            name: s.name,
            pricingMode: terms ? terms.pricingMode : s.pricing_mode,
            basePriceMinor: terms
              ? terms.addPriceMinor
              : Number(s.base_price_minor),
            rateUnit: terms ? terms.rateUnit : s.rate_unit,
            includedPax: terms ? terms.includedPax : s.included_pax,
            includedMinutes: terms ? terms.includedMinutes : s.included_minutes,
            allowExtraGuests: terms?.allowExtraGuests ?? null,
            allowExtraHours: terms?.allowExtraHours ?? null,
            extraPaxRateMinor: terms
              ? terms.extraPaxRateMinor
              : s.extra_pax_rate_minor === null
                ? null
                : Number(s.extra_pax_rate_minor),
            extraHourRateMinor: terms
              ? terms.extraHourRateMinor
              : s.extra_hour_rate_minor === null
                ? null
                : Number(s.extra_hour_rate_minor),
            addonQuantities: item.addonQuantities,
            requestedHours: item.requestedHours,
            requestedPax: item.requestedPax,
            notes: item.notes,
          }
        : {};
    };

    const changes: Parameters<typeof recordDayQuotationReviews>[1]["changes"] =
      [];

    if (venueChanged)
      changes.push({
        type: "venue",
        previous: venueSnapshot(
          previous.venueId,
          previous.venueExcessMinutes,
          previous.venueKind,
          previous.customerVenue,
        ),
        current: venueSnapshot(venueId, venueExcess, venueKind, customerVenue),
      });

    if (packageChanged)
      changes.push({
        type: "package",
        previous: packageSnapshot(previous.packageId, oldPackageAddons),
        current: packageSnapshot(day.packageId, packageAddons),
      });

    if (
      !isDeepStrictEqual(
        [previous.date, previous.startsAt, previous.endsAt],
        [day.date, day.startsAt, day.endsAt],
      )
    )
      changes.push({
        type: "schedule",
        previous: {
          date: previous.date,
          startsAt: previous.startsAt,
          endsAt: previous.endsAt,
        },
        current: { date: day.date, startsAt: day.startsAt, endsAt: day.endsAt },
      });

    if (previous.guestCount !== day.guestCount)
      changes.push({
        type: "guest_count",
        previous: { guestCount: previous.guestCount },
        current: { guestCount: day.guestCount },
      });

    if (previous.setup !== day.setup)
      changes.push({
        type: "setup",
        previous: { setup: previous.setup },
        current: { setup: day.setup },
      });

    for (const id of serviceIds) {
      const before = previousServices.find((s) => s.serviceId === id);

      const after = selectedServices.find((s) => s.serviceId === id);

      if (!isDeepStrictEqual(before, after))
        changes.push({
          type: "service",
          previous: serviceSnapshot(before, previousPackageServiceById),
          current: serviceSnapshot(after, packageServiceById),
        });
    }

    await recordDayQuotationReviews(trx, {
      bookingId: booking.id,
      eventDayId: row.id,
      actorId,
      changes,
    });
  }

  return { id: row.id };
}

function eventDayNotification(
  bookingRequestId: string,
  eventDayId: string,
  change: "moved" | "postponed" | "cancelled",
  date: string,
  previousDate: string | null = null,
): PrivateUpdate["notification"] {
  return {
    sourceEventId: randomUUID(),
    content: {
      type: "event_day_updated",
      payload: { bookingRequestId, eventDayId, change, date, previousDate },
    },
  };
}

export async function applyInquiryDayAction(
  trx: Transaction<DB>,
  booking: Booking,
  state: DayState,
  actorId: string,
  action: DayAction,
  at: string,
): Promise<PrivateUpdate | { error: string; status: 400 | 404 | 409 } | null> {
  const eventDayId = "eventDayId" in action ? action.eventDayId : null;

  const previous = eventDayId
    ? state.days.find(({ id }) => id === eventDayId)
    : undefined;

  if (eventDayId && !previous) return dayError("Event day not found", 404);

  if (eventDayId) {
    const locked = await trx
      .selectFrom("event_days")
      .select("id")
      .where("booking_request_id", "=", booking.id)
      .where("id", "=", eventDayId)
      .forUpdate()
      .executeTakeFirst();

    if (!locked) return dayError("Event day not found", 404);
  }

  switch (action.kind) {
    case "confirm_day": {
      if (previous?.status !== "requested")
        return dayError("Only requested days can be confirmed", 409);

      const decision = state.dayDecisions.find(
        ({ eventDayId }) => eventDayId === previous.id,
      )!;

      if (decision.blockedReason) return dayError(decision.blockedReason, 409);

      if (decision.confirmedAt) return null;

      await trx
        .updateTable("event_days")
        .set({
          decision_at: at,
          decision_by: actorId,
          decision_snapshot: sql`public.event_day_decision_scope(${previous.id}::uuid)`,
        })
        .where("id", "=", previous.id)
        .execute();

      return {
        summary: "Event day confirmed for planning",
        scope: [scopeDetail("Date", previous.date)],
      };
    }
    case "decline_day": {
      if (previous?.status !== "requested")
        return dayError("Only requested days can be declined", 409);

      await outdateEventDayQuotationData(trx, previous.id);
      await trx
        .updateTable("event_days")
        .set({
          status: "declined",
          decline_reason: action.reason,
          decision_at: null,
          decision_by: null,
          decision_snapshot: null,
          updated_at: at,
        })
        .where("id", "=", previous.id)
        .execute();
      await releaseDaySlotsData(trx, [previous.id], "day_declined");

      const active = await trx
        .selectFrom("event_days")
        .select("id")
        .where("booking_request_id", "=", booking.id)
        .where("status", "in", ["requested", "scheduled", "postponed"])
        .executeTakeFirst();

      if (!active) {
        await trx
          .updateTable("booking_requests")
          .set({ status: "declined" })
          .where("id", "=", booking.id)
          .execute();
        const event = await addStatusHistoryData(
          trx,
          booking.id,
          "declined",
          actorId,
          action.reason,
        );

        return {
          summary: "Booking declined",
          note: action.reason,
          milestone: {
            kind: "booking_declined",
            body: `Booking declined
${action.reason}`,
          },
          notification: {
            sourceEventId: event.id,
            content: {
              type: "booking_status_updated",
              payload: {
                bookingRequestId: booking.id,
                status: "declined",
                reason: action.reason,
              },
            },
          },
        };
      }

      return {
        summary: "Event day declined",
        note: action.reason,
        scope: [scopeDetail("Date", previous.date)],
        milestone: {
          kind: "event_day_declined",
          body: `Event day on ${previous.date} was declined.
${action.reason}`,
        },
        notification: {
          sourceEventId: randomUUID(),
          content: {
            type: "event_day_declined",
            payload: {
              bookingRequestId: booking.id,
              eventDayId: previous.id,
              date: previous.date,
              reason: action.reason,
            },
          },
        },
      };
    }
    case "save_day": {
      if (previous && previous.status !== "requested")
        return dayError("Only requested days can be edited", 409);

      if (!previous && state.days.length >= 366)
        return dayError("The booking has reached the event day limit", 400);

      const result = await savePlan(
        trx,
        booking,
        state,
        actorId,
        action.day,
        previous,
      );

      if ("error" in result) return result;

      if ("unchanged" in result) return null;

      if (!("notesOnly" in result)) {
        await outdateBookingQuotationData(trx, booking.id);
        await syncDaySlot(trx, result.id);
      }

      return {
        summary: previous ? "Event day updated" : "Event day added",
        scope: [scopeDetail("Date", action.day.date)],
      };
    }
    case "remove_day": {
      if (previous?.status !== "requested")
        return dayError("Only requested days can be removed", 409);

      if (
        (await trx
          .selectFrom("event_days_quotations")
          .select("id")
          .where("event_day_id", "=", previous.id)
          .executeTakeFirst()) ||
        (await dayHasSlotHistory(trx, previous.id))
      )
        return dayError("A day with quotation history cannot be removed", 409);

      await trx
        .deleteFrom("event_days")
        .where("booking_request_id", "=", booking.id)
        .where("id", "=", previous.id)
        .execute();

      await outdateBookingQuotationData(trx, booking.id);

      return {
        summary: "Event day removed",
        scope: [scopeDetail("Date", previous.date)],
      };
    }
    case "move_day": {
      if (previous?.status !== "scheduled" && previous?.status !== "postponed")
        return dayError("Only scheduled or postponed days can be moved", 409);

      const result = await savePlan(
        trx,
        booking,
        state,
        actorId,
        action.day,
        previous,
        true,
      );

      if ("error" in result) return result;

      if ("unchanged" in result) return null;

      await syncDaySlot(trx, result.id, previous.id);
      await endEventDayData(trx, previous.id, "moved", result.id);
      await outdateBookingQuotationData(trx, booking.id);

      return {
        summary: "Event day moved",
        scope: [
          scopeDetail("Previous date", previous.date),
          scopeDetail("Replacement date", action.day.date),
        ],
        milestone: {
          kind: "event_day_moved",
          body: `Event day moved from ${previous.date} to ${action.day.date}. See the updated schedule in your booking details.`,
        },
        notification: eventDayNotification(
          booking.id,
          result.id,
          "moved",
          action.day.date,
          previous.date,
        ),
      };
    }
    case "postpone_day":
    case "cancel_day": {
      const status = action.kind === "postpone_day" ? "postponed" : "cancelled";

      if (
        previous?.status !== "scheduled" &&
        !(status === "cancelled" && previous?.status === "postponed")
      )
        return dayError("This event day cannot be changed", 409);

      await endEventDayData(trx, previous!.id, status, null);

      if (status === "cancelled") {
        const active = await trx
          .selectFrom("event_days")
          .select("id")
          .where("booking_request_id", "=", booking.id)
          .where("status", "in", ["requested", "scheduled", "postponed"])
          .executeTakeFirst();

        if (!active)
          return applyInquiryDayAction(
            trx,
            booking,
            state,
            actorId,
            {
              kind: "cancel_booking",
              reason: "All event days were cancelled",
            },
            at,
          );
      }

      return {
        summary: `Event day ${status}`,
        scope: [scopeDetail("Date", previous!.date)],
        milestone: {
          kind: `event_day_${status}`,
          body: `Event day on ${previous!.date} was ${status}. See your booking details for the current schedule.`,
        },
        notification: eventDayNotification(
          booking.id,
          previous!.id,
          status,
          previous!.date,
        ),
      };
    }
    case "cancel_booking": {
      await cancelBookingEventDaysService(trx, booking.id);

      await trx
        .updateTable("booking_requests")
        .set({ status: "cancelled" })
        .where("id", "=", booking.id)
        .execute();
      const event = await addStatusHistoryData(
        trx,
        booking.id,
        "cancelled",
        actorId,
        action.reason,
      );

      return {
        summary: "Booking cancelled",
        milestone: {
          kind: "booking_cancelled",
          body: `Booking cancelled\n${action.reason}`,
        },
        notification: {
          sourceEventId: event.id,
          content: {
            type: "booking_status_updated",
            payload: { bookingRequestId: booking.id, status: "cancelled" },
          },
        },
      };
    }
  }
}
