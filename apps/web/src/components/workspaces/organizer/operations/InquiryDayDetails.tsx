import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import { Button, Icon } from "@event-management/ui";
import type { ReactNode } from "react";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";
import { InquiryDayDecision } from "./InquiryDayDecision";
import { InquiryDaySchedule } from "./InquiryDaySchedule";
import type { DayCommand } from "./InquiryPlanning";
import { canPlanDays } from "./planning-access";

export function InquiryDayDetails({
  day,
  state,
  position,
  total,
  organizerId,
  inquiryId,
  pending,
  confirming,
  feedback,
  onCommand,
  onConfirm,
  onSelectDay,
}: {
  day: BookingEventDay;
  state: InquiryWorkflow;
  position: number;
  total: number;
  organizerId: string;
  inquiryId: string;
  pending: boolean;
  confirming: boolean;
  feedback: ReactNode;
  onCommand: (command: DayCommand, trigger: HTMLElement) => void;
  onConfirm: () => void;
  onSelectDay: (id: string) => void;
}) {
  const requested = day.status === "requested";
  const scheduled = day.status === "scheduled";
  const editable = requested && canPlanDays(state);
  const movable =
    (scheduled || day.status === "postponed") && canPlanDays(state);

  const command = (
    kind: "edit" | "remove" | "move" | "postpone" | "cancel" | "decline",
    trigger: HTMLElement,
  ) => onCommand({ kind, dayId: day.id }, trigger);

  const replacement = state.days.find(
    ({ id }) => id === day.replacementEventDayId,
  );

  const thumbnail = { organizerId, inquiryId };

  return (
    <section
      className="planning-day-details"
      aria-label="Selected event day"
      data-planning-day={day.id}
    >
      <header
        className={`planning-detail-header${editable ? " planning-detail-header-editable" : ""}`}
      >
        <div>
          <h2>
            {formatEnPh(new Date(day.date), {
              timeZone: "UTC",
              dateStyle: "full",
            })}
          </h2>
          <p className="planning-muted">
            Day {position} of {total} ·{" "}
            {state.bookingTimeZone === "Asia/Manila"
              ? "Manila time"
              : state.bookingTimeZone}
          </p>
        </div>
        {editable && (
          <div className="planning-detail-actions">
            <Button
              variant="secondary"
              icon="edit"
              className="planning-detail-edit"
              data-planning-action="edit"
              aria-label="Edit"
              disabled={pending}
              onClick={(event) => command("edit", event.currentTarget)}
            >
              <span>Edit</span>
            </Button>
            <Button
              variant="secondary"
              size="icon"
              icon="trash"
              aria-label="Delete day"
              title="Delete day"
              disabled={pending}
              onClick={(event) => command("remove", event.currentTarget)}
            />
          </div>
        )}
        {movable && (
          <div className="planning-detail-actions">
            <Button
              variant="secondary"
              icon="calendar"
              data-planning-action="move"
              disabled={pending}
              onClick={(event) => command("move", event.currentTarget)}
            >
              Move day
            </Button>
            <details
              className="customer-day-menu"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  event.currentTarget.open = false;
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && event.currentTarget.open) {
                  event.stopPropagation();
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}
            >
              <summary aria-label="More day actions" title="More day actions">
                <Icon name="more" />
              </summary>
              <div className="customer-day-menu-items">
                {scheduled && (
                  <Button
                    variant="plain"
                    disabled={pending}
                    onClick={(event) =>
                      command("postpone", event.currentTarget)
                    }
                  >
                    Postpone day
                  </Button>
                )}
                <Button
                  variant="plain"
                  disabled={pending}
                  onClick={(event) => command("cancel", event.currentTarget)}
                >
                  Cancel day
                </Button>
              </div>
            </details>
          </div>
        )}
      </header>
      {replacement && (
        <p>
          Moved to{" "}
          <Button variant="link" onClick={() => onSelectDay(replacement.id)}>
            {formatEnPh(new Date(replacement.date), {
              timeZone: "UTC",
              dateStyle: "long",
            })}
          </Button>
        </p>
      )}
      <InquiryDayDecision
        day={day}
        decision={state.dayDecisions.find(
          ({ eventDayId }) => eventDayId === day.id,
        )}
        pending={pending}
        confirming={confirming}
        canDecide={editable}
        feedback={feedback}
        onEdit={(trigger) =>
          onCommand({ kind: "edit", dayId: day.id }, trigger)
        }
        onConfirm={onConfirm}
        onDecline={(trigger) => command("decline", trigger)}
      />
      <InquiryDaySchedule day={day} zone={state.bookingTimeZone} />
      <div className="planning-catalog-pair">
        <section>
          <h3>Package</h3>
          {day.packageName ? (
            <div className="planning-catalog-card">
              <InquiryCatalogThumbnail
                {...thumbnail}
                kind="package"
                eventDayId={day.id}
                id={day.packageId}
                name={day.packageName}
              />
              <div>
                <strong>{day.packageName}</strong>
                {day.packageMaxGuests && (
                  <small>Up to {day.packageMaxGuests} guests</small>
                )}
              </div>
            </div>
          ) : (
            <p className="planning-muted">No package</p>
          )}
        </section>
        <section>
          <h3>Venue</h3>
          {day.venueName ? (
            <div className="planning-catalog-card">
              <InquiryCatalogThumbnail
                {...thumbnail}
                kind="venue"
                id={day.venueId}
                name={day.venueName}
              />
              <div>
                <strong>{day.venueName}</strong>
                {day.setup && <small>{day.setup}</small>}
              </div>
            </div>
          ) : (
            <p className="planning-muted">No venue</p>
          )}
        </section>
      </div>
      <section>
        <h3>
          Services{" "}
          {day.services.length > 0 && (
            <small className="planning-muted">{day.services.length}</small>
          )}
        </h3>
        {day.services.length ? (
          <ul className="planning-service-cards">
            {day.services.map(
              ({ serviceId, name, requestedHours, requestedPax, notes }) => (
                <li className="planning-catalog-card" key={serviceId}>
                  <InquiryCatalogThumbnail
                    {...thumbnail}
                    kind="service"
                    id={serviceId}
                    name={name}
                  />
                  <div>
                    <strong>{name}</strong>
                    <small>
                      {[
                        requestedHours &&
                          `${requestedHours} ${requestedHours === 1 ? "hour" : "hours"}`,
                        requestedPax && `${requestedPax} guests`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    {notes && <small className="planning-note">{notes}</small>}
                  </div>
                </li>
              ),
            )}
          </ul>
        ) : (
          <p className="planning-muted">No services</p>
        )}
      </section>
      {day.notes && (
        <section>
          <h3>Note</h3>
          <p className="planning-note">{day.notes}</p>
        </section>
      )}
    </section>
  );
}
