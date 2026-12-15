import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const workspaceHref = "/app/organizers/organizer-one";
const organizerSlug = "organizer-one";
const listPath = "/v1/organizer-operations/quotations";
const inquiryId = "inquiry-one";
const conversationId = "conversation-one";
const sentAt = "2026-12-04T04:00:00.000Z";

const sent = {
  id: "sent-version",
  inquiryId,
  eventType: "Wedding",
  contactName: "Customer Example",
  version: 3,
  status: "sent",
  amountMinor: 150000,
  currency: "PHP",
  sentAt,
};

const replaced = {
  ...sent,
  id: "replaced-version",
  version: 2,
  status: "superseded",
  amountMinor: 87450,
};

const legacy = {
  ...sent,
  id: "legacy-version",
  version: 1,
  status: "draft",
  amountMinor: 100000,
  sentAt: null,
};

const historicalScope = {
  eventType: "Wedding",
  days: [
    {
      id: "day-1",
      date: "2099-07-08",
      startsAt: "2099-07-08T10:15:00+08:00",
      endsAt: "2099-07-08T17:00:00+08:00",
      endDate: "2099-07-08",
      venueId: null,
      venueName: null,
      venueDetails: null,
      setup: null,
      services: [],
    },
  ],
  timeZone: "Asia/Manila",
  guestCount: 75,
  packageName: "Classic package",
  services: [],
  commitments: null,
  terms: null,
};

let browser, server, cache, act, createElement, root, Operations;
const nativeFetch = globalThis.fetch;

before(async () => {
  browser = new Window({
    url: `http://localhost${workspaceHref}/quotations?existing=1`,
  });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.body);
  cache = await mkdtemp(join(tmpdir(), "salikha-quotations-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, ws: false },
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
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
});

after(async () => {
  if (root) await act(async () => root.unmount());

  globalThis.fetch = nativeFetch;
  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

async function click(label) {
  const button = [...document.querySelectorAll("button")].find(
    (node) =>
      node.textContent.trim() === label ||
      node.getAttribute("aria-label")?.startsWith(label),
  );

  assert.ok(button, `Missing button "${label}"`);
  await act(async () => {
    button.focus();
    button.click();
  });

  return button;
}

function detail(quotation, fields) {
  return {
    ...quotation,
    conversationId,
    baseAmountMinor: 100000,
    previousVersion: null,
    revisionReason: null,
    supersededAt: null,
    items: [],
    ...fields,
  };
}

test("pages saved versions and keeps delayed responses out of the next dialog", async () => {
  let resolveDelayed;
  let sentOpens = 0;
  let legacyOpens = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.credentials, "include");
    assert.equal(options.headers["X-Organizer-Slug"], organizerSlug);
    const { pathname, searchParams } = new URL(url);

    switch (pathname) {
      case listPath:
        return Response.json(
          searchParams.get("cursor") === "page-two"
            ? { quotations: [legacy], nextCursor: null }
            : { quotations: [sent, replaced], nextCursor: "page-two" },
        );
      case `${listPath}/${sent.id}`:
        if (++sentOpens === 1) {
          return new Promise((resolve) => {
            resolveDelayed = () => resolve(Response.json(detail(sent)));
          });
        }

        return Response.json(
          detail(sent, {
            previousVersion: 2,
            revisionReason: "Updated guest count",
            items: [
              {
                id: "addition",
                direction: "add",
                description: "Lighting",
                amountMinor: 5000,
              },
              {
                id: "unpriced",
                direction: "add",
                description: "Pending service",
                amountMinor: null,
              },
            ],
          }),
        );
      case `${listPath}/${replaced.id}`:
        return Response.json(
          detail(replaced, {
            scope: historicalScope,
            previousVersion: 1,
            items: [
              {
                id: "saved-line",
                direction: "deduct",
                description: "Early planning discount",
                eventDayId: historicalScope.days[0].id,
                amountMinor: 12550,
              },
            ],
          }),
        );
      case `${listPath}/${legacy.id}`:
        if (++legacyOpens === 1)
          return Response.json(
            { error: "Quotation not found" },
            { status: 404 },
          );

        return Response.json(detail(legacy, { conversationId: null }));
      default:
        assert.fail(`Unexpected request ${pathname}`);
    }
  };
  await act(async () =>
    root.render(
      createElement(Operations, {
        section: "quotations",
        organizerSlug,
        workspaceHref,
      }),
    ),
  );
  assert.match(
    document.body.textContent,
    /Wedding.*Customer Example.*₱1,500.00/,
  );
  assert.match(
    document.body.textContent,
    /Event and customerVersionQuoted total/,
  );
  assert.equal(document.querySelectorAll(".organizer-quote-row a").length, 0);
  const opener = await click(
    "Preview quotation for Wedding, Customer Example, version 3",
  );
  assert.equal(document.querySelector("dialog")?.open, true);
  assert.match(document.querySelector("dialog").textContent, /Loading…/);
  await click("Close dialog");
  assert.equal(document.activeElement, opener);
  await click("Preview quotation for Wedding, Customer Example, version 2");
  await act(async () => resolveDelayed());
  const dialog = document.querySelector("dialog");
  assert.match(dialog.textContent, /Wedding.*Version 2.*Superseded/);
  assert.match(dialog.textContent, /Revises version 1/);
  assert.equal(dialog.querySelector(".organizer-quote-revision"), null);
  assert.match(
    dialog.querySelector(".organizer-quote-amounts").textContent,
    /Early planning discount.*Day 1 · Jul 8, 2099.*−₱125.50/,
  );
  assert.match(dialog.textContent, /10:15 AM – 5:00 PM · Asia\/Manila/);
  assert.equal(dialog.querySelector("details").open, false);
  assert.match(
    dialog.querySelector("summary").textContent,
    /^Event detailsJul 8, 2099.*75 guests$/,
  );
  assert.match(
    dialog.querySelector(".organizer-quote-amounts").textContent,
    /Base amount.*₱1,000.00.*Early planning discount.*−₱125.50.*Quoted total.*₱874.50/,
  );
  assert.equal(
    dialog.querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${inquiryId}`,
  );
  assert.equal(
    dialog.querySelectorAll("a")[1].getAttribute("href"),
    `${workspaceHref}/messages?conversation=${conversationId}`,
  );

  await act(async () =>
    dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
  );
  assert.equal(document.querySelector("dialog"), null);
  await click("Next");
  assert.match(document.body.textContent, /Legacy unsent/);
  await click("Preview quotation for Wedding, Customer Example, version 1");
  assert.match(
    document.querySelector("dialog").textContent,
    /Quotation not found/,
  );
  await click("Try again");
  assert.match(
    document.querySelector("dialog").textContent,
    /No sent date recorded/,
  );
  assert.equal(document.querySelectorAll("dialog a").length, 1);
  assert.match(
    document.querySelector("dialog").textContent,
    /None saved.*Quoted total.*No event details were saved/,
  );
  await click("Close dialog");
  await click("Previous");
  await click("Preview quotation for Wedding, Customer Example, version 3");
  assert.match(
    document.querySelector("dialog").textContent,
    /Revises version 2.*Updated guest count/,
  );
  assert.match(
    document.querySelector("dialog").textContent,
    /Lighting.*\+₱50.00.*Pending service.*Unpriced/,
  );
  assert.match(
    document.querySelector("dialog details").textContent,
    /No event details were saved.*Updated guest count/,
  );
  assert.equal(document.querySelector("dialog details").open, false);
  assert.equal(sentOpens, 2);
  assert.equal(window.location.search, "?existing=1");
});

test("an organizer can open the exact sent version from a chat message", async () => {
  const { NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  );
  const inquiryPath = `/v1/organizer-operations/inquiries/${inquiryId}`;
  const conversationPath = "/v1/organizer-operations/conversations";
  const message = {
    id: "quote-message",
    quotationId: replaced.id,
    senderRole: "admin",
    body: "A quotation is ready for your review.",
    createdAt: sentAt,
  };
  const conversation = {
    id: conversationId,
    bookingRequestId: inquiryId,
    customerName: "Customer Example",
    eventType: "Wedding",
    lastMessage: message,
    unreadCount: 0,
  };
  const service = { serviceId: "photography", name: "Photography" };
  const scope = {
    ...historicalScope,
    days: [
      {
        ...historicalScope.days[0],
        venueName: "Garden Hall",
        setup: "Indoor",
        services: [{ ...service, hours: 4 }],
      },
      {
        ...historicalScope.days[0],
        id: "day-2",
        date: "2099-07-09",
        startsAt: null,
        endsAt: null,
        endDate: null,
        venueName: "Bay Pavilion",
        setup: "Banquet",
        services: [{ ...service, hours: 3 }],
      },
    ],
  };

  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers["X-Organizer-Id"], organizerSlug);

    const { pathname, searchParams } = new URL(url);

    switch (pathname) {
      case conversationPath:
        return Response.json({
          conversations: [conversation],
          nextCursor: null,
        });
      case `${conversationPath}/${conversationId}`:
        return Response.json({
          conversation,
          messages: [message],
          nextCursor: null,
        });
      case inquiryPath:
        return Response.json({ bookingRequest: { status: "under_review" } });
      case `${inquiryPath}/quotations`:
        assert.equal(searchParams.get("quotationId"), replaced.id);

        return Response.json({
          quotations: [
            detail(replaced, {
              scope,
              totalAmountMinor: replaced.amountMinor,
              supersededAt: sentAt,
              items: [
                {
                  id: "commercial-photography",
                  direction: "add",
                  description: "Photography offer",
                  serviceId: service.serviceId,
                  amountMinor: 75000,
                },
              ],
            }),
          ],
          nextCursor: null,
        });
      default:
        assert.fail(`Unexpected request ${pathname}`);
    }
  };

  await act(async () =>
    root.render(
      createElement(
        NotificationProvider,
        null,
        createElement(Operations, {
          section: "messages",
          organizerSlug,
          organizerId: organizerSlug,
          workspaceHref,
          conversationId,
          canQuote: true,
        }),
      ),
    ),
  );
  await click("View quotation");

  const dialog = document.querySelector("dialog");

  assert.match(dialog.textContent, /Version 2/);
  assert.match(dialog.textContent, /₱874.50/);
  const days = [...dialog.querySelectorAll(".quotation-event-day")];
  assert.equal(days.length, 2);
  assert.match(
    days[0].textContent,
    /Garden Hall.*Setup: Indoor.*Photography \(4 h\)/,
  );
  assert.match(
    days[1].textContent,
    /Bay Pavilion.*Setup: Banquet.*Photography \(3 h\)/,
  );
  assert.equal(dialog.querySelectorAll(".quotation-summary-line").length, 2);
  assert.equal(dialog.textContent.match(/\+₱750\.00/g)?.length, 1);
  assert.equal(
    dialog.querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${inquiryId}`,
  );
});

const confirmationPath = `/v1/organizer-operations/inquiries/${inquiryId}/confirmation`;

const preparationHref = `${workspaceHref}/preparation/${inquiryId}`;

const bookingQuote = {
  id: sent.id,
  version: sent.version,
  currency: "PHP",
  baseMinor: 100000,
  totalMinor: sent.amountMinor,
  items: [],
  scope: {
    ...historicalScope,
    days: [
      {
        ...historicalScope.days[0],
        // UTC timestamps must display in the pinned event time zone.
        startsAt: "2099-07-08T02:15:00Z",
        endsAt: "2099-07-08T04:00:00Z",
      },
      {
        ...historicalScope.days[0],
        id: "day-2",
        date: "2099-07-09",
        startsAt: "2099-07-09T12:00:00Z",
        endsAt: "2099-07-09T17:00:00Z",
        endDate: "2099-07-10",
      },
    ],
  },
};

function bookingState(fields = {}) {
  return {
    canConfirm: false,
    readOnly: false,
    dayCount: 2,
    blockers: [],
    currentQuote: bookingQuote,
    budget: { agreed: "1,300.25 PHP", reviewed: false, revision: "budget-1" },
    brief: null,
    ...fields,
  };
}

function bookedHandoff(fields = {}) {
  return {
    confirmedAt: sentAt,
    timeZone: bookingQuote.scope.timeZone,
    days: bookingQuote.scope.days.map((day) => ({
      ...day,
      status: "scheduled",
    })),
    quotation: bookingQuote,
    tasks: [],
    ...fields,
  };
}

async function renderBooking(key, props = {}) {
  const { default: ConfirmationPanel } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryConfirmationPanel.tsx",
  );

  await act(async () =>
    root.render(
      createElement(ConfirmationPanel, {
        key,
        organizerId: organizerSlug,
        inquiryId,
        accepted: false,
        onChange() {},
        ...props,
      }),
    ),
  );
}

function budgetReview() {
  return document.querySelector('input[name="budget-check"]');
}

function confirmButton() {
  return [...document.querySelectorAll("button")].find((button) =>
    button.textContent.startsWith("Confirm"),
  );
}

test("confirmed booking shows pinned event days, local times and handoff links", async () => {
  let openedPlanning = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, confirmationPath);
    assert.equal(options.headers["X-Organizer-Id"], organizerSlug);

    return Response.json(
      bookingState({
        dayCount: 3,
        readOnly: true,
        currentQuote: null,
        brief: bookedHandoff({
          tasks: [{ action: "Confirm venue access", dueOn: "2099-07-06" }],
        }),
      }),
    );
  };
  await renderBooking("confirmed", {
    preparationHref,
    onOpenPlanning() {
      openedPlanning = true;
    },
  });

  const days = [
    ...document.querySelectorAll('ul[aria-label="Event days"] > li'),
  ];

  assert.equal(document.querySelector("h2").textContent, "Booking confirmed");
  assert.match(document.body.textContent, /All 2 event days are scheduled/);
  assert.deepEqual(
    days.map((day) => day.querySelector("time").dateTime),
    ["2099-07-08", "2099-07-09"],
  );
  assert.match(
    days[0].textContent,
    /July 8, 2099.*10:15 AM – 12:00 PM PHT.*Scheduled/,
  );
  assert.match(
    days[1].textContent,
    /July 9, 2099.*8:00 PM – 1:00 AM next day PHT.*Scheduled/,
  );
  assert.match(document.body.textContent, /Quote v3₱1,500\.00/);
  assert.match(
    document.body.textContent,
    /Handoff tasksConfirm venue accessDue July 6, 2099/,
  );
  assert.equal(budgetReview(), null);
  assert.equal(confirmButton(), undefined);
  assert.equal(
    document.querySelector("a")?.getAttribute("href"),
    preparationHref,
  );
  await click("View scheduled days");
  assert.equal(openedPlanning, true);

  const handoff = bookedHandoff();
  handoff.days[0].status = "moved";
  handoff.days[1].status = "cancelled";
  globalThis.fetch = async () =>
    Response.json(bookingState({ readOnly: true, brief: handoff }));
  await renderBooking("changed-days");
  assert.doesNotMatch(document.body.textContent, /event days are scheduled/);
  assert.deepEqual(
    [...document.querySelectorAll(".confirmation-scheduled-days .badge")].map(
      ({ textContent }) => textContent,
    ),
    ["Moved", "Cancelled"],
  );
});

test("booking review routes grouped blockers to the affected day, Planning or Quotes", async () => {
  const targets = [];
  globalThis.fetch = async () =>
    Response.json(
      bookingState({
        currentQuote: null,
        blockers: [
          {
            kind: "day",
            dayId: "day-2",
            date: "2027-07-10",
            message: "Resolve the services issue.",
          },
          {
            kind: "day",
            dayId: "day-1",
            date: "2027-07-09",
            message: "Venue check needs review.",
          },
          {
            kind: "day",
            dayId: "day-1",
            date: "2027-07-09",
            message: "Enter both start and end times.",
          },
          { kind: "planning", message: "Resolve alternative dates." },
          { kind: "quote", message: "Send a revised quote." },
        ],
      }),
    );
  await renderBooking("blocked", {
    onOpenPlanning: (dayId) => targets.push(["planning", dayId]),
    onOpenQuotes: () => targets.push(["quotes"]),
  });

  const rows = [
    ...document.querySelectorAll(".inquiry-confirmation-blockers > li"),
  ];

  assert.equal(rows.length, 4);
  assert.match(
    rows[0].textContent,
    /July 9, 2027.*Venue check needs review.*Enter both start and end times/,
  );
  assert.match(
    rows[1].textContent,
    /July 10, 2027.*Resolve the services issue/,
  );
  assert.match(rows[2].textContent, /PlanningResolve alternative dates/);
  assert.match(rows[3].textContent, /QuoteSend a revised quote/);
  assert.doesNotMatch(document.body.textContent, /Quote v3|Review prices/);
  assert.equal(budgetReview().disabled, true);
  assert.equal(confirmButton().disabled, true);
  assert.equal(
    document.getElementById(confirmButton().getAttribute("aria-describedby"))
      .textContent,
    "Finish the booking review first.",
  );

  await click("Review Jul 9");
  await click("Review Jul 10");
  await click("Open Planning");
  await click("Open Quotes");
  assert.deepEqual(targets, [
    ["planning", "day-1"],
    ["planning", "day-2"],
    ["planning", undefined],
    ["quotes"],
  ]);
});

test("budget review persists before confirming every day against the saved revision", async () => {
  const requests = [];
  let finishBudgetSave;
  let loads = 0;
  let changeCount = 0;
  let openedQuotes = false;
  let state = bookingState();
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;

    assert.equal(options.headers["X-Organizer-Id"], organizerSlug);
    assert.equal(options.credentials, "include");

    if (options.method === "GET") {
      assert.equal(path, confirmationPath);
      loads += 1;

      return Response.json(state);
    }

    requests.push([options.method, path, JSON.parse(options.body)]);

    if (path === `${confirmationPath}/budget`) {
      await new Promise((resolve) => {
        finishBudgetSave = resolve;
      });

      return Response.json(state);
    }

    assert.equal(path, confirmationPath);

    return Response.json(
      bookingState({
        canConfirm: false,
        readOnly: true,
        budget: state.budget,
        brief: bookedHandoff(),
      }),
    );
  };

  const props = {
    onChange() {
      changeCount += 1;
    },
    onOpenQuotes() {
      openedQuotes = true;
    },
  };

  await renderBooking("review", props);

  const headings = [...document.querySelectorAll(".confirmation-grid h2")];

  assert.deepEqual(
    headings.map((heading) => heading.textContent),
    ["Booking review", "Budget"],
  );
  assert.match(document.body.textContent, /All 2 days checked/);
  assert.match(document.body.textContent, /Agreed₱1,300\.25Quote v3₱1,500\.00/);
  assert.match(
    document.body.textContent,
    /exceeds the agreed budget by ₱199\.75/,
  );
  assert.equal(budgetReview().checked, false);
  assert.equal(confirmButton().disabled, true);
  assert.equal(
    document.getElementById(confirmButton().getAttribute("aria-describedby"))
      .textContent,
    "Review the budget first.",
  );
  await click("Review prices");
  assert.equal(openedQuotes, true);

  await act(async () => budgetReview().click());
  assert.equal(budgetReview().disabled, true);
  assert.equal(confirmButton().disabled, true);
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /Saving budget review/,
  );

  // A shell refresh arriving during the POST waits for the write result.
  await renderBooking("review", { ...props, refreshVersion: 1 });
  assert.equal(loads, 1);
  assert.equal(budgetReview().checked, false);
  assert.equal(confirmButton().disabled, true);

  state = bookingState({
    canConfirm: true,
    budget: { ...state.budget, reviewed: true, revision: "budget-2" },
  });
  await act(async () => finishBudgetSave());
  assert.equal(loads, 2);
  assert.equal(budgetReview().checked, true);
  assert.equal(confirmButton().disabled, false);
  assert.equal(changeCount, 1);

  await click("Confirm 2 days");
  assert.deepEqual(requests, [
    [
      "POST",
      `${confirmationPath}/budget`,
      {
        quotationId: bookingQuote.id,
        budgetRevision: "budget-1",
        reviewed: true,
      },
    ],
    [
      "POST",
      confirmationPath,
      {
        quotationId: bookingQuote.id,
        budgetRevision: "budget-2",
      },
    ],
  ]);
  assert.equal(changeCount, 2);
  assert.equal(document.activeElement.textContent, "Booking confirmed");
});

test("budget comparison accepts exact PHP amounts and preserves other budget text", async () => {
  for (const [agreed, display, currency, warns] of [
    ["₱1,300.25", "₱1,300.25", "PHP", true],
    ["1300.25", "₱1,300.25", "PHP", true],
    ["800–1,200", "800–1,200", "PHP", false],
    ["USD 1,300", "USD 1,300", "PHP", false],
    ["PHP 1,30.25", "PHP 1,30.25", "PHP", false],
    ["PHP 1,300.25", "₱1,300.25", "USD", false],
    [null, "Not provided", "PHP", false],
  ]) {
    globalThis.fetch = async () =>
      Response.json(
        bookingState({
          currentQuote: { ...bookingQuote, currency },
          budget: { agreed, reviewed: false, revision: "budget-1" },
        }),
      );
    await renderBooking(`budget:${agreed}:${currency}`);
    assert.equal(
      document.querySelector(".confirmation-facts dd").textContent,
      display,
    );
    assert.equal(
      !!document.querySelector(".confirmation-budget-warning"),
      warns,
    );
  }
});

test("loading and a failed budget write recover with refreshed server state", async () => {
  let resolveLoad;
  let loads = 0;
  let posts = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === "POST") {
      posts += 1;
      assert.equal(new URL(url).pathname, `${confirmationPath}/budget`);

      return Response.json(
        { error: "Budget changed. Refresh and review again." },
        { status: 409 },
      );
    }

    assert.equal(new URL(url).pathname, confirmationPath);
    loads += 1;

    if (loads === 1)
      return new Promise((resolve) => {
        resolveLoad = resolve;
      });

    if (loads === 2) return Response.json(bookingState());

    return Response.json(
      bookingState({
        budget: {
          agreed: "PHP 1,700",
          reviewed: false,
          revision: "budget-new",
        },
      }),
    );
  };
  await renderBooking("recovery");

  assert.match(
    document.querySelector('[role="status"]').textContent,
    /Loading confirmation/,
  );
  await act(async () =>
    resolveLoad(
      Response.json({ error: "Unable to load booking." }, { status: 503 }),
    ),
  );
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Unable to load booking/,
  );
  await click("Try again");
  assert.equal(document.querySelector('[role="alert"]'), null);

  await act(async () => budgetReview().click());
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Budget changed/,
  );
  assert.equal(budgetReview().checked, false);
  assert.equal(budgetReview().disabled, true);
  assert.equal(confirmButton().disabled, true);

  await click("Refresh");
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.match(document.body.textContent, /Agreed₱1,700\.00/);
  assert.equal(budgetReview().disabled, false);
  assert.equal(posts, 1);
});

test("read-only bookings hide mutations and preserve preparation access for accepted bookings", async () => {
  globalThis.fetch = async () =>
    Response.json(
      bookingState({
        readOnly: true,
        // Even a retained quotation and stale capability cannot enable writes.
        canConfirm: true,
        budget: { agreed: "PHP 1,300", reviewed: true, revision: "budget-1" },
      }),
    );

  for (const accepted of [true, false]) {
    await renderBooking(`terminal:${accepted}`, { accepted, preparationHref });
    assert.equal(
      document.querySelector("h2").textContent,
      accepted ? "Booking confirmed" : "Inquiry closed",
    );
    assert.equal(budgetReview(), null);
    assert.equal(confirmButton(), undefined);
    assert.equal(
      document.querySelector("a")?.getAttribute("href"),
      accepted ? preparationHref : undefined,
    );
  }
});
