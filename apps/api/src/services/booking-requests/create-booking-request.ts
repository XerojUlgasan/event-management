import { isOrganizerExpiredData } from "../../data/organizer-subscriptions/is-organizer-expired.js";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { hasAtLeastOneSelection } from "@event-management/contracts/booking-draft";
import { requestedServiceLimitError } from "@event-management/contracts/catalog-service-terms";
import { sql, type Kysely, type Transaction } from "kysely";
import { initialOrganizerId } from "../../constants/organizers.js";
import type { DB } from "../../db/types.js";
import type { CreateInput } from "../../controllers/booking-requests/schemas.js";
import { createBookingRequestData } from "../../data/booking-requests/create-booking-request.js";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import { hasBookingSubmissionSource } from "../../data/booking-requests/submission-source.js";
import { createBookingConversationData } from "../../data/booking-requests/create-booking-conversation.js";
import { addStatusHistoryData } from "../../data/booking-requests/add-status-history.js";
import {
  bookingRevision,
  nextBookingRevision,
} from "../../data/booking-requests/booking-revision.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import {
  writeBookingIntakeData,
  readBookingIntakeData,
} from "../../data/booking-requests/booking-intake.js";
import {
  publishedPackages,
  publishedServices,
} from "../../data/organizers/organizers.js";
import { activeVenues } from "../../data/venues/venue-queries.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { error } from "./booking-request-rules.js";
import { submittedDayTimesError } from "./requested-day-times.js";
import { bookingRequestDtos } from "./booking-request-response.js";

export async function createBookingRequestService(
  db: Kysely<DB>,
  customerId: string,
  input: CreateInput,
) {
  return db.transaction().execute(async (trx) => {
    if (
      input.conversationId &&
      !(await lockBookingConversation(
        trx,
        input.conversationId,
        customerId,
        initialOrganizerId,
      ))
    )
      return error("Conversation is unavailable", 409);

    await sql`select pg_advisory_xact_lock(hashtextextended(${`storefront:${initialOrganizerId}:${customerId}:${input.submissionKey}`}, 0))`.execute(
      trx,
    );
    const prior = await trx
      .selectFrom("booking_requests")
      .selectAll()
      .select(bookingRevision.as("revision"))
      .select(
        hasBookingSubmissionSource("booking_requests", "manual").as(
          "is_manual",
        ),
      )
      .where("organizer_id", "=", initialOrganizerId)
      .where("customer_id", "=", customerId)
      .where("submission_key", "=", input.submissionKey)
      .where("submitted_at", "is not", null)
      .executeTakeFirst();

    if (prior) {
      if (!prior.is_manual)
        return error("This submission belongs to another source", 409);

      if (input.conversationId) {
        const conversation = await lockBookingConversation(
          trx,
          input.conversationId,
          customerId,
          initialOrganizerId,
        );

        if (!conversation || conversation.booking_request_id !== prior.id)
          return error("This submission belongs to another conversation", 409);
      }

      return (await bookingRequestDtos(trx, [prior]))[0]!;
    }

    const invalid = submittedDayTimesError(input.requestedDays, input.timeZone);

    if (invalid) return error(invalid, 400);

    const pending = await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("organizer_id", "=", initialOrganizerId)
      .where("customer_id", "=", customerId)
      .where("submission_key", "=", input.submissionKey)
      .where("submitted_at", "is", null)
      .executeTakeFirst();

    if (pending) {
      const conversation = input.conversationId
        ? await lockBookingConversation(
            trx,
            input.conversationId,
            customerId,
            initialOrganizerId,
          )
        : undefined;

      if (conversation?.booking_request_id !== pending.id)
        return error("This submission belongs to another conversation", 409);
    }

    const row = await createBookingRequestInTransaction(trx, customerId, input);

    return "message" in row ? row : (await bookingRequestDtos(trx, [row]))[0]!;
  });
}

export function lockBookingConversation(
  trx: Transaction<DB>,
  conversationId: string,
  customerId: string,
  organizerId: string,
) {
  return trx
    .selectFrom("conversations")
    .select(["id", "booking_request_id"])
    .where("id", "=", conversationId)
    .where("customer_id", "=", customerId)
    .where("organizer_id", "=", organizerId)
    .where("guest_identity_id", "is", null)
    .where((eb) => eb.not(organizerAssistantPredicate("ai_handoff")))
    .forUpdate()
    .executeTakeFirst();
}

export async function createBookingRequestInTransaction(
  trx: Transaction<DB>,
  customerId: string,
  input: CreateInput,
  extra?: { budget?: string },
  storefront?: {
    organizerId: string;
    submissionKey: string;
    assistantDraft?: { id: string; conversationId: string };
    conversation?: NonNullable<
      Awaited<ReturnType<typeof lockBookingConversation>>
    >;
  },
) {
  const organizerId = storefront?.organizerId ?? initialOrganizerId;

  if (
    input.requestedDays.some(
      (day) => day.date < calendarDateInTimeZone(new Date(), input.timeZone),
    )
  )
    return error("Choose today or a future date", 400);

  const conversationId = storefront?.conversation?.id ?? input.conversationId;
  const conversation =
    storefront?.conversation ??
    (conversationId
      ? await lockBookingConversation(
          trx,
          conversationId,
          customerId,
          organizerId,
        )
      : undefined);

  if (conversationId && !conversation)
    return error("Conversation is unavailable", 409);

  const draftId =
    storefront?.assistantDraft?.id ?? conversation?.booking_request_id;

  const submissionKey = storefront?.submissionKey ?? input.submissionKey;
  await sql`select pg_advisory_xact_lock(hashtextextended(${`storefront:${organizerId}:${customerId}:${submissionKey}`}, 0))`.execute(
    trx,
  );
  const existing = await trx
    .selectFrom("booking_requests")
    .select("id")
    .where("organizer_id", "=", organizerId)
    .where("customer_id", "=", customerId)
    .where("submission_key", "=", submissionKey)
    .executeTakeFirst();

  if (existing && existing.id !== draftId)
    return error("This submission belongs to another booking", 409);

  if (!storefront && (await isOrganizerExpiredData(trx, organizerId)))
    return {
      ...error("This organizer is unavailable for new inquiries.", 404),
      code: "storefront_closed" as const,
    };

  if (draftId) {
    const draft = await trx
      .selectFrom("booking_requests")
      .select(["id", "organizer_id"])
      .where("id", "=", draftId)
      .where("organizer_id", "=", organizerId)
      .where("customer_id", "=", customerId)
      .where("submitted_at", "is", null)
      .forUpdate()
      .executeTakeFirst();

    if (!draft) return error("Conversation is unavailable", 409);

    const ids = new Set(
      (await readBookingIntakeData(trx, draft)).days.map(
        (day) => day.eventDayId,
      ),
    );

    if (
      input.requestedDays.some(
        (day) => day.eventDayId && !ids.has(day.eventDayId),
      )
    )
      return error("Choose a day on the current draft", 400);
  } else if (input.requestedDays.some((day) => day.eventDayId))
    return error("Choose a day on the current draft", 400);

  const packageIds = [
    ...new Set(
      input.requestedDays.flatMap((day) =>
        day.packageId ? [day.packageId] : [],
      ),
    ),
  ].sort();

  const venueIds = [
    ...new Set(
      input.requestedDays.flatMap((day) => (day.venueId ? [day.venueId] : [])),
    ),
  ].sort();

  const serviceIds = [
    ...new Set(
      input.requestedDays.flatMap(
        (day) => day.services?.map((service) => service.serviceId) ?? [],
      ),
    ),
  ].sort();

  const packages = packageIds.length
    ? await publishedPackages(trx, organizerId)
        .select("id")
        .where("id", "in", packageIds)
        .orderBy("id")
        .forUpdate()
        .execute()
    : [];
  const venues = venueIds.length
    ? await activeVenues(trx, organizerId)
        .select("id")
        .where("published_at", "is not", null)
        .where("id", "in", venueIds)
        .orderBy("id")
        .forUpdate()
        .execute()
    : [];
  const services = serviceIds.length
    ? await publishedServices(trx, organizerId)
        .select(["id", "maximum_pax", "maximum_minutes"])
        .where("id", "in", serviceIds)
        .orderBy("id")
        .forUpdate()
        .execute()
    : [];

  const missing = (ids: string[], rows: { id: string }[]) => {
    const available = new Set(rows.map((row) => row.id));

    return ids.find((id) => !available.has(id));
  };

  const unavailable =
    missing(packageIds, packages) ??
    missing(venueIds, venues) ??
    missing(serviceIds, services);

  if (unavailable)
    return {
      ...error(
        "A selected listing is no longer available. Choose another listing.",
        409,
      ),
      code: "listing_unavailable" as const,
      resourceId: unavailable,
    };

  const serviceTerms = new Map(
    services.map((service) => [
      service.id,
      {
        maximumPax: service.maximum_pax,
        maximumMinutes: service.maximum_minutes,
      },
    ]),
  );

  for (const day of input.requestedDays) {
    if (!hasAtLeastOneSelection(day))
      return error("Each event day needs a package, venue, or service.", 400);

    for (const service of day.services ?? []) {
      const limit = requestedServiceLimitError(
        serviceTerms.get(service.serviceId) ?? null,
        service,
      );

      if (limit) return error(limit, 400);
    }
  }

  const values = {
    organizer_id: organizerId,
    customer_id: customerId,
    event_type: input.eventType,
    time_zone: input.timeZone,
    contact_name: input.contactName,
    phone_number: input.phoneNumber,
    notes: input.specialRequests ?? null,
    budget: extra?.budget ?? input.budget ?? null,
    status: "under_review" as const,
    submission_key: submissionKey,
    submitted_at: new Date(),
  };
  const row = draftId
    ? await trx
        .updateTable("booking_requests")
        .set({ ...values, updated_at: nextBookingRevision })
        .where("id", "=", draftId)
        .where("organizer_id", "=", organizerId)
        .where("customer_id", "=", customerId)
        .where("submitted_at", "is", null)
        .returningAll()
        .returning(bookingRevision.as("revision"))
        .executeTakeFirstOrThrow()
    : await createBookingRequestData(trx, values);
  await createAuditEventData(trx, {
    organizer_id: organizerId,
    actor_id: customerId,
    action: storefront
      ? "booking_request.submitted_storefront"
      : "booking_request.submitted_manual",
    entity_type: "booking_request",
    entity_id: row.id,
    inquiry_workflow_booking_id: null,
    created_at: values.submitted_at,
  });
  await writeBookingIntakeData(trx, row, input.requestedDays, !!draftId);
  await addStatusHistoryData(trx, row.id, "under_review", customerId, null);

  if (storefront?.assistantDraft)
    await trx
      .updateTable("conversations")
      .set({ booking_request_id: null })
      .where("id", "=", storefront.assistantDraft.conversationId)
      .where("booking_request_id", "=", row.id)
      .where("organizer_id", "=", organizerId)
      .where("customer_id", "=", customerId)
      .where(organizerAssistantPredicate("ai_handoff"))
      .returning("id")
      .executeTakeFirstOrThrow();

  if (conversation && !draftId)
    await trx
      .updateTable("conversations")
      .set({ booking_request_id: row.id })
      .where("id", "=", conversation.id)
      .execute();
  else if (!conversation)
    await createBookingConversationData(trx, {
      customer_id: customerId,
      booking_request_id: row.id,
      organizer_id: organizerId,
      ...(storefront ? { ai_enabled: false } : {}),
    });

  await createNotificationData(
    trx,
    { role: storefront ? "member" : "admin", organizerId },
    row.id,
    {
      type: "booking_request_created",
      payload: {
        bookingRequestId: row.id,
        ...(storefront ? { organizerId } : {}),
      },
    },
  );

  return row;
}
