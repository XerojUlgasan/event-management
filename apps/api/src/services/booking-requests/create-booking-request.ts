import { activeSubscription } from "../../data/organizers/published-active.js";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { hasAtLeastOneSelection } from "@event-management/contracts/booking-draft";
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
import { readBookingDayCatalog } from "../../data/booking-requests/read-booking-draft-catalog.js";
import { resolveCustomerDay } from "./resolve-customer-day.js";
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

    const subscription = await trx
      .selectNoFrom(activeSubscription(sql`${initialOrganizerId}`).as("active"))
      .executeTakeFirstOrThrow();

    if (!subscription.active)
      return {
        message: "This organizer isn't accepting new inquiries right now.",
        code: "subscription_inactive" as const,
      };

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

  const draftId = conversation?.booking_request_id;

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

  let draftDays: Awaited<ReturnType<typeof readBookingIntakeData>>["days"] = [];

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

    draftDays = (await readBookingIntakeData(trx, draft)).days;

    const ids = new Set(draftDays.map((day) => day.eventDayId));

    if (
      input.requestedDays.some(
        (day) => day.eventDayId && !ids.has(day.eventDayId),
      )
    )
      return error("Choose a day on the current draft", 400);
  } else if (input.requestedDays.some((day) => day.eventDayId))
    return error("Choose a day on the current draft", 400);

  const currentCatalog = draftId
    ? undefined
    : await readBookingDayCatalog(trx, organizerId, input.requestedDays, true);
  const days = [];

  for (const requested of input.requestedDays) {
    if (requested.guestCount == null)
      return error("Enter the expected number of guests for each day.", 400);

    const previous = draftDays.find((day) =>
      requested.eventDayId
        ? day.eventDayId === requested.eventDayId
        : day.date === requested.date,
    );

    const catalog =
      currentCatalog ??
      (await readBookingDayCatalog(
        trx,
        organizerId,
        [requested],
        true,
        previous,
      ));
    const { day, unavailable, addonError, pkg, venueVersionId } =
      resolveCustomerDay(requested, catalog);

    if (unavailable[0])
      return {
        ...error(
          "A selected listing is no longer available. Choose another listing.",
          409,
        ),
        code: "listing_unavailable" as const,
        resourceId: unavailable[0],
      };

    if (addonError) return error(addonError, 400);

    if (!hasAtLeastOneSelection(day))
      return error("Each event day needs a package, venue, or service.", 400);

    const invalid = submittedDayTimesError(
      [{ ...day, endsAt: day.startsAt ? day.endsAt : requested.endsAt }],
      input.timeZone,
    );

    if (invalid) return error(invalid, 400);

    const venue = day.venueId ? catalog.venues.get(day.venueId) : undefined;
    days.push({
      ...day,
      packageVersionId: pkg?.version_id,
      venueVersionId,
      venueIncludedMinutes: venue?.included_minutes,
      services: day.services.map((service) => ({
        ...service,
        serviceVersionId:
          catalog.packageServices.find(
            (row) =>
              row.package_version_id === pkg?.version_id &&
              row.service_id === service.serviceId,
          )?.service_version_id ??
          catalog.services.get(service.serviceId)!.version_id,
      })),
    });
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
  await writeBookingIntakeData(trx, row, days, !!draftId);
  await addStatusHistoryData(trx, row.id, "under_review", customerId, null);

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
