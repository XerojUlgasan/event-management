import { useEffect, useRef, useState } from "react";
import type { ConfirmationState } from "@event-management/contracts/inquiry-confirmation";
import { ActionLink, Button } from "@event-management/ui";
import { bookingEventDayTime } from "../../../booking-requests/BookingRequestDisplay";
import {
  confirmInquiry,
  getInquiryConfirmation,
} from "../../../../lib/data/booking-requests/inquiry-confirmation";
import { formatPesosFromMinor } from "../../../../lib/utils/formatting/money";
import "../../../../styles/workspaces/organizer/inquiry-confirmation.css";

type Scope = {
  organizerId: string;
  inquiryId: string;
  eventDayId: string;
  cancelled?: boolean;
  refreshVersion?: number;
  preparationHref?: string;
  onOpenPlanning?: (dayId?: string) => void;
  onOpenQuotes?: () => void;
  onChange: (confirmed: boolean) => void;
};

export default function InquiryConfirmationPanel(props: Scope) {
  return (
    <Confirmation key={`${props.inquiryId}:${props.eventDayId}`} {...props} />
  );
}

function Confirmation({
  organizerId,
  inquiryId,
  eventDayId,
  cancelled = false,
  preparationHref,
  refreshVersion,
  onOpenPlanning,
  onOpenQuotes,
  onChange,
}: Scope) {
  const [data, setData] = useState<ConfirmationState>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getInquiryConfirmation(organizerId, inquiryId, eventDayId).then(
      (result) => {
        if (!active) return;

        if (
          result.eventDayId !== eventDayId ||
          (result.currentQuote &&
            result.currentQuote.eventDayId !== eventDayId) ||
          (result.brief &&
            (result.brief.day.id !== eventDayId ||
              result.brief.quotation.eventDayId !== eventDayId))
        ) {
          setData(undefined);
          setError("Confirmation belongs to another event day.");
        } else {
          setData(result);
        }

        setLoading(false);
      },
      (cause: unknown) => {
        if (!active) return;

        setData(undefined);
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to load confirmation.",
        );
        setLoading(false);
      },
    );

    return () => {
      active = false;
    };
  }, [organizerId, inquiryId, eventDayId, refreshVersion, attempt]);

  async function confirm() {
    if (
      !data?.currentQuote ||
      !data.canConfirm ||
      loading ||
      submitting.current
    )
      return;

    submitting.current = true;
    setPending(true);
    setError("");

    try {
      const result = await confirmInquiry(organizerId, inquiryId, {
        eventDayId,
        quotationId: data.currentQuote.id,
      });

      if (
        result.eventDayId !== eventDayId ||
        !result.brief ||
        result.brief.day.id !== eventDayId ||
        result.brief.quotation.eventDayId !== eventDayId ||
        result.brief.quotation.id !== data.currentQuote.id
      )
        throw new Error(
          "Confirmation response does not match this day and quote.",
        );

      setData(result);
      onChange(true);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to confirm this day.",
      );
      setAttempt((value) => value + 1);
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <section className="inquiry-confirmation" aria-label="Day confirmation">
      <h2>{cancelled ? "Day cancelled" : "Confirm event day"}</h2>
      {loading && <p role="status">Loading confirmation…</p>}
      {error && (
        <p role="alert">
          {error}{" "}
          <Button
            variant="secondary"
            onClick={() => {
              setError("");
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </Button>
        </p>
      )}
      {!loading && data && (
        <>
          {preparationHref && (
            <ActionLink href={preparationHref}>Open preparation</ActionLink>
          )}
          {data.brief ? (
            <div>
              <h3>{cancelled ? "Previous confirmation" : "Day confirmed"}</h3>
              <p>
                {data.brief.day.date} · Quote version{" "}
                {data.brief.quotation.version} ·{" "}
                {formatPesosFromMinor(data.brief.quotation.totalAmountMinor)}
              </p>
              <p>
                {bookingEventDayTime(data.brief.day, data.brief.timeZone)} ·{" "}
                {data.brief.timeZone}
              </p>
              {data.brief.tasks.length > 0 && (
                <ul>
                  {data.brief.tasks.map((task, index) => (
                    <li key={`${task.action}:${index}`}>
                      {task.action}
                      {task.dueOn ? ` · ${task.dueOn}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : cancelled ? null : (
            <>
              {data.currentQuote && (
                <p>
                  Current quote: version {data.currentQuote.version} ·{" "}
                  {formatPesosFromMinor(data.currentQuote.totalAmountMinor)}
                </p>
              )}
              {data.blockers.length > 0 && (
                <ul>
                  {data.blockers.map((blocker, index) => (
                    <li key={`${blocker.kind}:${index}`}>{blocker.message}</li>
                  ))}
                </ul>
              )}
              {data.blockers.some(
                (blocker) =>
                  blocker.kind === "planning" || blocker.kind === "day",
              ) &&
                onOpenPlanning && (
                  <Button
                    variant="secondary"
                    onClick={() => onOpenPlanning(eventDayId)}
                  >
                    Open planning
                  </Button>
                )}
              {data.blockers.some(
                (blocker) =>
                  blocker.kind === "quote" || blocker.kind === "review",
              ) &&
                onOpenQuotes && (
                  <Button variant="secondary" onClick={onOpenQuotes}>
                    Open quotations
                  </Button>
                )}
              <Button
                disabled={!data.canConfirm || !data.currentQuote || pending}
                pending={pending}
                onClick={() => void confirm()}
              >
                Confirm day
              </Button>
            </>
          )}
        </>
      )}
    </section>
  );
}
