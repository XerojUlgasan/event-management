import { createHash } from "node:crypto";
import {
  eventDaySelectionRequired,
  hasEventDaySelection,
  type BookingDraftFields,
} from "@event-management/contracts/booking-draft";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { createSchema } from "../../controllers/booking-requests/schemas.js";
import { readBookingDraftCatalog } from "../../data/booking-requests/read-booking-draft-catalog.js";
import { initialOrganizerId } from "../../constants/organizers.js";

export type OrganizerDraft = { id: string; submissionKey: string };

export async function resolveBookingDraft(
  trx: Transaction<DB>,
  fields: BookingDraftFields,
  lock = false,
  organizerDraft?: OrganizerDraft,
  submissionKey?: string,
) {
  const missingFields = new Set<string>();
  const warnings: string[] = [];
  const unavailableListingIds = new Set<string>();
  const days = [];
  const catalog = await readBookingDraftCatalog(
    trx,
    organizerDraft?.id ?? initialOrganizerId,
    fields.requestedDays ?? [],
    lock,
  );
  const { organizer } = catalog;

  for (const day of fields.requestedDays ?? []) {
    const pkg = day.packageId ? catalog.packages.get(day.packageId) : undefined;
    const venue = day.venueId ? catalog.venues.get(day.venueId) : undefined;

    if (day.packageId && !pkg) unavailableListingIds.add(day.packageId);

    if (day.venueId && !venue) unavailableListingIds.add(day.venueId);

    for (const service of day.services ?? [])
      if (!catalog.services.has(service.serviceId))
        unavailableListingIds.add(service.serviceId);

    days.push({
      ...day,
      selectedPackage: pkg
        ? {
            id: pkg.id,
            name: pkg.name,
            price: pkg.price,
            maxGuests: pkg.max_guests,
            revision: pkg.revision,
          }
        : null,
      selectedVenue: venue ?? null,
      selectedServices: (day.services ?? []).flatMap((selection) => {
        const service = catalog.services.get(selection.serviceId);

        return service
          ? [
              {
                ...selection,
                name: service.name,
                revision: service.revision,
                catalogPricing: service.catalogPricing,
              },
            ]
          : [];
      }),
    });
  }

  if (organizerDraft && !organizer) {
    missingFields.add("storefront");
    warnings.push("This organizer is unavailable for new inquiries.");
  }

  if (unavailableListingIds.size) {
    missingFields.add("selections");
    warnings.push(
      "A selected catalog listing is unavailable. Remove it or choose another.",
    );
  }

  const input = {
    eventType: fields.eventType,
    requestedDays: fields.requestedDays ?? [],
    timeZone: fields.timeZone,
    contactName: fields.contactName,
    phoneNumber: fields.phoneNumber,
    specialRequests: fields.specialRequests,
    budget: fields.budget,
    submissionKey: organizerDraft?.submissionKey ?? submissionKey,
  };
  const createResult = organizerDraft
    ? undefined
    : createSchema.safeParse(input);
  const inquiryResult = organizerDraft
    ? organizerInquirySchema.safeParse({
        eventType: input.eventType,
        requestedDays: input.requestedDays,
        timeZone: input.timeZone,
        contactName: input.contactName,
        phoneNumber: input.phoneNumber,
        notes: fields.specialRequests,
        budget: fields.budget,
        submissionKey: organizerDraft.submissionKey,
      })
    : undefined;
  const result = createResult ?? inquiryResult;

  if (result && !result.success) {
    for (const issue of result.error.issues) {
      const field = issue.path[0];

      if (field === "requestedDays" && issue.path[2] === "selections") continue;

      if (typeof field === "string")
        missingFields.add(field === "notes" ? "specialRequests" : field);
    }
  }

  const emptyDays = days.filter((day) => !hasEventDaySelection(day));

  if (emptyDays.length) {
    missingFields.add("selections");

    for (const { date } of emptyDays)
      warnings.push(`${date}: ${eventDaySelectionRequired}`);
  }

  const today = fields.timeZone
    ? calendarDateInTimeZone(new Date(), fields.timeZone)
    : null;

  if (today && fields.requestedDays?.some(({ date }) => date < today)) {
    missingFields.add("requestedDays");
    warnings.push("Please choose today or future dates in the event timezone.");
  }

  const catalogFingerprint = createHash("sha256")
    .update(JSON.stringify({ organizer, days }))
    .digest("hex");

  return {
    days,
    organizer,
    catalogFingerprint,
    warnings,
    missingFields: [...missingFields],
    unavailableListingIds: [...unavailableListingIds],
    createInput:
      createResult?.success && !missingFields.size ? createResult.data : null,
    inquiryInput:
      inquiryResult?.success && !missingFields.size ? inquiryResult.data : null,
  };
}
