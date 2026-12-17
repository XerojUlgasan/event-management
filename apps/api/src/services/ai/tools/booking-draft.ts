import { tool } from "ai";
import { z } from "zod";
import { bookingDraftPatchSchema } from "@event-management/contracts/booking-draft";
import { startToolCallData } from "../../../data/ai/start-tool-call.js";
import { finishToolCallData } from "../../../data/ai/finish-tool-call.js";
import {
  updateBookingDraftData,
  discardBookingDraftData,
} from "../../../data/messages/booking-draft-update.js";
import type { AssistantToolContext } from "./assistant-tool-context.js";

type DraftOptions = AssistantToolContext & {
  draftScope: NonNullable<AssistantToolContext["draftScope"]>;
};

async function start(
  options: DraftOptions,
  toolCallId: string,
  toolName: string,
  input: object,
) {
  if (options.canRecord && !options.canRecord()) {
    options.onPersistenceFailure();
    throw new Error("Draft tracking budget exceeded");
  }

  try {
    return await startToolCallData(options.db, {
      turnId: options.turnId,
      toolCallId,
      toolName,
      customerMessageId: options.customerMessageId,
      input,
    });
  } catch {
    options.onPersistenceFailure();
    throw new Error("Draft tracking unavailable");
  }
}

async function fail(options: DraftOptions, id: string) {
  try {
    await finishToolCallData(options.db, {
      id,
      status: "failed",
      errorCode: "draft_unavailable",
    });
  } catch {
    options.onPersistenceFailure();
  }

  throw new Error(
    "The booking draft could not be updated. Do not claim it succeeded.",
  );
}

export function createBookingDraftTools(options: DraftOptions) {
  return {
    updateBookingDraft: tool({
      description:
        "Save customer-stated facts or corrections to a private inquiry draft. Set discard only when explicitly requested, without other fields. Omitted fields stay unchanged; null clears a scalar. Use upsertDays to add a day with a specific date, or update an existing day using its saved eventDayId. Each day has its own guestCount, venueId, packageId and services. Use removeDayIds to remove saved days. The services array replaces that day's services, so retain the other selections when editing it. Only use verified catalog IDs for explicitly selected listings. Ask for a specific date; do not invent dates or IDs. Do not create custom venues or services. Save the stated budget without assuming its scope. This does not submit a request.",
      inputSchema: bookingDraftPatchSchema.safeExtend({
        discard: z.boolean().optional(),
        waitForServiceChoice: z
          .boolean()
          .optional()
          .describe(
            "Set true when saving other booking details while you still need to ask which extra service the customer wants. The server will wait to show a review. Never save the question itself as specialRequests.",
          ),
      }),
      execute: async (patch, { toolCallId, abortSignal }) => {
        const carryBudget =
          !patch.discard &&
          options.draftScope.expectedRevision === null &&
          patch.budget === undefined &&
          Boolean(patch.eventType || patch.upsertDays?.length) &&
          Boolean(options.carryForwardBudget);
        const call = await start(options, toolCallId, "updateBookingDraft", {
          fields: Object.keys(patch),
          ...(carryBudget ? { carriedBudget: true } : {}),
        });

        try {
          if (options.canExecute && !options.canExecute())
            throw new Error("Call limit");

          const { discard, waitForServiceChoice, ...fields } = patch;

          if (discard && Object.keys(patch).length > 1)
            throw new Error("Discard cannot be combined with updates");

          if (carryBudget) fields.budget = options.carryForwardBudget;

          const result = discard
            ? await discardBookingDraftData({
                db: options.db,
                scope: options.draftScope,
                callId: call.id,
                abortSignal,
              })
            : await updateBookingDraftData({
                db: options.db,
                scope: options.draftScope,
                patch: fields,
                callId: call.id,
                abortSignal,
              });

          if ("revision" in result)
            options.draftScope.expectedRevision = result.revision;

          if (result.status === "updated" || result.status === "unchanged") {
            const { missingFields, ...update } = result;

            if (update.invalidSelections.length === 0)
              options.onDraftChanged?.({
                selection: Boolean(
                  fields.upsertDays?.some(
                    (day) =>
                      day.packageId != null ||
                      day.venueId != null ||
                      day.services?.length,
                  ),
                ),
                complete: missingFields.length === 0,
                waitForServiceChoice: waitForServiceChoice === true,
              });

            return { ...update, nextMissingField: missingFields[0] ?? null };
          }

          return result;
        } catch {
          return fail(options, call.id);
        }
      },
    }),
  };
}
