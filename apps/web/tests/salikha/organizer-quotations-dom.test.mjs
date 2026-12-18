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
  eventDayId: "day-1",
  eventDate: "2099-07-08",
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
  id: "older-version",
  version: 1,
  status: "superseded",
  amountMinor: 100000,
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
    "HTMLDialogElement",
    "Element",
    "Node",
    "Event",
    "MutationObserver",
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

test("pages saved versions and keeps delayed responses out of the next drawer", async () => {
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
          }),
        );
      case `${listPath}/${replaced.id}`:
        return Response.json(
          detail(replaced, {
            scope: historicalScope,
            items: [
              {
                id: "saved-line",
                type: "discount",
                name: "Early planning discount",
                description: null,
                totalHours: null,
                sortOrder: 0,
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
  const opener = await click("View version 3");
  assert.equal(document.querySelector("dialog")?.open, true);
  assert.match(document.querySelector("dialog").textContent, /Loading…/);
  await click("Close panel");
  assert.equal(document.activeElement, opener);
  await click("View version 2");
  await act(async () => resolveDelayed());
  const drawer = document.querySelector("dialog");
  assert.match(drawer.textContent, /Quotation version 2.*Superseded/);
  assert.match(drawer.textContent, /Jul 8, 2099/);
  assert.match(drawer.textContent, /Early planning discount.*-₱125\.50/);
  assert.equal(
    drawer.querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${inquiryId}&panel=planning&eventDayId=day-1`,
  );
  assert.equal(
    drawer.querySelectorAll("a")[1].getAttribute("href"),
    `${workspaceHref}/messages?conversation=${conversationId}`,
  );

  await act(async () =>
    drawer.dispatchEvent(new Event("cancel", { cancelable: true })),
  );
  assert.equal(document.querySelector("dialog"), null);
  await click("Next");
  assert.match(document.body.textContent, /Version 1.*Jul 8, 2099/);
  await click("View version 1");
  assert.match(
    document.querySelector("dialog").textContent,
    /Quotation not found/,
  );
  await click("Try again");
  assert.match(
    document.querySelector("dialog").textContent,
    /Event day · Jul 8, 2099/,
  );
  assert.equal(document.querySelectorAll("dialog a").length, 1);
  await click("Close panel");
  await click("Previous");
  await click("View version 3");
  assert.match(
    document.querySelector("dialog").textContent,
    /Revision of version 2.*Updated guest count/,
  );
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
    eventDayId: "day-1",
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
        assert.equal(searchParams.get("eventDayId"), "day-1");
        assert.equal(searchParams.get("quotationId"), null);

        return Response.json({
          eventDayId: "day-1",
          currentOffer: null,
          quotations: [
            detail(replaced, {
              eventDayId: "day-1",
              scope,
              totalAmountMinor: replaced.amountMinor,
              supersededAt: sentAt,
              items: [
                {
                  id: "commercial-photography",
                  type: "service",
                  name: "Photography",
                  description: "Photography offer",
                  serviceId: service.serviceId,
                  totalHours: 4,
                  sortOrder: 0,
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
  assert.equal(dialog.querySelectorAll(".quotation-summary-line").length, 1);
  assert.match(dialog.textContent, /Photography.*4 hours.*Photography offer/);
  assert.match(dialog.textContent, /₱750\.00/);
  assert.equal(
    dialog.querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${inquiryId}&panel=planning&eventDayId=day-1`,
  );
});

test("selected day history pages independently and ignores delayed previous-day responses", async () => {
  const { NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  );
  const { Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
  );

  const quote = (id, version, day) => ({
    id,
    version,
    eventDayId: day,
    status: version === 3 ? "sent" : "superseded",
    sentAt,
    createdAt: sentAt,
    totalAmountMinor: version * 10000,
    items: [],
  });

  const calls = [];
  let resolveOld;
  globalThis.fetch = async (url) => {
    const { searchParams } = new URL(url);
    const day = searchParams.get("eventDayId");
    const cursor = searchParams.get("cursor");
    calls.push([day, cursor]);

    if (day === "day-1" && cursor === "slow")
      return new Promise((resolve) => {
        resolveOld = resolve;
      });

    if (day === "day-1")
      return Response.json({
        eventDayId: day,
        currentOffer: quote("current", 3, day),
        quotations: [quote("previous", 2, day)],
        nextCursor: "slow",
      });

    return Response.json({
      eventDayId: day,
      currentOffer: { ...quote("other", 3, day), totalAmountMinor: 45000 },
      quotations: [],
      nextCursor: null,
    });
  };
  async function render(day) {
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(Quotations, {
            bookingId: inquiryId,
            organizerId: organizerSlug,
            eventDayId: day,
            bookingStatus: "accepted",
            admin: true,
            readOnly: true,
          }),
        ),
      ),
    );
  }
  await render("day-1");
  assert.match(document.body.textContent, /Version 2.*Superseded/);
  assert.equal(
    [...document.querySelectorAll("button")].some((b) =>
      /Revise this offer/.test(b.textContent),
    ),
    false,
  );
  await click("Next");
  await render("day-2");
  await act(async () =>
    resolveOld(
      Response.json({
        eventDayId: "day-1",
        currentOffer: null,
        quotations: [quote("old", 1, "day-1")],
        nextCursor: null,
      }),
    ),
  );
  assert.match(document.body.textContent, /Quote total · Version 3/);
  assert.match(document.body.textContent, /₱450\.00/);
  assert.doesNotMatch(
    document.body.textContent,
    /Version 1|Version 2|₱300\.00/,
  );
  assert.deepEqual(calls, [
    ["day-1", null],
    ["day-1", "slow"],
    ["day-2", null],
  ]);
});

test("quotation preparation is limited to writable organizer roles", async () => {
  const { NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  );
  const { Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
  );
  globalThis.fetch = async () =>
    Response.json({
      eventDayId: "day-1",
      currentOffer: null,
      quotations: [],
      nextCursor: null,
    });

  for (const [admin, readOnly, expected] of [
    [true, false, true],
    [true, true, false],
    [false, false, false],
  ]) {
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(Quotations, {
            bookingId: inquiryId,
            organizerId: organizerSlug,
            eventDayId: "day-1",
            bookingStatus: "accepted",
            admin,
            readOnly,
          }),
        ),
      ),
    );

    const prepare = [...document.querySelectorAll("button")].some(
      (button) => button.textContent.trim() === "Prepare quotation",
    );

    assert.equal(prepare, expected, `admin=${admin}, readOnly=${readOnly}`);
  }
});

const confirmationPath = `/v1/organizer-operations/inquiries/${inquiryId}/confirmation`;

const preparationHref = `${workspaceHref}/preparation/${inquiryId}`;

const bookingQuote = {
  id: sent.id,
  eventDayId: "day-1",
  version: sent.version,
  status: "sent",
  currency: "PHP",
  terms: null,
  previousQuotationId: null,
  revisionReason: null,
  createdAt: sentAt,
  updatedAt: sentAt,
  sentAt,
  supersededAt: null,
  items: [],
  totalAmountMinor: sent.amountMinor,
};

function bookingState(fields = {}) {
  return {
    eventDayId: "day-1",
    canConfirm: false,
    readOnly: false,
    blockers: [],
    currentQuote: bookingQuote,
    brief: null,
    ...fields,
  };
}

function bookedHandoff(fields = {}) {
  return {
    confirmedAt: sentAt,
    timeZone: "Asia/Manila",
    day: {
      id: "day-1",
      date: "2099-07-08",
      startsAt: "2099-07-08T02:15:00Z",
      endsAt: "2099-07-08T04:00:00Z",
      endDate: "2099-07-08",
      status: "scheduled",
    },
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
        eventDayId: "day-1",
        onChange() {},
        ...props,
      }),
    ),
  );
}

function confirmButton() {
  return [...document.querySelectorAll("button")].find(
    (button) => button.textContent.trim() === "Confirm day",
  );
}

test("confirmed day shows its pinned quote and handoff", async () => {
  globalThis.fetch = async (url) => {
    assert.equal(new URL(url).searchParams.get("eventDayId"), "day-1");

    return Response.json(
      bookingState({
        readOnly: true,
        currentQuote: null,
        brief: bookedHandoff({
          tasks: [{ action: "Confirm venue access", dueOn: "2099-07-06" }],
        }),
      }),
    );
  };
  await renderBooking("confirmed", { preparationHref });
  assert.match(document.body.textContent, /Day confirmed/);
  assert.match(
    document.body.textContent,
    /2099-07-08.*Quote version 3.*₱1,500\.00/,
  );
  assert.match(document.body.textContent, /Confirm venue access.*2099-07-06/);
  assert.equal(
    document.querySelector("a").getAttribute("href"),
    preparationHref,
  );
  assert.equal(confirmButton(), undefined);
});

test("selected-day blockers route to planning and quotations", async () => {
  const targets = [];
  globalThis.fetch = async () =>
    Response.json(
      bookingState({
        currentQuote: null,
        blockers: [
          { kind: "day", message: "Enter start and end times." },
          { kind: "planning", message: "Review venue." },
          { kind: "quote", message: "Send a quotation." },
          { kind: "review", message: "Resolve quote review." },
        ],
      }),
    );
  await renderBooking("blocked", {
    onOpenPlanning: (day) => targets.push(["planning", day]),
    onOpenQuotes: () => targets.push(["quotes"]),
  });
  const rows = [...document.querySelectorAll(".inquiry-confirmation li")];
  assert.deepEqual(
    rows.map((row) => row.textContent),
    [
      "Enter start and end times.",
      "Review venue.",
      "Send a quotation.",
      "Resolve quote review.",
    ],
  );
  assert.equal(confirmButton().disabled, true);
  await click("Open planning");
  await click("Open quotations");
  assert.deepEqual(targets, [["planning", "day-1"], ["quotes"]]);
});

test("confirming one day pins its quote and keeps the other day independently confirmable", async () => {
  let resolvePost;
  const requests = [];
  const changes = [];
  const otherQuote = {
    ...bookingQuote,
    id: "other-quote",
    eventDayId: "day-2",
    version: 1,
    totalAmountMinor: 300000,
  };
  let firstDayState = bookingState({ canConfirm: true });
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, confirmationPath);
    assert.equal(options.headers["X-Organizer-Id"], organizerSlug);

    if (options.method === "GET") {
      const day = parsed.searchParams.get("eventDayId");

      if (day === "day-1") return Response.json(firstDayState);

      assert.equal(day, "day-2");

      return Response.json(
        bookingState({
          eventDayId: day,
          canConfirm: true,
          currentQuote: otherQuote,
        }),
      );
    }

    requests.push(JSON.parse(options.body));

    return new Promise((resolve) => {
      resolvePost = resolve;
    });
  };
  await renderBooking("review", {
    onChange: (confirmed) => changes.push(confirmed),
  });
  await click("Confirm day");
  assert.equal(confirmButton().disabled, true);
  await act(async () => confirmButton().click());
  assert.deepEqual(requests, [
    { eventDayId: "day-1", quotationId: bookingQuote.id },
  ]);
  firstDayState = bookingState({
    readOnly: true,
    currentQuote: null,
    brief: bookedHandoff(),
  });
  await act(async () => resolvePost(Response.json(firstDayState)));
  assert.deepEqual(changes, [true]);
  assert.match(document.body.textContent, /Day confirmed.*Quote version 3/);

  await renderBooking("review", { eventDayId: "day-2" });
  assert.match(
    document.body.textContent,
    /Current quote: version 1.*₱3,000\.00/,
  );
  assert.doesNotMatch(
    document.body.textContent,
    /Day confirmed|Quote version 3/,
  );
  assert.equal(confirmButton().disabled, false);

  await renderBooking("review");
  assert.match(document.body.textContent, /Day confirmed.*Quote version 3/);
  assert.equal(confirmButton(), undefined);
  assert.equal(requests.length, 1);
});

test("failed loading and confirmation recover from refreshed server state", async () => {
  let resolveLoad;
  let loads = 0;
  const requests = [];
  const refreshed = { ...bookingQuote, id: "new-quote", version: 4 };
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, confirmationPath);

    if (options.method === "POST") {
      requests.push(JSON.parse(options.body));

      return requests.length === 1
        ? Response.json({ error: "Quote changed" }, { status: 409 })
        : Response.json(
            bookingState({
              readOnly: true,
              currentQuote: null,
              brief: bookedHandoff({ quotation: refreshed }),
            }),
          );
    }

    loads++;

    if (loads === 1)
      return new Promise((resolve) => {
        resolveLoad = resolve;
      });

    return Response.json(
      bookingState({
        canConfirm: true,
        currentQuote: loads > 2 ? refreshed : bookingQuote,
      }),
    );
  };
  await renderBooking("recovery");
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /Loading confirmation/,
  );
  await act(async () =>
    resolveLoad(Response.json({ error: "Unable to load" }, { status: 503 })),
  );
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Unable to load/,
  );
  await click("Retry");
  assert.equal(confirmButton().disabled, false);
  await click("Confirm day");
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Quote changed/,
  );
  assert.match(document.body.textContent, /Current quote: version 4/);
  assert.equal(requests.length, 1);
  await click("Retry");
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.match(document.body.textContent, /Current quote: version 4/);
  await click("Confirm day");
  assert.match(document.body.textContent, /Day confirmed.*Quote version 4/);
  assert.deepEqual(requests, [
    { eventDayId: "day-1", quotationId: bookingQuote.id },
    { eventDayId: "day-1", quotationId: refreshed.id },
  ]);
});

test("read-only day cannot be confirmed and retains preparation access", async () => {
  globalThis.fetch = async () =>
    Response.json(bookingState({ readOnly: true, canConfirm: false }));
  await renderBooking("readonly", { preparationHref });
  assert.equal(confirmButton().disabled, true);
  assert.equal(
    document.querySelector("a").getAttribute("href"),
    preparationHref,
  );
});
