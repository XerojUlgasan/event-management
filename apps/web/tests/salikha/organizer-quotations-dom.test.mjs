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
                direction: "deduct",
                description: "Early planning discount",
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
  assert.match(drawer.textContent, /Early planning discount.*−₱125.50/);
  assert.match(drawer.textContent, /10:15 AM – 5:00 PM · Asia\/Manila/);
  assert.equal(
    drawer.querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${inquiryId}`,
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
  assert.match(document.body.textContent, /Legacy unsent/);
  await click("View version 1");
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

test("confirmed handoff renders each pinned date and its private recorded evidence", async () => {
  const { default: ConfirmationPanel } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryConfirmationPanel.tsx",
  );
  const scope = {
    ...historicalScope,
    budget: "PHP 75,000",
    services: ["Styling"],
    days: [
      {
        ...historicalScope.days[0],
        endsAt: "2099-07-08T12:00:00+08:00",
        venueName: "Garden Hall",
        setup: "Indoor",
        services: [{ serviceId: null, name: "Photographer", hours: 2 }],
      },
      {
        ...historicalScope.days[0],
        id: "day-2",
        date: "2099-07-09",
        startsAt: "2099-07-09T20:00:00+08:00",
        endsAt: "2099-07-10T01:00:00+08:00",
        endDate: "2099-07-10",
      },
    ],
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(
      new URL(url).pathname,
      `/v1/organizer-operations/inquiries/${inquiryId}/confirmation`,
    );
    assert.equal(options.headers["X-Organizer-Id"], organizerSlug);

    return Response.json({
      brief: {
        confirmedAt: sentAt,
        evidence: "Signed agreement TEST-17",
        quotation: {
          version: 2,
          baseMinor: 100000,
          totalMinor: 100000,
          items: [],
          scope,
        },
        tasks: [],
      },
    });
  };
  await act(async () =>
    root.render(
      createElement(ConfirmationPanel, {
        organizerId: organizerSlug,
        inquiryId,
        accepted: false,
        preparationHref: `${workspaceHref}/preparation/${inquiryId}`,
        onChange() {},
      }),
    ),
  );

  const rows = [
    ...document.querySelectorAll(".quotation-event-scope > div"),
  ].map((row) => row.textContent);

  assert.ok(rows.includes("BudgetPHP 75,000"));
  assert.ok(
    rows.some(
      (row) =>
        row.includes("Garden Hall") &&
        row.includes("Setup: Indoor") &&
        row.includes("Photographer (2 h)"),
    ),
  );
  assert.ok(rows.includes("Included servicesStyling"));
  assert.ok(rows.some((row) => /Jul 8, 2099.*10:15 AM – 12:00 PM/.test(row)));
  assert.ok(
    rows.some((row) => /Jul 9, 2099.*8:00 PM.*1:00 AM.*Jul 10, 2099/.test(row)),
  );
  assert.ok(
    rows.includes(
      "Recorded confirmation evidence (private)Signed agreement TEST-17",
    ),
  );
  assert.ok(!rows.some((row) => row.includes("5:00 PM")));
  assert.equal(
    document.querySelector("a")?.getAttribute("href"),
    `${workspaceHref}/preparation/${inquiryId}`,
  );
  assert.match(document.querySelector("a").textContent, /Open preparation/);
});

test("confirmation displays server blockers", async () => {
  const { default: ConfirmationPanel } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryConfirmationPanel.tsx",
  );
  globalThis.fetch = async () =>
    Response.json({
      rule: { authority: "owner", evidencePrompt: "Signed agreement" },
      ruleRevision: "rule-1",
      canManageRule: false,
      canConfirm: false,
      blockers: [
        "2027-07-10: Resolve the services issue.",
        "2027-07-09: venue check needs review",
        "2027-07-09: enter both start and end times.",
        "Issue a revised quotation",
      ],
      currentQuote: null,
      brief: null,
    });
  await act(async () =>
    root.render(
      createElement(ConfirmationPanel, {
        organizerId: organizerSlug,
        inquiryId: `${inquiryId}-blocked`,
        accepted: false,
        onChange() {},
      }),
    ),
  );
  const blockers = document.querySelector(".inquiry-confirmation-blockers");
  const days = blockers.querySelectorAll(".confirmation-blocker-days > li");
  assert.equal(days.length, 2);
  assert.match(
    days[0].textContent,
    /Jul 9, 2027.*Venue check needs review.*Enter both start and end times/,
  );
  assert.match(days[1].textContent, /Jul 10, 2027.*Resolve the services issue/);
  assert.match(blockers.textContent, /BookingIssue a revised quotation/);
  assert.match(document.body.textContent, /Issue a revised quotation/);
  assert.match(
    document.body.textContent,
    /Only the business owner can confirm/,
  );
  assert.doesNotMatch(document.body.textContent, /Review booking confirmation/);
});

test("an accepted booking can open preparation without a brief, an unconfirmed inquiry cannot", async () => {
  const { default: ConfirmationPanel } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryConfirmationPanel.tsx",
  );
  globalThis.fetch = async () => Response.json({ brief: null, rule: null });
  const preparationHref = `${workspaceHref}/preparation/${inquiryId}`;

  for (const accepted of [true, false]) {
    await act(async () =>
      root.render(
        createElement(ConfirmationPanel, {
          key: String(accepted),
          organizerId: organizerSlug,
          inquiryId,
          accepted,
          preparationHref,
          onChange() {},
        }),
      ),
    );
    assert.equal(
      document.querySelector("a")?.getAttribute("href"),
      accepted ? preparationHref : undefined,
    );
  }
});
