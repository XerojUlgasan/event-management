import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const organizer = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "first-organizer",
  name: "First Organizer",
};

const listing = {
  id: "22222222-2222-4222-8222-222222222222",
  slug: "garden",
  collection: "packages",
  name: "Garden Reception",
  description: "Outdoor reception with a covered backup plan.",
  maxGuests: 50,
  durationMinutes: 300,
  pricePesos: 30000,
  packageAddons: [
    {
      id: "extra-guest",
      label: "Additional guests",
      unit: "guest",
      priceMinor: 20000,
    },
    {
      id: "extra-hour",
      label: "Additional hours",
      unit: "hour",
      priceMinor: 120000,
    },
    { id: "album", label: "Photo album", unit: "item", priceMinor: 150000 },
  ],
};

const replacement = {
  ...listing,
  id: "33333333-3333-4333-8333-333333333333",
  slug: "city-wedding",
  name: "City Wedding",
};

test("package estimates retain included service quantities and items in the inquiry", () => {
  const pkg = {
    ...listing,
    packageServices: [{ serviceId: "catering", name: "Catering" }],
  };
  const choices = {
    collection: "packages",
    guestCount: 60,
    services: [
      {
        serviceId: "catering",
        requestedPax: 80,
        requestedHours: 4,
        addonQuantities: [{ addonId: "fountain", quantity: 1 }],
      },
    ],
  };
  const day = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    pkg,
    choices,
  );
  assert.equal(day.guestCount, "60");
  assert.deepEqual(day.selections.services, [
    {
      id: "catering",
      name: "Catering",
      requestedPax: "80",
      requestedHours: "4",
      addonQuantities: [{ addonId: "fountain", quantity: 1 }],
    },
  ]);
});

test("service estimate keeps attendance independent of service quantities and items", () => {
  const choices = {
    collection: "services",
    guestCount: 50,
    requestedPax: 80,
    addonQuantities: [{ addonId: "fountain", quantity: 1 }],
  };
  assert.deepEqual(
    service.readCatalogEstimate(
      JSON.stringify({ listingId: serviceItem.id, choices }),
      serviceItem,
    ),
    choices,
  );
  const day = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    serviceItem,
    choices,
  );
  assert.equal(day.guestCount, "50");
  assert.equal(day.selections.services[0].requestedPax, "80");
  assert.deepEqual(day.selections.services[0].addonQuantities, [
    { addonId: "fountain", quantity: 1 },
  ]);
});

test("package estimate transfers included venue or explicit no venue", () => {
  const pkg = { ...listing, packageVenueIds: ["large", "small"] };
  const day = service.newInquiryDay();
  const included = service.applyStorefrontEstimate(day, pkg, {
    collection: "packages",
    guestCount: 60,
    venueKind: "included",
    venueId: "large",
  });
  assert.equal(included.selections.venueKind, "included");
  assert.equal(included.selections.venue.id, "large");
  const none = service.applyStorefrontEstimate(day, pkg, {
    collection: "packages",
    guestCount: 81,
    venueKind: "none",
    venueId: null,
  });
  assert.equal(none.guestCount, "81");
  assert.equal(none.selections.venueKind, "none");
  assert.equal(none.selections.venue, undefined);
  const invalid = service.applyStorefrontEstimate(day, pkg, {
    collection: "packages",
    venueKind: "included",
    venueId: "unknown",
  });
  assert.equal(invalid.selections.venue, undefined);
  assert.equal(invalid.selections.venueKind, undefined);
});

const venue = {
  id: "44444444-4444-4444-8444-444444444444",
  slug: "pavilion",
  collection: "venues",
  name: "Hilltop Pavilion",
  includedMinutes: 300,
  overtimeRateMinor: 100000,
  maxGuests: 80,
  pricePesos: 15000,
};

const serviceItem = {
  id: "55555555-5555-4555-8555-555555555555",
  slug: "styling",
  collection: "services",
  name: "Styling",
  pricing: {
    pricingMode: "base_excess",
    basePriceMinor: 500000,
    includedPax: 50,
    includedMinutes: 120,
    extraPaxRateMinor: 2000,
    extraHourRateMinor: 80000,
  },
};

const secondService = {
  ...serviceItem,
  id: "66666666-6666-4666-8666-666666666666",
  slug: "lighting",
  name: "Lighting",
};

const items = [listing, replacement, venue, serviceItem, secondService];

const context = {
  organizerId: organizer.id,
  organizerSlug: organizer.slug,
  organizerName: organizer.name,
  listing: { collection: listing.collection, slug: listing.slug },
};

const originalFetch = globalThis.fetch;

let server, cacheDir, browser, service, AuthProvider, NotificationProvider;
let StorefrontInquiry, act, createElement, createRoot, root, container;
let profile, posts, sendStatus, sendCode, resourceId;

before(async () => {
  browser = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLDialogElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.requestAnimationFrame =
    browser.requestAnimationFrame.bind(browser);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cacheDir = await mkdtemp(join(tmpdir(), "salikha-storefront-intent-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    ssr: {
      noExternal: [
        "@event-management/ui",
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
      ],
    },
    logLevel: "silent",
  });
  ({ NotificationProvider } = await server.ssrLoadModule(
    "/@fs" +
      fileURLToPath(
        new URL("../../../../packages/ui/src/index.ts", import.meta.url),
      ),
  ));
  ({ AuthProvider } = await server.ssrLoadModule(
    "/src/lib/auth/AuthProvider.tsx",
  ));
  ({ StorefrontInquiry } = await server.ssrLoadModule(
    "/src/components/booking-requests/StorefrontInquiry.tsx",
  ));
  service = await server.ssrLoadModule(
    "/src/lib/services/salikha/storefront-intent.ts",
  );

  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;

    if (path === "/v1/me")
      return Response.json(profile ?? {}, { status: profile ? 200 : 401 });

    const entry = items.find((item) => path === "/v1/packages/" + item.id);

    if (entry)
      return Response.json({
        ...entry,
        price: { amountMinor: entry.pricePesos * 100 },
        gallery: [],
        addons: entry.packageAddons,
      });

    if (path === "/v1/auth/login")
      return Response.json(
        { error: "Invalid sign-in details" },
        { status: 401 },
      );

    if (path === `/v1/organizers/${organizer.id}/inquiries`) {
      posts.push(JSON.parse(options.body));

      return sendStatus === 201
        ? Response.json(
            {
              inquiryId: "saved-inquiry",
              conversationId: posts.at(-1).conversationId ?? "saved-thread",
            },
            { status: 201 },
          )
        : Response.json(
            { error: "Temporary issue", code: sendCode, resourceId },
            { status: sendStatus },
          );
    }

    assert.fail(`Unexpected request to ${path}`);
  };
});

beforeEach(async () => {
  await unmount();
  browser.sessionStorage.clear();
  browser.history.replaceState(null, "", "/");
  profile = null;
  sendCode = undefined;
  resourceId = undefined;
  posts = [];
  sendStatus = 201;
});

after(async () => {
  globalThis.fetch = originalFetch;
  await unmount();
  await server?.close();
  browser?.close();

  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

async function unmount() {
  if (root) await act(async () => root.unmount());

  container?.remove();
  root = null;
}

async function mount(
  resume = false,
  selectedListing = listing,
  unavailableIntent,
  props,
) {
  await unmount();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(
        NotificationProvider,
        null,
        createElement(
          AuthProvider,
          null,
          createElement(StorefrontInquiry, {
            organizer: unavailableIntent ? undefined : organizer,
            unavailableIntent,
            listing: selectedListing,
            items,
            resume,
            ...props,
          }),
        ),
      ),
    ),
  );
}

async function click(label) {
  const scope =
    [...document.querySelectorAll("dialog[open]")].at(-1) ?? container;

  const button = [...scope.querySelectorAll("button")].find(
    (element) =>
      element.textContent.trim() === label ||
      element.getAttribute("aria-label") === label,
  );

  assert.ok(button, `Missing button ${label}`);
  await act(async () => button.click());
}

async function enter(selector, value) {
  const input = document.querySelector(selector);
  assert.ok(input, `Missing field ${selector}`);
  const set = Object.getOwnPropertyDescriptor(
    input.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("copied storefront sign-in links use the clean login URL", () => {
  const href = service.storefrontIntentHref(context);
  assert.equal(href, "/login");
  assert.equal(
    service.storefrontResumeHref(context),
    "/o/first-organizer/packages/garden?inquiry=resume",
  );

  for (const search of [
    "?storefront=first-organizer&collection=packages",
    "?storefront=first-organizer&listing=garden",
    "?storefront=first-organizer&collection=unknown&listing=garden",
    "?storefront=first-organizer&storefront=another",
    "?storefront=..%2F..%2Foutside",
  ])
    assert.equal(service.parseStorefrontIntent(search), null);
});

async function selectLabel(text) {
  const label = [...document.querySelectorAll("label")].find((item) =>
    item.textContent.includes(text),
  );

  assert.ok(label, `Missing label ${text}`);
  const input = label.querySelector("input");
  assert.ok(input, `Missing input for ${text}`);
  await act(async () => input.click());
}

async function field(label, value) {
  const element = [...document.querySelectorAll("label")].find((item) =>
    item.textContent.includes(label),
  );

  assert.ok(element, `Missing field label ${label}`);
  const input = element.control ?? element.querySelector("input, textarea");
  assert.ok(input, `Missing field ${label}`);
  const proto =
    input.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function startWizard(days = 1) {
  await click("Inquire about this package");
  await selectLabel("Wedding");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Continue");
  assert.match(document.body.textContent, /How many event days/);

  if (days > 1)
    await enter('[aria-label="Number of event days"]', String(days));

  await click("Continue");
  assert.match(document.body.textContent, /Set your schedule/);
}

async function scheduleDay(shortcut = "Tomorrow") {
  await click("Start date: Choose date");
  await click(shortcut);
  await click("9:00 AM");
  await click("Done");
}

async function chooseRequired() {
  await field("Expected guests", "50");
  await click("Choose a venue");
  await selectLabel("Hilltop Pavilion");
  await click("Add service");
  await selectLabel("Styling");
}

async function reviewOneDay() {
  await startWizard();
  await scheduleDay();
  await click("Continue");
  assert.match(document.body.textContent, /Your selections/);
  await chooseRequired();
  await click("Review request");
  assert.match(document.body.textContent, /Review your booking request/);
}

const customer = {
  id: "77777777-7777-4777-8777-777777777777",
  role: "customer",
};

test("a new custom inquiry starts empty and leaves the catalog draft available", async () => {
  profile = customer;
  await mount();
  await click("Inquire about this package");
  await enter('[name="contactName"]', "Ana Reyes");
  await click("Close booking request");
  await mount(false, null);
  await click("Plan a custom event");

  const name = () => document.querySelector('[name="contactName"]').value;

  assert.equal(name(), "");
  assert.ok(!document.querySelector(".ui-workspace-toggle"));
  assert.ok(!document.querySelector(".wizard-preview-page"));
  await enter('[name="contactName"]', "Custom guest");
  await mount(true, null);
  assert.equal(name(), "Custom guest");
  await click("Close booking request");
  await click("Plan a custom event");
  assert.equal(name(), "");
  await click("Close booking request");
  await mount();
  await click("Inquire about this package");
  assert.equal(name(), "Ana Reyes");
  assert.ok(document.querySelector(".wizard-preview-page"));
});

test("a legacy custom resume stays separate from a new catalog inquiry", async () => {
  const custom = { ...context, listing: undefined };
  const original = olderPackageInquiry(true);
  const legacy = `salikha.storefront-inquiry.v4:${organizer.id}`;
  browser.sessionStorage.setItem(
    legacy,
    JSON.stringify({ context: custom, draft: original }),
  );
  await mount();
  await click("Inquire about this package");
  assert.equal(document.querySelector('[name="contactName"]').value, "");
  await mount(true, null);
  assert.equal(
    document.querySelector('[name="contactName"]').value,
    original.fields.contactName,
  );
});

test("removing the last selection removes the preview and its toggle", async () => {
  await mount();
  await startWizard();
  await scheduleDay();
  await click("Continue");
  await click("Remove package");
  assert.ok(!document.querySelector(".ui-workspace-toggle"));
  assert.ok(!document.querySelector(".wizard-preview-page"));
  await click("Choose a venue");
  await selectLabel("Hilltop Pavilion");
  assert.ok(document.querySelector(".ui-workspace-toggle"));
  await click("Remove venue");
  assert.ok(!document.querySelector(".ui-workspace-toggle"));
});

test("preview and full screen preserve the mounted inquiry and draft", async () => {
  await mount();
  await click("Inquire about this package");
  const dialog = document.querySelector("dialog.booking-wizard");
  const field = dialog.querySelector('[name="contactName"]');
  await enter('[name="contactName"]', "Ana Reyes");
  const toggle = dialog.querySelector(".ui-workspace-toggle");
  const preview = dialog.querySelector(".wizard-preview-page");
  assert.ok(preview.getAttribute("aria-label").includes(listing.name));
  assert.ok(preview.textContent.includes(listing.name));
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  await click("Full screen");
  assert.ok(dialog.hasAttribute("data-expanded"));
  await act(async () => toggle.click());
  await click("Restore window");
  assert.ok(!dialog.hasAttribute("data-expanded"));
  assert.ok(dialog.open && preview.isConnected && field.isConnected);
  assert.equal(field.value, "Ana Reyes");
});

test("two days restore with shared selections and independent overrides", async () => {
  profile = customer;
  await mount();
  await startWizard(2);
  await scheduleDay();
  await scheduleDay("In a week");
  await click("Continue");

  const shared = [...document.querySelectorAll("label")]
    .find((label) => label.textContent.includes("Apply to all event days"))
    .querySelector("input");

  assert.equal(shared.checked, true);
  await chooseRequired();
  assert.deepEqual(
    service
      .readStorefrontInquiryDraft(context)
      .draft.days.map((day) => day.selections.venue.id),
    [venue.id, venue.id],
  );
  await act(async () => shared.click());
  await click("Next day");
  await click("Change package");
  await selectLabel("City Wedding");

  if (document.querySelector('[aria-label="Change venue"]'))
    await click("Change venue");
  else await click("Choose a venue");

  await selectLabel("Hilltop Pavilion");
  await click("Add service");
  await selectLabel("Lighting");
  const saved = service.readStorefrontInquiryDraft(context).draft;

  const ids = saved.days.map((day) => day.id);

  assert.deepEqual(
    saved.days.map((day) => day.selections.package.id),
    [listing.id, replacement.id],
  );
  await click("Review request");
  const review = document.querySelector(".wizard-review");
  assert.match(review.textContent, /Garden Reception/);
  assert.match(review.textContent, /City Wedding/);
  assert.match(review.textContent, /Hilltop Pavilion/);
  assert.match(review.textContent, /Lighting/);
  assert.match(review.textContent, /Estimated total/);
  await mount(true);
  assert.deepEqual(
    service.readStorefrontInquiryDraft(context).draft.days.map((day) => day.id),
    ids,
  );
  // Resuming an unsent draft starts at Details; retained choices survive navigation.
  await click("Continue");
  await click("Continue");
  await click("Continue");
  await click("Next day");
  await click("Review request");
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.deepEqual(
    posts[0].requestedDays.map((day) => day.packageId),
    [listing.id, replacement.id],
  );
  assert.deepEqual(
    posts[0].requestedDays.map((day) => day.venueId),
    [venue.id, venue.id],
  );
  assert.deepEqual(
    posts[0].requestedDays[1].services.map((item) => item.serviceId),
    [serviceItem.id, secondService.id],
  );
  assert.ok(posts[0].requestedDays.every((day) => day.startsAt && day.endsAt));
  assert.equal(posts[0].expectedCustomerId, customer.id);
  assert.equal(service.readStorefrontInquiryDraft(context), null);
});

test("canceling a review edit restores the saved selections", async () => {
  profile = customer;
  await mount();
  await reviewOneDay();
  await click("Edit selections for day 1");
  await click("Add service");
  await selectLabel("Styling");
  // The venue stays selected, so the day still satisfies the one-of-three rule.
  await click("Cancel edit");
  assert.match(
    document.querySelector(".wizard-review")?.textContent ?? "",
    /Styling/,
  );
  await click("Submit Booking Request");
  assert.deepEqual(
    posts[0].requestedDays[0].services.map((item) => item.serviceId),
    [serviceItem.id],
  );
});

test("selections allow any one catalog group and validate service details", async () => {
  await mount();
  await startWizard();
  await click("Done");
  assert.match(document.body.textContent, /Choose a valid date/);
  await scheduleDay();
  await click("Continue");
  await click("Review request");
  assert.match(document.body.textContent, /Enter expected guests/);
  await field("Expected guests", "50");
  await click("Review request");
  assert.match(document.body.textContent, /Review your booking request/);
  await click("Edit selections for day 1");
  await click("Add service");
  await selectLabel("Styling");
  await field("Additional hours for Styling", "-2");
  await click("Review request");
  assert.match(document.body.textContent, /Enter hours above 0/);
  await field("Additional hours for Styling", "1.5");
  await field("Guests for Styling", "0");
  await click("Review request");
  assert.match(document.body.textContent, /Enter a whole number from 1/);
  await field("Guests for Styling", "");
  await click("Review request");
  assert.match(document.body.textContent, /Review your booking request/);
  assert.equal(posts.length, 0);
});

test("duplicate start dates are rejected in the calendar", async () => {
  await mount();
  await startWizard(2);
  await scheduleDay();
  await click("Start date: Choose date");
  await click("Tomorrow");
  assert.match(
    document.body.textContent,
    /Choose a different date for each day/,
  );
  assert.equal(posts.length, 0);
  await click("In a week");
  await click("9:00 AM");
  await click("Done");
  await click("Continue");
  assert.match(document.body.textContent, /Your selections/);
});

test("uncertain submission retries the same payload and key", async () => {
  profile = customer;
  sendStatus = 503;
  await mount();
  await reviewOneDay();
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  await mount(true);
  sendStatus = 201;
  await click("Submit Booking Request");
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
});

test("an unavailable listing clears the attempt but retains the draft", async () => {
  profile = customer;
  sendStatus = 409;
  sendCode = "listing_unavailable";
  await mount();
  await reviewOneDay();
  const original = service.readStorefrontInquiryDraft(context).draft.days;
  await click("Submit Booking Request");
  assert.match(document.body.textContent, /listing is no longer available/);
  const saved = service.readStorefrontInquiryDraft(context).draft;
  assert.deepEqual(saved.days, original);
  assert.equal(saved.attempt, undefined);
});

test("a retry cannot be sent by another customer", async () => {
  profile = customer;
  sendStatus = 503;
  await mount();
  await reviewOneDay();
  await click("Submit Booking Request");
  profile = { id: "88888888-8888-4888-8888-888888888888", role: "customer" };
  await mount(true);
  assert.match(
    document.body.textContent,
    /Return to the original customer account/,
  );
  assert.equal(posts.length, 1);
});

test("sign-in preserves an unsent draft", async () => {
  await mount();
  await reviewOneDay();
  await click("Sign in to continue");
  assert.ok(document.querySelector(".auth-dialog"));
  assert.equal(posts.length, 0);
  assert.ok(service.readStorefrontInquiryDraft(context));
});

test("a conversation inquiry keeps its conversation ID on submission", async () => {
  profile = customer;
  const threadId = "99999999-9999-4999-8999-999999999999";
  const submitted = [];
  await mount(false, listing, undefined, {
    autoOpen: true,
    conversation: {
      id: threadId,
      onClose() {},
      onSubmitted: (id) => submitted.push(id),
    },
  });
  // Conversation opens the same wizard automatically.
  await selectLabel("Wedding");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Continue");
  await click("Continue");
  await scheduleDay();
  await click("Continue");
  await chooseRequired();
  await click("Review request");
  await click("Submit Booking Request");
  assert.equal(posts[0].conversationId, threadId);
  assert.deepEqual(submitted, [threadId]);
});

test("invalid or duplicate day records cannot restore as a daily draft", () => {
  const day = service.newInquiryDay();
  const draft = {
    fields: {
      eventType: "",
      contactName: "",
      phoneNumber: "",
      budget: "",
      details: "",
      timeZone: "Asia/Manila",
    },
    days: [day, { ...day }],
  };
  assert.equal(service.saveStorefrontInquiryDraft(context, draft), true);
  assert.equal(service.readStorefrontInquiryDraft(context), null);
});

test("estimate choices survive an inquiry sign-in return for a package, service and venue", async () => {
  const estimates = [
    [
      listing,
      {
        collection: "packages",
        guestCount: 65,
        packageAddons: [
          { addonId: "extra-hour", quantity: 2 },
          { addonId: "album", quantity: 1 },
        ],
      },
    ],
    [
      serviceItem,
      { collection: "services", requestedPax: 105, requestedHours: 4 },
    ],
    [venue, { collection: "venues", guestCount: 80, venueMinutes: 420 }],
  ];

  for (const [selected, estimateChoices] of estimates) {
    browser.sessionStorage.clear();
    profile = null;
    await mount(false, selected, undefined, { estimateChoices });
    await click("Inquire with this estimate");

    const intent = {
      ...context,
      listing: { collection: selected.collection, slug: selected.slug },
    };
    const saved = service.readStorefrontInquiryDraft(intent)?.draft;
    assert.equal(saved.fromEstimate, true);
    const day = saved.days[0];

    if (estimateChoices.collection === "packages") {
      assert.equal(day.guestCount, "65");
      assert.deepEqual(
        day.selections.packageAddons,
        estimateChoices.packageAddons,
      );
    } else if (estimateChoices.collection === "services") {
      assert.equal(day.selections.services[0].requestedPax, "105");
      assert.equal(day.selections.services[0].requestedHours, "4");
    } else {
      assert.equal(day.selections.venueHours, "7");
    }

    profile = customer;
    await mount(true, selected);
    assert.match(
      document.body.textContent,
      /We kept the choices from your estimate/,
    );
    assert.deepEqual(
      service.readStorefrontInquiryDraft(intent)?.draft.days,
      saved.days,
    );
  }
});

test("a package estimate keeps hourly extras on new days and item extras on Day 1", async () => {
  await mount(false, listing, undefined, {
    estimateChoices: {
      collection: "packages",
      guestCount: 65,
      packageAddons: [
        { addonId: "extra-hour", quantity: 2 },
        { addonId: "album", quantity: 1 },
      ],
    },
  });
  await click("Inquire with this estimate");
  await selectLabel("Wedding");
  await enter('[name="contactName"]', "Test Customer");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Continue");
  await click("Add one event day");
  await click("Continue");
  const [first, second] =
    service.readStorefrontInquiryDraft(context).draft.days;
  assert.equal(second.guestCount, "65");
  assert.deepEqual(second.selections.packageAddons, [
    { addonId: "extra-hour", quantity: 2 },
  ]);
  assert.equal(first.selections.packageAddons.length, 2);

  await scheduleDay();
  await scheduleDay("In a week");
  await click("Continue");
  assert.match(document.body.textContent, /Estimated|Estimate for 2 days/);
  const scheduled = service.readStorefrontInquiryDraft(context).draft.days;
  await click("Remove package");
  assert.ok(
    service
      .readStorefrontInquiryDraft(context)
      .draft.days.every((day) => !day.selections.package),
  );
  await click("Undo");
  assert.deepEqual(
    service.readStorefrontInquiryDraft(context).draft.days,
    scheduled,
  );
  await click("Review request");
  assert.equal(document.querySelectorAll(".wizard-day-estimate").length, 2);
  assert.match(document.body.textContent, /₱72,300/);
  assert.equal(
    document.querySelectorAll(".wizard-price-line[data-extra]").length,
    5,
  );
});

test("marketplace handoffs validate the listing, collection and quantities", () => {
  const choices = {
    collection: "packages",
    guestCount: 65,
    packageAddons: [{ addonId: "extra-hour", quantity: 2 }],
  };
  const url = new URL(
    service.catalogInquiryHref(listing, choices),
    "http://localhost",
  );
  const raw = url.searchParams.get("estimate");

  assert.deepEqual(service.readCatalogEstimate(raw, listing), choices);
  assert.equal(service.readCatalogEstimate(raw, replacement), undefined);
  assert.equal(service.readCatalogEstimate("{", listing), undefined);
  assert.equal(
    service.readCatalogEstimate(
      JSON.stringify({
        listingId: listing.id,
        choices: { ...choices, guestCount: -5 },
      }),
      listing,
    ),
    undefined,
  );
  assert.equal(
    service.readCatalogEstimate(
      JSON.stringify({
        listingId: listing.id,
        choices: {
          ...choices,
          packageAddons: [{ addonId: "album", quantity: 2.5 }],
        },
      }),
      listing,
    ),
    undefined,
  );

  const day = service.newInquiryDay();
  const selected = service.applyStorefrontEstimate(day, listing, {
    ...choices,
    packageAddons: [
      { addonId: "extra-guest", quantity: 15 },
      { addonId: "unavailable", quantity: 1 },
    ],
  });
  assert.deepEqual(selected.selections.packageAddons, []);
});

test("malformed persisted estimate quantities cannot restore into an inquiry", () => {
  service.saveStorefrontInquiryDraft(
    {
      ...context,
      estimateChoices: { collection: "venues", venueMinutes: "420" },
    },
    {
      fields: {
        eventType: "",
        contactName: "",
        phoneNumber: "",
        budget: "",
        details: "",
        timeZone: "Asia/Manila",
      },
      days: [service.newInquiryDay()],
    },
  );
  assert.equal(service.readStorefrontInquiryDraft(context), null);
});

test("ordinary hero and estimate actions open a single shared inquiry", async () => {
  const estimateChoices = {
    collection: "packages",
    guestCount: 65,
    packageAddons: [{ addonId: "extra-hour", quantity: 2 }],
  };

  const renderActions = (hero, estimate) =>
    createElement("div", null, hero, estimate);

  await mount(false, listing, undefined, { estimateChoices, renderActions });
  await click("Inquire about this package");
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.fromEstimate,
    undefined,
  );
  await click("Close booking request");

  await click("Inquire with this estimate");
  assert.equal(document.querySelectorAll(".booking-wizard[open]").length, 1);
  assert.equal(browser.location.search, "?inquiry=resume");
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.days[0].guestCount,
    "65",
  );

  await mount(true, listing, undefined, {
    estimateChoices: { ...estimateChoices, guestCount: 80 },
    renderActions,
  });
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.days[0].guestCount,
    "65",
  );
  assert.equal(document.querySelectorAll(".booking-wizard[open]").length, 1);
  await click("Close booking request");
  assert.equal(browser.location.search, "");
});

function olderPackageInquiry(applyToAll) {
  return {
    applyToAll,
    fields: {
      eventType: "Wedding",
      contactName: "Test Customer",
      phoneNumber: "09171234567",
      budget: "",
      details: "Keep this contact note.",
      timeZone: "Asia/Manila",
    },
    days: ["2099-06-12", "2099-06-13"].map((date) => ({
      ...service.newInquiryDay(),
      date,
      startsAt: `${date}T14:00:00+08:00`,
      schedule: { startDate: date, startTime: "14:00" },
      guestCount: "70",
      notes: `Keep notes for ${date}.`,
      selections: {
        package: { id: listing.id, name: listing.name },
        packageAddons: [{ addonId: "album", quantity: 2 }],
        chooseVenue: true,
        venue: { id: venue.id, name: venue.name },
        venueHours: "7",
        services: [
          { id: serviceItem.id, name: serviceItem.name, requestedPax: "65" },
          { id: secondService.id, name: secondService.name },
        ],
      },
    })),
  };
}

for (const applyToAll of [true, false]) {
  test(`package estimate replaces older choices with sharing ${applyToAll}`, async () => {
    const previous = olderPackageInquiry(applyToAll);
    const packageAddons = [
      { addonId: "extra-hour", quantity: 2 },
      { addonId: "album", quantity: 1 },
    ];
    service.saveStorefrontInquiryDraft(context, previous);

    await mount(false, listing, undefined, {
      estimateChoices: {
        collection: "packages",
        guestCount: 65,
        packageAddons,
      },
    });
    await click("Inquire with this estimate");

    const saved = service.readStorefrontInquiryDraft(context).draft;
    const [first, second] = saved.days;
    const cleanChoices = {
      package: { id: listing.id, name: listing.name },
      packageAddons,
      venue: { id: venue.id, name: venue.name },
      venueKind: "separate",
      venueHours: "7",
      chooseVenue: true,
      services: [],
    };
    assert.deepEqual(first.selections, cleanChoices);
    assert.equal(first.guestCount, "65");
    assert.deepEqual(saved.fields, previous.fields);
    assert.deepEqual(
      saved.days.map(({ date, startsAt, notes, schedule }) => ({
        date,
        startsAt,
        notes,
        schedule,
      })),
      previous.days.map(({ date, startsAt, notes, schedule }) => ({
        date,
        startsAt,
        notes,
        schedule,
      })),
    );

    if (applyToAll) {
      assert.deepEqual(second.selections, {
        ...cleanChoices,
        packageAddons: [packageAddons[0]],
      });
      assert.equal(second.guestCount, "65");
    } else {
      assert.deepEqual(second, previous.days[1]);
    }

    assert.match(
      document.querySelector(".wizard-kept-estimate")?.textContent ?? "",
      /replaced your earlier choices/i,
    );
  });
}

test("ordinary package CTA switches the shared days like the wizard picker", async () => {
  const previous = olderPackageInquiry(true);
  const oldPackage = { ...listing, includedServiceIds: [serviceItem.id] };
  const nextPackage = {
    ...replacement,
    maxGuests: 100,
  };
  service.saveStorefrontInquiryDraft(context, previous);
  await mount(false, nextPackage, undefined, {
    items: [oldPackage, nextPackage, venue, serviceItem, secondService],
  });
  await click("Inquire about this package");
  const saved = service.readStorefrontInquiryDraft(context).draft;

  assert.equal(saved.applyToAll, true);
  assert.deepEqual(
    saved.days.map(({ selections }) => selections.package?.id),
    [nextPackage.id, nextPackage.id],
  );

  for (const day of saved.days) {
    assert.equal(day.guestCount, "70");
    assert.equal(day.selections.venue, undefined);
    assert.equal(day.selections.venueHours, undefined);
    assert.equal(day.selections.packageAddons?.length ?? 0, 0);
    assert.deepEqual(day.selections.services, [
      { id: secondService.id, name: secondService.name },
    ]);
  }
});

test("a removed package add-on can be cleared from Selections before Review", async () => {
  const draft = olderPackageInquiry(true);
  draft.days = [draft.days[0]];
  const choice = draft.days[0].selections;
  choice.packageAddons = [
    { addonId: "removed-addon", quantity: 1 },
    { addonId: "album", quantity: 2 },
  ];
  service.saveStorefrontInquiryDraft(context, draft);
  await mount(true);
  await click("Continue");
  await click("Continue");
  await click("Continue");

  assert.match(document.body.textContent, /No longer available/);
  await click("Remove unavailable add-on");
  await click("Review request");
  const review = document.querySelector(".wizard-review");
  assert.match(review?.textContent ?? "", /Photo album × 2/);
  assert.deepEqual(
    service.readStorefrontInquiryDraft(context).draft.days[0].selections
      .packageAddons,
    [{ addonId: "album", quantity: 2 }],
  );
});

test("storefront draft drops broken nested choices and keeps valid ones", () => {
  const draft = olderPackageInquiry(true);
  draft.days[0].selections.services.unshift(null, { name: "Missing ID" });
  draft.days[0].selections.packageAddons.unshift({ quantity: 1 });
  draft.days[0].selections.venue = { name: "Missing ID" };
  service.saveStorefrontInquiryDraft(context, draft);
  const saved = service.readStorefrontInquiryDraft(context)?.draft;

  assert.deepEqual(saved?.fields, draft.fields);
  assert.deepEqual(
    saved.days[0].selections.services,
    draft.days[0].selections.services.slice(2),
  );
  assert.deepEqual(saved.days[0].selections.packageAddons, [
    { addonId: "album", quantity: 2 },
  ]);
  assert.equal(saved.days[0].selections.venue, undefined);
  assert.equal(saved.days[0].selections.venueHours, undefined);
  assert.deepEqual(saved.days[1], draft.days[1]);
});

test("included services respect package extras and coverage", async () => {
  const { BookingWizardChoices } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingWizardChoices.tsx",
  );
  const { bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const booth = {
    ...serviceItem,
    name: "Photo Booth",
    pricing: {
      ...serviceItem.pricing,
      includedPax: 30,
      extraPaxRateMinor: 5000,
      extraHourRateMinor: 150000,
    },
  };
  const catering = {
    ...secondService,
    name: "Catering",
    pricing: {
      ...serviceItem.pricing,
      includedMinutes: null,
      extraPaxRateMinor: 50000,
      extraHourRateMinor: null,
    },
  };

  const row = (item, extra) => ({
    serviceId: item.id,
    name: item.name,
    slug: item.slug,
    imageUrl: null,
    useStandaloneConfig: false,
    pricingMode: "base_excess",
    rateUnit: null,
    basePriceMinor: item.pricing.basePriceMinor,
    includedPax: 50,
    includedMinutes: null,
    allowExtraGuests: true,
    extraPaxRateMinor: item.pricing.extraPaxRateMinor,
    allowExtraHours: false,
    extraHourRateMinor: null,
    sortOrder: 0,
    standalone: item.pricing,
    ...extra,
  });

  const pkg = {
    ...listing,
    pricePesos: 148000,
    packageAddons: [
      { id: "guests", label: "Guests", unit: "guest", priceMinor: 65000 },
    ],
    packageServices: [
      row(booth, {
        includedMinutes: 180,
        allowExtraHours: true,
        extraHourRateMinor: 120000,
      }),
      row(catering, {}),
    ],
  };
  const catalog = [pkg, booth, catering];
  let day = {
    ...service.newInquiryDay(),
    guestCount: "65",
    selections: {
      package: { id: pkg.id, name: pkg.name },
      services: [
        {
          id: booth.id,
          name: booth.name,
          requestedPax: "60",
          requestedHours: "4",
        },
      ],
    },
  };
  let model;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const render = () => {
    model = bookingWizardDay(day, catalog);
    root.render(
      createElement(BookingWizardChoices, {
        items: catalog,
        day,
        model,
        issue: "",
        onChange: (next) => {
          day = next;
          render();
        },
      }),
    );
  };

  await act(async () => render());
  assert.equal(model.error, "");
  assert.equal(model.estimate.totalMinor, 15945000);
  assert.match(container.textContent, /Catering covers 50 of your 65 guests/);

  const field = (label) => {
    const node = [...container.querySelectorAll("label")].find((el) =>
      el.textContent.includes(label),
    );

    return node?.querySelector("input");
  };

  assert.equal(field("Additional guests for Catering").max, "2147483647");
  assert.equal(field("Additional hours for Photo Booth").max, "2");
  assert.ok(!field("Additional hours for Catering"));

  const add = [...container.querySelectorAll("button")].find(
    (el) => el.textContent.trim() === "Add 15 more",
  );

  assert.ok(add);
  await act(async () => add.click());
  assert.equal(model.error, "");
  assert.equal(model.estimate.totalMinor, 16695000);
  pkg.packageServices[1] = {
    ...pkg.packageServices[1],
    allowExtraGuests: false,
  };
  day = {
    ...day,
    selections: {
      ...day.selections,
      services: day.selections.services.filter(
        (entry) => entry.id !== catering.id,
      ),
    },
  };
  await act(async () => render());
  assert.ok(!field("Additional guests for Catering"));
  assert.match(container.textContent, /Catering covers 50 of your 65 guests/);
  assert.equal(model.error, "");

  profile = customer;
  await mount(false, pkg, undefined, { items: catalog });
  await startWizard();
  await scheduleDay();
  await click("Continue");

  for (let i = 0; i < 15; i++) await click("Increase Additional guests");

  assert.match(
    document.body.textContent,
    /Catering covers 50 of your 65 guests/,
  );
  await click("Review request");
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
});

test("Planning and booking details show package service terms and unknown rates", async () => {
  const { InquiryServiceRow } = await server.ssrLoadModule(
    "/src/components/booking-requests/InquiryServiceRow.tsx",
  );
  const { BookingOverview } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingOverview.tsx",
  );
  const included = {
    serviceId: null,
    name: "Catering",
    included: true,
    includedPax: 50,
    includedMinutes: 180,
    requestedPax: null,
    requestedHours: null,
    notes: null,
    allowExtraGuests: true,
    allowExtraHours: true,
    extraPaxRateMinor: 50000,
    extraHourRateMinor: null,
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const show = (element) => act(async () => root.render(element));

  await show(
    createElement(
      "ul",
      null,
      createElement(InquiryServiceRow, {
        service: included,
        organizerId: organizer.id,
        inquiryId: "inquiry",
        onChange: () => {},
        onRemove: () => {},
      }),
    ),
  );
  assert.match(container.textContent, /50 guests/);
  assert.match(container.textContent, /3 hours/);
  assert.match(container.textContent, /Extra guests: ₱500 per guest/);
  assert.match(container.textContent, /Extra hours: Price on request/);
  const item = {
    inquiryDetails: {},
    eventDays: [
      { id: "day", date: "2099-06-12", guestCount: 65, services: [included] },
    ],
  };
  await show(createElement(BookingOverview, { item }));
  assert.match(container.textContent, /50 guests included/);
  assert.match(container.textContent, /3 h included/);
  assert.match(container.textContent, /Extra guests: ₱500 per guest/);
  assert.match(container.textContent, /Extra hours: Price on request/);
  const disabled = {
    ...included,
    allowExtraGuests: false,
    allowExtraHours: false,
  };
  await show(
    createElement(
      "ul",
      null,
      createElement(InquiryServiceRow, {
        service: disabled,
        organizerId: organizer.id,
        inquiryId: "inquiry",
        onChange: () => {},
        onRemove: () => {},
      }),
    ),
  );
  assert.match(container.textContent, /Extra guests: Not available/);
  assert.match(container.textContent, /Extra hours: Not available/);
});

test("restored listing choices use the saved package terms", async () => {
  const { bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const { inquiryListingChoice, readStoredInquiryDay } =
    await server.ssrLoadModule(
      "/src/lib/services/salikha/storefront-intent.ts",
    );
  const day = {
    id: "draft-day",
    date: "2099-01-01",
    guestCount: "30",
    notes: "",
    selections: { package: inquiryListingChoice(listing), services: [] },
  };
  const restored = readStoredInquiryDay(JSON.parse(JSON.stringify(day)), false);
  assert.ok(restored);
  const changed = { ...listing, name: "Renamed package", pricePesos: 99999 };
  const view = bookingWizardDay(restored, [changed]);
  assert.equal(view.packageItem?.name, listing.name);
  assert.equal(view.packageItem?.pricePesos, listing.pricePesos);
});

test("private venue drafts survive restoration and normalize on submission", () => {
  const first = service.newInquiryDay();
  first.selections = {
    services: [{ id: serviceItem.id, name: serviceItem.name }],
    venueKind: "customer_provided",
    customerVenue: { name: " Hotel ", address: " Road ", instructions: "  " },
  };
  const second = service.newInquiryDay();
  second.selections = {
    services: [{ id: serviceItem.id, name: serviceItem.name }],
    venueKind: "help_requested",
  };

  const restored = [first, second].map((day) =>
    service.readStoredInquiryDay(JSON.parse(JSON.stringify(day)), false),
  );

  assert.deepEqual(restored, [first, second]);
  const draft = {
    fields: {
      eventType: "Wedding",
      contactName: "Customer",
      phoneNumber: "+639171234567",
      budget: "",
      details: "",
      timeZone: "Asia/Manila",
    },
    days: restored,
  };
  const payload = service.inquiryPayload(draft, {
    customerId: organizer.id,
    submissionKey: organizer.id,
  });
  assert.deepEqual(payload.requestedDays[0].customerVenue, {
    name: "Hotel",
    address: "Road",
    instructions: null,
  });
  assert.equal(payload.requestedDays[1].venueKind, "help_requested");
  assert.equal(payload.requestedDays[1].venueId, null);
  assert.equal(payload.requestedDays[1].customerVenue, undefined);
  first.selections.customerVenue.address = " ";
  assert.equal(
    service.inquirySelectionErrors(first.selections).venueAddress,
    "Enter a valid venue address.",
  );
});

test("package selection preserves an explicit private venue", async () => {
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const day = service.newInquiryDay();
  day.selections.venueKind = "help_requested";
  day.selections.services = [{ id: serviceItem.id, name: serviceItem.name }];
  const selected = chooseInquiryPackage(
    day,
    listing,
    bookingWizardDay(day, [listing, serviceItem]),
    [listing, serviceItem],
  );
  assert.equal(selected.selections.venueKind, "help_requested");
  assert.equal(selected.selections.venue, undefined);
  const estimate = service.applyStorefrontEstimate(day, listing, {
    collection: "packages",
    venueKind: "none",
  });
  assert.equal(estimate.selections.venueKind, "help_requested");
});

test("venue arrangement controls retain input and clear incompatible catalog choices", async () => {
  const { BookingWizardChoices } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingWizardChoices.tsx",
  );
  const { bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  let day = {
    ...service.newInquiryDay(),
    guestCount: "20",
    selections: { services: [{ id: serviceItem.id, name: serviceItem.name }] },
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const render = () =>
    root.render(
      createElement(BookingWizardChoices, {
        items: [serviceItem],
        day,
        model: bookingWizardDay(day, [serviceItem]),
        issue: "Enter a venue name.",
        onChange: (next) => {
          day = next;
          render();
        },
      }),
    );

  await act(async () => render());

  const button = (name) =>
    [...container.querySelectorAll("button")].find((node) =>
      node.textContent.includes(name),
    );

  await act(async () => button("Choose a venue").click());

  const radio = (label) =>
    [...container.querySelectorAll("label")]
      .find((node) => node.textContent.includes(label))
      .querySelector('input[type="radio"]');

  await act(async () => radio("I have my own venue").click());

  const name = [...container.querySelectorAll("label")]
    .find((node) => node.textContent.includes("Venue name"))
    .querySelector("input");

  assert.equal(name.getAttribute("aria-invalid"), "true");
  assert.ok(name.getAttribute("aria-describedby"));
  assert.equal(day.selections.venueKind, "customer_provided");
  await act(async () => button("Change venue arrangement").click());
  await act(async () => radio("I need help finding a venue").click());
  assert.equal(day.selections.venueKind, "help_requested");
  assert.equal(day.selections.customerVenue, undefined);
  assert.equal(day.selections.venue, undefined);
  assert.ok(container.textContent.includes("Help finding a venue requested"));
});

test("sign-in booking draft restores an incomplete private venue", async () => {
  const { saveBookingDraft, readBookingDraft, clearBookingDraft } =
    await server.ssrLoadModule(
      "/src/lib/services/booking-requests/booking-draft.ts",
    );
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: browser.sessionStorage,
  });
  const day = service.newInquiryDay();
  day.selections = {
    services: [],
    venueKind: "customer_provided",
    customerVenue: { name: "Hotel", address: "", instructions: "" },
  };
  const draft = {
    item: null,
    fields: {
      eventType: "",
      customEventType: "",
      contactName: "",
      phoneNumber: "",
      specialRequests: "",
      budget: "",
      timeZone: "Asia/Manila",
      submissionKey: "test",
      days: [
        {
          key: "one",
          date: "",
          guestCount: "",
          notes: "",
          package: null,
          venue: null,
          services: [],
        },
      ],
    },
    wizard: {
      fields: {
        eventType: "",
        contactName: "",
        phoneNumber: "",
        budget: "",
        details: "",
        timeZone: "Asia/Manila",
      },
      days: [day],
    },
  };
  saveBookingDraft(draft, "fresh-inquiry");
  assert.deepEqual(
    readBookingDraft("fresh-inquiry")?.wizard?.days[0].selections,
    day.selections,
  );
  clearBookingDraft("fresh-inquiry");
  delete globalThis.sessionStorage;
});

test("private arrangements remove venue charges while preserving service charges", async () => {
  const { bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const catalog = [venue, serviceItem];
  const day = {
    ...service.newInquiryDay(),
    guestCount: "20",
    selections: {
      services: [{ id: serviceItem.id, name: serviceItem.name }],
      venue: { id: venue.id, name: venue.name },
      venueKind: "separate",
      venueHours: "8",
    },
  };
  const catalogPrice = bookingWizardDay(day, catalog).estimate;
  const ownPrice = bookingWizardDay(
    {
      ...day,
      selections: {
        ...day.selections,
        venue: undefined,
        venueHours: undefined,
        venueKind: "customer_provided",
        customerVenue: { name: "Hotel", address: "Road", instructions: "" },
      },
    },
    catalog,
  ).estimate;
  assert.ok(catalogPrice.lines.some((line) => line.source === "venue"));
  assert.ok(!ownPrice.lines.some((line) => line.source === "venue"));
  assert.deepEqual(
    ownPrice.lines.filter((line) => line.source === "service"),
    catalogPrice.lines.filter((line) => line.source === "service"),
  );
});

test("changing packages preserves explicit catalog and neutral choices", async () => {
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const day = {
    ...service.newInquiryDay(),
    guestCount: "20",
    selections: {
      services: [],
      venueKind: "separate",
      venue: { id: venue.id, name: venue.name },
      venueHours: "8",
    },
  };
  const catalog = [listing, venue];
  const result = chooseInquiryPackage(
    day,
    listing,
    bookingWizardDay(day, catalog),
    catalog,
  );
  assert.equal(result.selections.venue.id, venue.id);
  assert.equal(result.selections.venueKind, "separate");
  assert.equal(result.selections.venueHours, "8");
  const neutral = { ...day, selections: { services: [], venueKind: "none" } };
  assert.equal(
    chooseInquiryPackage(
      neutral,
      listing,
      bookingWizardDay(neutral, catalog),
      catalog,
    ).selections.venueKind,
    "none",
  );
});

test("package defaults clear on removal and recompute after draft restore", async () => {
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const otherVenue = { ...venue, id: "another-venue", name: "Other venue" };
  const firstPackage = { ...listing, packageVenueIds: [venue.id] };
  const secondPackage = { ...replacement, packageVenueIds: [otherVenue.id] };
  const catalog = [firstPackage, secondPackage, venue, otherVenue];

  const choose = (day, pkg) =>
    chooseInquiryPackage(day, pkg, bookingWizardDay(day, catalog), catalog);

  const first = choose(service.newInquiryDay(), firstPackage);

  assert.equal(first.selections.venue.id, venue.id);
  assert.equal(first.selections.venueDefaulted, true);

  const restored = service.readStoredInquiryDay(
    JSON.parse(JSON.stringify(first)),
  );
  assert.equal(restored.selections.venueDefaulted, true);
  const removed = choose(restored, null);
  assert.equal(removed.selections.venue, undefined);
  assert.equal(removed.selections.venueKind, undefined);
  assert.ok(
    !bookingWizardDay(removed, catalog).estimate.lines.some(
      (line) => line.source === "venue",
    ),
  );
  const switched = choose(restored, secondPackage);
  assert.equal(switched.selections.venue.id, otherVenue.id);
  assert.equal(switched.selections.venueKind, "included");
  assert.equal(switched.selections.venueDefaulted, true);

  const explicit = {
    ...first,
    selections: { ...first.selections, venueDefaulted: undefined },
  };
  const kept = choose(explicit, secondPackage);
  assert.equal(kept.selections.venue.id, venue.id);
  assert.equal(kept.selections.venueKind, "separate");
  assert.equal(choose(explicit, null).selections.venue.id, venue.id);

  const withoutVenue = choose(service.newInquiryDay(), {
    ...replacement,
    packageVenueIds: [],
  });
  assert.equal(withoutVenue.selections.venueDefaulted, true);
  assert.equal(
    choose(withoutVenue, firstPackage).selections.venue.id,
    venue.id,
  );
});

test("catalog estimator carries automatic and explicit venue choices into drafts", async () => {
  const { PackageDetail } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogContent.tsx",
  );
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const pkg = { ...listing, packageVenueIds: [venue.id] };
  const catalog = [pkg, venue];
  let estimate;
  const item = {
    ...pkg,
    price: { amountMinor: 3000000 },
    details: { venue, venues: [venue], inclusions: [] },
  };

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(PackageDetail, {
        item,
        bookingAction: (choices, render) => {
          estimate = choices;

          return render(null);
        },
      }),
    ),
  );
  assert.equal(estimate.venueKind, "included");
  assert.equal(estimate.venueDefaulted, true);

  const defaultRadio = [...container.querySelectorAll("label")]
    .find((node) => node.textContent.includes(venue.name))
    .querySelector('input[type="radio"]');

  await act(async () => defaultRadio.click());
  assert.equal(estimate.venueDefaulted, false);
  await act(async () =>
    root.render(
      createElement(PackageDetail, {
        key: "fresh-default",
        item,
        bookingAction: (choices, render) => {
          estimate = choices;

          return render(null);
        },
      }),
    ),
  );
  const initial = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    pkg,
    estimate,
  );
  const frozen = service.readStoredInquiryDay(
    JSON.parse(JSON.stringify(initial)),
    true,
  );
  assert.equal(frozen.selections.venueDefaulted, true);
  const removed = chooseInquiryPackage(
    frozen,
    null,
    bookingWizardDay(frozen, catalog),
    catalog,
  );
  assert.equal(removed.selections.venue, undefined);
  assert.equal(removed.selections.venueKind, undefined);

  const noVenue = [...container.querySelectorAll("label")]
    .find((node) => node.textContent.includes("No venue"))
    .querySelector('input[type="radio"]');

  await act(async () => noVenue.click());
  assert.equal(estimate.venueKind, "none");
  assert.equal(estimate.venueDefaulted, false);
  const explicit = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    pkg,
    estimate,
  );
  const restored = service.readStoredInquiryDay(
    JSON.parse(JSON.stringify(explicit)),
    true,
  );
  assert.equal(
    chooseInquiryPackage(
      restored,
      null,
      bookingWizardDay(restored, catalog),
      catalog,
    ).selections.venueKind,
    "none",
  );

  const includedRadio = [...container.querySelectorAll("label")]
    .find((node) => node.textContent.includes(venue.name))
    .querySelector('input[type="radio"]');

  await act(async () => includedRadio.click());
  assert.equal(estimate.venueDefaulted, false);
  const chosen = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    pkg,
    estimate,
  );
  const chosenRestored = service.readStoredInquiryDay(
    JSON.parse(JSON.stringify(chosen)),
    true,
  );
  assert.equal(
    chooseInquiryPackage(
      chosenRestored,
      null,
      bookingWizardDay(chosenRestored, catalog),
      catalog,
    ).selections.venue.id,
    venue.id,
  );
  await act(async () =>
    root.render(
      createElement(PackageDetail, {
        key: "no-fit",
        item,
        initialGuests: 100,
        bookingAction: (choices, render) => {
          estimate = choices;

          return render(null);
        },
      }),
    ),
  );
  assert.equal(estimate.venueKind, "none");
  assert.equal(estimate.venueDefaulted, true);

  const defaultNone = [...container.querySelectorAll("label")]
    .find((node) => node.textContent.includes("No venue"))
    .querySelector('input[type="radio"]');

  await act(async () => defaultNone.click());
  assert.equal(estimate.venueDefaulted, false);
});

test("automatic no venue from an estimate is replaced when choosing a package", async () => {
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const pkg = { ...listing, packageVenueIds: [venue.id] };
  const automatic = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    replacement,
    {
      collection: "packages",
      venueKind: "none",
      venueDefaulted: true,
    },
  );
  const restored = service.readStoredInquiryDay(
    JSON.parse(JSON.stringify(automatic)),
    true,
  );
  const catalog = [pkg, replacement, venue];
  const changed = chooseInquiryPackage(
    restored,
    pkg,
    bookingWizardDay(restored, catalog),
    catalog,
  );

  assert.equal(changed.selections.venue.id, venue.id);
  assert.equal(changed.selections.venueDefaulted, true);
});

test("wizard confirms an already selected automatic venue", async () => {
  const { BookingWizardChoices } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingWizardChoices.tsx",
  );
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const pkg = { ...listing, packageVenueIds: [venue.id] };
  const catalog = [pkg, venue];
  const empty = service.newInquiryDay();
  let day = chooseInquiryPackage(
    empty,
    pkg,
    bookingWizardDay(empty, catalog),
    catalog,
  );

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const render = () =>
    root.render(
      createElement(BookingWizardChoices, {
        items: catalog,
        day,
        model: bookingWizardDay(day, catalog),
        onChange: (next) => {
          day = next;
          render();
        },
      }),
    );

  await act(async () => render());

  const change = [...container.querySelectorAll("button")].find(
    (node) => node.getAttribute("aria-label") === "Change venue",
  );

  await act(async () => change.click());

  const radio = [...container.querySelectorAll("label")]
    .find((node) => node.textContent.includes(venue.name))
    .querySelector('input[type="radio"]');

  await act(async () => radio.click());
  assert.equal(day.selections.venueDefaulted, undefined);
  assert.equal(
    chooseInquiryPackage(day, null, bookingWizardDay(day, catalog), catalog)
      .selections.venue.id,
    venue.id,
  );
});

test("Space confirms checked catalog and wizard defaults without changing other keys", async () => {
  const { PackageDetail } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogContent.tsx",
  );
  const { BookingWizardChoices } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingWizardChoices.tsx",
  );
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const pkg = { ...listing, packageVenueIds: [venue.id] };
  const item = {
    ...pkg,
    price: { amountMinor: 3000000 },
    details: { venue, venues: [venue], inclusions: [] },
  };
  const catalog = [pkg, venue];
  let estimate;

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const press = async (radio, key) => {
    const down = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });

    await act(async () => {
      radio.focus();
      radio.dispatchEvent(down);
      radio.dispatchEvent(
        new window.KeyboardEvent("keyup", {
          key,
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    return down.defaultPrevented;
  };

  const catalogRender = (key, initialGuests) =>
    root.render(
      createElement(PackageDetail, {
        key,
        item,
        initialGuests,
        bookingAction: (choices, render) => {
          estimate = choices;

          return render(null);
        },
      }),
    );

  const findRadio = (label) =>
    [...container.querySelectorAll("label")]
      .find((node) => node.textContent.includes(label))
      .querySelector('input[type="radio"]');

  await act(async () => catalogRender("included", 50));
  let radio = findRadio(venue.name);

  assert.equal(await press(radio, "ArrowRight"), false);
  assert.equal(estimate.venueDefaulted, true);
  assert.equal(await press(radio, " "), true);
  assert.equal(estimate.venueDefaulted, false);
  const selected = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    pkg,
    estimate,
  );
  assert.equal(
    chooseInquiryPackage(
      selected,
      null,
      bookingWizardDay(selected, catalog),
      catalog,
    ).selections.venue.id,
    venue.id,
  );
  await act(async () => catalogRender("none", 100));
  radio = findRadio("No venue");
  assert.equal(await press(radio, " "), true);
  assert.equal(estimate.venueDefaulted, false);
  assert.equal(estimate.venueKind, "none");

  for (const kind of ["included", "none"]) {
    const empty = service.newInquiryDay();
    let day =
      kind === "included"
        ? chooseInquiryPackage(
            empty,
            pkg,
            bookingWizardDay(empty, catalog),
            catalog,
          )
        : {
            ...empty,
            selections: {
              services: [],
              venueKind: "none",
              venueDefaulted: true,
            },
          };
    let changes = 0;

    const render = () =>
      root.render(
        createElement(BookingWizardChoices, {
          key: kind,
          items: catalog,
          day,
          model: bookingWizardDay(day, catalog),
          onChange: (next) => {
            changes++;
            day = next;
            render();
          },
        }),
      );

    await act(async () => render());

    const opener = [...container.querySelectorAll("button")].find((button) =>
      kind === "included"
        ? button.getAttribute("aria-label") === "Change venue"
        : button.textContent.includes("Choose a venue"),
    );

    await act(async () => opener.click());
    radio = findRadio(kind === "included" ? venue.name : "No venue");
    assert.equal(await press(radio, " "), true);
    assert.equal(changes, 1);
    assert.equal(day.selections.venueDefaulted, undefined);
    assert.equal(day.selections.venueKind, kind);
  }
});

test("package estimates replace automatic venue defaults and retain explicit choices", async () => {
  const { chooseInquiryPackage, bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const pkg = { ...listing, packageVenueIds: [venue.id] };
  const catalog = [pkg, replacement, venue];
  const automatic = chooseInquiryPackage(
    service.newInquiryDay(),
    pkg,
    bookingWizardDay(service.newInquiryDay(), catalog),
    catalog,
  );
  const estimate = { collection: "packages", venueKind: "none" };
  const changed = service.applyStorefrontEstimate(
    automatic,
    replacement,
    estimate,
  );
  assert.equal(changed.selections.venue, undefined);
  assert.equal(changed.selections.venueKind, "none");
  const explicit = service.selectInquiryListing(automatic.selections, venue);
  assert.equal(explicit.venueDefaulted, undefined);
  const kept = service.applyStorefrontEstimate(
    { ...automatic, selections: explicit },
    replacement,
    estimate,
  );
  assert.equal(kept.selections.venue.id, venue.id);
  assert.equal(kept.selections.venueKind, "separate");
});

test("package estimates preserve saved venues and recompute package membership", async () => {
  const { bookingWizardDay } = await server.ssrLoadModule(
    "/src/components/booking-requests/booking-wizard-day.ts",
  );
  const selected = { id: venue.id, name: venue.name };
  const estimate = { collection: "packages", venueKind: "none" };
  const day = {
    ...service.newInquiryDay(),
    guestCount: "20",
    selections: {
      venue: selected,
      venueKind: "separate",
      venueHours: "7",
      services: [],
    },
  };
  const includedPackage = { ...listing, packageVenueIds: [venue.id] };
  const included = service.applyStorefrontEstimate(
    day,
    includedPackage,
    estimate,
  );
  assert.deepEqual(included.selections.venue, selected);
  assert.equal(included.selections.venueKind, "included");
  assert.equal(included.selections.venueHours, undefined);
  assert.ok(
    !bookingWizardDay(included, [includedPackage, venue]).estimate.lines.some(
      (line) => line.source === "venue",
    ),
  );

  const formerlyIncluded = {
    ...day,
    selections: {
      ...day.selections,
      venueKind: "included",
      venueHours: undefined,
    },
  };
  const separate = service.applyStorefrontEstimate(
    formerlyIncluded,
    listing,
    estimate,
  );
  assert.deepEqual(separate.selections.venue, selected);
  assert.equal(separate.selections.venueKind, "separate");
  assert.ok(
    bookingWizardDay(separate, [listing, venue]).estimate.lines.some(
      (line) => line.source === "venue",
    ),
  );

  const neutral = { ...day, selections: { services: [], venueKind: "none" } };
  const keptNone = service.applyStorefrontEstimate(neutral, includedPackage, {
    collection: "packages",
    venueKind: "included",
    venueId: venue.id,
  });
  assert.equal(keptNone.selections.venueKind, "none");
  assert.equal(keptNone.selections.venue, undefined);

  const fresh = service.applyStorefrontEstimate(
    service.newInquiryDay(),
    includedPackage,
    { collection: "packages", venueKind: "included", venueId: venue.id },
  );
  assert.equal(fresh.selections.venueKind, "included");
  assert.equal(fresh.selections.venue.id, venue.id);

  const own = {
    ...day,
    selections: {
      services: [],
      venueKind: "customer_provided",
      customerVenue: { name: "Hotel", address: "Road", instructions: "" },
    },
  };
  const explicitVenue = service.applyStorefrontEstimate(own, venue, {
    collection: "venues",
    venueMinutes: 360,
  });
  assert.equal(explicitVenue.selections.venue.id, venue.id);
  assert.equal(explicitVenue.selections.venueKind, "separate");
  assert.equal(explicitVenue.selections.customerVenue, undefined);
  assert.equal(explicitVenue.selections.venueHours, "6");
});

test("package estimate does not claim a retained venue was replaced", async () => {
  const previous = olderPackageInquiry(false);
  previous.days = [previous.days[0]];
  previous.days[0].guestCount = "50";
  previous.days[0].selections.services = [];
  previous.days[0].selections.packageAddons = undefined;
  previous.days[0].selections.venueKind = "separate";
  service.saveStorefrontInquiryDraft(context, previous);
  await mount(false, listing, undefined, {
    items: [listing, venue],
    estimateChoices: { collection: "packages", guestCount: 50 },
  });
  await click("Inquire with this estimate");
  const saved = service.readStorefrontInquiryDraft(context).draft;
  assert.equal(saved.days[0].selections.venue.id, venue.id);
  assert.equal(saved.days[0].selections.venueKind, "separate");
  assert.equal(saved.replacedChoices, undefined);
  assert.doesNotMatch(
    document.querySelector(".wizard-kept-estimate")?.textContent ?? "",
    /replaced your earlier choices/i,
  );
});

test("package estimate does not claim an unchanged service was replaced", async () => {
  const previous = olderPackageInquiry(false);
  previous.days = [previous.days[0]];
  previous.days[0].guestCount = "50";
  previous.days[0].selections = {
    package: { id: listing.id, name: listing.name },
    services: [
      { id: serviceItem.id, name: serviceItem.name, requestedPax: "65" },
    ],
  };
  const pkg = {
    ...listing,
    packageServices: [{ serviceId: serviceItem.id, name: serviceItem.name }],
  };
  service.saveStorefrontInquiryDraft(context, previous);
  await mount(false, pkg, undefined, {
    items: [pkg, serviceItem],
    estimateChoices: {
      collection: "packages",
      guestCount: 50,
      services: [{ serviceId: serviceItem.id, requestedPax: 65 }],
    },
  });
  await click("Inquire with this estimate");
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.replacedChoices,
    undefined,
  );
});

test("private and help package estimates survive frozen retry restoration", () => {
  for (const selections of [
    {
      venueKind: "customer_provided",
      customerVenue: { name: "Hotel", address: "Road", instructions: "" },
      services: [],
    },
    { venueKind: "help_requested", services: [] },
  ]) {
    const original = { ...service.newInquiryDay(), selections };
    const estimated = service.applyStorefrontEstimate(original, listing, {
      collection: "packages",
    });
    assert.equal(estimated.selections.venue, undefined);
    const frozen = JSON.parse(JSON.stringify(estimated));
    assert.equal(Object.hasOwn(frozen.selections, "venue"), false);
    assert.deepEqual(service.readStoredInquiryDay(frozen, true), frozen);
  }
});
