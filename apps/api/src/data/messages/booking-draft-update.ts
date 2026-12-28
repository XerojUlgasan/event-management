import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Kysely, Transaction } from "kysely";
import {
  applyBookingDraftPatch,
  type BookingDraftPatch,
} from "@event-management/contracts/booking-draft";
import { writeBookingIntakeData } from "../booking-requests/booking-intake.js";
import type { DB } from "../../db/types.js";
import { finishToolCallData } from "../ai/finish-tool-call.js";
import {
  bookingRevision,
  nextBookingRevision,
} from "../booking-requests/booking-revision.js";
import {
  guardBookingDraftData,
  readBookingDraftData,
  type BookingDraftScope,
} from "./booking-draft-guard.js";
import { resolveBookingDraft } from "../../services/booking-requests/resolve-booking-draft.js";

export function updateBookingDraftData({
  db,
  scope,
  patch,
  callId,
  abortSignal,
}: {
  db: Kysely<DB>;
  scope: BookingDraftScope;
  patch: BookingDraftPatch;
  callId: string;
  abortSignal?: AbortSignal;
}) {
  return db.transaction().execute(async (trx) => {
    const conversation = await guardBookingDraftData(trx, scope, abortSignal);

    if (!conversation) throw new Error("Draft turn is no longer active");

    const previous = await readBookingDraftData(trx, scope.conversationId);

    if (
      (previous?.revision ?? null) !== scope.expectedRevision ||
      (conversation.booking_request_id && !previous)
    ) {
      const result = { status: "revision_changed" as const };
      await finishToolCallData(trx, {
        id: callId,
        status: "succeeded",
        output: result,
      });

      return result;
    }

    const fields = previous?.fields ?? {};
    const submissionKey = previous?.submissionKey ?? randomUUID();
    const organizer = conversation.is_organizer_assistant
      ? (previous?.organizer ?? {
          id: conversation.organizer_id,
          submissionKey,
        })
      : undefined;
    const next = applyBookingDraftPatch(fields, patch);
    const resolved = await resolveBookingDraft(
      trx,
      next,
      true,
      organizer,
      submissionKey,
    );
    const invalidSelections = resolved.unavailableListingIds;

    // Reject the entire patch when it introduces an unavailable selection.
    // Existing archived choices remain visible so they can be removed.
    const unavailable = new Set(invalidSelections);

    const previousDays = new Map(
      (fields.requestedDays ?? []).map((day) => [day.eventDayId, day]),
    );

    const introducedInvalid = next.requestedDays?.some((day) => {
      const prior = previousDays.get(day.eventDayId);

      const priorServices = new Set(
        prior?.services?.map(({ serviceId }) => serviceId),
      );

      return Boolean(
        (day.packageId &&
          unavailable.has(day.packageId) &&
          day.packageId !== prior?.packageId) ||
        (day.venueId &&
          unavailable.has(day.venueId) &&
          day.venueId !== prior?.venueId) ||
        day.services?.some(
          ({ serviceId }) =>
            unavailable.has(serviceId) && !priorServices.has(serviceId),
        ),
      );
    });

    if (introducedInvalid || resolved.invalidChoices.length) {
      const output = {
        status: "unchanged" as const,
        revision: previous?.revision ?? null,
        invalidSelections,
      };
      await finishToolCallData(trx, {
        id: callId,
        status: "succeeded",
        output,
      });
      abortSignal?.throwIfAborted();

      return {
        ...output,
        missingFields: resolved.missingFields,
        warnings: resolved.warnings,
      };
    }

    const normalized = next.requestedDays
      ? { ...next, requestedDays: resolved.normalizedDays }
      : next;
    const changed = !isDeepStrictEqual(fields, normalized);
    let revision = previous?.revision ?? null;

    if (changed) {
      const values = {
        event_type: next.eventType ?? null,
        time_zone: next.timeZone ?? null,
        contact_name: next.contactName ?? null,
        phone_number: next.phoneNumber ?? null,
        budget: next.budget ?? null,
        notes: next.specialRequests ?? null,
        submission_key: submissionKey,
      };
      const draft = previous
        ? await trx
            .updateTable("booking_requests")
            .set({ ...values, updated_at: nextBookingRevision })
            .where("id", "=", previous.id)
            .where("organizer_id", "=", conversation.organizer_id)
            .where("submitted_at", "is", null)
            .returning(["id", "organizer_id", bookingRevision.as("revision")])
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto("booking_requests")
            .values({
              ...values,
              organizer_id: conversation.organizer_id,
              customer_id: conversation.customer_id,
              submitted_at: null,
            })
            .returning(["id", "organizer_id", bookingRevision.as("revision")])
            .executeTakeFirstOrThrow();

      await writeBookingIntakeData(
        trx,
        draft,
        resolved.normalizedDays,
        resolved.venues,
        !!previous,
        // The patch rejects unknown supplied IDs and assigns these IDs on the server.
        new Set(
          next.requestedDays
            ?.filter((day) => !previousDays.has(day.eventDayId))
            .map((day) => day.eventDayId),
        ),
      );

      if (!previous)
        await trx
          .updateTable("conversations")
          .set({ booking_request_id: draft.id })
          .where("id", "=", scope.conversationId)
          .execute();

      revision = draft.revision;
    }

    const output = {
      status: changed ? ("updated" as const) : ("unchanged" as const),
      revision,
      invalidSelections,
    };
    await finishToolCallData(trx, { id: callId, status: "succeeded", output });
    abortSignal?.throwIfAborted();

    return {
      ...output,
      missingFields: resolved.missingFields,
      warnings: resolved.warnings,
    };
  });
}

export function discardBookingDraftData({
  db,
  scope,
  callId,
  abortSignal,
}: {
  db: Kysely<DB>;
  scope: BookingDraftScope;
  callId: string;
  abortSignal?: AbortSignal;
}) {
  return db.transaction().execute(async (trx) => {
    const conversation = await guardBookingDraftData(trx, scope, abortSignal);

    if (!conversation) throw new Error("Draft turn is no longer active");

    const draft = await readBookingDraftData(trx, scope.conversationId);

    if (
      (draft?.revision ?? null) !== scope.expectedRevision ||
      (conversation.booking_request_id && !draft)
    ) {
      const result = { status: "revision_changed" as const };
      await finishToolCallData(trx, {
        id: callId,
        status: "succeeded",
        output: result,
      });

      return result;
    }

    if (draft)
      await removeLinkedBookingDraftData(trx, scope.conversationId, draft.id);

    const result = { status: "discarded" as const, revision: null };
    await finishToolCallData(trx, {
      id: callId,
      status: "succeeded",
      output: result,
    });
    abortSignal?.throwIfAborted();

    return result;
  });
}

export async function removeLinkedBookingDraftData(
  trx: Transaction<DB>,
  conversationId: string,
  draftId: string,
) {
  await trx
    .updateTable("conversations")
    .set({ booking_request_id: null })
    .where("id", "=", conversationId)
    .where("booking_request_id", "=", draftId)
    .returning("id")
    .executeTakeFirstOrThrow();
  await trx
    .deleteFrom("event_days")
    .where("booking_request_id", "=", draftId)
    .where("status", "=", "requested")
    .execute();
  await trx
    .deleteFrom("booking_requests")
    .where("id", "=", draftId)
    .where("submitted_at", "is", null)
    .returning("id")
    .executeTakeFirstOrThrow();
}
