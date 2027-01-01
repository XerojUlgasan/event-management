import {
  organizer,
  event,
  person,
  row,
  version,
  type OrganizerFields,
} from "./shared.js";

const booking = "View booking";

export function newBookingRequest(
  i: OrganizerFields<
    "budget" | "customerName" | "date" | "eventType" | "guests" | "shortDate"
  >,
) {
  return organizer(i, {
    subject: `New ${event(i.eventType)} request from ${person(i.customerName)}`,
    previewText: i.shortDate?.trim()
      ? `Requested date: ${i.shortDate}.`
      : "A customer sent a booking request.",
    status: { label: "New request", tone: "info" },
    heading: "You have a new booking request",
    paragraphs: [
      `${person(i.customerName)} sent a booking request to ${i.organizerName}.`,
    ],
    details: [
      row("Event", i.eventType),
      row("Requested date", i.date),
      row("Guests", i.guests),
      row("Budget", i.budget),
    ],
    button: "Review request",
  });
}

export function quotationAccepted(
  i: OrganizerFields<
    "customerName" | "date" | "eventType" | "total" | "version"
  >,
) {
  return organizer(i, {
    subject: `${person(i.customerName)} accepted your quotation`,
    previewText: "The booking is ready for your confirmation.",
    status: { label: "Quotation accepted", tone: "success" },
    heading: "Your quotation was accepted",
    paragraphs: [
      `${person(i.customerName)} accepted your quotation.`,
      "Review the accepted quotation and select Confirm booking to schedule its requested days and apply the agreed prices.",
    ],
    details: [
      row("Event", i.eventType),
      row("Event days", i.date),
      row("Total", i.total),
      row("Quotation", version(i.version)),
    ],
    button: "Review and confirm",
  });
}

export function quotationChangesRequested(
  i: OrganizerFields<
    "customerName" | "eventType" | "reason" | "total" | "version"
  >,
) {
  return organizer(i, {
    subject: `${person(i.customerName)} asked for changes to your quotation`,
    previewText: "Read their message and send an updated version.",
    status: { label: "Changes requested", tone: "warning" },
    heading: "Your customer asked for changes",
    paragraphs: [
      `${person(i.customerName)} reviewed your quotation and would like changes before accepting.`,
    ],
    details: [
      row("Event", i.eventType),
      row("Total", i.total),
      row("Quotation", version(i.version)),
    ],
    quote: { label: "Their message", text: i.reason },
    button: "Update quotation",
  });
}

export function quotationDeclined(
  i: OrganizerFields<
    "customerName" | "eventType" | "reason" | "total" | "version"
  >,
) {
  return organizer(i, {
    subject: `${person(i.customerName)} declined your quotation`,
    previewText: "Open the booking to follow up.",
    status: { label: "Quotation declined", tone: "danger" },
    heading: "Your quotation was declined",
    paragraphs: [`${person(i.customerName)} declined your quotation.`],
    details: [
      row("Event", i.eventType),
      row("Total", i.total),
      row("Quotation", version(i.version)),
    ],
    quote: { label: "Their message", text: i.reason },
    button: booking,
    note: "You can follow up in the booking chat.",
  });
}

export function quotationAcceptanceWithdrawn(
  i: OrganizerFields<"customerName" | "eventType" | "total" | "version">,
) {
  return organizer(i, {
    subject: `${person(i.customerName)} withdrew their quotation acceptance`,
    previewText:
      "The current quotation needs a new agreement before confirmation.",
    status: { label: "Acceptance withdrawn", tone: "warning" },
    heading: "A customer withdrew their acceptance",
    paragraphs: [
      `${person(i.customerName)} previously accepted this quotation and has now withdrawn that acceptance.`,
      "Check with them before you continue with this booking.",
    ],
    details: [
      row("Event", i.eventType),
      row("Total", i.total),
      row("Quotation", version(i.version)),
    ],
    button: booking,
  });
}

export function dayChangeRequested(
  i: OrganizerFields<"customerName" | "date" | "eventType" | "newDate"> & {
    kind: "move" | "cancel" | "venue_change" | "service_change" | "edit_day";
  },
) {
  const label = {
    move: "move",
    cancel: "cancel",
    venue_change: "change the venue for",
    service_change: "change the services for",
    edit_day: "change",
  }[i.kind];

  return organizer(i, {
    subject: `${person(i.customerName)} asked to ${label} their event day`,
    previewText: "Your decision is needed.",
    status: { label: "Decision needed", tone: "warning" },
    heading: "A customer asked to change their event day",
    paragraphs: [
      `${person(i.customerName)} asked to ${label} the event day below. The current plan stays in place until you decide.`,
    ],
    details: [
      row("Event", i.eventType),
      row(
        "Request",
        {
          move: "Move to another date",
          cancel: "Cancel this day",
          venue_change: "Change venue",
          service_change: "Change services",
          edit_day: "Change event day",
        }[i.kind],
      ),
      row("Current date", i.date),
      ...(i.kind === "move" || i.kind === "edit_day"
        ? [row("Requested date", i.newDate)]
        : []),
    ],
    button: "Review change request",
  });
}

export function bookingCancelledByCustomer(
  i: OrganizerFields<"customerName" | "date" | "eventType" | "reason">,
) {
  return organizer(i, {
    subject: `${person(i.customerName)} cancelled their ${event(i.eventType)} booking`,
    previewText: "Any scheduled days were cancelled too.",
    status: { label: "Booking cancelled", tone: "danger" },
    heading: "A customer cancelled their booking",
    paragraphs: [
      `${person(i.customerName)} cancelled their booking with ${i.organizerName}. Any scheduled event days were cancelled too.`,
    ],
    details: [row("Event", i.eventType), row("Event date", i.date)],
    quote: { label: "Reason", text: i.reason },
    button: booking,
  });
}

export function subscriptionReminder(
  i: OrganizerFields & {
    kind: "week" | "day" | "expired" | "grace_ending";
    expiresOn: string;
    graceEndsOn: string;
  },
) {
  const ending = [
    `Your ${i.organizerName} subscription ends on ${i.expiresOn}. From then your storefront is hidden, new inquiries stop and you can only send messages.`,
    `On ${i.graceEndsOn} your workspace becomes read only. Renew to keep everything.`,
  ];
  const copy = {
    week: {
      subject: `Your subscription ends on ${i.expiresOn}`,
      heading: "Your subscription ends soon",
      paragraphs: ending,
    },
    day: {
      subject: "Your subscription ends within 24 hours",
      heading: "Your subscription ends within 24 hours",
      paragraphs: ending,
    },
    expired: {
      subject: "Your subscription ended",
      heading: "Your subscription ended",
      paragraphs: [
        `Your ${i.organizerName} subscription ended on ${i.expiresOn}. Your storefront is hidden and you can only send messages.`,
        `On ${i.graceEndsOn} your workspace becomes read only. Renew to restore everything.`,
      ],
    },
    grace_ending: {
      subject: `Your workspace becomes read only on ${i.graceEndsOn}`,
      heading: "Your workspace becomes read only soon",
      paragraphs: [
        `On ${i.graceEndsOn} you can no longer send messages for ${i.organizerName}. You can still read your workspace.`,
        "Renew to restore everything.",
      ],
    },
  }[i.kind];

  const body = {
    ...copy,
    previewText: "Renew from Billing.",
    status: { label: "Subscription", tone: "warning" as const },
    details: [
      row("Subscription end date", i.expiresOn),
      row("Read only from", i.graceEndsOn),
    ],
    button: "Open Billing",
  };

  return organizer(i, body, "Manage your plan in Billing.");
}
