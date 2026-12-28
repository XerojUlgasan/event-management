import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { EventDayDecision } from "@event-management/contracts/inquiry-workflow";
import { Button } from "@event-management/ui";
import type { ReactNode } from "react";
import { useBlockedLineId, useWriteAccess } from "../subscription/write-access";

export function InquiryDayDecision({
  day,
  decision,
  blockedReason,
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
  blockedReason?: string;
  pending: boolean;
  confirming: boolean;
  canDecide: boolean;
  feedback: ReactNode;
  onEdit: (trigger: HTMLButtonElement) => void;
  onConfirm: () => void;
  onDecline: (trigger: HTMLButtonElement) => void;
}) {
  const lineId = useBlockedLineId();
  const { manageBlocked } = useWriteAccess();

  if (day.status === "declined")
    return (
      <section className="planning-decision planning-decision-danger">
        <h3>You declined this day</h3>
        {day.declineReason && <p>{day.declineReason}</p>}
      </section>
    );

  if (day.status !== "requested") return null;

  const blocked = blockedReason ?? decision?.blockedReason;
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
              <Button
                aria-describedby={manageBlocked ? lineId : undefined}
                icon="edit"
                data-planning-action="edit-decision"
                disabled={!!manageBlocked || pending}
                onClick={(event) => onEdit(event.currentTarget)}
              >
                Edit day
              </Button>
            )}
            <Button
              aria-describedby={manageBlocked ? lineId : undefined}
              variant="secondary"
              disabled={!!manageBlocked || pending}
              onClick={(event) => onDecline(event.currentTarget)}
            >
              Decline
            </Button>
            {!confirmed && (
              <Button
                aria-describedby={manageBlocked ? lineId : undefined}
                icon="check"
                variant={blocked ? "secondary" : "primary"}
                disabled={!!manageBlocked || pending || !decision || !!blocked}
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
