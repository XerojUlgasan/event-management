import {
  applicableInquiryDayChecks,
  inquiryPlanningScope,
  noInquiryPlanning,
} from "@event-management/contracts/inquiry-workflow";
import {
  hasBookingPlanningScope,
  hasBookingVenuePreference,
} from "../../data/booking-requests/booking-planning-scope.js";
import { privateDraftSchema } from "../../controllers/quotations/schemas.js";
import {
  alternativeDatesBlocker,
  quotationEventScope,
  quotationScopeRevision,
} from "../../data/booking-requests/quotation-event-scope.js";
import { eventScopeSchema } from "@event-management/contracts/inquiry-confirmation";
import type {
  QuotationItem,
  QuotationPreparation,
} from "@event-management/contracts/quotations";
import { sql, type Kysely } from "kysely";
import { resolveBookingPackageData } from "../../data/booking-requests/resolve-booking-package.js";
import { findQuotationBookingData } from "../../data/quotations/find-quotation-booking.js";
import { selectInquiryWorkflow } from "../../data/inquiries/select-inquiry-workflow.js";
import { latestDeliveredQuoteData } from "../../data/quotations/list-quotations.js";
import type { DB } from "../../db/types.js";
import { listEventServicesData } from "../../data/booking-requests/list-event-services.js";
import { requestedDayReadinessError } from "../booking-requests/requested-day-times.js";
import { quotationAddons } from "./quotation-addons.js";
import {
  basePrice,
  closed,
  failure,
  quotationItems,
} from "./quotation-context.js";

export async function prepareQuotationService(
  db: Kysely<DB>,
  bookingId: string,
  organizerDesk = false,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const booking = await findQuotationBookingData(trx, bookingId);

      if (!booking) return failure("Booking request not found", 404);

      const workflow = await selectInquiryWorkflow(trx, booking.id)
        .select([
          "brief.confirmed_at",
          "workflow.closed_at",
          sql<unknown>`workflow.details -> 'quotationDraft'`.as(
            "quotation_draft",
          ),
        ])
        .executeTakeFirst();

      if (workflow?.confirmed_at || workflow?.closed_at || closed(booking))
        return failure("This request is closed", 409);

      const pkg = await resolveBookingPackageData(trx, booking);

      if (!(await hasBookingPlanningScope(trx, booking, pkg)))
        return failure(noInquiryPlanning, 409);

      if (pkg?.archived_at)
        return failure(
          "Choose an available package before preparing a quotation",
          409,
        );

      const base = pkg ? basePrice(pkg.price) : 0;

      if (base === null)
        return failure("Package price is outside the supported range", 400);

      const offer = await latestDeliveredQuoteData(trx, booking.id);
      const previousItems = offer ? quotationItems(offer.items) : [];
      const addons = await quotationAddons(trx, booking, pkg, false);

      const addonIds = new Set(addons.map((item) => item.id));

      // Historical service-linked manual lines cannot become new service charges.
      const items: QuotationItem[] = [
        ...addons,
        ...previousItems.filter(
          (item) =>
            !item.addon &&
            !item.serviceId &&
            !addonIds.has(item.id.toLowerCase()),
        ),
      ];

      const priorScope = eventScopeSchema.safeParse(offer?.event_scope);
      const scope = organizerDesk
        ? await quotationEventScope(
            trx,
            booking,
            pkg,
            priorScope.success ? priorScope.data.terms : null,
          )
        : null;

      const preferences = scope
        ? ((await listEventServicesData(trx, [booking.id])).get(booking.id) ??
          [])
        : [];
      const availability = inquiryPlanningScope(
        Boolean(pkg),
        hasBookingVenuePreference(booking),
        preferences,
        scope?.days ?? [],
      );

      return {
        ...(scope
          ? {
              blockers: booking.dates_are_alternatives
                ? [alternativeDatesBlocker]
                : [],
              scope,
              dayBlockers: Object.fromEntries(
                scope.days.flatMap((day) => {
                  const blocked = applicableInquiryDayChecks(availability, day)
                    .map((group) =>
                      requestedDayReadinessError(day, scope.timeZone, group),
                    )
                    .find(Boolean);

                  return blocked ? [[day.id, blocked]] : [];
                }),
              ),
              draft: workflow?.quotation_draft
                ? privateDraftSchema.parse(workflow.quotation_draft)
                : null,
              expectedScopeRevision: quotationScopeRevision(scope),
            }
          : {}),
        bookingRequestId: booking.id,
        expectedBookingUpdatedAt: booking.revision,
        packageId: pkg?.id ?? null,
        expectedPackageUpdatedAt: pkg?.updated_at.toISOString() ?? null,
        currentOffer: offer
          ? { id: offer.id, updatedAt: offer.revision }
          : null,
        baseAmountMinor: base,
        items,
      } satisfies QuotationPreparation;
    });
}
