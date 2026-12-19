import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const firstDay = { id: randomUUID(), date: "2099-07-08", status: "requested" };

const nextDay = { id: randomUUID(), date: "2099-07-09", status: "requested" };

const organizer = { id: randomUUID(), slug: "organizer" };

const inquiry = {
  id: randomUUID(),
  updatedAt: "2099-07-01T04:00:00.000Z",
  status: "under_review",
  eventType: "Wedding",
  eventDays: [firstDay, nextDay],
};

const inquiryPath = `/v1/organizer-operations/inquiries/${inquiry.id}`;

const sentAt = "2099-07-02T04:00:00.000Z";

const serviceId = randomUUID();

let browser, server, cache, act, createElement, root;
let NotificationProvider, InquiryQuotations, Quotations;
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

afterEach(async () => {
  await act(async () => root.render(null));
  globalThis.fetch = nativeFetch;
});

after(async () => {
  if (root) await act(async () => root.unmount());

  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

function renderQuote(Component, props) {
  root.render(
    createElement(NotificationProvider, null, createElement(Component, props)),
  );
}

function item(type, name, fixedPriceMinor, fields = {}) {
  const id = randomUUID();

  return {
    id,
    type,
    name,
    description: null,
    packageId: type === "package" ? id : null,
    venueId: type === "venue" ? id : null,
    serviceId: type === "service" ? serviceId : null,
    fixedPriceMinor,
    hourlyRateMinor: null,
    includedHours: null,
    totalHours: null,
    sortOrder: 0,
    ...fields,
  };
}

function preparedDay(day, estimates = []) {
  const packageItem = estimates.find(([item]) => item.type === "package")?.[0];

  return {
    package: packageItem
      ? {
          id: packageItem.packageId,
          name: packageItem.name,
          price: {
            kind: "fixed",
            amountMinor: packageItem.fixedPriceMinor,
            currency: "PHP",
          },
          maxGuests: 100,
          description: "Garden reception",
          imageUrl: "/test-media/garden-package.jpg",
          eventType: null,
          sections: [],
          packageType: "catalog",
          updatedAt: inquiry.updatedAt,
        }
      : null,
    preparation: {
      eventDayId: day.id,
      bookingRequestId: inquiry.id,
      expectedDayUpdatedAt: inquiry.updatedAt,
      expectedScopeRevision:
        day.id === firstDay.id ? "a".repeat(64) : "b".repeat(64),
      expectedPricingRevision:
        day.id === firstDay.id ? "c".repeat(64) : "d".repeat(64),
      currentOffer: null,
      draft: null,
      blockers: [],
      items: estimates.map(([item, amountMinor]) => ({
        item,
        amountMinor,
        blockers: [],
      })),
    },
    quotations: [],
    sendResults: [],
  };
}

function draft(dayId, { items, terms, revisionReason = null }) {
  return {
    eventDayId: dayId,
    revision: randomUUID(),
    items,
    terms,
    revisionReason,
  };
}

function mockApi(first = preparedDay(firstDay), next = preparedDay(nextDay)) {
  const days = new Map([
    [firstDay.id, first],
    [nextDay.id, next],
  ]);
  const calls = [];

  globalThis.fetch = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    const input = options.body ? JSON.parse(options.body) : null;
    const dayId = input?.eventDayId ?? searchParams.get("eventDayId");
    calls.push({ pathname, method: options.method, dayId, input });

    if (pathname.startsWith("/v1/quotations/")) {
      const quotation = [...days.values()]
        .flatMap(({ quotations }) => quotations)
        .find(({ id }) => pathname === `/v1/quotations/${id}`);

      return quotation
        ? Response.json({ quotation })
        : Response.json({ error: "Quotation not found" }, { status: 404 });
    }

    const customerHistory =
      pathname === `/v1/booking-requests/${inquiry.id}/quotations`;

    if (!customerHistory)
      assert.equal(options.headers["X-Organizer-Id"], organizer.id);

    if (pathname === inquiryPath)
      return Response.json({ bookingRequest: inquiry });

    if (pathname === inquiryPath + "/catalog") {
      const kind = searchParams.get("kind");
      const name = searchParams.get("q");

      const choices = [...days.values()].flatMap(({ preparation }) =>
        preparation.items.flatMap(({ item }) => {
          if (item.type !== kind || item.name !== name) return [];

          return [
            {
              id: item.venueId ?? item.serviceId,
              name,
              photoUrl: `/test-media/${kind}.jpg`,
            },
          ];
        }),
      );

      return Response.json({ items: choices, nextCursor: null });
    }

    const day = days.get(dayId);
    assert.ok(day, `Unexpected quotation day for ${pathname}: ${dayId}`);
    const currentOffer = day.quotations[0] ?? null;
    const { preparation } = day;

    switch (pathname) {
      case inquiryPath + "/package":
        return Response.json({
          package: day.package,
          customPackage: null,
          bookingUpdatedAt: inquiry.updatedAt,
        });
      case inquiryPath + "/package-history":
        return Response.json({ history: [], nextCursor: null });
      case inquiryPath + "/quotations":
      case `/v1/booking-requests/${inquiry.id}/quotations`:
        return Response.json({
          eventDayId: dayId,
          quotations: day.quotations,
          currentOffer,
          nextCursor: null,
        });
      case inquiryPath + "/quotations/prepare":
        return Response.json({ preparation });
      case inquiryPath + "/quotations/comparison":
        return Response.json(
          currentOffer && {
            eventDayId: dayId,
            quotation: currentOffer,
            reviews: [],
          },
        );
      case inquiryPath + "/quotations/draft":
        preparation.draft = draft(dayId, input);

        return Response.json({ draft: preparation.draft });
      case inquiryPath + "/quotations/send": {
        const result = day.sendResults.shift();
        assert.ok(result, "No send response configured for this event day");

        if (result.error)
          return Response.json({ error: result.error }, { status: 400 });

        assert.equal(input.items.length, result.amounts.length);

        const quotation = {
          id: randomUUID(),
          eventDayId: dayId,
          version: (currentOffer?.version ?? 0) + 1,
          status: "sent",
          currency: "PHP",
          terms: input.terms,
          previousQuotationId: currentOffer?.id ?? null,
          revisionReason: input.revisionReason,
          createdAt: sentAt,
          updatedAt: sentAt,
          sentAt,
          supersededAt: null,
          items: input.items.map((entry, index) => ({
            ...entry,
            amountMinor: result.amounts[index],
          })),
          totalAmountMinor: result.total,
        };

        if (currentOffer)
          day.quotations[0] = {
            ...currentOffer,
            status: "superseded",
            supersededAt: sentAt,
          };

        day.quotations.unshift(quotation);
        preparation.currentOffer = {
          id: quotation.id,
          updatedAt: quotation.updatedAt,
        };
        preparation.draft = null;

        return Response.json({ quotation });
      }
      default:
        assert.fail(`Unexpected request ${pathname}`);
    }
  };

  return calls;
}

function renderOrganizer(day = firstDay, props = {}) {
  return act(async () =>
    renderQuote(InquiryQuotations, {
      inquiry,
      organizer,
      eventDayId: day.id,
      ...props,
    }),
  );
}

function renderCustomer(day, quotation) {
  return act(async () =>
    renderQuote(Quotations, {
      admin: false,
      bookingId: inquiry.id,
      eventDayId: day.id,
      eventDate: day.date,
      quotationId: quotation?.id,
    }),
  );
}

function findButton(label, within = document) {
  return [...within.querySelectorAll("button")].find(
    (button) =>
      (button.getAttribute("aria-label") ?? button.textContent.trim()) ===
      label,
  );
}

function button(label, within) {
  const control = findButton(label, within);
  assert.ok(control, `Missing button "${label}"`);

  return control;
}

async function click(label, within) {
  const control = button(label, within);
  assert.equal(control.disabled, false, `"${label}" should be enabled`);

  await act(async () => {
    control.focus();
    control.click();
  });

  return control;
}

function field(label, within = document) {
  const element = [...within.querySelectorAll("label")].find(
    (node) => node.firstElementChild?.textContent.trim() === label,
  );

  const input = element?.control;
  assert.ok(input, `Missing field "${label}"`);

  return input;
}

async function change(label, value, within) {
  const input = field(label, within);
  const details = input.closest("details");

  if (details && !details.open)
    await act(async () => details.querySelector("summary").click());

  const { set } = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  );

  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(
      new browser.Event(input.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}

function editor(heading) {
  const row = [...document.querySelectorAll(".quotation-inline-editor")].find(
    (node) => node.querySelector("h3")?.textContent === heading,
  );

  assert.ok(row, `Missing charge editor "${heading}"`);

  return row;
}

async function editCharges() {
  if (findButton("Edit charges")) await click("Edit charges");
}

async function addCharge(type, name, price) {
  await editCharges();
  await click(`Add ${type}`);
  const row = editor(`${type === "fee" ? "Fee" : "Discount"} · ${type}`);
  await change("Name", name, row);
  await change("Fixed price (PHP)", price, row);
}

function quotedItems(within = document) {
  const list = within.querySelector('[aria-label="Quoted items"]');
  assert.ok(list, "Missing quoted line items");

  return [...list.querySelectorAll("li")].map((line) => {
    const amounts = line.querySelectorAll("strong");

    return [amounts[0].textContent, amounts[1].textContent];
  });
}

function writes(calls, operation) {
  return calls
    .filter(
      ({ method, pathname }) =>
        method === "POST" &&
        (!operation || pathname === inquiryPath + "/quotations/" + operation),
    )
    .map(({ input }) => input);
}

test("saved fees and discounts reopen only on their own day and can be edited or removed", async () => {
  const first = preparedDay(firstDay);
  const next = preparedDay(nextDay);
  const calls = mockApi(first, next);
  let saved = 0;

  const props = { onChange: () => saved++ };

  await renderOrganizer(firstDay, props);
  await addCharge("fee", "Delivery", "150.25");
  await addCharge("discount", "Setup saving", "50");
  await click("Save draft");
  assert.equal(saved, 1);
  assert.match(document.body.textContent, /Draft saved/);
  const savedRevision = first.preparation.draft.revision;
  assert.deepEqual(
    writes(calls, "draft")[0].items.map(({ name, type, fixedPriceMinor }) => [
      name,
      type,
      fixedPriceMinor,
    ]),
    [
      ["Delivery", "fee", 15025],
      ["Setup saving", "discount", 5000],
    ],
  );

  await renderOrganizer(nextDay, props);
  assert.doesNotMatch(document.body.textContent, /Delivery|Setup saving/);
  await addCharge("fee", "Rooftop transport", "300");
  await click("Save draft");

  await renderOrganizer(firstDay, props);
  await editCharges();
  assert.equal(
    field("Fixed price (PHP)", editor("Delivery · fee")).value,
    "150.25",
  );
  assert.equal(
    field("Fixed price (PHP)", editor("Setup saving · discount")).value,
    "50.00",
  );
  assert.doesNotMatch(document.body.textContent, /Rooftop transport/);
  await change("Fixed price (PHP)", "75", editor("Setup saving · discount"));
  await click("Remove fee", editor("Delivery · fee"));
  await click("Save draft");

  const drafts = writes(calls, "draft");
  assert.deepEqual(
    drafts.map(({ eventDayId }) => eventDayId),
    [firstDay.id, nextDay.id, firstDay.id],
  );
  assert.equal(drafts[2].expectedDraftRevision, savedRevision);
  assert.deepEqual(
    drafts[2].items.map(({ name, type, fixedPriceMinor }) => [
      name,
      type,
      fixedPriceMinor,
    ]),
    [["Setup saving", "discount", 7500]],
  );
  assert.equal(saved, 3);

  await renderOrganizer(nextDay);
  await editCharges();
  assert.equal(
    field("Fixed price (PHP)", editor("Rooftop transport · fee")).value,
    "300.00",
  );
  assert.doesNotMatch(document.body.textContent, /Delivery|Setup saving/);
});

test("revision preserves the exact original customer version and the history dialog restores focus", async () => {
  const first = preparedDay(firstDay, [
    [item("venue", "Garden Hall", 250000), 250000],
  ]);
  first.sendResults.push(
    { amounts: [250000, 15000], total: 265000 },
    { error: "Revision reason must match the current offer" },
    { amounts: [250000, 17500], total: 267500 },
  );
  const calls = mockApi(first);

  await renderOrganizer();
  await addCharge("fee", "Original transport", "150");
  await click("Send");
  const [original] = first.quotations;
  assert.equal(original.version, 1);
  assert.equal(original.eventDayId, firstDay.id);
  assert.equal(writes(calls, "send")[0].currentOffer, null);

  await click("Refresh quotation and discard edits");
  await addCharge("fee", "Updated transport", "175");
  await click("Send");
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Revision reason must match/,
  );
  assert.equal(first.quotations.length, 1);
  assert.equal(
    field("Name", editor("Updated transport · fee")).value,
    "Updated transport",
  );
  await change("Reason for revision", "Transport rate changed");
  await click("Send");
  const [revised] = first.quotations;
  const [, rejected, accepted] = writes(calls, "send");
  assert.equal(rejected.revisionReason, null);
  assert.deepEqual(accepted.currentOffer, {
    id: original.id,
    updatedAt: original.updatedAt,
  });
  assert.equal(accepted.revisionReason, "Transport rate changed");
  assert.equal(accepted.eventDayId, firstDay.id);
  assert.equal(revised.version, 2);
  assert.equal(revised.previousQuotationId, original.id);

  const opener = await click("View sent versions");
  const dialog = document.querySelector("dialog[open]");
  assert.ok(dialog);
  assert.equal(field("Version", dialog).value, revised.id);
  assert.deepEqual(quotedItems(dialog), [
    ["Garden Hall", "₱2,500.00"],
    ["Updated transport", "₱175.00"],
  ]);
  await change("Version", original.id, dialog);
  assert.match(dialog.textContent, /Superseded/);
  assert.deepEqual(quotedItems(dialog), [
    ["Garden Hall", "₱2,500.00"],
    ["Original transport", "₱150.00"],
  ]);
  button("Close dialog", dialog).focus();
  await act(async () => {
    // The browser dispatches cancel when Escape dismisses a native modal.
    dialog.dispatchEvent(new browser.Event("cancel", { cancelable: true }));
  });
  assert.equal(document.querySelector("dialog[open]"), null);
  assert.equal(document.activeElement, opener);

  await renderCustomer(firstDay, original);
  assert.match(document.body.textContent, /Version 1.*Superseded.*Jul 8, 2099/);
  assert.deepEqual(quotedItems(), [
    ["Garden Hall", "₱2,500.00"],
    ["Original transport", "₱150.00"],
  ]);
  assert.equal(calls.at(-1).pathname, `/v1/quotations/${original.id}`);
  await renderCustomer(nextDay, original);
  assert.match(
    document.body.textContent,
    /Quotation unavailable for this event day/,
  );
  assert.doesNotMatch(
    document.body.textContent,
    /Original transport|Garden Hall/,
  );
});

test("each day's package, venue, hours and adjustments appear in its own sent total", async () => {
  const packageLine = item("package", "Garden package", 1500000);
  const dj = item("service", "DJ", 500000, {
    hourlyRateMinor: 50000,
    includedHours: 4,
    totalHours: 6,
    sortOrder: 2,
  });
  const first = preparedDay(firstDay, [
    [packageLine, 1500000],
    [item("venue", "Garden Hall", 700000, { sortOrder: 1 }), 700000],
    [dj, 600000],
  ]);
  const next = preparedDay(nextDay, [
    [{ ...packageLine, id: randomUUID(), fixedPriceMinor: 1200000 }, 1200000],
    [item("venue", "Rooftop Hall", 450000, { sortOrder: 1 }), 450000],
    [{ ...dj, id: randomUUID(), totalHours: 3 }, 500000],
  ]);
  first.sendResults.push({
    amounts: [1500000, 700000, 600000, 50000, 100000],
    total: 2750000,
  });
  next.sendResults.push({ amounts: [1200000, 450000, 500000], total: 2150000 });
  const calls = mockApi(first, next);

  await renderOrganizer();
  assert.equal(
    editor("Garden Hall").querySelector("img")?.getAttribute("src"),
    "/test-media/venue.jpg",
  );
  assert.equal(
    editor("DJ").querySelector("img")?.getAttribute("src"),
    "/test-media/service.jpg",
  );
  await editCharges();
  assert.match(
    editor("DJ · service").textContent,
    /Server estimate: ₱6,000.00/,
  );
  assert.equal(field("Total hours", editor("DJ · service")).value, "6");
  assert.doesNotMatch(document.body.textContent, /Rooftop Hall/);
  await addCharge("fee", "Transport", "500");
  await addCharge("discount", "Venue discount", "1000");
  await click("Save draft");
  const savedRevision = first.preparation.draft.revision;
  await click("Send");

  await renderOrganizer(nextDay);
  await editCharges();
  assert.match(
    editor("DJ · service").textContent,
    /Server estimate: ₱5,000.00/,
  );
  assert.equal(field("Total hours", editor("DJ · service")).value, "3");
  assert.doesNotMatch(
    document.body.textContent,
    /Garden Hall|Transport|Venue discount/,
  );
  await click("Send");

  const sent = writes(calls, "send");
  assert.deepEqual(
    sent.map(({ eventDayId, currentOffer }) => [eventDayId, currentOffer]),
    [
      [firstDay.id, null],
      [nextDay.id, null],
    ],
  );
  assert.deepEqual(
    sent.map(({ items }) => {
      const service = items.find(({ type }) => type === "service");

      return [service.serviceId, service.includedHours, service.totalHours];
    }),
    [
      [serviceId, 4, 6],
      [serviceId, 4, 3],
    ],
  );
  assert.deepEqual(
    sent[0].items
      .slice(-2)
      .map(({ type, fixedPriceMinor }) => [type, fixedPriceMinor]),
    [
      ["fee", 50000],
      ["discount", 100000],
    ],
  );
  assert.equal(sent[0].expectedDraftRevision, savedRevision);
  assert.equal(first.quotations[0].version, 1);
  assert.equal(next.quotations[0].version, 1);

  await renderCustomer(nextDay);
  assert.match(
    document.querySelector(".quotation-hero-total").textContent,
    /₱21,500.00/,
  );
  assert.deepEqual(quotedItems(), [
    ["Garden package", "₱12,000.00"],
    ["Rooftop Hall", "₱4,500.00"],
    ["DJ", "₱5,000.00"],
  ]);

  await renderCustomer(firstDay);
  assert.match(
    document.querySelector(".quotation-hero-total").textContent,
    /₱27,500.00/,
  );
  assert.deepEqual(quotedItems(), [
    ["Garden package", "₱15,000.00"],
    ["Garden Hall", "₱7,000.00"],
    ["DJ", "₱6,000.00"],
    ["Transport", "₱500.00"],
    ["Venue discount", "-₱1,000.00"],
  ]);
  assert.match(document.body.textContent, /DJService · 6 hours/);
});

test("a planning refresh preserves local edits until the organizer chooses the saved daily draft", async () => {
  const first = preparedDay(firstDay);
  const calls = mockApi(first);

  await renderOrganizer(firstDay, { planningRevision: 0 });
  await addCharge("fee", "Local delivery", "150");
  await change("Terms", "Local terms");
  const competing = draft(firstDay.id, {
    items: [item("fee", "Remote delivery", 25000)],
    terms: "Remote terms",
  });
  first.preparation.draft = competing;

  await renderOrganizer(firstDay, { planningRevision: 1 });
  assert.match(document.body.textContent, /Quotation or planning changed/);
  assert.equal(
    field("Name", editor("Local delivery · fee")).value,
    "Local delivery",
  );
  assert.equal(field("Terms").value, "Local terms");
  assert.equal(button("Save draft").disabled, true);
  assert.equal(button("Send").disabled, true);
  assert.deepEqual(writes(calls), []);

  await click("Refresh quotation and discard edits");
  assert.equal(field("Terms").value, "Remote terms");
  assert.equal(
    field("Fixed price (PHP)", editor("Remote delivery · fee")).value,
    "250.00",
  );
  assert.doesNotMatch(document.body.textContent, /Local delivery|Local terms/);
  assert.deepEqual(writes(calls), []);
  await change("Fixed price (PHP)", "275", editor("Remote delivery · fee"));
  await click("Save draft");
  const [saved] = writes(calls, "draft");
  assert.equal(saved.eventDayId, firstDay.id);
  assert.equal(saved.expectedDraftRevision, competing.revision);
  assert.equal(saved.items[0].fixedPriceMinor, 27500);
});

test("a package-only day sends one quoted item and shows its date in the read-only summary", async () => {
  const packageLine = item("package", "Garden package", 19800000);
  const first = preparedDay(firstDay, [[packageLine, 19800000]]);
  first.sendResults.push({ amounts: [19800000], total: 19800000 });
  const calls = mockApi(first);

  await renderOrganizer();
  const packageEditor = editor("Garden package");
  assert.match(packageEditor.textContent, /₱198,000.00/);
  assert.equal(packageEditor.querySelector("input"), null);
  assert.ok(button("Edit charges"));
  assert.match(packageEditor.textContent, /Selected package/);
  assert.ok(button("Create private proposal", packageEditor));
  assert.ok(button("View package details", packageEditor));
  assert.equal(
    packageEditor.querySelector("img")?.getAttribute("src"),
    "/test-media/garden-package.jpg",
  );
  assert.equal(packageEditor.querySelector(".catalog-detail-intro"), null);
  assert.equal(findButton("Manage private package"), undefined);
  assert.equal(document.querySelectorAll(".quotation-inline-editor").length, 1);
  await click("Send");
  assert.deepEqual(writes(calls, "send")[0].items, [packageLine]);

  await renderOrganizer(firstDay, { readOnly: true });
  const summary = document.querySelector(".inquiry-quote");
  assert.ok(summary);
  assert.match(
    summary.textContent,
    /₱198,000.00.*Version 1.*Garden package.*Jul 8, 2099/,
  );
  assert.deepEqual(quotedItems(summary), [["Garden package", "₱198,000.00"]]);
  assert.equal(
    summary.querySelector(".quotation-summary-line img")?.getAttribute("src"),
    "/test-media/garden-package.jpg",
  );
  assert.equal(findButton("Send"), undefined);
  assert.equal(findButton("Save draft"), undefined);
  assert.equal(findButton("Create private proposal"), undefined);
  assert.equal(writes(calls).length, 1);
});

test("a package-free day recovers from empty and unpriced send rejections", async () => {
  const first = preparedDay(firstDay);
  first.sendResults.push(
    { error: "Add at least one item to the quotation" },
    { error: "Set valid pricing and whole hours for Venue rental" },
    { amounts: [300000], total: 300000 },
  );
  const calls = mockApi(first);

  await renderOrganizer();
  assert.match(editor("No package selected").textContent, /Selected package/);
  assert.ok(button("Create private proposal"));
  assert.equal(findButton("View package details"), undefined);
  await click("Send");
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Add at least one item/,
  );
  assert.deepEqual(first.quotations, []);

  await editCharges();
  await click("Add fee");
  await change("Name", "Venue rental", editor("Fee · fee"));
  await click("Send");
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Set valid pricing.*Venue rental/,
  );
  assert.equal(
    field("Name", editor("Venue rental · fee")).value,
    "Venue rental",
  );
  assert.deepEqual(first.quotations, []);

  await change("Fixed price (PHP)", "3000", editor("Venue rental · fee"));
  await click("Send");
  const [empty, incomplete, priced] = writes(calls, "send");
  assert.deepEqual(empty.items, []);
  assert.deepEqual(
    [incomplete.items[0].type, incomplete.items[0].fixedPriceMinor],
    ["fee", null],
  );
  assert.equal(priced.items[0].id, incomplete.items[0].id);
  assert.equal(priced.items[0].fixedPriceMinor, 300000);
  assert.equal(priced.eventDayId, firstDay.id);
  assert.equal(first.quotations.length, 1);
  await renderCustomer(firstDay, first.quotations[0]);
  assert.deepEqual(quotedItems(), [["Venue rental", "₱3,000.00"]]);
});
