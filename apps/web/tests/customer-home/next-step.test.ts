import assert from "node:assert/strict";
import test from "node:test";
import { loadCustomerHomeStep } from "../../src/lib/services/customer-home/next-step.ts";

const uuid = (value: string) =>
  `10000000-0000-4000-8000-${String([...value].reduce((sum, char) => sum + char.charCodeAt(0), 0)).padStart(12, "0")}`;

const booking = (label: string, status: string) => ({
  id: uuid(label),
  status,
  eventType: "Birthday",
  timeZone: "Asia/Manila",
  organizerName: "Test organizer",
  eventDays: [
    { id: uuid("other-day"), date: "2090-04-12", status: "requested" },
    { id: uuid("quoted-day"), date: "2090-04-15", status: "requested" },
  ],
});

const notification = (
  label: string,
  quotationId: string,
  version: number,
  readAt: string | null = null,
  bookingRequestId = "booking-1",
) => ({
  id: uuid(label),
  type: "quotation_sent",
  payload: {
    conversationId: uuid("conversation-1"),
    quotationId: uuid(quotationId),
    version,
    bookingRequestId: uuid(bookingRequestId),
  },
  createdAt: "2090-01-01T00:00:00.000Z",
  readAt,
});

const quotation = (
  label: string,
  status: "sent" | "superseded",
  version: number,
  bookingRequestId = "booking-1",
  hasDays = true,
) => ({
  id: uuid(label),
  bookingRequestId: uuid(bookingRequestId),
  canRespond: true,
  totalAmountMinor: 14800000,
  days: hasDays
    ? [{ eventDayId: uuid("quoted-day"), eventDate: "2090-04-15" }]
    : [],
  version,
  status,
  sentAt: "2090-01-01T00:00:00.000Z",
});

function installApi(
  t: test.TestContext,
  routes: Record<string, unknown | ((url: URL) => unknown)>,
) {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    paths.push(`${url.pathname}${url.search}`);
    const result =
      routes[url.pathname + url.search] ??
      routes[url.pathname] ??
      (url.pathname === "/v1/messages/conversations"
        ? { conversations: [], nextCursor: null }
        : undefined);

    if (result === undefined)
      return new Response(
        JSON.stringify({ error: `Unexpected ${url.pathname}${url.search}` }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        },
      );

    const body = typeof result === "function" ? result(url) : result;

    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  return paths;
}

const emptyPage = { bookingRequests: [], nextCursor: null };

const emptyNotifications = {
  notifications: [],
  unreadCount: 0,
  nextCursor: null,
};

test("empty account gets the start action", async (t) => {
  const paths = installApi(t, {
    "/v1/booking-requests/mine": emptyPage,
  });

  const step = await loadCustomerHomeStep();
  assert.equal(step.mode, "new");
  assert.deepEqual(step.action, {
    kind: "navigate",
    label: "Explore catalogs",
    path: "/app/catalogs",
  });
  assert.deepEqual(step.secondary, { kind: "start", label: "Start planning" });
  assert.deepEqual(paths, ["/v1/booking-requests/mine"]);
});

test("latest open needs-details request takes priority and links its own conversation", async (t) => {
  const paths = installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [
        booking("closed", "cancelled"),
        booking("needs", "needs_details"),
      ],
      nextCursor: null,
    },
    "/v1/notifications": {
      notifications: [
        notification("unread-quote", "quote-for-other-request", 1),
      ],
      unreadCount: 1,
      nextCursor: null,
    },
    [`/v1/messages/conversations?bookingRequestId=${uuid("needs")}`]: {
      conversations: [
        { id: uuid("unrelated"), bookingRequestId: uuid("other-booking") },
        { id: uuid("needs-thread"), bookingRequestId: uuid("needs") },
      ],
      nextCursor: null,
    },
  });

  const result = await loadCustomerHomeStep();
  assert.equal(result.mode, "details");
  assert.equal(result.day?.date, "2090-04-12");
  assert.equal(result.booking?.id, uuid("needs"));
  assert.deepEqual(result.action, {
    kind: "navigate",
    label: "Reply to organizer",
    path: `/app/messages?conversation=${uuid("needs-thread")}`,
  });
  assert.deepEqual(result.secondary, {
    kind: "navigate",
    label: "View request",
    path: `/app/events?bookingRequest=${uuid("needs")}`,
  });
  assert.deepEqual(paths, [
    "/v1/booking-requests/mine",
    `/v1/messages/conversations?bookingRequestId=${uuid("needs")}`,
  ]);
});

test("unread quotation links to the matching sent version and exact quote", async (t) => {
  const paths = installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [booking("booking-1", "under_review")],
      nextCursor: null,
    },
    "/v1/notifications": {
      notifications: [notification("notice-1", "quote-1", 3)],
      unreadCount: 1,
      nextCursor: null,
    },
    [`/v1/quotations/${uuid("quote-1")}`]: {
      quotation: quotation("quote-1", "sent", 3),
    },
  });

  const result = await loadCustomerHomeStep();
  assert.deepEqual(result.action, {
    kind: "quotation",
    label: "Review quotation",
    path: `/app/messages?conversation=${uuid("conversation-1")}&quotation=${uuid("quote-1")}`,
    notificationId: uuid("notice-1"),
  });
  assert.equal(result.day?.date, "2090-04-15");
  assert.ok(paths.includes(`/v1/quotations/${uuid("quote-1")}`));
});

test("seen, wrong-version, superseded and closed-request quotation alerts fall back", async (t) => {
  const paths = installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [booking("booking-1", "under_review")],
      nextCursor: null,
    },
    "/v1/notifications": {
      notifications: [
        notification("seen", "quote-seen", 1, "2090-01-02T00:00:00.000Z"),
        notification("wrong-version", "quote-wrong", 4),
        notification("replaced", "quote-old", 2),
        notification(
          "closed-booking",
          "quote-closed",
          1,
          null,
          "booking-closed",
        ),
        notification("no-days", "quote-no-days", 1),
      ],
      unreadCount: 4,
      nextCursor: null,
    },
    [`/v1/quotations/${uuid("quote-wrong")}`]: {
      quotation: quotation("quote-wrong", "sent", 3),
    },
    [`/v1/quotations/${uuid("quote-old")}`]: {
      quotation: quotation("quote-old", "superseded", 2),
    },
    [`/v1/quotations/${uuid("quote-closed")}`]: {
      quotation: quotation("quote-closed", "sent", 1, "booking-closed"),
    },
    [`/v1/quotations/${uuid("quote-no-days")}`]: {
      quotation: quotation("quote-no-days", "sent", 1, "booking-1", false),
    },
    [`/v1/booking-requests/${uuid("booking-closed")}`]: {
      bookingRequest: booking("booking-closed", "cancelled"),
    },
  });

  const result = await loadCustomerHomeStep();
  assert.equal(result.mode, "pending");
  assert.deepEqual(result.action, {
    kind: "navigate",
    label: "View request",
    path: `/app/events?bookingRequest=${uuid("booking-1")}`,
  });
  assert.ok(!paths.includes(`/v1/quotations/${uuid("quote-seen")}`));
  assert.ok(paths.includes(`/v1/quotations/${uuid("quote-wrong")}`));
  assert.ok(paths.includes(`/v1/quotations/${uuid("quote-old")}`));
  assert.ok(paths.includes(`/v1/quotations/${uuid("quote-closed")}`));
  assert.ok(paths.includes(`/v1/quotations/${uuid("quote-no-days")}`));
});

test("closed history has no current request", async (t) => {
  installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [booking("closed", "declined")],
      nextCursor: null,
    },
  });

  const result = await loadCustomerHomeStep();
  assert.equal(result.mode, "history");
  assert.deepEqual(result.action, {
    kind: "navigate",
    label: "View past requests",
    path: "/app/events",
  });
});

test("failed reads reject instead of silently choosing another step", async (t) => {
  installApi(t, {
    "/v1/booking-requests/mine": () => {
      throw new Error("network unavailable");
    },
  });

  await assert.rejects(loadCustomerHomeStep(), /network unavailable/);
});

test("accepted request shows the processing status fallback", async (t) => {
  installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [booking("booking-accepted", "accepted")],
      nextCursor: null,
    },
    "/v1/notifications": emptyNotifications,
  });

  const result = await loadCustomerHomeStep();
  assert.equal(result.title, "Dates not yet confirmed");
  assert.match(result.description, /is processing your request/);
  assert.deepEqual(result.action, {
    kind: "navigate",
    label: "View request",
    path: `/app/events?bookingRequest=${uuid("booking-accepted")}`,
  });
});

test("only scheduled days count as confirmed, skipping old and closed requests", async (t) => {
  const past = {
    ...booking("past", "accepted"),
    eventDays: [{ date: "2001-05-01", status: "scheduled" }],
  };
  const closed = {
    ...booking("closed", "accepted"),
    salesMilestone: "inquiry_closed",
  };
  const future = {
    ...booking("next", "accepted"),
    eventDays: [
      {
        date: "2090-04-15",
        status: "scheduled",
        guestCount: 26,
        venueName: "Garden",
      },
    ],
  };
  installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [past, closed],
      nextCursor: "next",
    },
    "/v1/booking-requests/mine?cursor=next": {
      bookingRequests: [future],
      nextCursor: null,
    },
  });
  const step = await loadCustomerHomeStep(emptyNotifications);
  assert.equal(step.mode, "confirmed");
  assert.equal(step.day?.guestCount, 26);
  assert.equal(step.day?.venueName, "Garden");
  assert.equal(step.action.label, "View event");
  assert.equal(step.secondary, undefined);
});

test("postponed days don't produce a false confirmation", async (t) => {
  const mixed = booking("mixed", "accepted");
  mixed.eventDays[0].status = "postponed";
  mixed.eventDays[1].status = "scheduled";
  installApi(t, {
    "/v1/booking-requests/mine": { bookingRequests: [mixed], nextCursor: null },
  });
  const step = await loadCustomerHomeStep(emptyNotifications);
  assert.equal(step.mode, "changed");
  assert.equal(step.day?.date, "2090-04-15");
});

test("seen offer remains reviewable until it expires or the customer responds", async (t) => {
  const item = {
    ...booking("booking-1", "accepted"),
    salesMilestone: "quote_sent",
  };
  const offer = {
    ...quotation("live", "sent", 2),
    expiresAt: "2090-04-05T10:00:00.000Z",
  };
  installApi(t, {
    "/v1/booking-requests/mine": { bookingRequests: [item], nextCursor: null },
    "/v1/messages/conversations": {
      conversations: [{ bookingRequestId: item.id, id: uuid("chat") }],
    },
    [`/v1/booking-requests/${item.id}/quotations`]: { currentOffer: offer },
  });
  const step = await loadCustomerHomeStep(emptyNotifications);
  assert.equal(step.mode, "quote");
  assert.match(step.description, /₱148,000/);
  assert.match(step.note ?? "", /Manila time/);
  assert.equal(step.action.kind, "quotation");

  if (step.action.kind === "quotation")
    assert.equal(
      step.action.path,
      `/app/messages?conversation=${uuid("chat")}&quotation=${offer.id}`,
    );

  offer.canRespond = false;
  assert.equal(
    (await loadCustomerHomeStep(emptyNotifications)).mode,
    "pending",
  );
  offer.canRespond = true;
  offer.expiresAt = "2001-04-05T10:00:00Z";
  assert.equal(
    (await loadCustomerHomeStep(emptyNotifications)).mode,
    "pending",
  );
});

test("a quote for a different event uses that event and organizer", async (t) => {
  const other = {
    ...booking("other", "accepted"),
    organizerName: "Garden team",
    eventType: "Wedding",
  };
  installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [booking("recent", "accepted")],
      nextCursor: null,
    },
    [`/v1/booking-requests/${other.id}`]: { bookingRequest: other },
    "/v1/notifications": {
      notifications: [notification("older", "quote", 3, null, "other")],
      unreadCount: 1,
      nextCursor: null,
    },
    [`/v1/quotations/${uuid("quote")}`]: {
      quotation: quotation("quote", "sent", 3, "other"),
    },
  });
  const step = await loadCustomerHomeStep();
  assert.equal(step.booking?.eventType, "Wedding");
  assert.match(step.description, /Garden team/);
  assert.equal(step.day?.id, uuid("quoted-day"));
});

test("an unavailable feed and no matching chat still leave a route to the request", async (t) => {
  const item = booking("missing-chat", "needs_details");
  installApi(t, {
    "/v1/booking-requests/mine": { bookingRequests: [item], nextCursor: null },
    "/v1/messages/conversations": () => {
      throw new Error("Unavailable");
    },
  });
  const step = await loadCustomerHomeStep(null);
  assert.equal(step.mode, "details");
  assert.equal(step.title, "More details needed");
  assert.deepEqual(step.action, {
    kind: "navigate",
    label: "View request",
    path: `/app/events?bookingRequest=${item.id}`,
  });
  assert.equal(step.secondary, undefined);
});

test("dates that have all passed go to history even when marked scheduled", async (t) => {
  installApi(t, {
    "/v1/booking-requests/mine": {
      bookingRequests: [
        {
          ...booking("old", "accepted"),
          eventDays: [{ date: "2015-01-02", status: "scheduled" }],
        },
      ],
      nextCursor: null,
    },
  });
  const step = await loadCustomerHomeStep();
  assert.equal(step.mode, "history");
  assert.equal(step.booking, undefined);
});

test("confirmation countdown uses the event calendar day across midnight", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2027-01-01T16:05:00Z"),
  });
  const item = {
    ...booking("today", "accepted"),
    eventDays: [{ date: "2027-01-02", status: "scheduled" }],
  };
  installApi(t, {
    "/v1/booking-requests/mine": { bookingRequests: [item], nextCursor: null },
  });
  const step = await loadCustomerHomeStep(emptyNotifications);
  assert.equal(step.description, "Your event is today.");
});
