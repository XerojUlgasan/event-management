import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const organizerId = "8376376e-a29c-47dd-bec6-675f0382e890";

const workspaceHref = `/app/organizers/${organizerId}`;

const inboxPath = `${workspaceHref}/messages`;

let agreedDetails = {};

let requestedDates = [];

let catalogPreview;

let workflowOutcome;

let requestFields = {};

const inquiryId = "synthetic-inquiry";

const bookingPath = `${inboxPath}?inquiry=${inquiryId}`;

const venue = {
  id: "a5fe60c7-a263-4baa-a9b8-605c9a139abf",
  kind: "venue",
  name: "Garden Hall",
  organizerName: "Synthetic Organizer",
  photoUrl: null,
  summary: "Outdoor reception venue",
};

const booking = {
  id: inquiryId,
  status: "under_review",
  eventType: "Wedding",
  inquiryDetails: {
    contact: { name: "Synthetic Customer", phoneNumber: "5551234567" },
    guestCount: 22,
    dateFlexible: false,
    datePreference: null,
    package: { id: "original", name: "Original package" },
    venue: null,
    venueMode: "outside",
    venuePreference: "Old hall",
    budget: "Flexible",
    notes: "Step-free access",
  },
  timeZone: "Asia/Manila",
  packageMaxGuests: 25,
  requestedServices: [
    {
      id: "custom-service",
      serviceId: null,
      name: "Interpreter",
      hours: 2,
      notes: "Include rehearsal",
      included: false,
    },
    {
      id: "organizer-service",
      origin: "admin",
      name: "Organizer extra",
      offer: { totalHours: 3 },
    },
  ],
};

const conversationId = "linked";

const message = (id, body, createdAt, senderRole = "customer") => ({
  id,
  body,
  senderRole,
  senderId: senderRole === "customer" ? "customer-id" : "staff-id",
  createdAt,
  images: [],
});

const older = message("first", "First message", "2026-12-01T01:00:00Z");

const latest = message("latest", "Latest message", "2026-12-01T02:00:00Z");

const linked = {
  id: conversationId,
  customerId: "customer-id",
  customerName: "Synthetic Customer",
  eventType: "Wedding",
  bookingRequestId: "synthetic-inquiry",
  unreadCount: 2,
  lastMessage: latest,
  updatedAt: latest.createdAt,
};

const general = {
  ...linked,
  id: "general",
  customerName: "General Customer",
  eventType: null,
  bookingRequestId: null,
  unreadCount: 3,
};

const reply = message(
  "reply",
  "Synthetic reply",
  "2026-12-01T03:00:00Z",
  "admin",
);

const originalFetch = globalThis.fetch;
let browser,
  server,
  cache,
  act,
  createElement,
  createRoot,
  Operations,
  OrganizerInbox,
  NotificationProvider,
  root,
  container;
let requests,
  hasConversation,
  unread,
  hasReply,
  failReply,
  empty,
  failInbox,
  waitingMessageId,
  customerMessage,
  replyCatalog;

before(async () => {
  browser = new Window({ url: `http://localhost${inboxPath}` });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "IntersectionObserver",
    "HTMLButtonElement",
    "HTMLDialogElement",
    "KeyboardEvent",
    "getComputedStyle",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "salikha-messages-"));
  server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, ws: false },
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  ({ OrganizerOperations: Operations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerOperations.tsx",
  ));
  ({ OrganizerInbox } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerInbox.tsx",
  ));
  ({ NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  ));
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);

    if (url.pathname.endsWith("/me")) {
      const profile = {
        organizerMemberships: [
          {
            id: organizerId,
            name: "Synthetic Organizer",
            role: "owner",
            status: "active",
            expiresAt: "2099-01-01T00:00:00Z",
            graceEndsAt: "2099-01-08T00:00:00Z",
          },
        ],
        organizerInquiryMemberships: [],
      };

      return Response.json({ ...profile, profile });
    }

    if (url.pathname.startsWith("/v1/organizer-operations/"))
      assert.equal(options.headers["X-Organizer-Id"], organizerId);

    const path = url.pathname
      .replace("/v1/organizer-operations", "")
      .replace(`/v1/organizer-workspaces/${organizerId}`, "");
    const cursor = url.searchParams.get("cursor");
    const body = options.body && JSON.parse(options.body);
    requests.push({
      path,
      pathname: url.pathname,
      cursor,
      body,
      query: Object.fromEntries(url.searchParams),
    });
    const attention = {
      isNew: !hasReply,
      needsReply: !hasReply,
      waitingMessageId,
      lastCustomerMessageId: customerMessage.id,
      followUpDue: true,
      nextAction: "Call the venue",
      closed: requestFields.status === "cancelled",
      confirmed: requestFields.salesMilestone === "booking_confirmed",
      latestMessage: customerMessage.body,
    };
    const current = {
      ...linked,
      unreadCount: unread,
      lastMessage: hasReply ? reply : latest,
    };

    if (path === "/conversation-inbox") {
      if (failInbox)
        return Response.json({ error: "Inbox offline" }, { status: 503 });

      const row = cursor ? general : current;

      return Response.json({
        items: empty
          ? []
          : [
              {
                conversationId: row.id,
                inquiryId: row.bookingRequestId,
                customerName: row.customerName,
                eventType: row.eventType,
                updatedAt: row.updatedAt,
                unreadCount: row.unreadCount,
                lastMessageId: row.lastMessage.id,
                preview: row.lastMessage.body,
                attention: cursor ? null : attention,
              },
            ],
        counts: {
          all_open: 2,
          new: Number(!hasReply),
          needs_reply: Number(!hasReply),
          waiting: Number(!!waitingMessageId),
          follow_up_due: 1,
          history: 0,
        },
        nextCursor: cursor || empty ? null : "next-inbox",
      });
    }

    if (path === `/inquiries/${inquiryId}`)
      return Response.json({
        bookingRequest: {
          ...booking,
          requestedDays: requestedDates.length
            ? requestedDates.map((date) => ({
                id: date,
                date,
                startsAt: null,
                endsAt: null,
              }))
            : null,
          eventDays: requestedDates.map((date) => eventDay(date)),
          ...requestFields,
          inquiryDetails: {
            ...booking.inquiryDetails,
            ...requestFields.inquiryDetails,
          },
          agreedDetails,
          resolvedDetails: {
            guestCount: 22,
            venue: "Old hall",
            packageName:
              requestFields.inquiryDetails?.package?.name ??
              booking.inquiryDetails.package.name,
            budget:
              requestFields.inquiryDetails?.budget ??
              booking.inquiryDetails.budget,
            ...requestFields.resolvedDetails,
            ...agreedDetails,
          },
          exceedsGuestCapacity:
            agreedDetails.guestCount > booking.packageMaxGuests,
        },
        catalogPreview,
        conversationId: hasConversation ? conversationId : null,
        attention,
      });

    if (path === `/inquiries/${inquiryId}/clear-wait`) {
      assert.equal(body.waitingMessageId, waitingMessageId);
      waitingMessageId = null;

      return Response.json({});
    }

    if (path === `/inquiries/${inquiryId}/catalog`)
      return Response.json({ items: [venue], nextCursor: null });

    const hasPackage = requestFields.inquiryDetails?.package !== null;
    const hasVenuePreference =
      requestFields.inquiryDetails?.venueMode !== "need_venue";

    if (path === `/inquiries/${inquiryId}/workflow` && workflowOutcome)
      return workflowOutcome === "loading"
        ? new Promise(() => {})
        : Response.json({ error: "Workflow offline" }, { status: 503 });

    if (path === `/inquiries/${inquiryId}/workflow`)
      return Response.json({
        revision: 3,
        bookingRevision: "2026-12-06T02:00:00.000001Z",
        budgetRevision: "a".repeat(64),
        terminalState:
          requestFields.status === "declined" ||
          requestFields.status === "cancelled"
            ? requestFields.status
            : attention.confirmed
              ? "confirmed"
              : null,
        canManageDays: true,
        datesAreAlternatives: false,
        planningAvailable: hasPackage || hasVenuePreference,
        hasPackage,
        hasVenuePreference,
        packageServices: [],
        days:
          requestFields.eventDays ??
          requestedDates.map((date) => eventDay(date)),
        servicePreferences: [],
        timeZone: "Asia/Manila",
        bookingTimeZone: "Asia/Manila",
        dayDecisions: [],
        submittedScope: {},
        agreedDetails,
        resolvedDetails: {
          guestCount: booking.inquiryDetails.guestCount,
          budget:
            requestFields.inquiryDetails?.budget ??
            booking.inquiryDetails.budget,
          ...agreedDetails,
        },
        followUp: null,
        consultations: [],
        history: [],
        historyNextCursor: null,
      });

    if (path === `/inquiries/${inquiryId}/confirmation`)
      return Response.json({
        bookingRequestId: inquiryId,
        timeZone: "Asia/Manila",
        canConfirm: false,
        readOnly: Boolean(attention.confirmed || attention.closed),
        blockers: [],
        currentQuotation: null,
        confirmed: attention.confirmed
          ? {
              confirmedAt: "2099-03-01T00:00:00Z",
              quotation: {
                id: "00000000-0000-4000-8000-000000000001",
                version: 1,
                totalAmountMinor: 100000,
                downPaymentMinor: null,
                days: requestedDates.map((date) => ({
                  id: date,
                  eventDate: date,
                  totalAmountMinor: 100000,
                })),
              },
              tasks: [],
            }
          : null,
      });

    if (path === "/conversations" && !failInbox) {
      return Response.json({
        conversations: empty ? [] : cursor ? [general] : [current],
        nextCursor: cursor || empty ? null : "next-inbox",
      });
    }

    if (path === "/conversations")
      return Response.json({ error: "Inbox offline" }, { status: 503 });

    if (path === "/conversations/linked") {
      unread = 0;

      return Response.json({
        conversation: { ...current, unreadCount: 0 },
        messages: cursor
          ? [older]
          : [
              latest,
              ...(customerMessage.id === latest.id ? [] : [customerMessage]),
              ...(hasReply ? [{ ...reply, sharedCatalog: replyCatalog }] : []),
            ],
        nextCursor: cursor ? null : "older-thread",
      });
    }

    if (path === "/conversations/general")
      return Response.json({
        conversation: general,
        messages: [latest],
        nextCursor: null,
      });

    if (path === "/conversations/general/messages")
      return Response.json({ message: reply }, { status: 201 });

    if (path === "/conversations/linked/messages") {
      if (failReply) {
        return Response.json({ error: "Reply interrupted" }, { status: 503 });
      }

      hasReply = true;

      if (body.waitForReply) waitingMessageId = reply.id;

      if (body.catalogItem) replyCatalog = { ...venue, withdrawn: false };

      return Response.json(
        { message: { ...reply, sharedCatalog: replyCatalog } },
        { status: 201 },
      );
    }

    return Response.json({ error: "Conversation not found" }, { status: 404 });
  };
});

after(async () => {
  if (root) await act(async () => root.unmount());

  globalThis.fetch = originalFetch;
  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

function reset() {
  hasConversation = true;
  agreedDetails = {};
  requestedDates = [];
  catalogPreview = undefined;
  workflowOutcome = undefined;
  requestFields = {};
  requests = [];
  unread = 2;
  hasReply = false;
  failReply = false;
  empty = false;
  failInbox = false;
  waitingMessageId = null;
  customerMessage = latest;
  replyCatalog = undefined;
}

async function mount(id, section = "messages", canQuote = false, panel = "") {
  if (root) await act(async () => root.unmount());

  container?.remove();
  browser.history.replaceState(
    null,
    "",
    section === "inquiries"
      ? id
        ? bookingPath + panel
        : `${inboxPath}?view=inquiries`
      : id === undefined
        ? inboxPath
        : `${inboxPath}?conversation=${id}`,
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  if (section === "legacy") {
    const organizer = {
      id: organizerId,
      slug: "synthetic",
      name: "Synthetic Organizer",
    };
    await act(async () =>
      root.render(
        createElement(OrganizerInbox, {
          organizers: [organizer],
          organizer,
          conversationId: id,
        }),
      ),
    );

    return;
  }

  await act(async () =>
    root.render(
      createElement(
        NotificationProvider,
        {},
        createElement(Operations, {
          section: "messages",
          organizerId,
          organizerSlug: "synthetic",
          workspaceHref,
          canQuote,
          conversationId: section === "messages" ? id : undefined,
          inquiryId: section === "inquiries" ? id : undefined,
        }),
      ),
    ),
  );
}

function find(selector, text) {
  const node = Array.from(container.querySelectorAll(selector)).find(
    (element) =>
      element.textContent.includes(text) ||
      element.getAttribute("aria-label") === text,
  );

  assert.ok(node, `Missing ${selector} containing "${text}"`);

  return node;
}

async function click(selector, text) {
  await act(async () => find(selector, text).click());
}

async function changeFilter(filter) {
  const trigger = container.querySelector(
    '[aria-label="Filter conversations"]',
  );

  if (trigger.getAttribute("aria-expanded") !== "true")
    await act(async () => trigger.click());

  const panel = document.getElementById(trigger.getAttribute("aria-controls"));
  const button = panel.querySelector(`button[value="${filter}"]`);
  assert.ok(button, `Missing filter option ${filter}`);
  await act(async () => button.click());
}

async function browserBack() {
  await act(async () => {
    browser.history.back();
    await browser.happyDOM.waitUntilComplete();
  });
}

test("landing keeps unread, selection reads one conversation, and browser Back restores the list", async () => {
  reset();
  await mount();
  assert.deepEqual(
    requests.map(({ path }) => path),
    ["/conversation-inbox"],
  );
  const row = find("a", "Synthetic Customer");
  assert.equal(row.querySelector("time").dateTime, latest.createdAt);
  assert.equal(row.querySelector(".badge-counter").textContent, "2 unread");
  assert.ok(!container.querySelector("textarea"));

  await click("a", "Synthetic Customer");
  assert.equal(browser.location.search, "?conversation=linked");
  assert.equal(row.hasAttribute("aria-current"), true);
  assert.ok(!row.querySelector(".badge-counter"));
  assert.equal(unread, 0);
  assert.equal(container.querySelectorAll("textarea").length, 1);
  assert.equal(
    container.querySelectorAll(".organizer-message-actions a").length,
    0,
  );
  assert.equal(
    find("button", "Event details").getAttribute("aria-haspopup"),
    "dialog",
  );
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Conversation",
  );

  await browserBack();
  assert.equal(browser.location.search, "");
  assert.ok(!container.querySelector("textarea"));
  assert.ok(document.activeElement === row);

  await click("button", "Next");
  assert.match(container.textContent, /General conversation/);
  assert.equal(
    find("a", "General Customer").querySelector(".badge").textContent,
    "3 unread",
  );
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Conversations",
  );
  assert.equal(requests.at(-1).cursor, "next-inbox");
});

test("deep link retains chronological history and retries a reply with the same request ID", async () => {
  reset();
  await mount(conversationId);
  await click("button", "Load earlier messages");

  const text = () =>
    [...container.querySelectorAll('[role="log"] article p')].map(
      (node) => node.textContent,
    );

  assert.deepEqual(text(), [older.body, latest.body]);

  const textarea = container.querySelector("textarea");
  textarea.focus();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(textarea, reply.body);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  failReply = true;
  await click("button", "Send reply");
  assert.equal(textarea.value, reply.body);
  assert.match(container.textContent, /Reply interrupted/);
  failReply = false;
  await click("button", "Retry reply");

  const posts = requests.filter(({ body }) => body);

  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0].body, posts[1].body);
  assert.deepEqual(text(), [older.body, latest.body, reply.body]);
  assert.equal(textarea.value, "");
  assert.ok(document.activeElement === textarea);

  await mount(conversationId);
  assert.deepEqual(text(), [latest.body, reply.body]);
});

test("missing conversations cannot expose a composer and an empty or failed list stays actionable", async () => {
  reset();
  failInbox = true;
  await mount("unavailable");
  assert.match(container.textContent, /Conversation not found/);
  assert.match(container.textContent, /Inbox offline/);
  assert.ok(!container.querySelector("textarea"));
  failInbox = false;
  empty = true;
  await act(async () => find("button", "Try again").click());
  assert.match(container.textContent, /No open conversations/);

  await mount("");
  assert.match(container.textContent, /This conversation is unavailable/);
  assert.ok(!container.querySelector("textarea"));
  assert.equal(
    requests.filter(({ path }) => path !== "/conversation-inbox").length,
    1,
  );
});

function eventDay(date, fields = {}) {
  return {
    id: date,
    date,
    startsAt: null,
    endsAt: null,
    endDate: null,
    status: "requested",
    replacementEventDayId: null,
    guestCount: null,
    packageId: null,
    packageName: null,
    venueId: null,
    venueName: null,
    venueDetails: null,
    setup: null,
    services: [],
    ...fields,
  };
}

const flat = (node) => node.textContent.replace(/\s+/g, " ").trim();

function summaryLines() {
  const summary = container.querySelector(
    ".event-overview-grid .event-overview-summary",
  );

  return [
    flat(summary.querySelector("strong")),
    flat(summary.querySelector("span")),
  ];
}

function overviewDays() {
  return [...container.querySelectorAll("li.inquiry-overview-group")];
}

function dayFacts(day) {
  return Object.fromEntries(
    [...day.querySelectorAll("dl.event-overview-facts dt")].map((term) => [
      flat(term),
      term.nextElementSibling,
    ]),
  );
}

const serviceNames = (day) =>
  [...dayFacts(day).Services.querySelectorAll("li")].map(flat);

const mutedValues = (day) =>
  [...day.querySelectorAll(".event-overview-missing")]
    .map(flat)
    .filter((value) => !value.startsWith("Guests"));

const headings = () =>
  [...container.querySelectorAll(".event-overview-grid h2")].map(flat);

async function openOverview(eventDays) {
  requestFields = { eventDays };
  await mount(inquiryId, "inquiries");
  await click("button", "Event details");
}

test("an unlinked inquiry opens Event details without an empty chat pane", async () => {
  reset();
  hasConversation = false;
  await mount(inquiryId, "inquiries");
  await click("button", "Event details");
  const dialog = container.querySelector("dialog[open]");
  assert.ok(dialog?.querySelector(".event-cover"));
  assert.ok(!dialog.querySelector(".ui-workspace-toggle, .ui-workspace-side"));
  assert.ok(!dialog.querySelector('[name="reply"]'));
  assert.ok(dialog.hasAttribute("data-collapsed"));
});

test("Event details shows day details and request information with accessible tabs", async () => {
  reset();
  requestedDates = ["2099-03-01"];
  requestFields = {
    eventDays: [
      eventDay("2099-03-01", {
        guestCount: 30,
        packageName: "Garden package",
        venueName: "Garden Hall",
        services: [{ serviceId: null, name: "Interpreter", hours: 2 }],
      }),
    ],
  };
  await mount(inquiryId, "inquiries");
  assert.match(
    container.querySelector(".organizer-inquiry-context").textContent,
    /Event days.*2099/,
  );
  const opener = find("button", "Event details");
  opener.focus();
  await click("button", "Event details");
  const dialog = container.querySelector("dialog");
  const history = dialog.querySelector('aside[aria-label="Chat"] [role=log]');
  assert.ok(history && container.querySelectorAll("[role=log]").length === 1);
  const toggle = dialog.querySelector(".ui-workspace-toggle");
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  await act(async () => toggle.click());
  assert.ok(history.isConnected);
  assert.equal(dialog.open, true);
  assert.match(
    dialog.querySelector(".event-drawer-context").textContent,
    /Wedding.*Synthetic Customer/,
  );
  const tabList = dialog.querySelector("[role=tablist]");
  assert.deepEqual(
    [...tabList.querySelectorAll("button")].map((button) => button.textContent),
    ["Overview", "Planning"],
  );
  const overviewTab = tabList.querySelector("[aria-selected=true]");
  const overview = document.getElementById(
    overviewTab.getAttribute("aria-controls"),
  );
  assert.equal(overview.hidden, false);
  assert.equal(overview.getAttribute("aria-labelledby"), overviewTab.id);
  assert.deepEqual(summaryLines(), ["Mar 1, 2099", "1 day · 30 guests"]);
  const [day] = overviewDays();
  assert.match(flat(day.querySelector("h3 time")), /Sun/);
  assert.equal(flat(day.querySelector("h3 .sr-only")), ", Mar 1, 2099");
  assert.equal(
    day.querySelector("h3 time").getAttribute("datetime"),
    "2099-03-01",
  );
  assert.ok(day.querySelector('[aria-hidden="true"]'));
  assert.equal(flat(day.querySelector(".event-overview-guests")), "30 guests");
  assert.equal(flat(dayFacts(day).Venue), "Garden Hall");
  assert.equal(flat(dayFacts(day).Package), "Garden package");
  assert.deepEqual(serviceNames(day), ["Interpreter"]);
  assert.doesNotMatch(day.textContent, /missing/);

  assert.ok(headings().includes("Event days"));
  assert.ok(headings().includes("Customer note"));
  const grid = overview.querySelector(".event-overview-grid");
  const nodes = [...grid.querySelectorAll("*")];

  const positions = [
    grid.querySelector(".event-overview-summary"),
    grid.querySelector('aside.event-overview-actions[aria-label="Next steps"]'),
    day,
    nodes.find(
      (node) =>
        node.tagName === "SUMMARY" && node.textContent === "Private history",
    ),
  ].map((node) => nodes.indexOf(node));

  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(
    positions,
    [...positions].sort((first, second) => first - second),
  );
  const actions = grid.querySelector(".event-overview-actions");
  assert.match(actions.textContent, /No follow-up scheduled\./);
  assert.match(
    actions.querySelector(".inquiry-consultations").textContent,
    /Add consultation/,
  );
  const original = overview.querySelector(".event-overview-record");
  assert.equal(original.open, false);
  assert.match(original.textContent, /Stated budgetFlexible.*Phone5551234567/);

  for (const action of ["Set follow-up", "Add consultation"]) {
    const button = find("button", action);
    assert.equal(button.getAttribute("aria-haspopup"), "dialog");
  }

  overviewTab.focus();
  await act(async () =>
    overviewTab.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    ),
  );
  const planningTab = tabList.querySelector("[aria-selected=true]");
  assert.equal(planningTab.textContent, "Planning");
  assert.ok(document.activeElement === planningTab);
  assert.equal(overview.hidden, true);
  const planning = document.getElementById(
    planningTab.getAttribute("aria-controls"),
  );
  assert.equal(planning.hidden, false);
  assert.match(planning.textContent, /Garden Hall/);
  await act(async () =>
    dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
  );
  assert.equal(dialog.isConnected, false);
  assert.ok(document.activeElement === opener);
});

test("a cancelled booking takes precedence over its historical confirmation", async () => {
  reset();
  requestedDates = ["2099-03-01"];
  requestFields = { status: "cancelled", salesMilestone: "booking_confirmed" };
  await mount(inquiryId, "inquiries", true);
  const context = container.querySelector(".organizer-inquiry-context");
  assert.match(context.textContent, /Cancelled/);
  assert.doesNotMatch(context.textContent, /Confirmed/);
  await click("button", "Event details");
  await click('[role="tab"]', "Booking");
  const handoff = container.querySelector("dialog .inquiry-confirmation");
  assert.match(handoff.textContent, /Previously confirmed.*Version 1.*1,000/);
  assert.deepEqual(
    requests.find(({ path }) => path.endsWith("/confirmation")).query,
    {},
  );
  assert.doesNotMatch(handoff.textContent, /Open preparation/);
});

test("Messages exposes the booking tab to managers and waits for confirmation to link preparation", async (t) => {
  reset();
  const status = booking.status;
  t.after(() => {
    booking.status = status;
  });
  booking.status = "accepted";
  requestedDates = ["2099-03-01"];

  for (const manager of [true, false]) {
    await mount(inquiryId, "inquiries", manager);
    await click("button", "Event details");

    if (!manager) {
      assert.doesNotMatch(
        container.querySelector('dialog [role="tablist"]').textContent,
        /Booking|Quotes/,
      );
      assert.ok(!container.querySelector(".inquiry-confirmation"));
      continue;
    }

    await click('[role="tab"]', "Booking");
    assert.ok(container.querySelector("dialog .inquiry-confirmation"));
    assert.ok(!container.querySelector("dialog .inquiry-confirmation a"));
  }
});

test("A direct booking or planning link opens its panel", async () => {
  reset();
  await mount(inquiryId, "inquiries", false, "&panel=booking");
  assert.equal(
    container.querySelector('dialog [role="tab"][aria-selected="true"]')
      ?.textContent,
    "Overview",
  );
  assert.ok(!container.querySelector(".inquiry-confirmation"));
  await mount(inquiryId, "inquiries", true, "&panel=booking");
  assert.equal(
    container.querySelector('dialog [role="tab"][aria-selected="true"]')
      ?.textContent,
    "Booking",
  );
  assert.equal(browser.location.search, `?inquiry=${inquiryId}`);
  await mount(inquiryId, "inquiries", true, "&panel=planning");
  assert.equal(
    container.querySelector('dialog [role="tab"][aria-selected="true"]')
      ?.textContent,
    "Planning",
  );
  assert.equal(browser.location.search, `?inquiry=${inquiryId}`);
});

test("separate requested days appear in the summary even without a single resolved date", async () => {
  reset();
  requestedDates = ["2099-03-01", "2099-03-07"];
  await mount(inquiryId, "inquiries");
  const facts = container.querySelector(".organizer-inquiry-context");
  assert.match(facts.textContent, /Event days.*2099.*2099/);
  await click("button", "Event details");
  assert.match(document.querySelector("dialog").textContent, /Mar 7, 2099/);
});

test("Overview keeps per-day details separate from the submitted budget", async () => {
  reset();
  requestFields = {
    inquiryDetails: {
      budget: "PHP 120000",
      notes: "Keep the centerpieces low.",
    },
    eventDays: [
      eventDay("2027-06-12", {
        guestCount: 50,
        packageName: "Garden package",
        services: [{ name: "Photo booth" }],
      }),
      eventDay("2027-06-13", {
        guestCount: 20,
        venueName: "Second hall",
        services: [{ name: "Strings" }],
      }),
    ],
  };
  await mount(inquiryId, "inquiries");
  await click("button", "Event details");
  const overview = container.querySelector(".event-overview-grid");
  const days = overview.querySelectorAll(".inquiry-overview-group");
  assert.equal(days.length, 2);
  assert.match(
    days[0].textContent,
    /Jun 12, 2027.*50 guests.*Garden package.*Photo booth/,
  );
  assert.doesNotMatch(days[0].textContent, /Second hall|Strings/);
  assert.match(
    days[1].textContent,
    /Jun 13, 2027.*20 guests.*Second hall.*Strings/,
  );
  assert.doesNotMatch(days[1].textContent, /Garden package|Photo booth/);
  assert.match(
    overview.querySelector(".event-overview-record").textContent,
    /Stated budget₱120,000/,
  );
  assert.match(overview.textContent, /Keep the centerpieces low/);
});

test("Overview summarises active days and lists each day's gaps", async () => {
  reset();
  await openOverview([
    eventDay("2027-01-08", {
      guestCount: 22,
      venueName: "Garden Hall",
      packageName: "Garden package",
      services: [{ name: "Interpreter" }, { name: "Strings" }],
    }),
    eventDay("2027-01-09", { guestCount: 27 }),
    eventDay("2027-01-10", { guestCount: 99, status: "cancelled" }),
  ]);
  assert.deepEqual(summaryLines(), [
    "Jan 8 – 9, 2027",
    "2 days · 22 to 27 guests",
  ]);
  const days = overviewDays();
  assert.equal(days.length, 3);
  assert.deepEqual(serviceNames(days[0]), ["Interpreter", "Strings"]);
  assert.doesNotMatch(days[0].textContent, /missing/);
  assert.match(days[1].textContent, /3 missing/);
  assert.deepEqual(mutedValues(days[1]), [
    "Not selected",
    "Not selected",
    "None selected",
  ]);
  assert.match(days[2].textContent, /Cancelled/);
  assert.match(days[2].textContent, /Jan 10, 2027/);
  assert.doesNotMatch(days[2].textContent, /\d missing/);
});

test("Overview counts absent values, keeps zero guests and reports no active dates", async () => {
  reset();
  await openOverview([eventDay("2027-01-08")]);
  assert.deepEqual(summaryLines(), ["Jan 8, 2027", "1 day"]);
  let [day] = overviewDays();
  assert.match(day.textContent, /4 missing/);
  assert.equal(
    flat(day.querySelector(".event-overview-guests")),
    "Guests not provided",
  );

  await openOverview([eventDay("2027-01-08", { guestCount: 0 })]);
  assert.deepEqual(summaryLines(), ["Jan 8, 2027", "1 day · 0 guests"]);
  [day] = overviewDays();
  assert.equal(flat(day.querySelector(".event-overview-guests")), "0 guests");
  assert.match(day.textContent, /3 missing/);

  await openOverview([eventDay("2027-01-08", { status: "cancelled" })]);
  assert.equal(
    flat(container.querySelector(".event-overview-summary")),
    "No active dates",
  );
  assert.equal(overviewDays().length, 1);
});

test("Overview keeps the summary and record while the workflow loads or fails", async () => {
  for (const outcome of ["loading", "failed"]) {
    reset();
    workflowOutcome = outcome;
    await openOverview([eventDay("2099-03-01", { guestCount: 30 })]);
    assert.deepEqual(summaryLines(), ["Mar 1, 2099", "1 day · 30 guests"]);
    assert.equal(overviewDays().length, 1);
    const grid = container.querySelector(".event-overview-grid");
    assert.ok(grid.querySelector("details.event-overview-record"));
    assert.doesNotMatch(grid.textContent, /Set follow-up|Add consultation/);
  }
});

test("Request information stays open when the workflow finishes loading", async () => {
  reset();
  workflowOutcome = "failed";
  await openOverview([eventDay("2099-03-01", { guestCount: 30 })]);
  const record = container.querySelector("details.event-overview-record");
  record.open = true;
  workflowOutcome = undefined;
  await click(".event-overview-grid button", "Reload workflow");
  assert.match(
    container.querySelector(".event-overview-grid").textContent,
    /Private history/,
  );
  assert.ok(
    container.querySelector("details.event-overview-record") === record,
  );
  assert.ok(record.open);
});

test("Overview shows empty day fields and hides edits for closed inquiries", async () => {
  reset();
  requestFields = {
    status: "declined",
    inquiryDetails: { budget: null, notes: null },
    eventDays: [eventDay("2099-03-01")],
  };
  await mount(inquiryId, "inquiries");
  await click("button", "Event details");
  const overview = container.querySelector(".event-overview-grid");
  assert.match(
    overview.textContent,
    /Guests not provided.*VenueNot selected.*PackageNot selected.*ServicesNone selected/,
  );
  assert.ok(overview.querySelector(".event-overview-summary"));
  assert.match(
    overview.querySelector(".event-overview-record").textContent,
    /Request information/,
  );
  assert.match(overview.textContent, /Private history/);
  assert.ok(!headings().includes("Customer note"));
  assert.ok(!overview.querySelector('[aria-label="Edit follow-up"]'));
  assert.doesNotMatch(
    overview.querySelector(".event-overview-record").textContent,
    /Stated budget/,
  );
  assert.doesNotMatch(
    overview.textContent,
    /Set follow-up|Edit follow-up|Add consultation|Close inquiry/,
  );
});

test("inquiry filters expose counts and open one conversation inside Messages", async () => {
  reset();
  await mount(undefined, "inquiries");
  const trigger = container.querySelector(
    '[aria-label="Filter conversations"]',
  );
  assert.ok(trigger);
  await act(async () => trigger.click());
  let filters = document.getElementById(trigger.getAttribute("aria-controls"));
  assert.ok(filters, "Filter trigger opens the options menu");

  for (const [value, label, count] of [
    ["all_open", "All open", "2"],
    ["new", "New", "1"],
    ["needs_reply", "Needs reply", "1"],
    ["waiting", "Waiting on customer", "0"],
    ["follow_up_due", "Follow-up due", "1"],
    ["history", "History", "0"],
  ]) {
    const option = filters.querySelector(`button[value="${value}"]`);
    assert.ok(option, `Missing ${label} filter option`);
    assert.match(option.textContent, new RegExp(label, "i"));
    assert.match(option.textContent, new RegExp(count));
  }

  assert.equal(
    filters.querySelector('[aria-pressed="true"]').value,
    "all_open",
  );
  await changeFilter("history");
  assert.equal(filters.hidden, true);
  await act(async () => trigger.click());
  filters = document.getElementById(trigger.getAttribute("aria-controls"));
  assert.equal(filters.querySelector('[aria-pressed="true"]').value, "history");
  assert.ok(!container.querySelector('[aria-label="Inbox views"]'));
  assert.doesNotMatch(container.textContent, /Date not provided/);
  assert.match(container.textContent, /Latest message/);
  assert.match(container.textContent, /Call the venue/);

  await changeFilter("new");
  assert.ok(
    requests.some(
      ({ path, query }) =>
        path === "/conversation-inbox" && query.filter === "new",
    ),
  );
  await click("a", "Wedding");
  assert.equal(
    browser.location.pathname + browser.location.search,
    `${inboxPath}?conversation=linked`,
  );
  assert.equal(container.querySelectorAll("textarea").length, 1);
  assert.match(
    container.querySelector(".organizer-inquiry-context").textContent,
    /Event daysNo active dates/,
  );
  assert.match(
    container.querySelector('[role="log"]').textContent,
    /Latest message/,
  );
  assert.equal(filters.querySelector('[aria-pressed="true"]').value, "new");
  assert.equal(requests.filter(({ body }) => body).length, 0);
});

test("the same inquiry stays selected and keeps its draft across status filters", async () => {
  reset();
  await mount(conversationId);
  const composer = container.querySelector("textarea");
  const text = "Could you share a few dates that work for you?";
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(composer, text);
    composer.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await changeFilter("needs_reply");
  assert.equal(find("a", "Wedding").getAttribute("aria-current"), "true");
  await click("a", "Wedding");
  assert.ok(container.querySelector("textarea") === composer);
  assert.equal(composer.value, text);
  assert.equal(browser.location.search, "?conversation=linked");
});

test("ordinary conversations still reply without inquiry actions or metadata", async () => {
  reset();
  await mount("general");
  assert.ok(!container.querySelector(".organizer-inquiry-context"));
  const composer = container.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(composer, reply.body);
    composer.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("button", "Send reply");

  const posts = requests.filter(({ body }) => body);

  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, {
    requestId: posts[0].body.requestId,
    body: reply.body,
  });
  assert.ok(!requests.some(({ path }) => path.startsWith("/inquiries")));
});

test("form requires catalog preview and retries the same scoped reply after refreshing", async () => {
  reset();
  await mount(inquiryId, "inquiries");
  const toggle = find("button", "Reply options");
  const options = document.getElementById(toggle.getAttribute("aria-controls"));
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  await act(async () => toggle.click());
  assert.equal(options.hidden, false);
  const checkbox = container.querySelector('input[type="checkbox"]');
  assert.equal(checkbox.checked, false);

  await click("button", "Share from catalog");
  assert.match(
    container.querySelector("dialog").textContent,
    /Packages.*Services.*Venues/,
  );
  await click("button", "Venues");
  assert.ok(
    requests.some(
      ({ path, query }) =>
        path === `/inquiries/${inquiryId}/catalog` && query.kind === "venue",
    ),
  );
  await click("button", "Preview Garden Hall");
  assert.match(
    container.querySelector('[aria-label="Catalog item preview"]').textContent,
    /Synthetic Organizer.*Garden Hall/,
  );
  assert.ok(document.activeElement === find("button", "Attach to reply"));
  await click("button", "Back to results");
  assert.ok(document.activeElement === find("button", "Preview Garden Hall"));
  await click("button", "Preview Garden Hall");
  await click("button", "Attach to reply");

  await act(async () => toggle.click());
  await act(async () => checkbox.click());
  assert.equal(options.hidden, true);

  failReply = true;
  await click("button", "Send reply");
  assert.match(container.textContent, /Reply interrupted/);
  assert.match(
    container.querySelector(".inquiry-attachment").textContent,
    /Garden Hall/,
  );
  assert.equal(checkbox.checked, true);

  customerMessage = message(
    "new-customer-message",
    "New customer reply",
    "2026-12-01T02:30:00Z",
  );
  await act(async () => browser.dispatchEvent(new Event("focus")));
  assert.match(
    container.querySelector('[role="log"]').textContent,
    /New customer reply/,
  );

  failReply = false;
  await click("button", "Retry reply");

  const posts = requests.filter(
    ({ path }) => path === "/conversations/linked/messages",
  );

  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0].body, posts[1].body);
  assert.deepEqual(posts[0].body, {
    requestId: posts[0].body.requestId,
    body: "",
    catalogItem: { id: venue.id, kind: venue.kind },
    waitForReply: true,
    answeredCustomerMessageId: latest.id,
  });
  assert.equal(checkbox.checked, false);
  assert.match(
    container.querySelector('[role="log"]').textContent,
    /Garden Hall/,
  );

  await click("button", "Clear wait");
  assert.equal(waitingMessageId, null);
  assert.ok(!container.querySelector(".inquiry-wait"));
  await act(async () => toggle.click());

  await click("button", "Share from catalog");
  assert.match(
    container.querySelector("dialog").textContent,
    /Packages.*Services.*Venues/,
  );
});

test("legacy organizer inbox keeps the observed customer on retry after polling a new reply", async (t) => {
  reset();
  const polls = [];
  t.mock.method(browser, "setInterval", (callback) => {
    polls.push(callback);

    return 0;
  });
  await mount(conversationId, "legacy");
  const textarea = container.querySelector("textarea");

  const type = (value) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(textarea, value);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

  const send = () => act(async () => textarea.form.requestSubmit());

  await type("First answer");
  failReply = true;
  await send();
  assert.match(container.textContent, /Reply interrupted/);
  customerMessage = message(
    "second-customer",
    "One more question",
    "2026-12-01T02:30:00Z",
  );
  await act(async () => {
    for (const poll of polls) poll();
  });
  assert.match(container.textContent, /One more question/);
  failReply = false;
  await send();
  await type("Second answer");
  await send();

  const posts = requests.filter(
    ({ pathname, body }) =>
      body &&
      pathname ===
        `/v1/organizer-workspaces/${organizerId}/conversations/${conversationId}/messages`,
  );

  assert.equal(posts.length, 3);
  assert.equal(posts[0].body.answeredCustomerMessageId, latest.id);
  assert.deepEqual(posts[1].body, posts[0].body);
  assert.equal(posts[2].body.answeredCustomerMessageId, customerMessage.id);
  assert.notEqual(posts[2].body.requestId, posts[0].body.requestId);
});

test("admin replies forward the observed inquiry message in text and photo requests", async (t) => {
  const { sendAdminMessage } = await server.ssrLoadModule(
    "/src/lib/data/messages/conversations.ts",
  );
  const { observedInquiryCustomerMessageId } = await server.ssrLoadModule(
    "/src/lib/services/messages/observed-inquiry-message.ts",
  );
  const guest = { ...latest, id: "guest", senderId: null };
  const observed = observedInquiryCustomerMessageId(linked, [
    latest,
    guest,
    reply,
  ]);
  assert.equal(observed, latest.id);
  assert.equal(observedInquiryCustomerMessageId(general, [latest]), undefined);
  assert.equal(observedInquiryCustomerMessageId(linked, [guest]), undefined);
  const posts = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    posts.push(options.body);

    return Response.json({ message: reply }, { status: 201 });
  });
  await sendAdminMessage(conversationId, "Answer", "text", [], observed);
  await sendAdminMessage(
    conversationId,
    "",
    "photo",
    [new File(["photo"], "photo.png")],
    observed,
  );
  assert.equal(JSON.parse(posts[0]).answeredCustomerMessageId, latest.id);
  assert.equal(posts[1].get("answeredCustomerMessageId"), latest.id);
});

async function typeReply(value) {
  const box = container.querySelector("textarea");
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(box),
    "value",
  ).set;

  await act(async () => {
    setter.call(box, value);
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
  });

  return box;
}

for (const screen of ["shell", "inbox"])
  test(`subscription: ${screen} reply keeps its text and stops sending`, async () => {
    const access = await subscriptionHarness(
      server,
      { createElement, act },
      organizerId,
    );

    if (screen === "inbox") await mount(conversationId, "legacy");
    else {
      if (root) await act(async () => root.unmount());

      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      await act(async () =>
        root.render(
          createElement(
            NotificationProvider,
            {},
            access.wrap(
              createElement(Operations, {
                section: "messages",
                organizerId,
                organizerSlug: "synthetic",
                workspaceHref,
                canQuote: false,
                conversationId,
              }),
            ),
          ),
        ),
      );
    }

    const box = await typeReply("Kept reply");

    const send = () =>
      container.querySelector(".ui-message-composer button[type=submit]") ??
      box.closest("form").querySelector("button[type=submit]");

    assert.equal(access.off(send()), false);
    await access.set("grace");
    assert.equal(access.off(send()), false);
    assert.equal(box.value, "Kept reply");
    await access.set("expired");
    access.blocked(send());
    await access.noWrite(send());
    await access.set("active");
    assert.equal(access.off(send()), false);
    assert.equal(box.value, "Kept reply");
  });

test("subscription: the separate inbox offers a retry after a failed check", async () => {
  const original = globalThis.fetch;
  let fail = true;

  globalThis.fetch = (input, options) =>
    fail && new URL(input).pathname.endsWith("/me")
      ? Promise.resolve(new Response("{}", { status: 500 }))
      : original(input, options);
  await mount(conversationId, "legacy");
  assert.match(container.textContent, /Unable to check your subscription/);
  assert.doesNotMatch(container.textContent, /Checking your subscription/);
  fail = false;
  await click("button", "Retry");
  assert.doesNotMatch(container.textContent, /your subscription/);
  globalThis.fetch = original;
});
