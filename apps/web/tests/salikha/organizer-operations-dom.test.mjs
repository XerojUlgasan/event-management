import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const base = "/app/organizers/styled-by-amac";

const inquiries = [
  {
    id: "first",
    organizerId: "styled-by-amac",
    name: "Alice",
    event: "Wedding",
    details: "First inquiry",
    date: "2026-12-01T00:00:00Z",
    status: "new",
  },
  {
    id: "second",
    organizerId: "styled-by-amac",
    name: "Bob",
    event: "Birthday",
    details: "Second inquiry",
    date: "2026-12-02T00:00:00Z",
    status: "new",
  },
];

let browser,
  server,
  cache,
  act,
  createElement,
  createRoot,
  Operations,
  organizer,
  root,
  container;

before(async () => {
  browser = new Window({ url: `http://localhost${base}/bookings/missing` });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "getComputedStyle",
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
  cache = await mkdtemp(join(tmpdir(), "salikha-operations-"));
  server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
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
  ({ DemoOrganizerOperations: Operations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/DemoOrganizerOperations.tsx",
  ));
  ({
    seedOrganizers: [organizer],
  } = await server.ssrLoadModule("/src/demo/salikha/organizers.ts"));
});

after(async () => {
  if (root) await act(async () => root.unmount());

  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

async function mount(section, path) {
  if (root) await act(async () => root.unmount());

  container?.remove();
  browser.localStorage.setItem(
    "salikha.demo.inquiries.v1",
    JSON.stringify(inquiries),
  );
  browser.history.replaceState(null, "", path);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(Operations, { organizer, section, workspaceHref: base }),
    ),
  );
}

async function clickLink(text) {
  const link = [...container.querySelectorAll("a")].find((node) =>
    node.textContent.includes(text),
  );

  assert.ok(link, `Missing link ${text}`);
  await act(async () =>
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
    ),
  );
}

async function changeDraft(value) {
  const textarea = container.querySelector("textarea");
  assert.ok(textarea);
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function goBack() {
  await act(async () => {
    browser.history.back();
    await browser.happyDOM.waitUntilComplete();
  });
}

test("stale inquiry never shows actions for another record, and selection follows history", async () => {
  await mount("bookings", `${base}/bookings/missing`);
  assert.match(container.textContent, /This inquiry is unavailable/);
  assert.doesNotMatch(container.textContent, /Mark reviewed|Prepare quotation/);
  assert.deepEqual(
    JSON.parse(browser.localStorage.getItem("salikha.demo.inquiries.v1")),
    inquiries,
  );
  await clickLink("Alice");
  assert.match(container.textContent, /First inquiry/);
  await clickLink("Bob");
  assert.match(container.textContent, /Second inquiry/);
  assert.equal(browser.location.pathname, `${base}/bookings/second`);
  await goBack();
  assert.equal(browser.location.pathname, `${base}/bookings/first`);
  assert.match(container.textContent, /First inquiry/);

  const review = [...container.querySelectorAll("button")].find((button) =>
    button.textContent.includes("Mark reviewed"),
  );

  await act(async () => review.click());
  const saved = JSON.parse(
    browser.localStorage.getItem("salikha.demo.inquiries.v1"),
  );
  assert.equal(saved[0].status, "reviewed");
  assert.equal(saved[1].status, "new");
});

test("stale conversations hide composer and drafts follow their selected conversation", async () => {
  await mount("messages", `${base}/messages?conversation=missing`);
  assert.match(container.textContent, /This conversation is unavailable/);
  assert.ok(!container.querySelector("textarea"));
  await clickLink("Alice");
  await changeDraft("Draft for Alice");
  await clickLink("Bob");
  assert.equal(container.querySelector("textarea").value, "");
  await changeDraft("Draft for Bob");
  await goBack();
  assert.equal(container.querySelector("textarea").value, "Draft for Alice");
  await clickLink("Bob");
  assert.equal(container.querySelector("textarea").value, "Draft for Bob");
});

test("Planning shows the selected day's package, venue and service extras", async () => {
  const { InquiryDayDetails } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryDayDetails.tsx",
  );

  if (root) await act(async () => root.unmount());

  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const first = {
    id: "day-1",
    date: "2099-03-01",
    status: "requested",
    startsAt: "2099-03-01T03:00:00.000Z",
    endsAt: "2099-03-01T07:00:00.000Z",
    guestCount: 50,
    packageName: "Reception package",
    packageMaxGuests: 50,
    packageIncludedMinutes: 240,
    packageVenueName: "Reception hall",
    venueId: "reception-hall",
    venueName: "Reception hall",
    services: [],
  };
  const second = {
    ...first,
    id: "day-2",
    date: "2099-03-02",
    startsAt: "2099-03-02T03:00:00.000Z",
    endsAt: null,
    guestCount: 65,
    venueName: "Garden",
    venueIsSeparate: true,
    venueIncludedMinutes: 120,
    venueExcessMinutes: 90,
    venueOvertimeRateMinor: null,
    packageAddons: [
      { id: "hour", label: "Extra hour", unit: "hour", quantity: 2 },
      { id: "item", label: "Table", unit: "item", quantity: 3 },
    ],
    services: [
      {
        serviceId: "dj",
        name: "DJ",
        included: true,
        includedPax: 40,
        includedMinutes: 120,
        requestedPax: 45,
        requestedHours: null,
      },
    ],
  };

  const { PlanningPreviewContext } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/planning-preview.tsx",
  );
  let preview;

  const dayDecisions = [first, second].map((day) => ({ eventDayId: day.id }));

  const render = (day, position) =>
    act(async () =>
      root.render(
        createElement(
          PlanningPreviewContext.Provider,
          {
            value: (item) => {
              preview = item;
            },
          },
          createElement(InquiryDayDetails, {
            day,
            position,
            total: 2,
            state: {
              days: [first, second],
              dayDecisions,
              canManageDays: true,
              bookingTimeZone: "Asia/Manila",
            },
            onConfirm() {},
            onCommand() {},
            onSelectDay() {},
          }),
        ),
      ),
    );

  await render(second, 2);
  await act(async () =>
    [...container.querySelectorAll(".planning-preview-card")]
      .find((button) => button.textContent.includes("DJ"))
      .click(),
  );
  assert.deepEqual(preview, { entity: "service", id: "dj" });
  const text = container.textContent;
  assert.match(text, /Day 2 of 2/);
  assert.match(text, /65 guests \(50 included \+ 15 additional\)/);
  assert.match(
    text,
    /4 hr included \+ 2 hr additional.*Extra hour × 2.*Table × 3/,
  );
  assert.match(
    text,
    /GardenChosen separately3.5 hr total \(2 hr included \+ 1.5 hr overtime\)/,
  );
  assert.match(
    text,
    /DJ45 guests \(40 included \+ 5 additional\).*2 hours \(2 included \+ 0 additional\)/,
  );
  assert.match(text, /End time is missing/);

  const confirm = () =>
    [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Confirm day",
    );

  assert.ok(confirm().disabled);
  await render({ ...second, endsAt: "2099-03-02T09:00:00.000Z" }, 2);
  assert.ok(!confirm().disabled);
  await render(first, 1);
  assert.match(container.textContent, /Reception hallIncluded in package/);
  await render({ ...first, venueId: null, venueName: null }, 1);
  assert.match(container.textContent, /No venue/);
  assert.doesNotMatch(
    container.textContent,
    /Reception hallIncluded in package/,
  );
  assert.doesNotMatch(
    container.textContent,
    /Garden|Table × 3|End time is missing/,
  );
});
