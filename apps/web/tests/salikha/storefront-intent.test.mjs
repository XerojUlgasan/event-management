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
};

const replacement = {
  ...listing,
  id: "33333333-3333-4333-8333-333333333333",
  slug: "city-wedding",
  name: "City Wedding",
};

const venue = {
  id: "44444444-4444-4444-8444-444444444444",
  slug: "pavilion",
  collection: "venues",
  name: "Hilltop Pavilion",
};

const serviceItem = {
  id: "55555555-5555-4555-8555-555555555555",
  slug: "styling",
  collection: "services",
  name: "Styling",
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

    if (path.startsWith("/v1/packages/"))
      return Response.json({ sections: [] });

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
  const scope =
    [...container.querySelectorAll("dialog[open]")].at(-1) ?? container;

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

function validDraft(dates = ["2099-08-18"]) {
  return {
    ownerId: null,
    fields: {
      eventType: "Wedding",
      contactName: "Ana Reyes",
      phoneNumber: "09171234567",
      budget: "",
      details: "",
      timeZone: "Asia/Manila",
    },
    days: dates.map((date) => ({
      ...service.newInquiryDay(),
      date,
      selections: { package: listing, services: [] },
    })),
  };
}

async function openReview() {
  service.saveStorefrontInquiryDraft(context, validDraft());
  await mount(true);
  await click("Continue to extras");
  await click("Review booking");
}

test("two independent days retain IDs and selections across restore and submit", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  const draft = validDraft(["2099-08-18", "2099-08-20"]);
  draft.days[0].guestCount = "80";
  draft.days[1].guestCount = "40";
  draft.days[1].notes = "Second day setup note";
  service.saveStorefrontInquiryDraft(context, draft);
  await mount(true);
  await click("Go to extras");
  await click("Next day");
  await click("VenuesExplore spaces by location and size.");
  await click("Hilltop Pavilion");
  await click("ServicesBrowse individual services for your event.");
  await click("Styling");
  await click("Lighting");
  await click("Done");
  await enter(`[name="serviceNotes-${serviceItem.id}"]`, "Use blue flowers");

  const restored = service.readStorefrontInquiryDraft(context).draft;
  assert.deepEqual(
    restored.days.map(({ id }) => id),
    draft.days.map(({ id }) => id),
  );
  assert.equal(restored.days[0].selections.services.length, 0);
  assert.equal(restored.days[1].selections.services.length, 2);
  await mount(true);
  await click("Review booking");
  assert.match(container.textContent, /Review your request/);
  assert.match(container.textContent, /Second day setup note/);
  assert.match(container.textContent, /Use blue flowers/);
  await click("Submit booking request");
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].requestedDays, [
    {
      date: "2099-08-18",
      guestCount: 80,
      packageId: listing.id,
      venueId: null,
      services: [],
    },
    {
      date: "2099-08-20",
      guestCount: 40,
      notes: "Second day setup note",
      packageId: listing.id,
      venueId: venue.id,
      services: [
        { serviceId: serviceItem.id, notes: "Use blue flowers" },
        { serviceId: secondService.id },
      ],
    },
  ]);
  assert.equal(posts[0].expectedCustomerId, profile.id);
  assert.doesNotMatch(container.textContent, /BR-SAVED|Reference/);
  assert.equal(service.readStorefrontInquiryDraft(context), null);
});

test("empty and duplicate dates fail validation", () => {
  const draft = validDraft(["", "2099-08-18", "2099-08-18"]);
  const errors = service.inquiryFieldErrors(draft.fields, draft.days);
  assert.match(errors[`date-${draft.days[0].id}`], /Choose a valid date/);
  assert.match(errors[`date-${draft.days[2].id}`], /different date/);
});

test("service hours are validated for the selected day", async () => {
  service.saveStorefrontInquiryDraft(context, validDraft());
  await mount(true);
  await click("Continue to extras");
  await click("ServicesBrowse individual services for your event.");
  await click("Styling");
  await click("Done");
  await enter(`[name="requestedHours-${serviceItem.id}"]`, "0");
  await click("Review booking");
  assert.match(container.textContent, /Enter a whole number from 1/);
  await enter(`[name="requestedHours-${serviceItem.id}"]`, "6");
  await click("Review booking");
  assert.match(container.textContent, /Review your request/);
});

test("uncertain submission retries the same payload and key", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  sendStatus = 503;
  await openReview();
  await click("Submit booking request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].phoneNumber, "+63 917 123 4567");
  assert.match(container.textContent, /Send again/);
  await mount(true);
  assert.match(container.textContent, /Send again/);
  sendStatus = 201;
  await click("Submit booking request");
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
});

test("a pending storefront draft preserves its original phone number on replay", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  const draft = validDraft();
  draft.fields.phoneNumber = "+1 (202) 555-0142";
  draft.attempt = {
    submissionKey: crypto.randomUUID(),
    customerId: profile.id,
  };
  service.saveStorefrontInquiryDraft(context, draft);
  await mount(true);
  await click("Submit booking request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].submissionKey, draft.attempt.submissionKey);
  assert.equal(posts[0].phoneNumber, draft.fields.phoneNumber);
});

test("an unavailable listing keeps the day editable and retained", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  sendStatus = 409;
  sendCode = "listing_unavailable";
  await openReview();
  await click("Submit booking request");
  assert.match(container.textContent, /listing is no longer available/);
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.days[0].date,
    "2099-08-18",
  );
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.attempt,
    undefined,
  );
});

test("a retry cannot be sent by another customer", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  sendStatus = 503;
  await openReview();
  await click("Submit booking request");
  profile = { id: "88888888-8888-4888-8888-888888888888", role: "customer" };
  await mount(true);
  assert.match(
    container.textContent,
    /Return to the original customer account/,
  );
  assert.equal(posts.length, 1);
  assert.doesNotMatch(container.textContent, /Ana Reyes|09171234567/);
});

test("sign-in preserves an unsent draft", async () => {
  await openReview();
  await click("Sign in to continue");
  assert.ok(container.querySelector(".auth-dialog"));
  assert.equal(posts.length, 0);
  assert.ok(service.readStorefrontInquiryDraft(context));
});

test("a conversation inquiry keeps its conversation ID on submission", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  const threadId = "99999999-9999-4999-8999-999999999999";
  const submitted = [];
  service.saveStorefrontInquiryDraft(
    { ...context, conversationId: threadId },
    validDraft(),
  );
  await mount(false, listing, undefined, {
    autoOpen: true,
    conversation: {
      id: threadId,
      onClose() {},
      onSubmitted: (id) => submitted.push(id),
    },
  });
  await click("Continue to extras");
  await click("Review booking");
  await click("Submit booking request");
  assert.equal(posts[0].conversationId, threadId);
  assert.deepEqual(submitted, [threadId]);
});

test("legacy unowned drafts keep event days and require fresh contact information", async () => {
  const draft = validDraft();
  delete draft.ownerId;
  service.saveStorefrontInquiryDraft(context, draft);
  await mount(true);
  const restored = service.readStorefrontInquiryDraft(context).draft;
  assert.deepEqual(restored.days, draft.days);
  assert.equal(restored.fields.eventType, "Wedding");
  assert.equal(restored.fields.contactName, "");
  assert.equal(restored.fields.phoneNumber, "");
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
