import {
  customer,
  event,
  row,
  time,
  version,
  strong,
  type CustomerFields,
} from "./shared.js";

const chat = "Questions? Send a message in your booking chat.";
const booking = "View booking";

export function bookingNeedsDetails(
  i: CustomerFields<"date" | "eventType" | "reason">,
) {
  return customer(i, {
    subject: `${i.organizerName} needs more details for your ${event(i.eventType)}`,
    previewText: "Reply so they can continue reviewing your request.",
    status: { label: "Details needed", tone: "warning" },
    heading: "A few more details are needed",
    paragraphs: [
      `${i.organizerName} is reviewing your request and needs more information before continuing.`,
    ],
    details: [row("Event", i.eventType), row("Requested date", i.date)],
    quote: { label: "What they need", text: i.reason },
    button: booking,
    note: "Reply with these details in your booking chat.",
  });
}

export function bookingRequestAccepted(
  i: CustomerFields<"date" | "eventType">,
) {
  return customer(i, {
    subject: `${i.organizerName} accepted your ${event(i.eventType)} request`,
    previewText: "Your date is not confirmed yet. Here is what happens next.",
    status: { label: "Request accepted", tone: "success" },
    heading: "Your request was accepted",
    paragraphs: [
      `${i.organizerName} accepted your request and will continue planning with you.`,
      strong(
        "Your event date is not confirmed yet.",
        " We will email you when it is.",
      ),
    ],
    details: [row("Event", i.eventType), row("Requested date", i.date)],
    button: booking,
    note: chat,
  });
}

export function bookingRequestDeclined(
  i: CustomerFields<"date" | "eventType" | "reason">,
) {
  return customer(i, {
    subject: `Update on your ${event(i.eventType)} request`,
    previewText: `${i.organizerName} is unable to take this booking.`,
    status: { label: "Request declined", tone: "danger" },
    heading: "Your request was declined",
    paragraphs: [`${i.organizerName} is unable to take your booking request.`],
    details: [row("Event", i.eventType), row("Requested date", i.date)],
    quote: { label: "Reason", text: i.reason },
    button: "View request",
    note: "You can still browse other organizers on SALIKHA.",
  });
}

export function bookingCancelledByOrganizer(
  i: CustomerFields<"date" | "eventType" | "reason">,
) {
  return customer(i, {
    subject: `Your ${event(i.eventType)} booking was cancelled`,
    previewText: `Your booking with ${i.organizerName} was cancelled, including its scheduled days.`,
    status: { label: "Booking cancelled", tone: "danger" },
    heading: "Your booking was cancelled",
    paragraphs: [
      `Your booking with ${i.organizerName} was cancelled. Any scheduled event days were cancelled too.`,
    ],
    details: [row("Event", i.eventType), row("Event date", i.date)],
    quote: { label: "Reason", text: i.reason },
    button: booking,
    note: chat,
  });
}

export function quotationReady(
  i: CustomerFields<
    "date" | "downPayment" | "eventType" | "total" | "validUntil" | "version"
  >,
) {
  return customer(i, {
    subject: `Your ${event(i.eventType)} quotation is ready`,
    previewText: `Review the quotation from ${i.organizerName}.`,
    status: { label: "Quotation ready", tone: "info" },
    heading: "Your quotation is ready to review",
    paragraphs: [
      `${i.organizerName} prepared one quotation for your booking. You can accept it, decline it or ask for changes.`,
    ],
    details: [
      row("Event", i.eventType),
      row("Event days", i.date),
      row("Total", i.total),
      row("Down payment", i.downPayment),
      row("Valid until", i.validUntil),
      row("Quotation", version(i.version)),
    ],
    button: "Review quotation",
    note: "Accepting the quotation does not take payment or reserve your date.",
  });
}

export function quotationUpdated(
  i: CustomerFields<
    "date" | "downPayment" | "eventType" | "total" | "validUntil" | "version"
  >,
) {
  return customer(i, {
    subject: `Your ${event(i.eventType)} quotation was updated`,
    previewText: "A new version replaces the previous quotation.",
    status: { label: "Quotation updated", tone: "info" },
    heading: "You have an updated quotation",
    paragraphs: [
      `${i.organizerName} sent a new version of your quotation. Please review the changes. Any scheduled days keep their agreed prices until you accept the new version and the organizer confirms it.`,
    ],
    details: [
      row("Event", i.eventType),
      row("Event days", i.date),
      row("New total", i.total),
      row("Down payment", i.downPayment),
      row("Valid until", i.validUntil),
      row("Quotation", version(i.version)),
    ],
    button: "Review quotation",
    note: "Accepting the quotation does not take payment or reserve your date.",
  });
}

export function eventDayConfirmed(
  i: CustomerFields<
    | "date"
    | "eventType"
    | "packageName"
    | "shortDate"
    | "time"
    | "timezone"
    | "venue"
  >,
) {
  return customer(i, {
    subject: `Confirmed: your ${event(i.eventType)}${i.shortDate?.trim() ? ` on ${i.shortDate}` : ""}`,
    previewText: `${i.organizerName} confirmed your event day.`,
    status: { label: "Event day confirmed", tone: "success" },
    heading: "Your event day is confirmed",
    paragraphs: [
      `${i.organizerName} confirmed your event day. Here is your schedule.`,
    ],
    details: [
      row("Event", i.eventType),
      row("Date", i.date),
      row("Time", time(i.time, i.timezone)),
      row("Venue", i.venue),
      row("Package", i.packageName),
    ],
    button: booking,
    note: "Need to move or cancel this day? Send a change request from your booking.",
  });
}

export function eventDayMoved(
  i: CustomerFields<
    | "date"
    | "eventType"
    | "newDate"
    | "newShortDate"
    | "time"
    | "timezone"
    | "venue"
  >,
) {
  return customer(i, {
    subject: `New date for your ${event(i.eventType)}${i.newShortDate?.trim() ? `: ${i.newShortDate}` : ""}`,
    previewText: "Your event day was moved. Please check the new schedule.",
    status: { label: "Event day moved", tone: "warning" },
    heading: "Your event has a new date",
    paragraphs: [
      `${i.organizerName} moved your event day. Please check the new schedule.`,
    ],
    details: [
      row("Event", i.eventType),
      row("New date", i.newDate),
      row("Time", time(i.time, i.timezone)),
      row("Venue", i.venue),
      row("Previous date", i.date),
    ],
    button: "View new schedule",
    note: chat,
  });
}

export function eventDayPostponed(
  i: CustomerFields<"date" | "eventType" | "shortDate">,
) {
  return customer(i, {
    subject: `Your ${event(i.eventType)}${i.shortDate?.trim() ? ` on ${i.shortDate}` : ""} was postponed`,
    previewText: "A new date has not been set yet.",
    status: { label: "Event day postponed", tone: "warning" },
    heading: "Your event day was postponed",
    paragraphs: [
      [
        {
          text: `${i.organizerName} postponed your event day. `,
          strong: false,
        },
        { text: "A new date has not been set yet.", strong: true },
        { text: " We will email you when it is.", strong: false },
      ],
    ],
    details: [row("Event", i.eventType), row("Original date", i.date)],
    button: booking,
    note: "To suggest a new date, send a message in your booking chat.",
  });
}

export function eventDayCancelled(
  i: CustomerFields<"date" | "eventType" | "shortDate">,
) {
  return customer(i, {
    subject: `Your ${event(i.eventType)} day${i.shortDate?.trim() ? ` on ${i.shortDate}` : ""} was cancelled`,
    previewText: "This applies to this day only.",
    status: { label: "Event day cancelled", tone: "danger" },
    heading: "An event day was cancelled",
    paragraphs: [
      `${i.organizerName} cancelled the event day below. This applies to this day only.`,
    ],
    details: [row("Event", i.eventType), row("Cancelled date", i.date)],
    button: booking,
    note: chat,
  });
}

export function dayChangeDeclined(
  i: CustomerFields<
    "date" | "eventType" | "newDate" | "shortDate" | "reason"
  > & {
    kind: "move" | "cancel";
  },
) {
  return customer(i, {
    subject:
      i.kind === "move"
        ? "Your date change request was declined"
        : "Your cancellation request was declined",
    previewText: i.shortDate?.trim()
      ? `Your event day stays on ${i.shortDate}.`
      : "Your event day stays the same.",
    status: { label: "Change request declined", tone: "danger" },
    heading: "Your event day stays the same",
    paragraphs: [
      `${i.organizerName} declined your request to ${i.kind} this event day. Your current schedule has not changed.`,
    ],
    details: [
      row("Event", i.eventType),
      row("Current date", i.date),
      ...(i.kind === "move" ? [row("Date you asked for", i.newDate)] : []),
    ],
    quote: { label: "Reason", text: i.reason },
    button: booking,
    note: "To discuss other options, send a message in your booking chat.",
  });
}

type ConsultationType = { type: "call" | "visit" };

const consultType = (i: ConsultationType) =>
  i.type === "call" ? "Video call" : "Site visit";

const location = (i: ConsultationType & { location: string | null }) =>
  row(i.type === "call" ? "Meeting link" : "Location", i.location);

const dateAndTime = (i: CustomerFields<"date" | "time" | "timezone">) =>
  [i.date?.trim(), time(i.time, i.timezone)].filter(Boolean).join(", ") || null;

export function consultationScheduled(
  i: CustomerFields<
    "date" | "eventType" | "location" | "shortDate" | "time" | "timezone"
  > &
    ConsultationType,
) {
  return customer(i, {
    subject: `Consultation with ${i.organizerName}${i.shortDate?.trim() ? `: ${i.shortDate}` : ""}`,
    previewText: "See the time and where to meet.",
    status: { label: "Consultation scheduled", tone: "success" },
    heading: "Your consultation is scheduled",
    paragraphs: [`${i.organizerName} scheduled a consultation with you.`],
    details: [
      row("Type", consultType(i)),
      row("Date", i.date),
      row("Time", time(i.time, i.timezone)),
      location(i),
      row("For", i.eventType),
    ],
    button: booking,
    note: "Can’t make it? Let them know in your booking chat.",
  });
}

export function consultationRescheduled(
  i: CustomerFields<
    "date" | "location" | "previous" | "shortDate" | "time" | "timezone"
  > &
    ConsultationType,
) {
  return customer(i, {
    subject: i.shortDate?.trim()
      ? `New consultation time: ${i.shortDate}`
      : "Your consultation details changed",
    previewText: `${i.organizerName} changed your consultation details.`,
    status: { label: "Consultation rescheduled", tone: "warning" },
    heading: "Your consultation details changed",
    paragraphs: [
      `${i.organizerName} updated your consultation. Please use the new details below.`,
    ],
    details: [
      row("Type", consultType(i)),
      row("New date", i.date),
      row("New time", time(i.time, i.timezone)),
      location(i),
      row("Previously", i.previous),
    ],
    button: booking,
    note: "Can’t make it? Let them know in your booking chat.",
  });
}

export function consultationCancelled(
  i: CustomerFields<"date" | "eventType" | "shortDate" | "time" | "timezone"> &
    ConsultationType,
) {
  return customer(i, {
    subject: `Your${i.shortDate?.trim() ? ` ${i.shortDate}` : ""} consultation was cancelled`,
    previewText: "Your booking itself has not changed.",
    status: { label: "Consultation cancelled", tone: "danger" },
    heading: "Your consultation was cancelled",
    paragraphs: [
      `${i.organizerName} cancelled your consultation. Your booking itself has not changed.`,
    ],
    details: [
      row("Type", consultType(i)),
      row("Was scheduled for", dateAndTime(i)),
      row("For", i.eventType),
    ],
    button: booking,
    note: "To arrange another time, send a message in your booking chat.",
  });
}

export function bookingConfirmed(i: CustomerFields<"date" | "eventType">) {
  return customer(i, {
    subject: `Confirmed: your ${event(i.eventType)} booking`,
    previewText: `${i.organizerName} confirmed your booking.`,
    status: { label: "Booking confirmed", tone: "success" },
    heading: "Your booking is confirmed",
    paragraphs: [
      `${i.organizerName} scheduled the event days in your accepted quotation.`,
    ],
    details: [row("Event", i.eventType), row("Event days", i.date)],
    button: booking,
    note: "Open your booking to see the schedule for each day.",
  });
}

export function eventDayDeclined(
  i: CustomerFields<"date" | "eventType" | "reason" | "shortDate">,
) {
  return customer(i, {
    subject: `Update on your ${event(i.eventType)} request for ${i.shortDate}`,
    previewText: `${i.organizerName} declined this requested day.`,
    status: { label: "Event day declined", tone: "danger" },
    heading: "A requested event day was declined",
    paragraphs: [
      `${i.organizerName} is unable to take your booking on the date below.`,
    ],
    details: [row("Event", i.eventType), row("Declined date", i.date)],
    quote: { label: "Reason", text: i.reason },
    button: booking,
    note: chat,
  });
}
