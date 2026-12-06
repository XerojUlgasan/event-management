import { tool } from "ai";
import { requestHumanHandoffInputSchema } from "@event-management/contracts/ai-handoff";
import { startToolCallData } from "../../../data/ai/start-tool-call.js";
import { finishToolCallData } from "../../../data/ai/finish-tool-call.js";
import { requestHumanHandoffService } from "../request-human-handoff.js";
import { customerRequestedOrganizerHandoff } from "../assess-organizer-handoff.js";
import type {
  AssistantToolContext,
  OrganizerHandoffOffer,
} from "./assistant-tool-context.js";

export function createRequestHumanHandoffTool(
  options: AssistantToolContext & {
    handoffScope: NonNullable<AssistantToolContext["handoffScope"]>;
    organizerChat?: { latestMessage: string; shared: boolean };
    getHandoffCopy: (signal?: AbortSignal) => Promise<{
      acknowledgement: string;
      suggestedReplies: string[];
    }>;
  },
) {
  return tool({
    description: options.organizerChat
      ? "Handle a request for organizer staff. Use customer_requested only when the latest customer message directly asks to speak with a person. Use needs_admin_review for decisions or changes staff need to handle, and cannot_answer when available evidence cannot answer. The server checks whether it can share the thread or has to ask the customer first. Supply a brief factual summary."
      : "Pass this conversation to the AMAC team and pause automated replies. " +
        "Use when the customer asks for a human (customer_requested), an admin must review " +
        "a decision (needs_admin_review), or you cannot answer with available evidence " +
        "(cannot_answer). Supply a concise factual summary for the admin. The server binds " +
        "the conversation and message. Success saves the customer acknowledgement; stop afterward. " +
        "This queues review in the inbox, without sending an external notification or promising response time.",
    inputSchema: requestHumanHandoffInputSchema,
    execute: async (input, { toolCallId, abortSignal }) => {
      if (options.hasHandoffResult?.())
        throw new Error("This turn already handled the staff request");

      if (options.canRecord && !options.canRecord()) {
        options.onPersistenceFailure();
        throw new Error("The handoff call budget was exceeded");
      }

      let call;

      try {
        call = await startToolCallData(options.db, {
          turnId: options.turnId,
          toolCallId,
          toolName: "requestHumanHandoff",
          customerMessageId: options.customerMessageId,
          input,
        });
      } catch {
        options.onPersistenceFailure();
        throw new Error("Handoff tracking is unavailable");
      }

      try {
        if (options.canExecute && !options.canExecute())
          throw new Error("Handoff call limit reached");

        const organizerChat = options.organizerChat;

        if (organizerChat) {
          let offer: OrganizerHandoffOffer | undefined;

          if (
            options.handoffScope.guestIdentityId ||
            !options.handoffScope.customerId
          ) {
            offer = "sign_in_required";
          } else if (
            input.reason !== "customer_requested" ||
            !(await customerRequestedOrganizerHandoff(
              organizerChat.latestMessage,
              abortSignal,
            ).catch(() => false))
          ) {
            offer = organizerChat.shared
              ? "already_shared"
              : "confirmation_required";
          }

          abortSignal?.throwIfAborted();

          if (offer) {
            const output = { status: offer };
            await finishToolCallData(options.db, {
              id: call.id,
              status: "succeeded",
              output,
            });
            options.onHandoffOffered?.(offer);

            return output;
          }
        }

        const message = await requestHumanHandoffService({
          db: options.db,
          scope: options.handoffScope,
          input,
          callId: call.id,
          turnId: options.turnId,
          organizerChat: !!organizerChat,
          abortSignal,
          ...(await options.getHandoffCopy(abortSignal)),
        });
        options.onHandoffCommitted?.(message);

        return { status: "handed_off" as const };
      } catch {
        try {
          await finishToolCallData(options.db, {
            id: call.id,
            status: "failed",
            errorCode: "handoff_unavailable",
          });
        } catch {
          options.onPersistenceFailure();
        }

        throw new Error(
          "The handoff could not be completed. Do not claim it succeeded.",
        );
      }
    },
  });
}
