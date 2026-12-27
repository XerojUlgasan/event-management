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
    conversationId,
    previousVersion: null,
    supersededAt: null,
    days: [{ ...savedDay, totalAmountMinor: quotation.amountMinor }],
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
            days: [
              {
                ...savedDay,
                totalAmountMinor: sent.amountMinor,
                revisionReason: "Updated guest count",
              },
            ],
          }),
        );
      case `${listPath}/${replaced.id}`:
        return Response.json(
          detail(replaced, {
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
  assert.ok(document.activeElement === opener);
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
  assert.ok(!document.querySelector("dialog"));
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
    /Day 1 · Jul 8, 2099/,
  );
  assert.equal(document.querySelectorAll("dialog a").length, 1);
  await click("Close panel");
  await click("Previous");
  await click("View version 3");
  assert.match(
    document.querySelector("dialog").textContent,
    /Updated guest count.*Revision of version 2/,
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
