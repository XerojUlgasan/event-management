import { useState } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { ActionLink, Panel, Tabs } from "@event-management/ui";
import {
  bookingDate,
  BookingEventDays,
  bookingEventDayStatusLabels,
} from "../../../booking-requests/BookingRequestDisplay";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";
import {
  organizerBookingHref,
  organizerWorkspaceHref,
} from "../../../../lib/navigation/salikha-routes";

export function AdminEventDays({ booking }: { booking: BookingRequest }) {
  const [selected, setSelected] = useState("");
  const days = booking.eventDays;

  const current =
    days.find(({ id }) => id === selected) ??
    days.find(({ status }) => status === "scheduled") ??
    days[0];

  const terminal = inquiryTerminalState(booking);
  const planningHref =
    booking.organizerId && (!terminal || terminal === "confirmed")
      ? organizerBookingHref(
          organizerWorkspaceHref(booking.organizerId),
          booking.id,
          "planning",
          current?.id,
        )
      : null;

  return (
    <section className="admin-event-days">
      <div className="admin-event-section-head">
        <div>
          <h2>Event days</h2>
          {days.length > 0 && <p>Times use {booking.timeZone}.</p>}
        </div>
        {planningHref && (
          <ActionLink href={planningHref}>Manage days in Planning</ActionLink>
        )}
      </div>
      {current ? (
        <>
          <Tabs
            aria-label="Select event day"
            className="admin-event-selector"
            active={current.id}
            onChange={setSelected}
            items={days.map(({ id, date, status }) => ({
              value: id,
              label: (
                <span>
                  <strong>{bookingDate(date)}</strong>
                  <small>{bookingEventDayStatusLabels[status]}</small>
                </span>
              ),
            }))}
          />
          <Panel className="admin-event-workspace">
            <BookingEventDays
              days={days}
              timeZone={booking.timeZone}
              selectedDayId={current.id}
            />
          </Panel>
        </>
      ) : (
        <p>No event days yet.</p>
      )}
    </section>
  );
}
