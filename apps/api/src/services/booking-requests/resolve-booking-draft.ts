import { createHash } from "node:crypto";
import type {
  BookingDraftFields,
  ReviewedBookingService,
} from "@event-management/contracts/booking-draft";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { createSchema } from "../../controllers/booking-requests/schemas.js";
import { readBookingDraftCatalog } from "../../data/booking-requests/read-booking-draft-catalog.js";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";

export type OrganizerDraft = { id: string; submissionKey: string };

export async function resolveBookingDraft(
  trx: Transaction<DB>,
  fields: BookingDraftFields,
  lock = false,
  organizerDraft?: OrganizerDraft,
) {
  const selections = fields.requestedServices ?? [];

  const { organizer, pkg, venue, services } = await readBookingDraftCatalog(
    trx,
    fields.packageId,
    selections.flatMap((service) =>
      service.serviceId ? [service.serviceId] : [],
    ),
    lock,
    organizerDraft
      ? { id: organizerDraft.id, venueId: fields.venueId }
      : undefined,
  );

  const included = pkg
    ? canvasServiceIds(storedSectionsSchema.parse(pkg.canvas))
    : new Set<string>();
  const missingFields = new Set<string>();
  const warnings: string[] = [];
  const requestedServices: ReviewedBookingService[] = [];
  const unavailableListingIds: string[] = [];

  if (organizerDraft && !organizer) {
    missingFields.add("storefront");
    warnings.push("This organizer is unavailable for new inquiries.");
  }

  for (const item of selections) {
    const service = item.serviceId ? services.get(item.serviceId) : undefined;

    if (item.serviceId && !service) {
      missingFields.add("requestedServices");
      unavailableListingIds.push(item.serviceId);
      continue;
    }

    requestedServices.push({
      serviceId: service?.id ?? null,
      name: service?.name ?? item.customName!,
      hours: item.hours ?? null,
      notes: item.notes ?? null,
      included: !organizerDraft && Boolean(service && included.has(service.id)),
      updatedAt: service?.revision ?? null,
    });
  }

  if (missingFields.has("requestedServices"))
    warnings.push(
      "A selected catalog service is unavailable. Remove it, choose a replacement, or request it in your own words.",
    );

  if (fields.packageId && !pkg) {
    missingFields.add("packageId");
    unavailableListingIds.push(fields.packageId);
    warnings.push(
      "The selected package is unavailable. Choose another package or continue without one.",
    );
  }

  if (fields.venueId && !venue) {
    missingFields.add("venueId");
    unavailableListingIds.push(fields.venueId);
    warnings.push(
      "The selected venue is unavailable. Choose another venue or continue without one.",
    );
  }

  const outOfRange =
    pkg != null &&
    fields.guestCount != null &&
    fields.guestCount > pkg.max_guests;

  if (outOfRange)
    warnings.push(
      `Your guest count exceeds this package’s listed capacity of ${pkg.max_guests}. ${organizer?.name ?? (organizerDraft ? "The organizer" : "AMAC")} will review the fit.`,
    );

  const createResult = !organizerDraft
    ? createSchema.safeParse({
        eventType: fields.eventType,
        durationMode: fields.durationMode,
        requestedDays: fields.requestedDates?.map((date) => ({ date })),
        timeZone: fields.timeZone,
        contactName: fields.contactName,
        phoneNumber: fields.phoneNumber,
        guestCount: fields.guestCount,
        preferredVenueLocation: fields.preferredVenueLocation,
        specialRequests: fields.specialRequests,
        packageId: fields.packageId,
        packageUpdatedAt: pkg?.updated_at.toISOString(),
      })
    : undefined;

  const inquiryResult = organizerDraft
    ? organizerInquirySchema.safeParse({
        submissionKey: organizerDraft.submissionKey,
        eventType: fields.eventType,
        requestedDays: fields.requestedDates?.map((date) => ({ date })),
        dateFlexible: fields.dateFlexible,
        datePreference: fields.datePreference,
        timeZone: fields.timeZone,
        contactName: fields.contactName,
        phoneNumber: fields.phoneNumber,
        guestCount: fields.guestCount,
        venueId: fields.venueId,
        venueMode: fields.venueMode,
        venueDetails: fields.preferredVenueLocation,
        notes: inquiryBrief(fields.specialRequests, requestedServices),
        budget: fields.budget,
        packageId: fields.packageId,
        services: requestedServices.flatMap((item) =>
          item.serviceId
            ? [
                {
                  serviceId: item.serviceId,
                  requestedHours: item.hours ?? undefined,
                },
              ]
            : [],
        ),
      })
    : undefined;

  const result = createResult ?? inquiryResult;

  if (result && !result.success) {
    for (const issue of result.error.issues) {
      const field = issue.path[0];

      if (field === "requestedDays") missingFields.add("requestedDates");
      else if (field === "services") {
        missingFields.add("requestedServices");
        warnings.push(
          `Catalog service hours must be whole numbers from 1 to ${MAX_BOOKING_ADDON_HOURS}.`,
        );
      } else if (field === "notes") {
        missingFields.add("specialRequests");
        warnings.push(
          "Shorten the special requests or service notes before submitting.",
        );
      } else if (typeof field === "string") missingFields.add(field);
    }
  }

  if (
    fields.specialRequests &&
    fields.specialRequests.length > MAX_SPECIAL_REQUESTS_LENGTH
  )
    warnings.push(
      `The saved special requests exceed ${MAX_SPECIAL_REQUESTS_LENGTH.toLocaleString("en-PH")} characters. Shorten them before submitting.`,
    );

  const today = fields.timeZone
    ? calendarDateInTimeZone(new Date(), fields.timeZone)
    : null;

  if (today && fields.requestedDates?.some((date) => date < today)) {
    missingFields.add("requestedDates");
    warnings.push("Please choose today or future dates in the event timezone.");
  }

  const selectedPackage = pkg
    ? {
        id: pkg.id,
        name: pkg.name,
        price: pkg.price,
        maxGuests: pkg.max_guests,
        revision: pkg.revision,
      }
    : null;

  const catalogFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        selectedPackage,
        ...(organizerDraft ? { organizer, venue } : {}),
        services: requestedServices
          .filter((service) => service.serviceId !== null)
          .map(({ serviceId, name, included, updatedAt }) => ({
            serviceId,
            name,
            included,
            updatedAt,
          })),
      }),
    )
    .digest("hex");

  return {
    selectedPackage,
    organizer,
    selectedVenue: venue,
    catalogFingerprint,
    requestedServices,
    outOfRange,
    warnings,
    missingFields: [...missingFields],
    unavailableListingIds,
    createInput:
      createResult?.success && !missingFields.size ? createResult.data : null,
    inquiryInput:
      inquiryResult?.success && !missingFields.size ? inquiryResult.data : null,
  };
}

function inquiryBrief(
  notes: string | undefined,
  services: ReviewedBookingService[],
) {
  const details = services.flatMap(({ serviceId, name, hours, notes }) => {
    if (serviceId) return notes ? [`${name}: ${notes}`] : [];

    const duration =
      hours === null ? "" : ` (${hours} ${hours === 1 ? "hour" : "hours"})`;

    return [
      `Requested service: ${name}${duration}${notes ? ` · ${notes}` : ""}`,
    ];
  });

  return [notes, ...details].filter(Boolean).join("\n\n") || undefined;
}
