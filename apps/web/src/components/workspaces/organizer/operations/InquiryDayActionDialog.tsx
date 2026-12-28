import "../../../../styles/booking-requests/booking-flow-dialog.css";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  dayChangeDeclineReasonMaxLength,
  dayChangeDeclineReasonSchema,
} from "@event-management/contracts/booking-requests";
import { MAX_BOOKING_REASON_LENGTH } from "@event-management/contracts/limits/booking-requests";
import {
  inquiryWorkflowActionSchema,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { Button, Dialog, FormField, Textarea } from "@event-management/ui";
import { useId, useRef, useState, type ReactNode } from "react";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { useWriteAccess } from "../subscription/write-access";

export function InquiryDayActionDialog({
  kind,
  day,
  last,
  customerName,
  pending,
  feedback,
  onClose,
  onSave,
}: {
  kind: "remove" | "decline" | "cancel" | "postpone" | "cancel-booking";
  day?: BookingEventDay;
  last: boolean;
  customerName?: string;
  pending: boolean;
  feedback: ReactNode;
  onClose: () => void;
  onSave: (action: InquiryWorkflowAction) => void;
}) {
  const submitId = useId();
  const { manageBlocked } = useWriteAccess();
  const id = useId();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const date =
    day &&
    formatEnPh(new Date(day.date), {
      timeZone: "UTC",
      month: "long",
      day: "numeric",
    });
  const decline = kind === "decline";
  const cancelBooking = kind === "cancel-booking";
  const needsReason = decline || cancelBooking;
  const max = decline
    ? dayChangeDeclineReasonMaxLength
    : MAX_BOOKING_REASON_LENGTH;
  const copy = {
    remove: [
      `Delete ${date}?`,
      "This removes the day with its venue, package and services. You can't undo this.",
      "Delete day",
    ],
    decline: [
      `Decline ${date}?`,
      `The day stays out of the quotation. ${customerName || "The customer"} will be notified with your reason.`,
      "Decline day",
    ],
    postpone: [
      `Postpone ${date}?`,
      "This takes the day off the active schedule until a replacement is set.",
      "Postpone day",
    ],
    cancel: [
      `Cancel ${date}?`,
      last
        ? "This is the only active day left. The whole booking will be cancelled."
        : "This cancels only this day. The other days stay as scheduled.",
      "Cancel day",
    ],
    "cancel-booking": [
      "Cancel booking?",
      "This cancels all active event days. The customer will see the reason.",
      "Cancel whole booking",
    ],
  }[kind];

  function invalidReason(message: string) {
    setReasonError(message);
    reasonField.current?.focus();
  }

  function submit() {
    if (needsReason && !reason.trim()) {
      invalidReason("Enter a reason.");

      return;
    }

    if (needsReason && reason.trim().length > max) {
      invalidReason(`Use ${max} characters or fewer.`);

      return;
    }

    if (cancelBooking) {
      const parsed = inquiryWorkflowActionSchema.safeParse({
        kind: "cancel_booking",
        reason,
      });

      if (parsed.success) onSave(parsed.data);
      else invalidReason(parsed.error.issues[0].message);

      return;
    }

    if (!day) return;

    if (decline) {
      const parsed = dayChangeDeclineReasonSchema.safeParse(reason);

      if (parsed.success)
        onSave({
          kind: "decline_day",
          eventDayId: day.id,
          reason: parsed.data,
        });
      else invalidReason(parsed.error.issues[0].message);

      return;
    }

    const action = {
      remove: "remove_day",
      postpone: "postpone_day",
      cancel: "cancel_day",
    } as const;
    onSave({ kind: action[kind], eventDayId: day.id });
  }

  return (
    <Dialog
      className="booking-flow-dialog"
      title={copy[0]}
      intro={copy[1]}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {cancelBooking ? "Keep booking" : "Keep day"}
          </Button>
          {manageBlocked && <p id={submitId}>{manageBlocked}</p>}
          <Button
            aria-describedby={manageBlocked ? submitId : undefined}
            disabled={!!manageBlocked}
            type="submit"
            form={id}
            variant={kind === "postpone" ? "primary" : "danger"}
            pending={pending}
          >
            {copy[2]}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="planning-day-dialog"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();

          if (!pending) submit();
        }}
      >
        {decline && last && (
          <p>
            This is the last open day, so the whole booking will be declined.
          </p>
        )}
        {needsReason && (
          <FormField
            label="Reason"
            description={`${reason.length}/${max}`}
            error={reasonError && <span role="alert">{reasonError}</span>}
          >
            {(field) => (
              <Textarea
                {...field}
                ref={reasonField}
                required
                rows={4}
                maxLength={max}
                disabled={pending}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonError("");
                }}
              />
            )}
          </FormField>
        )}
        {feedback}
      </form>
    </Dialog>
  );
}
