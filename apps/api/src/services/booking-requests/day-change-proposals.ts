import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import { isDeepStrictEqual } from "node:util";
import {
  dayChangeProposalSchema,
  type BookingEventDay,
  type DayChangeProposal,
} from "@event-management/contracts/booking-requests";
import { packageAddonsSchema } from "@event-management/contracts/catalog-service-terms";
import { eventDayPlanSchema } from "@event-management/contracts/inquiry-workflow";
import type { Transaction } from "kysely";
import { loadPackageServices } from "../../data/packages/load-package-services.js";
import { currentCatalog } from "../../data/catalog/catalog-version.js";
import type { DB } from "../../db/types.js";

type Proposal = Extract<
  DayChangeProposal,
  { kind: "venue_change" | "service_change" }
>;

const conflict = (error: string) => ({ error, status: 409 as const });

// Keep the complete client proposal stable across retries; display is server-owned.
export function normalizeProposal(input: Proposal): Proposal {
  const proposal = dayChangeProposalSchema.parse(input);

  if (proposal.kind !== "venue_change" && proposal.kind !== "service_change")
    throw new Error("Expected a venue or service proposal");

  if (proposal.kind === "venue_change") {
    if (proposal.payload.venueKind === "catalog")
      proposal.payload.venueId = proposal.payload.venueId.toLowerCase();

    return proposal;
  }

  proposal.payload.changes = proposal.payload.changes.map((change) => {
    if (change.op === "remove")
      return { ...change, serviceLineId: change.serviceLineId.toLowerCase() };

    const values = {
      ...change.values,
      ...(change.values.addonQuantities && {
        addonQuantities: [...change.values.addonQuantities].sort((a, b) =>
          a.addonId.localeCompare(b.addonId),
        ),
      }),
    };

    return change.op === "add"
      ? {
          ...change,
          catalogServiceId: change.catalogServiceId.toLowerCase(),
          values,
        }
      : {
          ...change,
          serviceLineId: change.serviceLineId.toLowerCase(),
          values,
        };
  });

  return proposal;
}

export async function proposalPlan(
  trx: Transaction<DB>,
  organizerId: string,
  day: BookingEventDay,
  proposal: Proposal,
) {
  const packageServices = await loadPackageServices(
    trx,
    day.packageVersionId ? [day.packageVersionId] : [],
  );

  const services: Array<{
    serviceId: string;
    serviceLineId?: string;
    included: boolean;
    name: string;
    addons: NonNullable<BookingEventDay["services"][number]["addons"]>;
    requestedPax: number | null;
    requestedHours: number | null;
    addonQuantities: { addonId: string; quantity: number }[];
    notes: string | null;
  }> = day.services.map((service) => ({
    serviceId: service.serviceId,
    serviceLineId: service.serviceLineId,
    included: service.included,
    name: service.name,
    addons: service.addons ?? [],
    requestedPax: service.requestedPax ?? null,
    requestedHours: service.requestedHours,
    addonQuantities: service.addonQuantities ?? [],
    notes: service.notes,
  }));

  let venueId = day.venueId;
  let venueKind =
    day.venueKind ??
    (day.venueId ? (day.venueIsSeparate ? "separate" : "included") : "none");
  let customerVenue = day.customerVenue ?? null;
  let display: object;

  if (proposal.kind === "venue_change") {
    const before = { venueKind, venueId, name: day.venueName, customerVenue };

    if (proposal.payload.venueKind === "catalog") {
      const venue = await trx
        .selectFrom(currentCatalog("venues", "v"))
        .select(["id", "name"])
        .where("organizer_id", "=", organizerId)
        .where("id", "=", proposal.payload.venueId)
        .where("archived_at", "is", null)
        .where("published_at", "is not", null)
        // savePlan locks the venue, after the package and services.
        .$if(!venueSlotRulesEnabled(), (query) => query.forShare())
        .executeTakeFirst();

      if (!venue)
        return conflict("Choose an available venue from this organizer");

      venueId = venue.id;
      venueKind = day.packageVenueIds?.includes(venue.id)
        ? "included"
        : "separate";
      customerVenue = null;
      display = {
        before,
        after: {
          venueKind: "catalog",
          venueId,
          name: venue.name,
          customerVenue: null,
        },
      };
    } else {
      venueId = null;
      venueKind = "customer_provided";
      customerVenue = proposal.payload.customerVenue;
      display = {
        before,
        after: { venueKind, venueId, name: customerVenue.name, customerVenue },
      };
    }
  } else {
    const changes = [];

    for (const change of proposal.payload.changes) {
      if (change.op === "add") {
        if (
          day.services.some(
            (item) => item.serviceId.toLowerCase() === change.catalogServiceId,
          ) ||
          services.some(
            (item) => item.serviceId.toLowerCase() === change.catalogServiceId,
          )
        )
          return conflict("This service is already selected");

        const service = await trx
          .selectFrom(currentCatalog("services", "s"))
          .select(["id", "name", "addons"])
          .where("organizer_id", "=", organizerId)
          .where("id", "=", change.catalogServiceId)
          .where("archived_at", "is", null)
          .where("published_at", "is not", null)
          .forShare()
          .executeTakeFirst();

        if (!service)
          return conflict("Choose an available service from this organizer");

        const added = {
          serviceId: service.id,
          serviceLineId: undefined,
          included: false,
          name:
            packageServices.find((item) => item.service_id === service.id)
              ?.name ?? service.name,
          addons: packageAddonsSchema.parse(
            packageServices.find((item) => item.service_id === service.id)
              ?.service_addons ?? service.addons,
          ),
          requestedPax: change.values.requestedPax ?? null,
          requestedHours: change.values.requestedHours ?? null,
          addonQuantities: change.values.addonQuantities ?? [],
          notes: null,
        };

        services.push(added);
        changes.push({
          name: added.name,
          before: null,
          after: displayValues(added),
        });
      } else {
        const index = services.findIndex(
          (item) => item.serviceLineId?.toLowerCase() === change.serviceLineId,
        );

        if (index < 0)
          return conflict("The service line is no longer on this day");

        const old = services[index]!;
        const before = serviceValues(old);

        if (change.op === "remove") {
          if (
            old.included &&
            Number(
              packageServices.find((item) => item.service_id === old.serviceId)
                ?.add_price_minor,
            ) === 0
          )
            return conflict("Included services cannot be removed");

          services.splice(index, 1);
          changes.push({
            name: old.name,
            before: displayValues(old),
            after: null,
          });
        } else {
          const updated = { ...old, ...change.values };

          if (isDeepStrictEqual(before, serviceValues(updated)))
            return conflict("Choose an effective service change");

          services[index] = updated;
          changes.push({
            name: old.name,
            before: displayValues(old),
            after: displayValues(updated),
          });
        }
      }
    }

    display = { changes };
  }

  const plan = eventDayPlanSchema.parse({
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: day.notes,
    venueId,
    venueKind,
    ...(venueKind === "customer_provided" && { customerVenue }),
    packageId: day.packageId,
    services: services.map(
      ({
        serviceId,
        requestedHours,
        requestedPax,
        addonQuantities,
        notes,
      }) => ({
        serviceId,
        ...(requestedHours != null && { requestedHours }),
        ...(requestedPax != null && { requestedPax }),
        addonQuantities,
        ...(notes != null && { notes }),
      }),
    ),
  });

  return { plan, display };
}

function serviceValues(service: {
  requestedPax: number | null;
  requestedHours: number | null;
  addonQuantities: { addonId: string; quantity: number }[];
}) {
  return {
    requestedPax: service.requestedPax,
    requestedHours: service.requestedHours,
    addonQuantities: [...service.addonQuantities].sort((a, b) =>
      a.addonId.localeCompare(b.addonId),
    ),
  };
}

function displayValues(
  service: Parameters<typeof serviceValues>[0] & {
    addons: { id: string; label: string }[];
  },
) {
  return {
    ...serviceValues(service),
    addonQuantities: service.addonQuantities.map((item) => ({
      ...item,
      name:
        service.addons.find((addon) => addon.id === item.addonId)?.label ?? "",
    })),
  };
}
