import { VenueArrangementSummary } from "./VenueArrangementFields";
import { additionalPackageHours } from "@event-management/contracts/booking-day-choices";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import { Button, Icon } from "@event-management/ui";
import { useContext, type ReactNode } from "react";
import { PlanningPreviewContext } from "./planning-preview";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import { InquiryCatalogThumbnail } from "./InquiryCatalogThumbnail";
import { VenueLocationSummary } from "../catalog/VenueLocationSummary";
import { InquiryDayDecision } from "./InquiryDayDecision";
import { InquiryDaySchedule } from "./InquiryDaySchedule";
import {
  serviceChoiceSummary,
  serviceChoiceSummaryParts,
} from "./InquiryServiceRow";
import type { DayCommand } from "./planning-command";
import { canPlanDays } from "./planning-access";

function PreviewCard({
  onPreview,
  children,
}: {
  onPreview?: () => void;
  children: ReactNode;
}) {
  return onPreview ? (
    <Button
      variant="plain"
      className="planning-catalog-card planning-preview-card"
      onClick={onPreview}
    >
      {children}
      <Icon name="chevron" size={18} className="planning-preview-indicator" />
    </Button>
  ) : (
    <div className="planning-catalog-card">{children}</div>
  );
}

export function InquiryDayDetails({
  lineId,
  manageBlocked,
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
  customer = false,
  actions,
}: {
  lineId: string | undefined;
  manageBlocked: string | undefined;
  day: BookingEventDay;
  state: Pick<
    InquiryWorkflow,
    | "days"
    | "dayDecisions"
    | "bookingTimeZone"
    | "canManageDays"
    | "terminalState"
  >;
  customer?: boolean;
  actions?: ReactNode;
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
  const showPreview = useContext(PlanningPreviewContext);
  const requested = day.status === "requested";
  const scheduled = day.status === "scheduled";
  const missingEnd = day.endsAt
    ? undefined
    : day.startsAt
      ? "End time is missing. Set an end time before confirming this day."
      : "Enter the start time and end time before confirming this day.";
  const editable = !customer && requested && canPlanDays(state);
  const movable =
    !customer &&
    (scheduled || day.status === "postponed") &&
    canPlanDays(state);

  const command = (
    kind: "edit" | "remove" | "move" | "postpone" | "cancel" | "decline",
    trigger: HTMLElement,
  ) => onCommand({ kind, dayId: day.id }, trigger);

  const replacement = state.days.find(
    ({ id }) => id === day.replacementEventDayId,
  );

  const thumbnail = { organizerId, inquiryId };
  const venueName = day.venueName;
  const venueId = day.venueId;
  const addons = day.packageAddons ?? [];
  const unavailableAddons = day.unavailablePackageAddonCount ?? 0;

  const extraHours = additionalPackageHours(
    addons.map(({ id, quantity }) => ({ addonId: id, quantity })),
    addons,
  );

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
        {customer && actions}
        {editable && (
          <div className="planning-detail-actions">
            <Button
              aria-describedby={manageBlocked ? lineId : undefined}
              variant="secondary"
              icon="edit"
              className="planning-detail-edit"
              data-planning-action="edit"
              aria-label="Edit"
              disabled={!!manageBlocked || pending}
              onClick={(event) => command("edit", event.currentTarget)}
            >
              <span>Edit</span>
            </Button>
            <Button
              aria-describedby={manageBlocked ? lineId : undefined}
              variant="secondary"
              size="icon"
              icon="trash"
              aria-label="Delete day"
              title="Delete day"
              disabled={!!manageBlocked || pending}
              onClick={(event) => command("remove", event.currentTarget)}
            />
          </div>
        )}
        {movable && (
          <div className="planning-detail-actions">
            <Button
              aria-describedby={manageBlocked ? lineId : undefined}
              variant="secondary"
              icon="calendar"
              data-planning-action="move"
              disabled={!!manageBlocked || pending}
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
                    aria-describedby={manageBlocked ? lineId : undefined}
                    variant="plain"
                    disabled={!!manageBlocked || pending}
                    onClick={(event) =>
                      command("postpone", event.currentTarget)
                    }
                  >
                    Postpone day
                  </Button>
                )}
                <Button
                  aria-describedby={manageBlocked ? lineId : undefined}
                  variant="plain"
                  disabled={!!manageBlocked || pending}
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
      {customer && day.status === "declined" && day.declineReason && (
        <p className="planning-decision planning-decision-danger">
          {day.declineReason}
        </p>
      )}
      {!customer && (
        <InquiryDayDecision
          lineId={lineId}
          manageBlocked={manageBlocked}
          day={day}
          blockedReason={missingEnd}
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
      )}
      <InquiryDaySchedule day={day} zone={state.bookingTimeZone} />
      <div className="planning-catalog-pair">
        <section>
          <h3>Package</h3>
          {day.packageName ? (
            <PreviewCard
              onPreview={
                day.packageId && showPreview
                  ? () => showPreview({ entity: "package", id: day.packageId! })
                  : undefined
              }
            >
              <InquiryCatalogThumbnail
                {...thumbnail}
                customer={customer}
                kind="package"
                eventDayId={day.id}
                id={day.packageId}
                name={day.packageName}
              />
              <div>
                <strong>{day.packageName}</strong>
                {day.packageMaxGuests && (
                  <small>{day.packageMaxGuests} guests included</small>
                )}
                {day.packageIncludedMinutes != null && (
                  <small>
                    {day.packageIncludedMinutes / 60} hr included
                    {extraHours > 0 && ` + ${extraHours} hr additional`}
                  </small>
                )}
                {addons
                  .filter(({ unit }) => customer || unit !== "guest")
                  .map(({ id, label, quantity }) => (
                    <small key={id}>
                      {label} × {quantity}
                    </small>
                  ))}
              </div>
            </PreviewCard>
          ) : (
            <p className="planning-muted">No package</p>
          )}
          {unavailableAddons > 0 && (
            <p className="planning-decision planning-decision-warning">
              {unavailableAddons === 1
                ? "1 selected add-on is no longer available in this package."
                : `${unavailableAddons} selected add-ons are no longer available in this package.`}
            </p>
          )}
        </section>
        <section>
          <h3>Venue</h3>
          {venueName ? (
            <>
              <PreviewCard
                onPreview={
                  venueId && showPreview
                    ? () => showPreview({ entity: "venue", id: venueId })
                    : undefined
                }
              >
                <InquiryCatalogThumbnail
                  {...thumbnail}
                  customer={customer}
                  kind="venue"
                  id={venueId}
                  name={venueName}
                />
                <div>
                  <strong>{venueName}</strong>
                  <small>
                    {day.venueIsSeparate
                      ? "Chosen separately"
                      : "Included in package"}
                  </small>
                  {day.venueIsSeparate && day.venueIncludedMinutes != null && (
                    <small>
                      {(day.venueIncludedMinutes + day.venueExcessMinutes) / 60}{" "}
                      hr total ({day.venueIncludedMinutes / 60} hr included
                      {day.venueExcessMinutes > 0 &&
                        ` + ${day.venueExcessMinutes / 60} hr overtime`}
                      )
                    </small>
                  )}
                  {day.setup && <small>{day.setup}</small>}
                </div>
              </PreviewCard>
              <VenueLocationSummary location={day.venueLocation} />
            </>
          ) : day.venueKind === "customer_provided" ||
            day.venueKind === "help_requested" ? (
            <VenueArrangementSummary
              kind={day.venueKind}
              customerVenue={day.customerVenue}
            />
          ) : (
            <div className="planning-empty-venue planning-muted">
              No venue
            </div>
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
            {day.services.map((service) => (
              <li key={service.serviceId}>
                <PreviewCard
                  onPreview={
                    showPreview
                      ? () =>
                          showPreview({
                            entity: "service",
                            id: service.serviceId,
                          })
                      : undefined
                  }
                >
                  <InquiryCatalogThumbnail
                    {...thumbnail}
                    customer={customer}
                    kind="service"
                    id={service.serviceId}
                    name={service.name}
                  />
                  <div>
                    <strong>{service.name}</strong>
                    {customer && showPreview ? (
                      <span className="planning-service-summary">
                        <small>
                          {serviceChoiceSummaryParts(service, true).join(" · ")}
                        </small>
                      </span>
                    ) : (
                      <small>{serviceChoiceSummary(service)}</small>
                    )}
                    {service.addonQuantities?.map(({ addonId, quantity }) => {
                      const addon = service.addons?.find(
                        ({ id }) => id === addonId,
                      );

                      return (
                        addon && (
                          <small key={addonId}>
                            {addon.label} × {quantity}
                          </small>
                        )
                      );
                    })}
                    {!customer && service.notes && (
                      <small className="planning-note">{service.notes}</small>
                    )}
                  </div>
                </PreviewCard>
              </li>
            ))}
          </ul>
        ) : (
          <p className="planning-muted">No services</p>
        )}
      </section>
      {!customer && day.notes && (
        <section>
          <h3>Note</h3>
          <p className="planning-note">{day.notes}</p>
        </section>
      )}
    </section>
  );
}
