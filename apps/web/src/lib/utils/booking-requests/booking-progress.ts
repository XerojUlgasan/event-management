import type { ConfirmationState } from "@event-management/contracts/inquiry-confirmation";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";

export function bookingProgress(
  now: number,
  workflow?: Pick<InquiryWorkflow, "days" | "dayDecisions">,
  confirmation?: Pick<ConfirmationState, "confirmed" | "currentQuotation">,
) {
  if (
    workflow?.days.some(
      ({ id, status }) =>
        status === "requested" &&
        !workflow.dayDecisions.some(
          ({ eventDayId, confirmedAt }) => eventDayId === id && confirmedAt,
        ),
    )
  )
    return 1;

  const offer = confirmation?.currentQuotation;

  if (
    confirmation?.confirmed &&
    workflow?.days.every(({ status }) => status !== "requested") &&
    (!offer || offer.id === confirmation.confirmed.quotation.id)
  )
    return 5;

  if (!offer)
    return workflow?.days.some(
      ({ status }) => status === "requested" || status === "scheduled",
    )
      ? 2
      : 1;

  return offer.customerResponse === "accepted"
    ? 4
    : offer.customerResponse ||
        offer.withdrawnAt ||
        (offer.expiresAt && Date.parse(offer.expiresAt) <= now)
      ? 2
      : 3;
}
