import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { EventDayDecision } from "@event-management/contracts/inquiry-workflow";
import { Button } from "@event-management/ui";
import type { ReactNode } from "react";

export function InquiryDayDecision({
  day,
  decision,
  pending,
  confirming,
  canDecide,
  feedback,
  onEdit,
  onConfirm,
  onDecline,
}: {
  day: BookingEventDay;
  decision?: EventDayDecision;
  pending: boolean;
  confirming: boolean;
  canDecide: boolean;
  feedback: ReactNode;
  onEdit: () => void;
  onConfirm: () => void;
  onDecline: () => void;
}) {
  if (day.status === "declined")
    return (
      <section className="planning-decision planning-decision-danger">
        <h3>You declined this day</h3>
        {day.declineReason && <p>{day.declineReason}</p>}
      </section>
    );

  if (day.status !== "requested") return null;

  const blocked = decision?.blockedReason;
  const confirmed = !!decision?.confirmedAt && !blocked;

  return (
    <section
      className={`planning-decision planning-decision-${confirmed ? "success" : "warning"}`}
    >
      <div className="planning-decision-row">
        <div>
          <h3>
            {confirmed
              ? "You confirmed this day"
              : blocked
                ? "Finish this day first"
                : "Can you take this day?"}
          </h3>
          <p>
            {confirmed
              ? "It will be included in the quotation."
              : blocked || "Confirm it to include it in the quotation."}
          </p>
        </div>
        {canDecide && (
          <div
            className={`planning-decision-actions${blocked ? " planning-decision-actions-blocked" : ""}`}
          >
            {blocked && (
              <Button icon="edit" disabled={pending} onClick={onEdit}>
                Edit day
              </Button>
            )}
            <Button variant="secondary" disabled={pending} onClick={onDecline}>
              Decline
            </Button>
            {!confirmed && (
              <Button
                icon="check"
                variant={blocked ? "secondary" : "primary"}
                disabled={pending || !decision || !!blocked}
                pending={confirming}
                onClick={onConfirm}
              >
                {confirming ? "Confirming…" : "Confirm day"}
              </Button>
            )}
          </div>
        )}
      </div>
      {feedback}
    </section>
  );
}
