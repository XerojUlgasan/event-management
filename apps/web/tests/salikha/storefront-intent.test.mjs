import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";
import {
  calendarDateInTimeZone,
  shiftCalendarDate,
} from "@event-management/contracts/calendar-date";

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

async function fillRequired() {
  await enter('[name="eventType"]', "Wedding");
  await enter('[name="contactName"]', "Ana Reyes");
  await enter('[name="phoneNumber"]', "09171234567");
}

async function clickWithin(scope, label) {
  const button = [...scope.querySelectorAll("button")].find(
    (item) =>
      item.textContent.trim() === label ||
      item.getAttribute("aria-label") === label,
  );

  assert.ok(button, `Missing ${label}`);
  await act(async () => button.click());
}

const today = calendarDateInTimeZone(new Date(), "Asia/Manila");

const tomorrow = shiftCalendarDate(today, 1);

const inAWeek = shiftCalendarDate(today, 7);

const nextDay = shiftCalendarDate(today, 2);

async function chooseEventDate(index, shortcut) {
  const picker = container
    .querySelector(`[name="eventDate-${index}"]`)
    .closest("fieldset");
  const trigger = picker.querySelector("button[aria-expanded]");

  if (trigger.getAttribute("aria-expanded") !== "true")
    await act(async () => trigger.click());

  await clickWithin(picker, shortcut);
}

test("two independent days retain IDs and selections across restore and submit", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  await mount();
  await click("Book a package");
  await fillRequired();
  await chooseEventDate(1, "In a week");
  await enter('[name="guestCount-1"]', "80");
  await click("Add event day");
  await chooseEventDate(2, "Tomorrow");
  await enter('[name="guestCount-2"]', "40");
  await enter('[name="dayNotes-2"]', "Second day setup note");
  const second = container.querySelector('[aria-label="Event day 2"]');
  await act(async () => second.querySelector("summary").click());
  await clickWithin(second, "Venues");
  await clickWithin(second, "Add Hilltop Pavilion");
  await clickWithin(second, "Services");
  await clickWithin(second, "Add Styling");
  await enter(`[name="serviceNotes-${serviceItem.id}"]`, "Use blue flowers");
  const saved = service.readStorefrontInquiryDraft(context);
  assert.equal(saved.draft.days.length, 2);

  const ids = saved.draft.days.map((day) => day.id);

  await mount(true);
  assert.deepEqual(
    service.readStorefrontInquiryDraft(context).draft.days.map((day) => day.id),
    ids,
  );
  const label = new Intl.DateTimeFormat("en-PH", {
    dateStyle: "full",
    timeZone: "UTC",
  }).format(new Date(nextDay + "T00:00:00Z"));
  const picker = container
    .querySelector('[name="eventDate-2"]')
    .closest("fieldset");
  await act(async () => picker.querySelector("button[aria-expanded]").click());

  if (
    !Array.from(picker.querySelectorAll("[role=grid] button")).some(
      (item) => item.getAttribute("aria-label") === label,
    )
  )
    await clickWithin(picker, "Next month");

  await clickWithin(picker, label);
  await click("Review booking request");
  assert.match(container.textContent, /Review your booking request/);
  assert.match(container.textContent, /Second day setup note/);
  assert.match(container.textContent, /Use blue flowers/);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].requestedDays, [
    {
      date: inAWeek,
      guestCount: 80,
      packageId: listing.id,
      venueId: null,
      services: [],
    },
    {
      date: nextDay,
      guestCount: 40,
      notes: "Second day setup note",
      packageId: null,
      venueId: venue.id,
      services: [{ serviceId: serviceItem.id, notes: "Use blue flowers" }],
    },
  ]);
  assert.equal(posts[0].expectedCustomerId, profile.id);
  assert.doesNotMatch(container.textContent, /BR-SAVED|Reference/);
  assert.equal(service.readStorefrontInquiryDraft(context), null);
});

test("empty and duplicate dates block review", async () => {
  await mount();
  await click("Book a package");
  await fillRequired();
  await click("Review booking request");
  assert.match(container.textContent, /Choose a valid date/);
  await chooseEventDate(1, "Tomorrow");
  await click("Add event day");
  await chooseEventDate(2, "Tomorrow");
  await click("Review booking request");
  assert.match(container.textContent, /different date/);
  assert.equal(posts.length, 0);
});

test("service hours are validated for the selected day", async () => {
  await mount();
  await click("Book a package");
  await fillRequired();
  await chooseEventDate(1, "Tomorrow");
  const day = container.querySelector('[aria-label="Event day 1"]');
  await act(async () => day.querySelector("summary").click());
  await clickWithin(day, "Services");
  await clickWithin(day, "Add Styling");
  assert.doesNotMatch(day.textContent, /Add custom service/);
  await enter(`[name="requestedHours-${serviceItem.id}"]`, "0");
  await click("Review booking request");
  assert.match(container.textContent, /Enter a whole number from 1/);
  await enter(`[name="requestedHours-${serviceItem.id}"]`, "6");
  await click("Review booking request");
  assert.match(container.textContent, /Review your booking request/);
});

test("uncertain submission retries the same payload and key", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  sendStatus = 503;
  await mount();
  await click("Book a package");
  await fillRequired();
  await chooseEventDate(1, "Tomorrow");
  await click("Review booking request");
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.match(container.textContent, /Send again/);
  await mount(true);
  assert.match(container.textContent, /Send again/);
  sendStatus = 201;
  await click("Submit Booking Request");
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
});

test("an unavailable listing keeps the day editable and retained", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  sendStatus = 409;
  sendCode = "listing_unavailable";
  await mount();
  await click("Book a package");
  await fillRequired();
  await chooseEventDate(1, "Tomorrow");
  await click("Review booking request");
  await click("Submit Booking Request");
  assert.match(container.textContent, /listing is no longer available/);
  assert.equal(container.querySelector('[name="eventDate-1"]').value, tomorrow);
  assert.equal(
    service.readStorefrontInquiryDraft(context).draft.attempt,
    undefined,
  );
});

test("a retry cannot be sent by another customer", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
  sendStatus = 503;
  await mount();
  await click("Book a package");
  await fillRequired();
  await chooseEventDate(1, "Tomorrow");
  await click("Review booking request");
  await click("Submit Booking Request");
  profile = { id: "88888888-8888-4888-8888-888888888888", role: "customer" };
  await mount(true);
  assert.match(
    container.textContent,
    /Return to the original customer account/,
  );
  assert.equal(posts.length, 1);
});

test("sign-in preserves an unsent draft", async () => {
  await mount();
  await click("Book a package");
  await fillRequired();
  await chooseEventDate(1, "Tomorrow");
  await click("Review booking request");
  await click("Sign in to continue");
  assert.ok(container.querySelector(".auth-dialog"));
  assert.equal(posts.length, 0);
  assert.ok(service.readStorefrontInquiryDraft(context));
});

test("a conversation inquiry keeps its conversation ID on submission", async () => {
  profile = { id: "77777777-7777-4777-8777-777777777777", role: "customer" };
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
  await fillRequired();
  await chooseEventDate(1, "Tomorrow");
  await click("Review booking request");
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
