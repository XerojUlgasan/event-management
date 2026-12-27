import { createHash } from "node:crypto";
import type { BookingDraftFields } from "@event-management/contracts/booking-draft";
import { hasAtLeastOneSelection } from "@event-management/contracts/booking-draft";
import { requestedServiceLimitError } from "@event-management/contracts/catalog-service-terms";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { createSchema } from "../../controllers/booking-requests/schemas.js";
import { readBookingDraftCatalog } from "../../data/booking-requests/read-booking-draft-catalog.js";
import { initialOrganizerId } from "../../constants/organizers.js";
import { resolveCustomerDay } from "./resolve-customer-day.js";
import { submittedDayTimesError } from "./requested-day-times.js";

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
  const normalizedDays = [];
  const invalidChoices = new Set<string>();
  const catalog = await readBookingDraftCatalog(
    trx,
    organizerDraft?.id ?? initialOrganizerId,
    fields.requestedDays ?? [],
    lock,
  );
  const { organizer } = catalog;

  for (const requested of fields.requestedDays ?? []) {
    const { day, pkg, addons, venue, unavailable, addonError } =
      resolveCustomerDay(requested, catalog);

    for (const id of unavailable) unavailableListingIds.add(id);

    if (addonError) {
      missingFields.add("selections");
      invalidChoices.add(addonError);
    }

    const invalidTime =
      fields.timeZone &&
      submittedDayTimesError(
        [{ ...day, endsAt: day.startsAt ? day.endsAt : requested.endsAt }],
        fields.timeZone,
      );

    if (invalidTime) {
      missingFields.add("requestedDays");
      invalidChoices.add(invalidTime);
    }

    normalizedDays.push(day);

    if (!hasAtLeastOneSelection(day)) {
      missingFields.add("selections");
      warnings.push("Each event day needs a package, venue, or service.");
    }

    for (const service of day.services ?? []) {
      const terms = catalog.services.get(service.serviceId)?.serviceTerms;
      const limit = requestedServiceLimitError(terms ?? null, service);

      if (limit) {
        missingFields.add("selections");
        warnings.push(limit);
      }
    }

    const effectiveVenueId = day.venueId ?? pkg?.venue_id;
    days.push({
      ...day,
      selectedPackage: pkg
        ? {
            id: pkg.id,
            name: pkg.name,
            price: pkg.price,
            maxGuests: pkg.max_guests,
            addons: day.packageAddons.flatMap(({ addonId, quantity }) => {
              const addon = addons.find(({ id }) => id === addonId);

              return addon ? [{ ...addon, quantity }] : [];
            }),
            revision: pkg.revision,
          }
        : null,
      selectedVenue: venue ?? null,
      venueCapacity: effectiveVenueId
        ? (catalog.venues.get(effectiveVenueId)?.max_guests ?? null)
        : null,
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

  warnings.push(...invalidChoices);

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
    requestedDays: normalizedDays,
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

      if (typeof field === "string")
        missingFields.add(field === "notes" ? "specialRequests" : field);
    }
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
    normalizedDays,
    venues: catalog.venues,
    invalidChoices: [...invalidChoices],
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
