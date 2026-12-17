import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const inquiryPath = "/v1/organizer-operations/inquiries/inquiry";
const sentAt = "2026-12-04T04:00:00.000Z";
const serviceId = "256e40c7-4ffa-46ae-a0a9-f0b014494f8c";
const firstDayId = "4980a390-f405-4d5d-b615-e125bac3e80a";
const nextDayId = "b4302c2c-bad0-472c-9cf9-1f0d38687f9d";

const day = {
  id: firstDayId,
  date: "2099-07-08",
  startsAt: "2099-07-08T10:15:00+08:00",
  endsAt: "2099-07-08T17:00:00+08:00",
  endDate: "2099-07-08",
  venueId: null,
  venueName: "Garden Hall",
  venueDetails: null,
  setup: "Outdoor setup",
  services: [{ serviceId, name: "Sound system", hours: 4 }],
};

const scope = {
  eventType: "Wedding",
  days: [
    day,
    { ...day, id: nextDayId, date: "2099-07-09", startsAt: null, endsAt: null },
  ],
  timeZone: "Asia/Manila",
  guestCount: 50,
  packageName: "Garden package",
  agreedPackageName: null,
  budget: "4,000",
  services: ["Chairs"],
  commitments: null,
  terms: null,
};

const booking = {
  id: "inquiry",
  updatedAt: "booking-1",
  status: "under_review",
  eventType: "Wedding",
  packageId: "package",
  inquiryDetails: { contact: {} },
  requestedServices: [],
};

const organizer = { id: "organizer", slug: "organizer" };

const addon = {
  id: serviceId,
  direction: "add",
  kind: "addition",
  amountMinor: 100000,
  serviceId,
  description: "Sound system",
  addon: {
    totalHours: 4,
    source: { packageId: "package", addonId: serviceId },
  },
};

let browser,
  server,
  cache,
  act,
  createElement,
  root,
  NotificationProvider,
  InquiryQuotations,
  Quotations;
let preparation, currentOffer, quotations, requestLog;
const nativeFetch = globalThis.fetch;

before(async () => {
  browser = new Window({ url: "http://localhost/app/organizers/organizer" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "MutationObserver",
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
  cache = await mkdtemp(join(tmpdir(), "inquiry-quote-arrangements-"));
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
  ({ NotificationProvider } = await server.ssrLoadModule(
    "/@fs" +
      fileURLToPath(
        new URL(
          "../../../../packages/ui/src/molecules/NotificationProvider.tsx",
          import.meta.url,
        ),
      ),
  ));
  ({ InquiryQuotations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryQuotations.tsx",
  ));
  ({ Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
  ));
});

after(async () => {
  if (root) await act(async () => root.unmount());

  globalThis.fetch = nativeFetch;
  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

function renderQuote(Component, props) {
  root.render(
    createElement(NotificationProvider, null, createElement(Component, props)),
  );
}

function mockApi() {
  currentOffer = null;
  quotations = [];
  requestLog = [];
  preparation = {
    scope: structuredClone(scope),
    draft: null,
    bookingRequestId: booking.id,
    baseAmountMinor: 250000,
    packageId: "package",
    expectedBookingUpdatedAt: booking.updatedAt,
    expectedPackageUpdatedAt: "package-1",
    expectedScopeRevision: "scope-1",
    expectedPricingRevision: "pricing-1",
    currentOffer: null,
    items: [addon],
  };

  globalThis.fetch = async (url, options) => {
    const { pathname, search } = new URL(url);
    const input = options.body ? JSON.parse(options.body) : null;

    requestLog.push({ pathname, search, input });

    switch (pathname) {
      case inquiryPath:
        return Response.json({ bookingRequest: booking });
      case inquiryPath + "/package":
        return Response.json({
          package: preparation.packageId
            ? { id: "package", sections: [], packageType: "catalog" }
            : null,
          bookingUpdatedAt: booking.updatedAt,
        });
      case inquiryPath + "/quotations":
        return Response.json({ quotations, currentOffer, nextCursor: null });
      case inquiryPath + "/quotations/prepare":
        return Response.json({ preparation });
      case inquiryPath + "/quotations/draft":
        preparation.draft = {
          revision: "draft-1",
          items: input.items,
          terms: input.terms,
          revisionReason: input.revisionReason,
        };

        return Response.json({ draft: preparation.draft });
      case inquiryPath + "/quotations/send": {
        const items = [
          ...preparation.items.filter(
            (item) => item.addon || (item.type && item.type !== "adjustment"),
          ),
          ...input.items,
        ];

        const quotation = {
          id: input.requestId,
          version: quotations.length + 1,
          status: "sent",
          baseAmountMinor: preparation.baseAmountMinor,
          totalAmountMinor: items.reduce(
            (total, item) =>
              total +
              (item.direction === "add" ? item.amountMinor : -item.amountMinor),
            preparation.baseAmountMinor,
          ),
          offeredPackageId: preparation.packageId,
          revisionReason: input.revisionReason,
          sentAt,
          updatedAt: input.requestId,
          scope: { ...preparation.scope, terms: input.terms },
          items,
          previousQuotationId: currentOffer?.id ?? null,
        };

        quotations = [
          quotation,
          ...quotations.map((previous) => ({
            ...previous,
            status: "superseded",
            supersededAt: sentAt,
          })),
        ];
        currentOffer = quotation;
        preparation = {
          ...preparation,
          currentOffer: { id: quotation.id, updatedAt: quotation.updatedAt },
          scope: quotation.scope,
          items,
          draft: null,
        };

        return Response.json({ quotation });
      }
      default: {
        const quote = quotations.find(
          ({ id }) => pathname === "/v1/quotations/" + id,
        );

        assert.ok(quote, `Unexpected request ${pathname}`);

        return Response.json({ quotation: quote });
      }
    }
  };
}

function control(label, within = document) {
  const button = [...within.querySelectorAll("button")].find(
    (node) =>
      !node.closest("[hidden]") &&
      (node.getAttribute("aria-label") ?? node.textContent.trim()).startsWith(
        label,
      ),
  );

  assert.ok(button, `Missing button "${label}"`);

  return button;
}

function dayPanel(label, within = document) {
  return document.getElementById(
    control(label, within).getAttribute("aria-controls"),
  );
}

async function click(label, within) {
  const button = control(label, within);

  await act(async () => {
    button.focus();
    button.click();
  });

  return button;
}

function field(label, within = document) {
  const element = [...within.querySelectorAll("label")].find(
    (node) =>
      node.textContent.trim() === label ||
      node.firstElementChild?.textContent.trim() === label,
  );

  const input = element?.control;

  assert.ok(input, `Missing field "${label}"`);

  return input;
}

async function change(input, value) {
  const prototype = Object.getPrototypeOf(input);

  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
    input.dispatchEvent(
      new browser.Event(input.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}

async function adjustment(description, amount, options = {}) {
  const dialog = document.querySelector("dialog[open]");

  assert.ok(dialog);

  if (options.days) {
    const choices = [
      ...dialog.querySelectorAll('fieldset input[type="checkbox"]'),
    ];

    for (const day of options.days)
      assert.ok(
        choices.some((input) => input.labels[0].textContent.trim() === day),
      );

    for (const input of choices) {
      const selected = options.days.some(
        (day) => input.labels[0].textContent.trim() === day,
      );

      if (input.checked !== selected) await act(async () => input.click());
    }
  }

  if (options.type) await change(field("Item type", dialog), options.type);

  if (description !== undefined)
    await change(field("Description", dialog), description);

  if (amount !== undefined) await change(field("Amount (PHP)", dialog), amount);

  assert.match(dialog.textContent, /New quote total/);
  const submit = control(options.edit ? "Save changes" : "Add item", dialog);
  assert.ok(!submit.disabled, "A complete fee enables submission");
  await act(async () => {
    submit.form.dispatchEvent(
      new browser.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  assert.ok(
    !document.querySelector("dialog[open]"),
    "Adjustment dialog closes",
  );
}

test("day adjustments support keyboard dialogs, moving, saving, refreshing and removing", async () => {
  mockApi();
  const edited = [];
  let changed = 0;

  const props = {
    inquiry: booking,
    organizer,
    planningAvailable: true,
    onChange: () => changed++,
    onOpenPlanning: (id) => edited.push(id),
  };

  const render = async (key, planningRevision) =>
    act(async () =>
      renderQuote(InquiryQuotations, { ...props, key, planningRevision }),
    );

  await render("first", 0);
  const layout = document.querySelector(".quote-layout");

  assert.ok(layout);
  assert.match(
    layout.querySelector(".quote-balance").textContent,
    /₱3,500.00.*₱500.00 under budget/,
  );
  assert.equal(
    layout.querySelector(".quote-ledger").textContent.match(/Sound system/g)
      .length,
    1,
  );
  assert.equal(control("Day 2").getAttribute("aria-expanded"), "false");
  await click("Expand all");
  assert.equal(control("Day 2").getAttribute("aria-expanded"), "true");
  await click("Edit day: Day 2");
  assert.deepEqual(edited, [nextDayId]);

  const opener = await click("Add fee or discount to Day 2");
  let dialog = document.querySelector("dialog[open]");
  assert.ok(
    document.activeElement === field("Description", dialog),
    "Description receives focus",
  );
  await act(async () =>
    dialog.dispatchEvent(new browser.Event("cancel", { cancelable: true })),
  );
  assert.ok(
    document.activeElement === opener,
    "Closing the dialog restores focus",
  );

  await click("Add fee or discount to Day 2");
  await adjustment("Delivery", "150");
  assert.match(control("Day 2").textContent, /Day 2.*₱150.00/);
  await click("Edit fee: Delivery");
  await adjustment(undefined, undefined, { edit: true, days: [] });
  assert.doesNotMatch(control("Day 2").textContent, /₱150.00/);
  assert.match(layout.querySelector(".quote-ledger").textContent, /Delivery/);

  await click("Add fee or discount to Day 1");
  await adjustment("Setup saving", "50", { type: "deduct" });
  await click("Save draft");
  assert.equal(changed, 1);
  assert.deepEqual(
    preparation.draft.items.map(({ eventDayIds, direction }) => [
      eventDayIds,
      direction,
    ]),
    [
      [[], "add"],
      [[firstDayId], "deduct"],
    ],
  );

  await render("reopen", 0);
  assert.ok(control("Edit discount: Setup saving"));
  await click("Edit discount: Setup saving");
  await adjustment(undefined, "75", { edit: true });

  preparation.scope = {
    ...preparation.scope,
    days: preparation.scope.days.slice(1),
  };
  await render("reopen", 1);
  assert.match(
    document.querySelector(".quote-removed").textContent,
    /Setup saving.*₱75.00/,
  );
  assert.equal(control("Send quote").disabled, true);
  assert.equal(control("Save draft").disabled, true);
  await click("Edit discount: Setup saving");
  dialog = document.querySelector("dialog[open]");
  await click("Remove item", dialog);
  assert.ok(!document.querySelector(".quote-removed"));
  await click("Save draft");
  assert.deepEqual(
    preparation.draft.items.map(({ description }) => description),
    ["Delivery"],
  );
  assert.equal(changed, 2);
});

test("send and revise preserve the day shown in the customer’s exact sent version", async () => {
  mockApi();
  let reviewed = 0;

  const props = {
    inquiry: booking,
    organizer,
    planningAvailable: true,
    onOpenBooking: () => reviewed++,
  };

  const render = async (planningRevision) =>
    act(async () =>
      renderQuote(InquiryQuotations, {
        ...props,
        key: "send",
        planningRevision,
      }),
    );

  await render(0);
  await click("Add fee or discount to Day 1");
  await adjustment("Delivery", "150");
  await click("Send quote");
  const first = currentOffer;
  assert.ok(document.activeElement === control("Review booking"));
  assert.deepEqual(first.items[1].eventDayIds, [firstDayId]);
  assert.equal(first.totalAmountMinor, 365000);
  await click("Review booking");
  assert.equal(reviewed, 1);

  preparation.scope = {
    ...preparation.scope,
    days: preparation.scope.days.slice(1),
  };
  await render(1);
  await click("Edit fee: Delivery");
  await adjustment(undefined, undefined, { edit: true, days: ["Day 1"] });
  assert.equal(control("Send revised quote").disabled, true);
  await change(
    field("Reason for the revision"),
    "Moved to the second event day",
  );
  await click("Send revised quote");
  assert.equal(currentOffer.revisionReason, "Moved to the second event day");
  assert.deepEqual(currentOffer.items[1].eventDayIds, [nextDayId]);

  await click("View sent versions");
  const dialog = document.querySelector("dialog[open]");
  await change(field("Version", dialog), first.id);
  assert.ok(dayPanel("Day 1", dialog).hidden);
  await click("Day 1", dialog);
  assert.match(
    dayPanel("Day 1", dialog).textContent,
    /Jul 8, 2099.*Delivery.*\+₱150.00/,
  );
  assert.doesNotMatch(dayPanel("Day 1", dialog).textContent, /Day 1 ·/);

  await act(async () =>
    renderQuote(Quotations, { admin: false, quotationId: first.id }),
  );

  assert.ok(dayPanel("Day 1").hidden);
  await click("Day 1");

  const line = [
    ...dayPanel("Day 1").querySelectorAll(".quotation-summary-line"),
  ].find((node) => node.textContent.includes("Delivery"));

  assert.doesNotMatch(line.textContent, /Jul 8/);
  assert.equal(dayPanel("Day 1").querySelector("time").dateTime, "2099-07-08");
  assert.ok(
    requestLog.some(
      ({ pathname }) => pathname === `/v1/quotations/${first.id}`,
    ),
  );
});

test("day headers total only direct charges in organizer drafts and sent versions", async () => {
  mockApi();
  const eventDayIds = [firstDayId, nextDayId];
  const venues = [
    { id: "11a75712-f3bb-4ce8-943b-e17fb1f52f1b", name: "Garden Hall" },
    { id: "f0f3450a-89f8-40da-801d-3cd04a6084a7", name: "Rooftop Hall" },
  ];
  preparation.baseAmountMinor = 0;
  preparation.scope.days.forEach((day, index) => {
    day.venueId = venues[index].id;
    day.venueName = venues[index].name;
    day.venueDetails = "The venue location";
  });
  preparation.items = [
    {
      id: "package-price",
      type: "package",
      catalogItemId: "package",
      description: "Garden package",
      direction: "add",
      amountMinor: 1500000,
      eventDayIds,
    },
    ...eventDayIds.map((id, index) => ({
      id: `venue-${id}`,
      type: "venue",
      catalogItemId: venues[index].id,
      description: venues[index].name,
      direction: "add",
      amountMinor: 700000,
      eventDayIds: [id],
    })),
    {
      id: "dj-price",
      type: "service",
      catalogItemId: serviceId,
      description: "DJ",
      direction: "add",
      amountMinor: 800000,
      eventDayIds,
      pricing: {
        totalHours: 8,
        includedHours: 5,
        fixedPriceMinor: 650000,
        billableHours: 3,
        hourlyRateMinor: 50000,
      },
    },
  ];

  await act(async () =>
    renderQuote(InquiryQuotations, {
      inquiry: booking,
      organizer,
      planningAvailable: true,
      key: "subtotals",
    }),
  );

  assert.equal(control("Day 1").querySelector("strong").textContent, "Day 1");

  for (const [label, venue] of [
    ["Day 1", "Garden Hall"],
    ["Day 2", "Rooftop Hall"],
  ]) {
    const details = dayPanel(label);
    assert.match(details.textContent, new RegExp(venue));
    assert.doesNotMatch(
      details.textContent,
      /Garden package|DJ|₱15,000|₱8,000/,
    );
    assert.equal(
      details.querySelector(".quotation-summary-line strong").textContent,
      "₱7,000.00",
    );
  }

  assert.doesNotMatch(dayPanel("Day 1").textContent, /Rooftop Hall|Setup:/);
  assert.doesNotMatch(dayPanel("Day 2").textContent, /Garden Hall|Setup:/);
  assert.doesNotMatch(dayPanel("Day 1").textContent, /The venue location/);
  assert.equal(dayPanel("Day 1").querySelector("img"), null);
  await click("Add fee or discount to Day 1");
  await adjustment("Transport", "500");
  await click("Add fee or discount to Whole booking");
  await adjustment("Booking discount", "1000", { type: "deduct" });
  await click("Day 1");

  for (const [label, subtotal] of [
    ["Day 1", "₱7,500.00"],
    ["Day 2", "₱7,000.00"],
  ]) {
    const toggle = control(label);
    assert.equal(
      toggle.querySelector(".quote-day-amount").textContent,
      subtotal,
    );
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(dayPanel(label).hidden);
  }

  const bill = document.querySelector(".quote-bill");
  assert.match(
    bill.textContent,
    /One-time charges.*₱22,000.00.*Garden package.*₱15,000.00.*DJ.*8 hours.*₱8,000.00/,
  );
  assert.match(bill.textContent, /Booking discount.*−₱1,000.00.*₱36,500.00/);
  assert.doesNotMatch(
    bill.textContent,
    /extra hours|Transport|Garden Hall|Rooftop Hall/,
  );
  assert.doesNotMatch(document.body.textContent, /Use current catalog price/);

  await click("Save draft");
  await click("Send quote");
  assert.equal(currentOffer.totalAmountMinor, 3650000);
  assert.ok(
    requestLog.every(
      ({ search, input }) => !search && (!input || !("repriceItems" in input)),
    ),
  );

  await click("View sent quote");
  const receipt = document.querySelector("dialog[open]");
  assert.equal(
    control("Day 1", receipt).querySelector(".quote-day-amount").textContent,
    "₱7,500.00",
  );
  assert.equal(
    control("Day 2", receipt).querySelector(".quote-day-amount").textContent,
    "₱7,000.00",
  );
  await click("Day 1", receipt);
  assert.match(
    dayPanel("Day 1", receipt).textContent,
    /Jul 8, 2099.*The venue location.*Transport/,
  );
  assert.deepEqual(
    [
      ...dayPanel("Day 1", receipt).querySelectorAll(
        ".quotation-summary-line strong",
      ),
    ].map((line) => line.textContent),
    ["₱7,000.00", "+₱500.00"],
  );
  assert.match(
    receipt.querySelector(".quote-booking").textContent,
    /One-time charges.*₱22,000.00/,
  );
  assert.doesNotMatch(
    dayPanel("Day 1", receipt).textContent,
    /Rooftop Hall|Booking discount|₱15,000|₱8,000/,
  );
  assert.match(receipt.textContent, /DJ.*8 hours.*₱8,000.00/);
  assert.doesNotMatch(receipt.textContent, /extra hours/);

  await act(async () =>
    renderQuote(Quotations, { admin: false, quotationId: currentOffer.id }),
  );
  assert.match(document.body.textContent, /3 extra hours × ₱500.00\/hour/);
  assert.match(
    document.querySelector(".quote-booking").textContent,
    /₱22,000.00/,
  );
  assert.equal(document.body.textContent.match(/₱8,000.00/g)?.length, 1);
  assert.equal(document.body.textContent.match(/₱15,000.00/g)?.length, 1);
  assert.deepEqual(
    [
      ...dayPanel("Day 2").querySelectorAll(".quotation-summary-line strong"),
    ].map((line) => line.textContent),
    ["₱7,000.00"],
  );
});

test("a concurrent organizer's saved draft requires a choice before saving", async () => {
  mockApi();
  const props = {
    inquiry: booking,
    organizer,
    planningAvailable: true,
    key: "competing",
  };

  const render = (planningRevision) =>
    act(async () =>
      renderQuote(InquiryQuotations, { ...props, planningRevision }),
    );

  await render(0);
  await click("Add fee or discount to Day 1");
  await adjustment("Local delivery", "150");

  preparation.draft = {
    revision: "another-draft",
    items: [
      {
        id: "11a75712-f3bb-4ce8-943b-e17fb1f52f1b",
        description: "Remote delivery",
        direction: "add",
        kind: "addition",
        amountMinor: 25000,
        serviceId: null,
        eventDayId: nextDayId,
      },
    ],
    terms: "Remote terms",
    revisionReason: null,
  };
  await render(1);
  assert.match(
    document.querySelector(".quote-conflict").textContent,
    /Remote delivery.*Remote terms/,
  );
  assert.match(
    document.querySelector(".quote-days").textContent,
    /Local delivery/,
  );
  assert.equal(control("Save draft").disabled, true);
  assert.equal(control("Send quote").disabled, true);

  await click("Use saved draft");
  assert.ok(!document.querySelector(".quote-conflict"));
  assert.doesNotMatch(
    document.querySelector(".quote-days").textContent,
    /Local delivery/,
  );
  assert.match(
    document.querySelector(".quote-days").textContent,
    /Remote delivery/,
  );
  assert.ok(!requestLog.some(({ input }) => input));
});

test("a priced package-only quote shows the day without empty arrangements", async () => {
  mockApi();
  preparation = {
    ...preparation,
    baseAmountMinor: 19800000,
    items: [],
    blockers: [],
    dayBlockers: {},
    scope: {
      ...scope,
      days: [{ ...day, venueName: null, setup: null, services: [] }],
      services: [],
    },
  };
  await act(async () =>
    renderQuote(InquiryQuotations, {
      inquiry: booking,
      organizer,
      planningAvailable: true,
      key: "package-only",
    }),
  );

  const quoteDay = document.querySelector(".quote-day");
  assert.ok(quoteDay);
  assert.match(quoteDay.textContent, /Day 1.*10:15.*5:00/);
  assert.match(quoteDay.textContent, /Jul 8, 2099.*No separate charges/);
  assert.equal(quoteDay.querySelector(".quote-day-status"), null);
  assert.equal(control("Send quote").disabled, false);
  assert.equal(control("Save draft").disabled, false);
  assert.doesNotMatch(
    quoteDay.textContent,
    /No venue selected|No services selected/,
  );
});

test("standalone quotes show preferences and require a priced fee", async () => {
  mockApi();
  preparation = {
    ...preparation,
    packageId: null,
    expectedPackageUpdatedAt: null,
    baseAmountMinor: 0,
    items: [],
    dayBlockers: {},
    scope: {
      ...scope,
      packageName: null,
      requestedVenue: "Garden pavilion",
      requestedServices: [{ serviceId, name: "Lighting", hours: 3 }],
    },
  };

  await act(async () =>
    renderQuote(InquiryQuotations, {
      inquiry: booking,
      organizer,
      planningAvailable: true,
      key: "standalone",
    }),
  );
  const layout = document.querySelector(".quote-layout");
  assert.ok(layout);
  assert.match(layout.textContent, /Requested venue.*Garden pavilion/);
  assert.match(layout.textContent, /Requested services.*Lighting/);
  assert.doesNotMatch(layout.textContent, /Incomplete|Package base/);
  assert.equal(control("Send quote").disabled, true);
  await click("Add fee or discount to Whole booking");
  await adjustment("Venue rental", "3000");
  assert.equal(control("Send quote").disabled, false);
});
