import { randomUUID } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import {
  applyBookingDraftPatch,
  assistantDraftDetailsSchema,
  type BookingDraftFields,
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
    const organizer = conversation.is_organizer_assistant
      ? (previous?.organizer ?? {
          id: conversation.organizer_id,
          submissionKey: randomUUID(),
        })
      : undefined;
    const { venueMode, venueId, ...commonPatch } = patch;
    const next = applyBookingDraftPatch(
      fields,
      organizer ? patch : commonPatch,
    );

    if (!next.requestedDates?.length) delete next.requestedDates;

    if (organizer) {
      if (venueMode !== undefined && venueMode !== "catalog")
        delete next.venueId;
      else if (venueId) next.venueMode = "catalog";
      else if (
        venueId === null &&
        venueMode === undefined &&
        next.venueMode === "catalog"
      )
        delete next.venueMode;
    }

    const resolved = await resolveBookingDraft(trx, next, true, organizer);

    const invalidSelections = resolved.missingFields.filter(
      (field) =>
        field === "packageId" ||
        field === "venueId" ||
        (field === "requestedServices" &&
          (!organizer ||
            resolved.unavailableListingIds.some((id) =>
              next.requestedServices?.some((item) => item.serviceId === id),
            ))),
    );

    // A package ID must refer to an available catalog row before it can
    // replace the current selection. Keep other valid edits from this turn.
    if (patch.packageId && invalidSelections.includes("packageId"))
      restoreField(next, fields, "packageId");

    if (
      organizer &&
      venueId &&
      resolved.unavailableListingIds.includes(venueId)
    ) {
      restoreField(next, fields, "venueId");
      restoreField(next, fields, "venueMode");
    }

    if (
      patch.upsertServices?.length &&
      invalidSelections.includes("requestedServices")
    ) {
      const previousServices = fields.requestedServices ?? [];
      next.requestedServices = next.requestedServices?.flatMap((item) => {
        if (
          !item.serviceId ||
          !resolved.unavailableListingIds.includes(item.serviceId)
        )
          return [item];

        return previousServices.filter(
          (previous) => previous.serviceId === item.serviceId,
        );
      });
    }

    if (!next.requestedServices?.length) delete next.requestedServices;

    const changed = JSON.stringify(fields) !== JSON.stringify(next);
    let revision = previous?.revision ?? null;

    if (changed) {
      const details = assistantDraftDetailsSchema.parse({
        contact:
          next.contactName || next.phoneNumber
            ? { name: next.contactName, phoneNumber: next.phoneNumber }
            : undefined,
        guestCount: next.guestCount,
        venuePreference: next.preferredVenueLocation,
        notes: next.specialRequests,
        budget: next.budget,
        dateIntent: next.dateIntent,
        dateFlexible: next.dateFlexible,
        datePreference: next.datePreference,
        venueMode: next.venueMode,
      });
      const values = {
        package_id: next.packageId ?? null,
        venue_id: next.venueId ?? null,
        event_type: next.eventType ?? null,
        time_zone: next.timeZone ?? null,
        submission_key: organizer?.submissionKey ?? null,
        inquiry_details: JSON.stringify(details),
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
              reference: `BR-${randomUUID().toUpperCase()}`,
              submitted_at: null,
            })
            .returning(["id", "organizer_id", bookingRevision.as("revision")])
            .executeTakeFirstOrThrow();

      await writeBookingIntakeData(
        trx,
        draft,
        next.requestedDates ?? [],
        resolved.requestedServices,
        !!previous,
        next.requestedServices?.flatMap(({ serviceId }) =>
          serviceId && resolved.unavailableListingIds.includes(serviceId)
            ? [serviceId]
            : [],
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

function restoreField<K extends keyof BookingDraftFields>(
  next: BookingDraftFields,
  previous: BookingDraftFields,
  key: K,
) {
  if (previous[key] === undefined) delete next[key];
  else next[key] = previous[key];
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
