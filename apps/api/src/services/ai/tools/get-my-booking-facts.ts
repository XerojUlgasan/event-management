import { tool } from "ai";
import { finishToolCallData } from "../../../data/ai/finish-tool-call.js";
import { startToolCallData } from "../../../data/ai/start-tool-call.js";
import {
  BookingFactAccessDenied,
  getMyBookingFactInputSchema,
  getBookingDetailsService,
  getLatestQuotationService,
  type BookingDetailsResult,
  type LatestQuotationResult,
} from "../get-my-booking-facts.js";
import type { AssistantToolContext } from "./assistant-tool-context.js";

type BookingFactToolContext = AssistantToolContext & {
  customerScope: { customerId: string; conversationId: string };
  consumeResultCharacters: (characters: number) => boolean;
};

type ToolName = "getLatestQuotation" | "getBookingDetails";

type BookingFactResult = LatestQuotationResult | BookingDetailsResult;

function createGetMyBookingFactTool({
  db,
  customerMessageId,
  turnId,
  customerScope,
  assertActive,
  onPersistenceFailure,
  consumeResultCharacters,
  canRecord = () => true,
  canExecute = () => true,
  toolName,
  description,
  read,
  audit,
}: BookingFactToolContext & {
  toolName: ToolName;
  description: string;
  read: (input: {
    db: typeof db;
    customerId: string;
    conversationId: string;
    abortSignal?: AbortSignal;
  }) => Promise<BookingFactResult>;
  audit: (result: BookingFactResult) => Record<string, unknown>;
}) {
  async function persist<T>(operation: Promise<T>): Promise<T> {
    try {
      return await operation;
    } catch {
      onPersistenceFailure();
      throw new Error("Booking fact tracking is unavailable");
    }
  }

  return tool({
    description,
    inputSchema: getMyBookingFactInputSchema,
    execute: async (input, { toolCallId, abortSignal }) => {
      if (!canRecord()) {
        onPersistenceFailure();
        throw new Error("The booking fact call budget was exceeded");
      }

      const call = await persist(
        startToolCallData(db, {
          turnId,
          toolCallId,
          toolName,
          customerMessageId,
          input,
        }),
      );
      let errorCode = "booking_fact_unavailable";

      try {
        if (!canExecute()) {
          errorCode = "call_limit";
          throw new Error("Booking fact call limit reached");
        }

        errorCode = "turn_inactive";
        await assertActive();
        abortSignal?.throwIfAborted();
        errorCode = "booking_fact_unavailable";
        const result = await read({ db, ...customerScope, abortSignal });
        const encoded = JSON.stringify(result);

        if (!consumeResultCharacters(encoded.length)) {
          errorCode = "booking_fact_too_large";
          throw new Error(
            "Booking fact exceeds the remaining turn input budget",
          );
        }

        errorCode = "turn_inactive";
        await assertActive();
        abortSignal?.throwIfAborted();
        await persist(
          finishToolCallData(db, {
            id: call.id,
            status: "succeeded",
            output: audit(result),
          }),
        );

        return result;
      } catch (error) {
        if (error instanceof BookingFactAccessDenied)
          errorCode = "access_denied";

        if (abortSignal?.aborted) errorCode = "cancelled";

        await persist(
          finishToolCallData(db, { id: call.id, status: "failed", errorCode }),
        );

        throw new Error(
          "The current conversation's booking facts are unavailable for this call. " +
            "Do not invent details, treat this as an empty result, or use old history as current evidence.",
        );
      }
    },
  });
}

export function createGetLatestQuotationTool(context: BookingFactToolContext) {
  return createGetMyBookingFactTool({
    ...context,
    toolName: "getLatestQuotation",
    description:
      "Read the current sent quotation for the entire booking, with a subtotal per event day. Takes no arguments; the server supplies customer and conversation scope. Use the booking total for the whole offer. Drafts and revision history are not returned. no_linked_request and no_sent_quotation are explicit normal outcomes. The result is current evidence, not a booking confirmation or payment record.",
    read: getLatestQuotationService,
    audit: (result) =>
      result.status === "found" && "quotation" in result
        ? { status: "found", quotationCount: 1 }
        : { status: result.status },
  });
}

export function createGetBookingDetailsTool(context: BookingFactToolContext) {
  return createGetMyBookingFactTool({
    ...context,
    toolName: "getBookingDetails",
    description:
      "Read the submitted booking details and latest customer-visible status change for the current conversation. Takes no arguments; the server supplies customer and conversation scope. Returns the current request, day-specific selections and the latest status change or null. Use getMyPackage for package details. no_linked_request is a normal outcome. Event days show the current plan and each day's status. Requested days remain in planning. Declined days include the organizer's reason. Scheduled days report their agreed quotation version and amount when available. Use the saved day status for the current schedule.",
    read: getBookingDetailsService,
    audit: (result) =>
      result.status === "found" && "latestChange" in result
        ? {
            status: "found",
            requestStatus: result.bookingRequest.status,
            latestChangeStatus: result.latestChange?.status ?? null,
            changedAt: result.latestChange?.createdAt ?? null,
          }
        : { status: result.status },
  });
}
