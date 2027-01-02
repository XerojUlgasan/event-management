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
  dayCount: 2,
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
  dayCount: 1,
  version: 2,
  status: "superseded",
  amountMinor: 87450,
};

const legacy = {
  ...sent,
  id: "older-version",
  inquiryId: "second-booking",
  dayCount: 1,
  version: 1,
  status: "sent",
  amountMinor: 100000,
};

const savedDay = {
  id: "saved-day",
  eventDayId: "day-1",
  eventDate: "2099-07-08",
  guestCount: 75,
  startsAt: "2099-07-08T10:15:00+08:00",
  endsAt: "2099-07-08T17:00:00+08:00",
  setup: null,
  items: [],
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

function detail(quotation, fields = {}) {
  return {
    ...quotation,
    expiresAt: null,
    expiredAt: null,
    customerResponse: null,
    withdrawnAt: null,
    downPaymentMinor: null,
    payment: {
      required: false,
      paidMinor: 0,
      appliedCreditMinor: 0,
      balanceMinor: quotation.amountMinor,
      dueMinor: 0,
    },
    conversationId,
    previousVersion: null,
    supersededAt: null,
    days: [{ ...savedDay, totalAmountMinor: quotation.amountMinor }],
    ...fields,
  };
}

test("groups bookings and keeps delayed responses out of the inline receipt", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-09T05:00:00.000Z"),
  });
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
            ? { totalBookings: 2, quotations: [legacy], nextCursor: null }
            : {
                totalBookings: 2,
                quotations: [sent, replaced],
                nextCursor: "page-two",
              },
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
            expiresAt: "2026-12-11T06:30:00.000Z",
            downPaymentMinor: 50000,
            payment: {
              required: true,
              paidMinor: 30000,
              appliedCreditMinor: 20000,
              dueMinor: 0,
              balanceMinor: 100000,
            },
            days: [
              {
                ...savedDay,
                totalAmountMinor: 80000,
                revisionReason: "Updated guest count",
                items: [
                  {
                    id: "service-line",
                    type: "service",
                    serviceId: "music",
                    name: "Live Acoustic Duo",
                    description: "Long service description",
                    totalHours: 2,
                    quantity: 2,
                    unitPriceMinor: 25000,
                    amountMinor: 50000,
                    sortOrder: 0,
                  },
                  {
                    id: "guest-line",
                    type: "service",
                    serviceId: "music",
                    part: "guests",
                    name: "Extra guests",
                    description: "Long add-on description",
                    quantity: 4,
                    unitPriceMinor: 5000,
                    amountMinor: 20000,
                    sortOrder: 1,
                  },
                  {
                    id: "hour-line",
                    type: "service",
                    serviceId: "music",
                    part: "hours",
                    name: "Extra hour",
                    quantity: 1,
                    unitPriceMinor: 10000,
                    amountMinor: 10000,
                    sortOrder: 2,
                  },
                ],
              },
              {
                ...savedDay,
                id: "second-day",
                eventDate: "2099-07-09",
                totalAmountMinor: 70000,
              },
            ],
          }),
        );
      case `${listPath}/${replaced.id}`:
        return Response.json(
          detail(replaced, {
            downPaymentMinor: 20000,
            payment: {
              required: false,
              dueMinor: 0,
              paidMinor: 0,
              appliedCreditMinor: 0,
              balanceMinor: 67450,
            },
            days: [
              {
                ...savedDay,
                totalAmountMinor: replaced.amountMinor,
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

        return Response.json(
          detail(legacy, {
            conversationId: null,
            downPaymentMinor: 30000,
            payment: {
              required: true,
              paidMinor: 0,
              appliedCreditMinor: 0,
              dueMinor: 30000,
              balanceMinor: 70000,
            },
          }),
        );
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

  const receipt = () =>
    document.querySelector('aside[aria-label="Quotation details"]');

  assert.equal(document.querySelectorAll("article").length, 1);
  assert.match(document.body.textContent, /2 bookings.*Jul082099.*2 days/);
  assert.ok(!document.querySelector("dialog"));
  assert.match(receipt().textContent, /Loading…/);
  const previous = await click("Version 2 for");
  await act(async () => resolveDelayed());
  assert.ok(document.activeElement === previous);
  assert.equal(previous.getAttribute("aria-pressed"), "true");
  assert.match(receipt().textContent, /Version 2.*Superseded/);
  assert.match(receipt().textContent, /Jul 8, 2099/);
  assert.match(receipt().textContent, /Early planning discount.*−₱125\.50/);
  assert.match(receipt().textContent, /Original expiryNo expiry/);
  assert.match(
    receipt().textContent,
    /Quoted down payment.*₱200.00.*Balance at the time.*₱874.50/,
  );
  assert.doesNotMatch(
    receipt().textContent,
    /Down payment due|Down payment received/,
  );
  assert.equal(
    receipt().querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${inquiryId}&panel=planning&eventDayId=day-1`,
  );
  assert.equal(
    receipt().querySelectorAll("a")[1].getAttribute("href"),
    `${workspaceHref}/messages?conversation=${conversationId}`,
  );

  await click("View latest version");
  assert.equal(receipt().querySelectorAll("details[open]").length, 2);
  assert.match(
    receipt().textContent,
    /Version 3.*Expiryin 2 days.*Day 1.*₱800.00.*Day 2.*₱700.00/,
  );
  assert.match(
    receipt().textContent,
    /Down payment received.*−₱500.00.*Prior payment applied.*₱200.00.*Paid on this version.*₱300.00.*Remaining balance.*₱1,000.00/,
  );
  assert.doesNotMatch(
    receipt().textContent,
    /Updated guest count|Revision of version|description|PHT/,
  );
  assert.match(receipt().textContent, /Live Acoustic Duo2 hr × ₱250₱500.00/);
  assert.match(receipt().textContent, /Extra guests4 × ₱50/);
  assert.match(receipt().textContent, /Extra hour1 hr × ₱100/);
  assert.equal(
    receipt().querySelectorAll(".quotation-summary-identity svg").length,
    3,
  );
  assert.equal(
    receipt().querySelectorAll(".quotation-summary-extra").length,
    2,
  );
  assert.equal(sentOpens, 2);
  await click("Next");
  assert.match(receipt().textContent, /Quotation not found/);
  await click("Try again");
  assert.match(
    receipt().textContent,
    /Down payment due.*₱300.00.*Total still unpaid.*₱1,000.00.*After down payment.*₱700.00/,
  );
  assert.equal(receipt().querySelectorAll("a").length, 1);
  await click("Previous");
  assert.match(receipt().textContent, /Version 3.*in 2 days/);
  assert.doesNotMatch(receipt().textContent, /Updated guest count/);
  assert.equal(sentOpens, 3);
  assert.equal(window.location.search, "?existing=1");
  await act(async () => root.render(null));
});

test("expiry uses one relative unit and updates across the deadline", async (t) => {
  const { QuotationReceipt } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerQuotations.tsx",
  );
  const now = Date.parse(sentAt);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  const expiry = () => document.querySelector(".date-limit time");

  for (const [delta, expected] of [
    [365 * day, "in 1 year"],
    [-62 * day, "2 months ago"],
    [17 * day, "in 2 weeks"],
    [-day, "1 day ago"],
    [hour, "in 1 hour"],
    [-95 * minute, "1 hour ago"],
    [59 * minute, "in 59 minutes"],
    [2000, "in 2 seconds"],
  ]) {
    const expiresAt = new Date(now + delta).toISOString();
    const quote = detail(sent, { expiresAt, previousVersion: 2 });
    await act(async () =>
      root.render(createElement(QuotationReceipt, { quote, workspaceHref })),
    );
    assert.equal(expiry().textContent, expected);
    assert.equal(expiry().getAttribute("datetime"), expiresAt);
    assert.doesNotMatch(document.body.textContent, /Revision of version/);
  }

  await act(async () => t.mock.timers.tick(2000));
  assert.equal(expiry().textContent, "now");
  await act(async () => t.mock.timers.tick(3000));
  assert.equal(expiry().textContent, "3 seconds ago");

  for (const [days, before, after] of [
    [30, "4 weeks ago", "1 month ago"],
    [365, "12 months ago", "1 year ago"],
  ]) {
    const expiresAt = new Date(Date.now() - days * day + minute).toISOString();
    const quote = detail(sent, { expiresAt });
    await act(async () =>
      root.render(createElement(QuotationReceipt, { quote, workspaceHref })),
    );
    assert.equal(expiry().textContent, before);
    await act(async () => t.mock.timers.tick(minute));
    assert.equal(expiry().textContent, after);
  }

  await act(async () => root.render(null));
});

test("receipt distinguishes updates, deadline expiry and replacement", async (t) => {
  const { QuotationReceipt } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerQuotations.tsx",
  );
  const now = Date.parse(sentAt);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });

  const deadline = new Date(now + 1000).toISOString();

  const render = async (quote, replacedBy) =>
    act(async () =>
      root.render(
        createElement(QuotationReceipt, { quote, workspaceHref, replacedBy }),
      ),
    );

  await render(
    detail(sent, {
      expiresAt: deadline,
      downPaymentMinor: 30000,
      payment: {
        required: true,
        paidMinor: 0,
        appliedCreditMinor: 0,
        balanceMinor: sent.amountMinor - 30000,
        dueMinor: 30000,
      },
    }),
  );
  assert.equal(
    document.querySelector(".receipt-top .chip").textContent,
    "Sent",
  );
  await act(async () => t.mock.timers.tick(1001));
  assert.equal(
    document.querySelector(".receipt-top .chip").textContent,
    "Expired",
  );
  assert.match(document.querySelector(".revision").textContent, /^Expired on/);
  assert.match(
    document.querySelector(".payblock").textContent,
    /Quoted down payment.*₱300.00/,
  );
  assert.doesNotMatch(
    document.querySelector(".payblock").textContent,
    /Down payment due/,
  );

  await render(
    detail(
      { ...sent, status: "outdated" },
      { expiredAt: deadline, expiresAt: deadline },
    ),
  );
  assert.equal(
    document.querySelector(".receipt-top .chip").textContent,
    "Outdated",
  );
  assert.match(
    document.querySelector(".revision").textContent,
    /^Booking plan changed on/,
  );

  await render(
    detail(replaced, { supersededAt: deadline, expiresAt: deadline }),
    3,
  );
  assert.match(
    document.querySelector(".revision").textContent,
    /^Replaced by version 3 on/,
  );

  const accepted = detail(sent, {
    customerResponse: "accepted",
    expiresAt: deadline,
  });
  await render(accepted);
  assert.equal(
    document.querySelector(".receipt-top .chip").textContent,
    "Sent",
  );
  assert.equal(Boolean(document.querySelector(".revision")), false);

  await act(async () => root.render(null));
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
  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers["X-Organizer-Id"], organizerSlug);

    const { pathname, searchParams } = new URL(url);

    switch (pathname) {
      case "/v1/organizer-operations/conversation-inbox":
        return Response.json({
          items: [],
          counts: {},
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
        assert.equal(searchParams.get("eventDayId"), null);
        assert.equal(searchParams.get("quotationId"), replaced.id);

        return Response.json({
          bookingRequestId: inquiryId,
          currentOffer: null,
          quotations: [
            {
              id: replaced.id,
              bookingRequestId: inquiryId,
              version: replaced.version,
              status: "superseded",
              totalAmountMinor: 87450,
              downPaymentMinor: null,
              days: [
                {
                  ...savedDay,
                  totalAmountMinor: 75000,
                  items: [
                    {
                      id: "commercial-photography",
                      type: "service",
                      name: "Photography",
                      description: "Photography offer",
                      serviceId: "photography",
                      totalHours: 4,
                      amountMinor: 75000,
                    },
                  ],
                },
                {
                  ...savedDay,
                  id: "saved-day-two",
                  eventDayId: "day-2",
                  eventDate: "2099-07-09",
                  totalAmountMinor: 12450,
                },
              ],
            },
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
  assert.equal(dialog.querySelectorAll(".bq-day").length, 2);
  assert.match(dialog.textContent, /Photography.*4 hours.*Photography offer/);
  assert.match(dialog.textContent, /₱750/);
  assert.ok(!dialog.querySelector(".quotation-customer-actions"));
});

test("quotation list refreshes deposit coverage at the deadline", async (t) => {
  await act(async () => root.render(null));
  const now = Date.parse(sentAt);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const deadline = new Date(now + 1000).toISOString();
  const quotations = [
    { ...sent, displayExpiresAt: deadline },
    { ...replaced, displayExpiresAt: null },
    { ...legacy, displayExpiresAt: deadline },
  ];
  let listReads = 0;
  let receiptReads = 0;
  let resolveRefresh;

  globalThis.fetch = async (url) => {
    const { pathname } = new URL(url);

    if (pathname === listPath) {
      const page = { totalBookings: 2, quotations, nextCursor: null };

      if (++listReads === 1) return Response.json(page);

      return new Promise((resolve) => {
        resolveRefresh = () =>
          resolve(
            Response.json({
              ...page,
              quotations: [
                { ...sent, displayExpiresAt: null },
                replaced,
                quotations[2],
              ],
            }),
          );
      });
    }

    assert.equal(pathname, `${listPath}/${sent.id}`);
    receiptReads++;

    const paid = receiptReads > 1;

    return Response.json(
      detail(sent, {
        expiresAt: deadline,
        customerResponse: "accepted",
        downPaymentMinor: 50_000,
        payment: {
          ...detail(sent).payment,
          required: true,
          paidMinor: paid ? 50_000 : 0,
          dueMinor: paid ? 0 : 50_000,
          balanceMinor: 100_000,
        },
      }),
    );
  };

  try {
    await act(async () =>
      root.render(
        createElement(Operations, {
          section: "quotations",
          organizerSlug,
          workspaceHref,
        }),
      ),
    );

    const statuses = () =>
      [...document.querySelectorAll(".list .chip")].map(
        (chip) => chip.textContent,
      );

    const latest = () =>
      document.querySelector(".list button").getAttribute("aria-label");

    assert.deepEqual(statuses(), ["Sent", "Superseded", "Sent"]);
    assert.match(latest(), /, Sent, /);
    const receipt = document.querySelector(".receipt");
    assert.equal(receipt.querySelector(".chip").textContent, "Sent");
    assert.match(receipt.textContent, /Down payment due/);

    await act(async () => t.mock.timers.tick(1000));

    assert.deepEqual(statuses(), ["Sent", "Superseded", "Sent"]);
    assert.equal(listReads, 2);
    await act(async () => resolveRefresh());

    assert.deepEqual(statuses(), ["Sent", "Superseded", "Expired"]);
    assert.match(latest(), /, Sent, /);
    assert.match(
      document
        .querySelectorAll(".list article > button")[1]
        .getAttribute("aria-label"),
      /, Expired, /,
    );
    assert.equal(
      document.querySelector(".list button").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(receipt.querySelector(".chip").textContent, "Sent");
    assert.match(receipt.textContent, /Down payment received/);
    assert.equal(receiptReads, 2);
    assert.equal(listReads, 2);
  } finally {
    await act(async () => root.render(null));
  }
});
