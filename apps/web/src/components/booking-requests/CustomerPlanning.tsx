import type { ReactNode } from "react";
import type { EventDayPlan } from "@event-management/contracts/inquiry-workflow";
import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";
import { Button } from "@event-management/ui";
import { InquiryDayEditor } from "./InquiryDayEditor";
import type {
  BookingEventDay,
  BookingRequest,
} from "@event-management/contracts/booking-requests";
import { InquiryDayDetails } from "./InquiryDayDetails";
import { InquiryDayRail, isPastPlanningDay } from "./InquiryDayRail";
import "../../styles/workspaces/organizer/inquiry-planning.css";

export function CustomerPlanning({
  booking,
  selectedDayId,
  onSelectDay,
  actions,
}: {
  booking: BookingRequest;
  selectedDayId?: string;
  onSelectDay: (id: string) => void;
  actions: (day: BookingEventDay) => ReactNode;
}) {
  const state = {
    days: booking.eventDays,
    bookingTimeZone: booking.timeZone,
    dayDecisions: [],
    canManageDays: false,
    terminalState: null,
  };

  const day =
    booking.eventDays.find(({ id }) => id === selectedDayId) ??
    booking.eventDays.find((item) => !isPastPlanningDay(item)) ??
    booking.eventDays[0];

  const visible =
    day && isPastPlanningDay(day)
      ? booking.eventDays
      : booking.eventDays.filter((item) => !isPastPlanningDay(item));

  return (
    <div className="planning-layout">
      <InquiryDayRail
        lineId={undefined}
        manageBlocked={undefined}
        customer
        state={state}
        selectedId={day?.id}
        pending={false}
        onSelect={onSelectDay}
        onCommand={() => {}}
      />
      {day ? (
        <InquiryDayDetails
          lineId={undefined}
          manageBlocked={undefined}
          customer
          actions={actions(day)}
          day={day}
          state={state}
          position={visible.indexOf(day) + 1}
          total={visible.length}
          organizerId={booking.organizerId}
          inquiryId={booking.id}
          pending={false}
          confirming={false}
          feedback={null}
          onCommand={() => {}}
          onConfirm={() => {}}
          onSelectDay={onSelectDay}
        />
      ) : (
        <p className="planning-muted">No event days yet.</p>
      )}
    </div>
  );
}

export function CustomerPlanningEditor({
  booking,
  day,
  catalog,
  initialPlan,
  onReview,
  onCancel,
}: {
  booking: BookingRequest;
  day: BookingEventDay;
  catalog: OrganizerCatalog;
  initialPlan?: EventDayPlan;
  onReview: (plan: EventDayPlan) => void;
  onCancel: () => void;
}) {
  const missingPackage =
    initialPlan?.packageId &&
    initialPlan.packageId !== day.packageId &&
    !catalog.items.some(
      (item) =>
        item.collection === "packages" && item.id === initialPlan.packageId,
    );

  const missingVenue =
    initialPlan?.venueId &&
    initialPlan.venueId !== day.venueId &&
    !catalog.items.some(
      (item) => item.collection === "venues" && item.id === initialPlan.venueId,
    );

  const missingService = initialPlan?.services?.some(
    (service) =>
      !day.services.some((saved) => saved.serviceId === service.serviceId) &&
      !catalog.items.some(
        (item) =>
          item.collection === "services" && item.id === service.serviceId,
      ) &&
      !catalog.items.some(
        (item) =>
          item.collection === "packages" &&
          item.id === initialPlan.packageId &&
          item.packageServices?.some(
            (row) => row.serviceId === service.serviceId,
          ),
      ),
  );

  if (missingPackage || missingVenue || missingService)
    return (
      <div role="alert">
        <p>
          A listing in this draft is no longer available. Return to review your
          changes.
        </p>
        <Button variant="secondary" onClick={onCancel}>
          Back
        </Button>
      </div>
    );

  return (
    <InquiryDayEditor
      manageBlocked={undefined}
      organizerId={booking.organizerId}
      organizerSlug={catalog.organizer.slug}
      inquiryId={booking.id}
      day={day}
      move={false}
      state={{ bookingTimeZone: booking.timeZone, dayDecisions: [] }}
      pending={false}
      feedback={null}
      customerCatalog={catalog}
      initialPlan={initialPlan}
      onReview={onReview}
      onSave={() => {}}
      onCancel={onCancel}
    />
  );
}
