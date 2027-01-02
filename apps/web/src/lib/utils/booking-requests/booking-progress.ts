import type { ConfirmationState } from "@event-management/contracts/inquiry-confirmation";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import type { inquiryTerminalState } from "@event-management/contracts/booking-requests";

type ProgressWorkflow = {
  days: readonly Pick<InquiryWorkflow["days"][number], "id" | "status">[];
  dayDecisions: readonly Pick<
    InquiryWorkflow["dayDecisions"][number],
    "eventDayId" | "confirmedAt" | "blockedReason"
  >[];
};

type ProgressConfirmation = {
  confirmed: { quotation: { id: string } } | null;
  currentQuotation:
    | (Pick<
        NonNullable<ConfirmationState["currentQuotation"]>,
        "id" | "customerResponse" | "expiresAt" | "withdrawnAt"
      > & {
        payment?: { venueUnavailableMinor?: number } | null;
      })
    | null;
  blockers: readonly Pick<ConfirmationState["blockers"][number], "kind">[];
};

export function bookingProgress(
  now: number,
  workflow?: ProgressWorkflow,
  confirmation?: ProgressConfirmation,
  terminal?: ReturnType<typeof inquiryTerminalState>,
) {
  if (terminal === "declined") return "Booking declined";

  if (terminal === "cancelled") return "Booking cancelled";

  if (workflow?.days.some(({ status }) => status === "postponed"))
    return "Reschedule the postponed day";

  if (
    workflow?.days.some(
      ({ id, status }) =>
        status === "requested" &&
        !workflow.dayDecisions.some(
          ({ eventDayId, confirmedAt, blockedReason }) =>
            eventDayId === id && confirmedAt && !blockedReason,
        ),
    )
  )
    return 1;

  const offer = confirmation?.currentQuotation;

  if (
    confirmation?.confirmed &&
    workflow?.days.some(({ status }) => status === "scheduled") &&
    workflow.days.every(({ status }) => status !== "requested") &&
    !confirmation.blockers.length &&
    (!offer || offer.id === confirmation.confirmed.quotation.id)
  )
    return 5;

  if (!offer)
    return workflow?.days.some(
      ({ status }) => status === "requested" || status === "scheduled",
    )
      ? 2
      : 1;

  if (
    offer.withdrawnAt ||
    confirmation?.blockers.some(({ kind }) => kind === "review")
  )
    return 2;

  if (offer.customerResponse === "accepted") {
    if (confirmation?.blockers.some(({ kind }) => kind === "payment")) {
      if (offer.payment?.venueUnavailableMinor) return "Payment needs review";

      return offer.expiresAt && Date.parse(offer.expiresAt) <= now
        ? 2
        : "Awaiting down payment";
    }

    return 4;
  }

  if (
    offer.customerResponse ||
    (offer.expiresAt && Date.parse(offer.expiresAt) <= now)
  )
    return 2;

  return 3;
}
