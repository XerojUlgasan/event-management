import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const organizer = {
  id: "organizer-a",
  slug: "first-organizer",
  name: "First Organizer",
};

const listing = {
  id: "listing-a",
  slug: "garden",
  collection: "packages",
  name: "Garden Reception",
  description: "Outdoor reception with a covered backup plan.",
};

const replacement = {
  ...listing,
  id: "replacement-listing",
  slug: "city-wedding",
  name: "City Wedding",
};

const venue = {
  id: "venue-a",
  slug: "pavilion",
  collection: "venues",
  name: "Hilltop Pavilion",
};

const serviceItem = {
  id: "service-a",
  slug: "styling",
  collection: "services",
  name: "Styling",
};

const secondService = {
  ...serviceItem,
  id: "service-b",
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
              reference: "BR-SAVED",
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
  const scope = container.querySelector("dialog[open]") ?? container;

  const button = [...scope.querySelectorAll("button")].find(
    (element) =>
      element.textContent.trim() === label ||
      element.getAttribute("aria-label") === label,
  );

  assert.ok(button, `Missing button ${label}`);
  await act(async () => button.click());
}

async function enter(selector, value) {
  const input = container.querySelector(selector);
  assert.ok(input, `Missing field ${selector}`);
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function fillAndReview() {
  await click("Book a package");
  assert.match(container.textContent, /Tell us about your event/);
  assert.match(
    container.querySelector(".salikha-inquiry-display-item").textContent,
    /Garden Reception/,
  );
  await enter('[name="eventType"]', "Garden wedding");
  await enter('[type="date"]', "2099-08-18");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Continue to extras");
  await click("Skip to review");
  assert.match(container.textContent, /Review your booking request/);
}

test("continuation URLs carry only a validated storefront and listing path", () => {
  const href = service.storefrontIntentHref(context);
  assert.equal(
    href,
    "/login?storefront=first-organizer&collection=packages&listing=garden",
  );
  const intent = service.parseStorefrontIntent(href.slice(href.indexOf("?")));
  assert.deepEqual(intent, {
    organizerSlug: organizer.slug,
    listing: context.listing,
  });
  assert.equal(
    service.storefrontResumeHref(intent),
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

test("review remains editable and resumes without sending until the customer acts", async () => {
  await mount();
  await fillAndReview();
  assert.match(container.textContent, /First Organizer/);
  assert.match(container.textContent, /Garden Reception/);
  assert.match(container.textContent, /Sign in to continue/);
  await click("Edit event details");
  await enter('[name="contactName"]', "");
  await click("Back to review");
  assert.match(container.textContent, /Ana Reyes/);
  await click("Edit event details");
  await enter('[name="guestCount"]', "72");
  await click("Save details");
  assert.match(container.textContent, /Guests72/);
  assert.equal(posts.length, 0);

  profile = { id: "customer-a", role: "customer" };
  await mount(true);
  assert.match(container.textContent, /Review your booking request/);
  assert.match(container.textContent, /Guests72/);
  assert.equal(posts.length, 0);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].guestCount, 72);
  assert.equal(posts[0].packageId, listing.id);
  assert.match(posts[0].submissionKey, /^[a-f0-9-]{36}$/);
  assert.match(container.textContent, /BR-SAVED/);
  assert.match(container.textContent, /Under review/);
  assert.ok(
    container.querySelector(
      'a[href="/app/messages?conversation=saved-thread&storefront=first-organizer"]',
    ),
  );
  assert.ok(
    container.querySelector(
      'a[href="/app/events?bookingRequest=saved-inquiry&storefront=first-organizer"]',
    ),
  );
  assert.equal(service.readStorefrontInquiryDraft(context), null);
});

test("failed and cancelled sign-in preserve the unsent review", async () => {
  await mount();
  await fillAndReview();
  await click("Sign in to continue");
  await enter('input[name="email"]', "fixture@example.test");
  await enter('input[name="password"]', "fixture-password");
  const submit = container.querySelector('.auth-dialog button[type="submit"]');
  assert.ok(submit);
  await act(async () => submit.click());
  assert.match(container.textContent, /Invalid sign-in details/);

  const cancel = container.querySelector(
    '.auth-dialog [aria-label="Close dialog"]',
  );
  assert.ok(cancel);
  await act(async () => cancel.click());
  assert.match(container.textContent, /Review your booking request/);
  assert.match(container.textContent, /First Organizer/);
  assert.equal(posts.length, 0);
  assert.ok(service.readStorefrontInquiryDraft(context));
});

test("an account change during session refresh sends nothing", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount();
  await fillAndReview();
  profile = { id: "customer-b", role: "customer" };
  await click("Submit Booking Request");
  assert.match(container.textContent, /Your session changed/);
  assert.equal(posts.length, 0);
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.attempt,
    undefined,
  );
});

test("send waits until the attempted request can be recovered from the tab", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount();
  await fillAndReview();

  const storage = Object.getOwnPropertyDescriptor(browser, "sessionStorage");
  Object.defineProperty(browser, "sessionStorage", {
    configurable: true,
    get() {
      throw new Error("Storage is unavailable");
    },
  });

  try {
    await click("Submit Booking Request");
    assert.match(container.textContent, /couldn’t save your inquiry for retry/);
    assert.equal(posts.length, 0);
  } finally {
    if (storage) Object.defineProperty(browser, "sessionStorage", storage);
    else delete browser.sessionStorage;
  }

  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.match(container.textContent, /Under review/);
});

test("an uncertain submission retries the identical reviewed payload and request ID", async () => {
  profile = { id: "customer-a", role: "customer" };
  sendStatus = 503;
  await mount();
  await fillAndReview();
  await click("Submit Booking Request");
  assert.match(container.textContent, /Temporary issue/);
  assert.equal(posts.length, 1);

  sendStatus = 201;
  await mount(true, null, context);
  await click("Submit Booking Request");
  assert.deepEqual(posts, [posts[0], posts[0]]);
  assert.match(container.textContent, /Under review/);
});

test("stale selection keeps the reviewed UUID and lets the customer reselect with saved details", async () => {
  profile = { id: "administrator", role: "admin" };
  await mount();
  await fillAndReview();
  assert.match(container.textContent, /Use a customer account/);
  assert.doesNotMatch(container.textContent, /Submit Booking Request/);
  assert.equal(posts.length, 0);

  profile = { id: "customer-a", role: "customer" };
  await mount(true);
  assert.equal(
    service.readStorefrontInquiryDraft({
      ...context,
      listing: { ...context.listing, slug: "other-listing" },
    }),
    null,
  );
  sendStatus = 404;
  sendCode = "listing_unavailable";
  resourceId = listing.id;
  await click("Submit Booking Request");
  assert.match(
    container.textContent,
    /Garden Reception is no longer available/,
  );
  assert.equal(posts[0].packageId, listing.id);
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.fields.eventType,
    "Garden wedding",
  );

  await click("Edit primary selection");
  await click("Packages");
  await click("Select City Wedding");
  assert.match(container.textContent, /Garden wedding/);
  assert.equal(posts.length, 1);
  sendStatus = 201;
  await click("Submit Booking Request");
  assert.equal(posts[1].packageId, replacement.id);
  assert.notEqual(posts[0].submissionKey, posts[1].submissionKey);
});

test("custom events keep optional details and submit all preferred dates in order", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount(false, null);
  await click("Plan a custom event");
  assert.match(container.textContent, /What would you like to book/);
  await click("Plan a custom event");
  await enter('[name="eventType"]', "Outdoor reception");
  await enter('[type="date"]', "2099-08-20");
  await click("Add another date");
  await enter(
    '.salikha-inquiry-date:last-of-type input[type="date"]',
    "2099-08-18",
  );
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");

  await enter('[name="budget"]', "₱50,000 to ₱70,000");
  const venuePlans = container.querySelector('[name="venueMode"]');
  await act(async () => {
    venuePlans.value = "outside";
    venuePlans.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await enter('[name="venueDetails"]', "Community hall");
  await click("Continue to extras");
  await click("Skip to review");
  assert.match(container.textContent, /Custom event/);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].packageId, undefined);
  assert.equal(posts[0].budget, "₱50,000 to ₱70,000");
  assert.equal(posts[0].venueMode, "outside");
  assert.equal(posts[0].venueDetails, "Community hall");
  assert.deepEqual(posts[0].requestedDays, [
    { date: "2099-08-18" },
    { date: "2099-08-20" },
  ]);
});

test("a venue draft resumes for the same organizer across resolved listings", () => {
  const scope = {
    organizerId: "7f2c10dc-1041-48db-9a33-9cbff0e052ba",
    organizerSlug: "second-events",
    organizerName: "Second Events",
    listing: { collection: "venues", slug: "hilltop-pavilion" },
  };
  const draft = {
    selections: { venue: { id: venue.id, name: venue.name }, services: [] },
    fields: {
      eventType: "Graduation",
      contactName: "Example Customer",
      phoneNumber: "09171234567",
      dates: ["2099-03-01"],
      timeZone: "Asia/Manila",
      venueMode: "",
      venueDetails: "",
      guestCount: "50",
      budget: "",
      details: "Seating for 50 guests.",
    },
  };
  const login = new URL(
    service.storefrontIntentHref(scope),
    "https://example.test",
  );
  const returned = service.parseStorefrontIntent(login.search);
  assert.equal(
    service.storefrontResumeHref(returned),
    "/o/second-events/venues/hilltop-pavilion?inquiry=resume",
  );
  const oldDraft = {
    ...draft,
    fields: {
      ...draft.fields,
      dateFlexible: false,
      datePreference: "Hidden text",
    },
  };
  assert.equal(service.saveStorefrontInquiryDraft(scope, oldDraft), true);
  assert.deepEqual(service.readStorefrontInquiryDraft(returned), {
    context: scope,
    draft,
  });
  assert.equal(
    service.readStorefrontInquiryDraft({
      ...scope,
      organizerSlug: "first-events",
    }),
    null,
  );
  assert.equal(
    service.readStorefrontInquiryDraft(returned, {
      ...scope,
      organizerId: "different-organizer",
    }),
    null,
  );
});

test("resuming a flexible draft keeps answers and never requests hidden dates", async () => {
  await mount();
  await fillAndReview();
  const { draft } = service.readStorefrontInquiryDraft(context);
  service.saveStorefrontInquiryDraft(context, {
    ...draft,
    fields: {
      ...draft.fields,
      dateFlexible: true,
      datePreference: "Any Saturday in June",
      details: "Outdoor seating",
    },
  });
  profile = { id: "customer-a", role: "customer" };
  await mount(true);
  assert.match(container.textContent, /Date not provided/);
  assert.match(container.textContent, /Any Saturday in June/);
  await click("Edit event details");
  assert.equal(container.querySelector('[type="date"]').value, "");
  await click("Save details");
  await mount(true);
  assert.match(container.textContent, /Any Saturday in June/);
  await click("Submit Booking Request");
  assert.deepEqual(posts[0].requestedDays, []);
  assert.equal(posts[0].notes, "Outdoor seating");
  assert.equal(posts[0].packageId, listing.id);
  assert.ok(!("dateFlexible" in posts[0]));
  assert.ok(!("datePreference" in posts[0]));
  assert.ok(!("savedDateNote" in posts[0]));
});

test("venue prefill shares selection editing, optional dates and one send", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount(false, venue);
  await click("Book a venue");
  assert.match(
    container.querySelector(".salikha-inquiry-display-item").textContent,
    /Hilltop Pavilion/,
  );
  assert.equal(container.querySelector('[name="venueMode"]'), null);
  await enter('[name="eventType"]', "Wedding");
  assert.equal(
    container.querySelector('[name="dateFlexible"], [name="datePreference"]'),
    null,
  );
  assert.equal(container.querySelector('[type="date"]').required, false);
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Continue to extras");
  assert.equal(
    container
      .querySelector('[aria-label="Additional categories"]')
      .textContent.includes("Venues"),
    false,
  );
  await click("Add Garden Reception");
  await click("Replace City Wedding");
  await click("Services");
  await click("Add Styling");
  await click("Remove Styling");
  await click("Add Styling");
  await enter('[name="requestedHours-service-a"]', "3");
  await click("Review booking request");
  assert.match(container.textContent, /Date not provided/);
  assert.equal(posts.length, 0);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].venueId, venue.id);
  assert.equal(posts[0].packageId, replacement.id);
  assert.deepEqual(posts[0].services, [
    { serviceId: serviceItem.id, requestedHours: 3 },
  ]);
  assert.deepEqual(posts[0].requestedDays, []);
  assert.ok(!("dateFlexible" in posts[0]));
  assert.ok(!("datePreference" in posts[0]));
  assert.match(container.textContent, /Hilltop Pavilion/);
});

test("service entry preselects the service and opens the shared details step", async () => {
  await mount(false, serviceItem);
  await click("Book a service");
  assert.match(
    container.querySelector(".salikha-inquiry-selections").textContent,
    /Styling/,
  );
  assert.doesNotMatch(
    container.querySelector(".salikha-inquiry-selections").textContent,
    /Garden Reception/,
  );
});

function expectFieldError(selector, message) {
  const input = container.querySelector(selector);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  const errorId = input.getAttribute("aria-describedby");
  assert.match(document.getElementById(errorId).textContent, message);

  return input;
}

test("invalid selections and details show field errors before the next step", async () => {
  await mount(false, serviceItem);
  await click("Book a service");
  const hours = '[name="requestedHours-service-a"]';

  await enter('[name="eventType"]', "Garden wedding");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "+63 917 123 4567");
  await enter(hours, "1.5");
  await click("Continue to extras");
  assert.equal(
    document.activeElement,
    expectFieldError(hours, /Enter a whole number/),
  );
  await enter(hours, "2");
  assert.equal(
    container.querySelector(hours).hasAttribute("aria-invalid"),
    false,
  );
  await enter('[name="eventType"]', "");
  await enter('[name="contactName"]', "");
  await enter('[name="phoneNumber"]', "123");
  await enter('[name="guestCount"]', "0");
  await enter('[name="eventDate-1"]', "2099-08-18");
  await click("Add another date");
  await enter('[name="eventDate-2"]', "2099-08-18");
  await click("Continue to extras");
  assert.equal(
    document.activeElement,
    expectFieldError('[name="eventType"]', /Enter an event type/),
  );
  expectFieldError('[name="contactName"]', /Enter a contact name/);
  expectFieldError('[name="phoneNumber"]', /7 to 15 digits/);
  expectFieldError('[name="guestCount"]', /Enter a whole number/);
  expectFieldError('[name="eventDate-2"]', /Choose a different date/);
  assert.equal(posts.length, 0);

  await enter('[name="eventType"]', "Garden wedding");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "+63 917 123 4567");
  await enter('[name="guestCount"]', "");
  await enter('[name="eventDate-2"]', "2099-08-19");
  assert.equal(container.querySelectorAll('[aria-invalid="true"]').length, 0);
  await click("Continue to extras");
  await click("Skip to review");
  assert.match(container.textContent, /Review your booking request/);
  assert.match(container.textContent, /2 hr/);
});

test("send rechecks dates when resuming a review that was never sent", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount();
  await fillAndReview();
  const { draft } = service.readStorefrontInquiryDraft(context);
  service.saveStorefrontInquiryDraft(context, {
    ...draft,
    fields: { ...draft.fields, dates: ["2000-01-01"] },
  });
  await mount(true);
  await click("Submit Booking Request");

  assert.equal(posts.length, 0);
  assert.match(container.textContent, /Tell us about your event/);
  assert.match(container.textContent, /Choose .* or later/);
  assert.equal(document.activeElement.name, "eventDate-1");
  assert.equal(
    container.querySelector('[name="eventType"]').value,
    "Garden wedding",
  );
});

test("Messages keeps reviewed fields and retries scoped to the originating thread", async () => {
  profile = { id: "customer-a", role: "customer" };
  const refreshed = [];

  const openConversation = (id) =>
    mount(false, null, undefined, {
      autoOpen: true,
      conversation: {
        id,
        onClose() {},
        onSubmitted(conversationId) {
          refreshed.push(conversationId);
        },
      },
    });

  await openConversation("thread-one");
  assert.match(container.textContent, /What would you like to book/);
  await click("Services");
  await click("Select Styling");
  await enter('[name="requestedHours-service-a"]', "2");
  assert.doesNotMatch(
    container.textContent,
    /My date is flexible|Preferred dates or months/,
  );
  assert.match(container.textContent, /Add another date/);
  assert.equal(container.querySelector('[type="date"]').required, false);
  await enter('[name="eventType"]', "Event in the first thread");
  await enter('[type="date"]', "2099-08-18");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Continue to extras");
  await click("Venues");
  await click("Add Hilltop Pavilion");
  await click("Review booking request");

  await openConversation("thread-two");
  assert.doesNotMatch(container.textContent, /Styling|Hilltop Pavilion/);
  await click("Plan a custom event");
  assert.equal(container.querySelector('[name="eventType"]').value, "");
  assert.equal(posts.length, 0);

  await openConversation("thread-one");
  assert.match(container.textContent, /Event in the first thread/);
  sendStatus = 500;
  await click("Submit Booking Request");
  sendStatus = 201;
  await click("Submit Booking Request");
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0], posts[1]);
  assert.equal(posts[0].conversationId, "thread-one");
  assert.deepEqual(posts[0].requestedDays, [{ date: "2099-08-18" }]);
  assert.ok(!("dateFlexible" in posts[0]));
  assert.ok(!("datePreference" in posts[0]));
  assert.equal(posts[0].venueId, venue.id);
  assert.deepEqual(posts[0].services, [
    { serviceId: serviceItem.id, requestedHours: 2 },
  ]);
  assert.deepEqual(refreshed, ["thread-one"]);
  assert.match(container.textContent, /BR-SAVED/);
});

test("catalog and custom service details survive review, resume, and retry without inventing a date", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount(false, serviceItem);
  await click("Book a service");
  await enter('[name="serviceNotes-service-a"]', "Use blue linens");
  await enter('[name="eventType"]', "Reception");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await act(async () => container.querySelectorAll("summary")[1].click());
  await click("Add custom service");
  const custom = '[name^="customName-"]';
  await enter(custom, "styling");
  await click("Continue to extras");
  expectFieldError(custom, /only once/);
  await enter(custom, "Sign language interpreter");
  const id = container.querySelector(custom).name.slice("customName-".length);
  await enter(`[name="requestedHours-${id}"]`, "2.5");
  await enter(`[name="serviceNotes-${id}"]`, "Include the rehearsal");
  await click("Continue to extras");
  await click("Review booking request");
  await mount(true, serviceItem);
  assert.match(container.textContent, /Use blue linens/);
  assert.match(
    container.textContent,
    /Sign language interpreterPrice on request2\.5 hr requested · Include the rehearsal/,
  );
  sendStatus = 503;
  await click("Submit Booking Request");
  sendStatus = 201;
  await click("Submit Booking Request");
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
  assert.deepEqual(posts[0].services, [
    { serviceId: serviceItem.id, notes: "Use blue linens" },
    {
      customName: "Sign language interpreter",
      requestedHours: 2.5,
      notes: "Include the rehearsal",
    },
  ]);
  assert.ok(!("dateFlexible" in posts[0]));
  assert.deepEqual(posts[0].requestedDays, []);
  assert.ok(!("durationMode" in posts[0]));
});

test("a different listing CTA preselects that listing and preserves existing details", async () => {
  await mount();
  await fillAndReview();

  await mount(false, replacement);
  await click("Book a package");
  assert.match(container.textContent, /Tell us about your event/);
  assert.match(
    container.querySelector(".salikha-inquiry-display-item").textContent,
    /City Wedding/,
  );
  assert.equal(
    container.querySelector('[name="contactName"]').value,
    "Ana Reyes",
  );
  assert.equal(posts.length, 0);
});

test("switching to another primary service replaces the prior primary", async () => {
  await mount(false, serviceItem);
  await click("Book a service");
  await click("Change primary selection");
  await click("Services");
  await click("Select Lighting");
  assert.match(
    container.querySelector(".salikha-inquiry-display-item").textContent,
    /Lighting/,
  );
  assert.equal(
    container.querySelector('[name="requestedHours-service-a"]'),
    null,
  );
  assert.ok(container.querySelector('[name="requestedHours-service-b"]'));
});

test("optional service hours must be valid before review, and primary metadata stays out of the request", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount();
  await fillAndReview();
  await click("Edit additional selections");
  await click("Services");
  await click("Add Styling");
  const hours = '[name="requestedHours-service-a"]';
  await enter(hours, "-2");
  await click("Save additions");
  assert.equal(
    document.activeElement,
    expectFieldError(hours, /Enter a whole number/),
  );
  assert.equal(posts.length, 0);
  await enter(hours, "2");
  await click("Save additions");
  assert.match(container.textContent, /2 hr requested/);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].primary, undefined);
  assert.deepEqual(posts[0].services, [
    { serviceId: serviceItem.id, requestedHours: 2 },
  ]);
});
