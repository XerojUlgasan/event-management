import { test } from "node:test";
import assert from "node:assert/strict";
import { themeColors } from "@event-management/theme/tokens";
import * as mail from "../src/index.js";

const common = {
  organizerName: "Lumina Events",
  recipientName: "Maria",
  customerName: "Maria Santos",
  url: "https://example.com/booking",
  eventType: "Wedding",
  date: "Saturday, February 13, 2027",
  shortDate: "February 13, 2027",
  newDate: "Saturday, February 20, 2027",
  newShortDate: "February 20, 2027",
  time: "2:00 PM to 10:00 PM",
  timezone: "(Asia/Manila)",
  venue: "Garden Pavilion",
  packageName: "Classic Celebration",
  total: "₱185,000.00",
  downPayment: "₱50,000.00",
  validUntil: "January 5, 2027",
  version: "1",
  reason: "Please share details.",
  guests: "120",
  budget: "₱150,000 to ₱200,000",
  location: "Quezon City studio",
  previous: "Friday, January 8, 10:00 AM",
  kind: "move" as const,
  type: "visit" as const,
};

const cases = [
  [
    mail.bookingNeedsDetails,
    "Lumina Events needs more details for your Wedding",
    "A few more details are needed",
    "Details needed",
    "View booking",
  ],
  [
    mail.bookingRequestAccepted,
    "Lumina Events accepted your Wedding request",
    "Your request was accepted",
    "Request accepted",
    "View booking",
  ],
  [
    mail.bookingRequestDeclined,
    "Update on your Wedding request",
    "Your request was declined",
    "Request declined",
    "View request",
  ],
  [
    mail.bookingCancelledByOrganizer,
    "Your Wedding booking was cancelled",
    "Your booking was cancelled",
    "Booking cancelled",
    "View booking",
  ],
  [
    mail.quotationReady,
    "Your Wedding quotation is ready",
    "Your quotation is ready to review",
    "Quotation ready",
    "Review quotation",
  ],
  [
    mail.quotationUpdated,
    "Your Wedding quotation was updated",
    "You have an updated quotation",
    "Quotation updated",
    "Review quotation",
  ],
  [
    mail.bookingConfirmed,
    "Confirmed: your Wedding booking",
    "Your booking is confirmed",
    "Booking confirmed",
    "View booking",
  ],
  [
    mail.eventDayMoved,
    "New date for your Wedding: February 20, 2027",
    "Your event has a new date",
    "Event day moved",
    "View new schedule",
  ],
  [
    mail.eventDayPostponed,
    "Your Wedding on February 13, 2027 was postponed",
    "Your event day was postponed",
    "Event day postponed",
    "View booking",
  ],
  [
    mail.eventDayCancelled,
    "Your Wedding day on February 13, 2027 was cancelled",
    "An event day was cancelled",
    "Event day cancelled",
    "View booking",
  ],
  [
    mail.dayChangeDeclined,
    "Your date change request was declined",
    "Your event day stays the same",
    "Change request declined",
    "View booking",
  ],
  [
    mail.consultationScheduled,
    "Consultation with Lumina Events: February 13, 2027",
    "Your consultation is scheduled",
    "Consultation scheduled",
    "View booking",
  ],
  [
    mail.consultationRescheduled,
    "New consultation time: February 13, 2027",
    "Your consultation details changed",
    "Consultation rescheduled",
    "View booking",
  ],
  [
    mail.consultationCancelled,
    "Your February 13, 2027 consultation was cancelled",
    "Your consultation was cancelled",
    "Consultation cancelled",
    "View booking",
  ],
  [
    mail.newBookingRequest,
    "New Wedding request from Maria Santos",
    "You have a new booking request",
    "New request",
    "Review request",
  ],
  [
    mail.quotationAccepted,
    "Maria Santos accepted your quotation",
    "Your quotation was accepted",
    "Quotation accepted",
    "Review and confirm",
  ],
  [
    mail.quotationChangesRequested,
    "Maria Santos asked for changes to your quotation",
    "Your customer asked for changes",
    "Changes requested",
    "Update quotation",
  ],
  [
    mail.quotationDeclined,
    "Maria Santos declined your quotation",
    "Your quotation was declined",
    "Quotation declined",
    "View booking",
  ],
  [
    mail.quotationAcceptanceWithdrawn,
    "Maria Santos withdrew their quotation acceptance",
    "A customer withdrew their acceptance",
    "Acceptance withdrawn",
    "View booking",
  ],
  [
    mail.dayChangeRequested,
    "Maria Santos asked to move their event day",
    "A customer asked to change their event day",
    "Decision needed",
    "Review change request",
  ],
  [
    mail.bookingCancelledByCustomer,
    "Maria Santos cancelled their Wedding booking",
    "A customer cancelled their booking",
    "Booking cancelled",
    "View booking",
  ],
] as const;

test("all 21 messages render facts and subjects", () => {
  assert.equal(cases.length, 21);

  for (const [fn, subject, heading, status, button] of cases) {
    const result = fn(common);
    assert.equal(result.subject, subject);

    for (const value of [
      heading,
      status,
      button,
      common.url,
      "Lumina Events",
      "SALIKHA",
    ])
      for (const output of [result.html, result.text])
        assert.ok(output.includes(value), `${subject}: ${value}`);
  }
});

test("booking cancellation does not say who cancelled", () => {
  const { html, text } = mail.bookingCancelledByOrganizer(common);

  assert.ok(text.includes("Your booking with Lumina Events was cancelled."));

  for (const output of [html, text])
    assert.doesNotMatch(output, /Lumina Events cancelled/);
});

test("nullable facts are omitted without broken output", () => {
  const input = {
    ...common,
    eventType: null,
    date: null,
    shortDate: null,
    newDate: null,
    newShortDate: null,
    recipientName: null,
    customerName: null,
    time: null,
    venue: null,
    packageName: null,
    total: null,
    downPayment: null,
    validUntil: null,
    version: null,
    reason: null,
    guests: null,
    budget: null,
    location: null,
    previous: null,
  };

  const blank = {
    ...common,
    ...Object.fromEntries(
      Object.entries(input).map(([key, value]) => [key, value ?? " "]),
    ),
  };

  for (const [fn, facts] of cases.flatMap(
    ([fn]) =>
      [
        [fn, input],
        [fn, blank],
      ] as const,
  )) {
    const result = fn(facts);
    const preview = /mso-hide:all">(.*?)<\/div>/.exec(result.html)?.[1];

    assert.ok(preview);
    assert.doesNotMatch(
      `${result.subject}\n${preview}\n${result.text}`,
      /\b(?:null|undefined)\b| {2,}|: *[.,]| on(?: was|\.|$)|\(Asia|: *$/m,
    );
  }
});

test("rejects unsafe URLs and escapes data", () => {
  for (const url of ["javascript:alert(1)", "/relative", ""])
    assert.throws(
      () => mail.bookingNeedsDetails({ ...common, url }),
      /absolute http\(s\)/,
    );

  const result = mail.bookingNeedsDetails({
    ...common,
    organizerName: '<script>"&\n\u2028Injected',
    recipientName: '<script>"&',
    reason: '<script>"&\nsecond line',
    url: 'https:example.com/?a=1&b="two"',
  });
  assert.ok(!result.html.includes("<script>"));
  assert.ok(result.html.includes("&lt;script&gt;&quot;&amp;<br>second line"));
  assert.ok(
    result.html.includes('href="https://example.com/?a=1&amp;b=%22two%22"'),
  );
  assert.ok(result.text.includes("https://example.com/?a=1&b=%22two%22"));
  assert.doesNotMatch(result.subject, /[\n\u2028]/);
});

test("change and consultation variants", () => {
  const declined = mail.dayChangeDeclined({
    ...common,
    kind: "cancel",
    reason: "<script>&",
  });
  assert.equal(declined.subject, "Your cancellation request was declined");
  assert.ok(declined.html.includes("&lt;script&gt;&amp;"));
  assert.ok(!declined.html.includes("<script>"));
  assert.ok(!declined.text.includes("Date you asked for"));
  const requested = mail.dayChangeRequested({ ...common, kind: "cancel" });
  assert.ok(requested.text.includes("Cancel this day"));
  assert.ok(!requested.text.includes("Requested date"));

  for (const kind of ["venue_change", "service_change"] as const) {
    const label = kind === "venue_change" ? "venue" : "service";
    assert.match(
      mail.dayChangeApproved({ ...common, kind }).subject,
      new RegExp(`${label} change request was approved`),
    );
    assert.match(
      mail.dayChangeDeclined({ ...common, kind }).subject,
      new RegExp(`${label} change request was declined`),
    );
    assert.ok(
      mail
        .dayChangeRequested({ ...common, kind })
        .text.includes(
          kind === "venue_change" ? "Change venue" : "Change services",
        ),
    );
  }

  const call = mail.consultationScheduled({ ...common, type: "call" });
  assert.ok(call.text.includes("Video call"));
  assert.ok(call.text.includes("Meeting link"));
  assert.ok(mail.consultationScheduled(common).text.includes("Site visit"));
});

test("emails use only theme colours", () => {
  const used = new Set(
    cases.flatMap(([fn]) => fn(common).html.match(/#[0-9a-f]{6}\b/g) ?? []),
  );

  assert.deepEqual([...used].sort(), Object.values(themeColors).sort());
});

test("message details and audience footers appear in both formats", () => {
  const date = common.date;
  const event = common.eventType;
  const quotation = `Version ${common.version}`;
  const sets = [
    [event, date, common.reason],
    [event, date],
    [event, date, common.reason],
    [event, date, common.reason],
    [
      event,
      date,
      common.total,
      common.downPayment,
      common.validUntil,
      quotation,
    ],
    [
      event,
      date,
      common.total,
      common.downPayment,
      common.validUntil,
      quotation,
    ],
    [event, date],
    [event, common.newDate, common.time, common.timezone, common.venue, date],
    [event, date],
    [event, date],
    [event, date, common.newDate],
    ["Site visit", date, common.time, common.timezone, common.location, event],
    [
      "Site visit",
      date,
      common.time,
      common.timezone,
      common.location,
      common.previous,
    ],
    ["Site visit", date, common.timezone, event],
    [event, date, common.guests, common.budget],
    [event, date, common.total, quotation],
    [event, common.total, quotation, common.reason],
    [event, common.total, quotation, common.reason],
    [event, common.total, quotation],
    [event, "Move to another date", date, common.newDate],
    [event, date, common.reason],
    [],
  ];
  cases.forEach(([fn], index) => {
    const result = fn(common);
    const footer =
      index < 14
        ? "You received this because you have a booking with Lumina Events on SALIKHA."
        : "You received this because you manage Lumina Events on SALIKHA.";

    for (const value of [...sets[index]!, footer]) {
      assert.ok(result.text.includes(value), `text ${index}: ${value}`);
      assert.ok(result.html.includes(value), `html ${index}: ${value}`);
    }
  });
});

test("subscription reminders say what changes, when and where to renew", () => {
  const expected = {
    week: "Your subscription ends on February 13, 2027",
    day: "Your subscription ends within 24 hours",
    expired: "Your subscription ended",
    grace_ending: "Your workspace becomes read only on February 20, 2027",
  } as const;

  for (const kind of ["week", "day", "expired", "grace_ending"] as const) {
    const result = mail.subscriptionReminder({
      organizerName: "Lumina Events",
      url: "https://example.com/billing",
      kind,
      expiresOn: "February 13, 2027",
      graceEndsOn: "February 20, 2027",
    });
    assert.equal(result.subject, expected[kind]);

    for (const value of [
      "February 20, 2027",
      "Open Billing",
      "https://example.com/billing",
    ])
      for (const output of [result.html, result.text])
        assert.ok(output.includes(value), `${kind}: ${value}`);

    assert.ok(result.text.includes("Manage your plan in Billing."));
    assert.ok(!result.text.includes("customer chat"));
  }
});
