import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let server;
let cacheDir;
let browser;
let intentService;
let organizerService;

before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "salikha-storefront-intent-"));
  server = await createServer({
    root,
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    logLevel: "silent",
  });
  browser = new Window({ url: "http://localhost/" });
  globalThis.window = browser;
  globalThis.Event = browser.Event;
  intentService = await server.ssrLoadModule(
    "/src/lib/services/salikha/storefront-intent.ts",
  );
  organizerService = await server.ssrLoadModule(
    "/src/lib/services/salikha/organizers.ts",
  );
});

beforeEach(() => {
  browser.sessionStorage.clear();
  browser.localStorage.clear();
});

after(async () => {
  try {
    await server?.close();
    browser?.close();
  } finally {
    if (cacheDir) await rm(cacheDir, { recursive: true, force: true });

    delete globalThis.window;
    delete globalThis.Event;
  }
});

test("intent URLs preserve and revalidate organizer and selected listing", () => {
  const { storefrontIntentHref, parseStorefrontIntent, storefrontResumeHref } =
    intentService;
  const intent = {
    organizerId: "styled-by-amac",
    collection: "packages",
    listingSlug: "the-garden-reception",
  };
  const loginHref = storefrontIntentHref(intent);

  assert.equal(
    loginHref,
    "/login?storefront=styled-by-amac&collection=packages&listing=the-garden-reception",
  );
  assert.deepEqual(
    parseStorefrontIntent(loginHref.slice(loginHref.indexOf("?"))),
    intent,
  );
  assert.equal(
    storefrontResumeHref(intent),
    "/o/styled-by-amac/packages/the-garden-reception?inquiry=resume",
  );
});

test("incomplete, unpublished, and stale listing intents fail closed", () => {
  const { storefrontIntentHref, parseStorefrontIntent, storefrontResumeHref } =
    intentService;

  for (const query of [
    "?storefront=styled-by-amac&collection=packages",
    "?storefront=styled-by-amac&listing=the-garden-reception",
    "?storefront=styled-by-amac&collection=packages&listing=missing",
    "?storefront=haraya-gatherings",
    "?storefront=unknown",
  ])
    assert.equal(parseStorefrontIntent(query), null, query);

  assert.equal(
    storefrontIntentHref({ organizerId: "haraya-gatherings" }),
    null,
  );
  assert.equal(
    storefrontResumeHref({
      organizerId: "styled-by-amac",
      collection: "services",
      listingSlug: "missing",
    }),
    null,
  );
});

test("a saved draft is discarded if its organizer becomes unavailable", () => {
  const { getDemoOrganizers, saveDemoOrganizers } = organizerService;
  const { readStorefrontInquiryDraft, saveStorefrontInquiryDraft } =
    intentService;
  const intent = {
    organizerId: "styled-by-amac",
    collection: "packages",
    listingSlug: "the-garden-reception",
  };

  saveStorefrontInquiryDraft(intent, {
    name: "Ana Reyes",
    event: "Garden wedding",
    details: "An outdoor reception.",
  });
  saveDemoOrganizers(
    getDemoOrganizers().map((organizer) =>
      organizer.id === intent.organizerId
        ? { ...organizer, published: false }
        : organizer,
    ),
  );

  assert.equal(readStorefrontInquiryDraft(intent), null);
});

test("drafts resume for the same intent in this tab and clear explicitly", () => {
  const {
    clearStorefrontInquiryDraft,
    readStorefrontInquiryDraft,
    saveStorefrontInquiryDraft,
  } = intentService;
  const intent = {
    organizerId: "styled-by-amac",
    collection: "packages",
    listingSlug: "the-garden-reception",
  };
  const fields = {
    name: "Ana Reyes",
    event: "Garden wedding",
    details: "An outdoor reception for 80 guests.",
  };
  assert.equal(saveStorefrontInquiryDraft(intent, fields), true);
  assert.deepEqual(readStorefrontInquiryDraft(intent), fields);
  assert.equal(
    readStorefrontInquiryDraft({
      ...intent,
      listingSlug: "an-intimate-celebration",
    }),
    null,
  );
  clearStorefrontInquiryDraft(intent);
  assert.equal(readStorefrontInquiryDraft(intent), null);
});

test("staged inquiry fields are bounded before they enter tab storage", () => {
  const { readStorefrontInquiryDraft, saveStorefrontInquiryDraft } =
    intentService;
  const intent = { organizerId: "styled-by-amac" };
  const fields = {
    name: "N".repeat(120),
    event: "E".repeat(140),
    details: "D".repeat(1600),
  };

  assert.equal(saveStorefrontInquiryDraft(intent, fields), true);
  assert.deepEqual(readStorefrontInquiryDraft(intent), {
    name: "N".repeat(100),
    event: "E".repeat(120),
    details: "D".repeat(1500),
  });
});

test("demo inquiries retain the selected listing without crossing organizer inboxes", () => {
  const { createDemoInquiry, getDemoInquiries } = organizerService;
  browser.localStorage.setItem("salikha.demo.inquiries.v1", "[]");

  createDemoInquiry({
    organizerId: "styled-by-amac",
    collection: "packages",
    listingSlug: "the-garden-reception",
    name: "Ana Reyes",
    event: "A different event title",
    details: "A staged event inquiry.",
  });

  assert.deepEqual(
    getDemoInquiries("styled-by-amac").map(
      ({ collection, listingSlug, event }) => ({
        collection,
        listingSlug,
        event,
      }),
    ),
    [
      {
        collection: "packages",
        listingSlug: "the-garden-reception",
        event: "A different event title",
      },
    ],
  );
  assert.deepEqual(getDemoInquiries("luna-events"), []);
});

test("persisted storefront sign-in returns to the same listing and tab draft", () => {
  const {
    parseStorefrontIntent,
    readStorefrontInquiryDraft,
    saveStorefrontInquiryDraft,
    storefrontIntentHref,
    storefrontResumeHref,
  } = intentService;
  const intent = {
    organizerId: "7f2c10dc-1041-48db-9a33-9cbff0e052ba",
    organizerSlug: "second-events",
    collection: "venues",
    listingSlug: "hilltop-pavilion",
  };
  const fields = {
    name: "Example Customer",
    event: "Graduation",
    details: "Seating for 50 guests.",
    date: "2099-03-01",
    phone: "09171234567",
  };
  const login = new URL(storefrontIntentHref(intent), "https://example.test");
  const returned = parseStorefrontIntent(login.search);
  assert.equal(
    storefrontResumeHref(returned),
    "/o/second-events/venues/hilltop-pavilion?inquiry=resume",
  );
  assert.equal(saveStorefrontInquiryDraft(intent, fields), true);
  assert.deepEqual(readStorefrontInquiryDraft(returned), fields);
  assert.equal(
    readStorefrontInquiryDraft({ ...intent, organizerSlug: "first-events" }),
    null,
  );
  assert.equal(parseStorefrontIntent("?storefront=..%2fapp&persisted=1"), null);
});
