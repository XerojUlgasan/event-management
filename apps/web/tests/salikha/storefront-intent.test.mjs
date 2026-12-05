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
};

const context = {
  organizerId: organizer.id,
  organizerSlug: organizer.slug,
  organizerName: organizer.name,
  listingName: listing.name,
  listingId: listing.id,
  listing: { collection: listing.collection, slug: listing.slug },
};

const originalFetch = globalThis.fetch;

let server, cacheDir, browser, service, AuthProvider, NotificationProvider;
let StorefrontInquiry, act, createElement, createRoot, root, container;
let profile, posts, sendStatus, sendCode;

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
    "/src/components/public/site/StorefrontInquiry.tsx",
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
              conversationId: "saved-thread",
              reference: "BR-SAVED",
            },
            { status: 201 },
          )
        : Response.json(
            { error: "Temporary issue", code: sendCode },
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
            resume,
          }),
        ),
      ),
    ),
  );
}

async function click(label) {
  const button = [...container.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === label,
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
  await click("Inquire about this listing");
  await enter('[name="eventType"]', "Garden wedding");
  await enter('[type="date"]', "2099-08-18");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
  await click("Review inquiry");
  assert.match(container.textContent, /Review your inquiry/);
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
  await click("Edit details");
  await enter('[name="guestCount"]', "72");
  await click("Review inquiry");
  assert.match(container.textContent, /Guests72/);
  assert.equal(posts.length, 0);

  profile = { id: "customer-a", role: "customer" };
  await mount(true);
  assert.match(container.textContent, /Review your inquiry/);
  assert.match(container.textContent, /Guests72/);
  assert.equal(posts.length, 0);
  await click("Send inquiry");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].guestCount, 72);
  assert.deepEqual(posts[0].listing, {
    collection: listing.collection,
    id: listing.id,
  });
  assert.match(container.textContent, /BR-SAVED/);
  assert.match(container.textContent, /Under review/);
  assert.ok(
    container.querySelector(
      'a[href="/app/messages?conversation=saved-thread"]',
    ),
  );
  assert.ok(
    container.querySelector(
      'a[href="/app/events?bookingRequest=saved-inquiry"]',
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
  assert.match(container.textContent, /Review your inquiry/);
  assert.match(container.textContent, /First Organizer/);
  assert.equal(posts.length, 0);
  assert.ok(service.readStorefrontInquiryDraft(context));
});

test("an account change during session refresh sends nothing", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount();
  await fillAndReview();
  profile = { id: "customer-b", role: "customer" };
  await click("Send inquiry");
  assert.match(container.textContent, /Your session changed/);
  assert.equal(posts.length, 0);
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.attemptedBy,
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
    await click("Send inquiry");
    assert.match(container.textContent, /couldn’t save your inquiry for retry/);
    assert.equal(posts.length, 0);
  } finally {
    if (storage) Object.defineProperty(browser, "sessionStorage", storage);
    else delete browser.sessionStorage;
  }

  await click("Send inquiry");
  assert.equal(posts.length, 1);
  assert.match(container.textContent, /Under review/);
});

test("an uncertain submission retries the identical reviewed payload and request ID", async () => {
  profile = { id: "customer-a", role: "customer" };
  sendStatus = 503;
  await mount();
  await fillAndReview();
  await click("Send inquiry");
  assert.match(container.textContent, /Temporary issue/);
  assert.equal(posts.length, 1);

  sendStatus = 201;
  await mount(true, null, context);
  await click("Send inquiry");
  assert.deepEqual(posts, [posts[0], posts[0]]);
  assert.match(container.textContent, /Under review/);
});

test("stale selection keeps the reviewed UUID and lets the customer reselect with saved details", async () => {
  profile = { id: "administrator", role: "admin" };
  await mount();
  await fillAndReview();
  assert.match(container.textContent, /Use a customer account/);
  assert.doesNotMatch(container.textContent, /Send inquiry/);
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
  await click("Send inquiry");
  assert.match(container.textContent, /listing is no longer available/);
  assert.equal(posts[0].listing.id, listing.id);
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.fields.eventType,
    "Garden wedding",
  );

  const replacement = { ...listing, id: "replacement-listing" };
  await mount(true, replacement);
  await click("Use this selection");
  assert.equal(
    container.querySelector('[name="eventType"]').value,
    "Garden wedding",
  );
  assert.equal(posts.length, 1);
  await click("Review inquiry");
  sendStatus = 201;
  await click("Send inquiry");
  assert.equal(posts[1].listing.id, replacement.id);
  assert.notEqual(posts[0].requestId, posts[1].requestId);
});

test("custom events keep optional details and submit all preferred dates in order", async () => {
  profile = { id: "customer-a", role: "customer" };
  await mount(false, null);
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
  await enter('[name="preferredLocation"]', "Quezon City");
  await enter('[name="budget"]', "₱50,000 to ₱70,000");
  await click("Review inquiry");
  assert.match(container.textContent, /Custom event/);
  await click("Send inquiry");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].listing, undefined);
  assert.equal(posts[0].preferredLocation, "Quezon City");
  assert.equal(posts[0].budget, "₱50,000 to ₱70,000");
  assert.deepEqual(posts[0].requestedDays, [
    { date: "2099-08-18" },
    { date: "2099-08-20" },
  ]);
});

test("a venue draft can only resume for the same organizer and listing", () => {
  const scope = {
    organizerId: "7f2c10dc-1041-48db-9a33-9cbff0e052ba",
    organizerSlug: "second-events",
    organizerName: "Second Events",
    listingName: "Hilltop Pavilion",
    listingId: "venue-example",
    listing: { collection: "venues", slug: "hilltop-pavilion" },
  };
  const draft = {
    requestId: "ab3b18d1-c10d-4f55-a6e1-3f514a6a33c6",
    fields: {
      eventType: "Graduation",
      contactName: "Example Customer",
      phoneNumber: "09171234567",
      dates: ["2099-03-01"],
      timeZone: "Asia/Manila",
      preferredLocation: "",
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
  assert.equal(service.saveStorefrontInquiryDraft(scope, draft), true);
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
