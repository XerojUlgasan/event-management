import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const workspaceHref = "/app/organizers/example-workspace-id";

const clock = new Date("2026-12-05T04:00:00Z");

const past = {
  id: "past",
  inquiryId: "past-inquiry",
  day: "2026-12-04",
  eventType: "Birthday",
  contactName: "Alex",
  startsAt: "2026-12-04T01:00:00Z",
  endsAt: "2026-12-04T04:00:00Z",
  timeZone: "Asia/Manila",
  status: "scheduled",
};

const overnight = {
  ...past,
  id: "overnight",
  inquiryId: "wedding/inquiry",
  day: "2026-12-06",
  eventType: "Wedding",
  contactName: "Morgan",
  startsAt: "2026-12-06T14:00:00Z",
  endsAt: "2026-12-06T17:00:00Z",
  timeZone: null,
};

const later = {
  ...overnight,
  id: "later",
  inquiryId: "reception-inquiry",
  eventType: "Reception",
  startsAt: "2026-12-06T15:00:00Z",
  endsAt: "2026-12-06T16:00:00Z",
  timeZone: "Asia/Singapore",
};

let browser, server, cache, act, createElement, createRoot, Operations, root;

before(async () => {
  browser = new Window({ url: `http://localhost${workspaceHref}/calendar` });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Node",
    "Event",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "organizer-schedule-"));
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
  ({ OrganizerOperations: Operations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerOperations.tsx",
  ));
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());

  root = undefined;
  document.body.replaceChildren();
});

after(async () => {
  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

function mockSchedule(t, timed = false, now = clock) {
  const requests = [];
  t.mock.timers.enable({
    apis: timed ? ["Date", "setTimeout"] : ["Date"],
    now,
  });
  t.mock.method(globalThis, "fetch", (url, options) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(pathname, "/v1/organizer-operations/schedule");
    assert.equal(options.method, "GET");

    return new Promise((resolve) => {
      requests.push({
        month: searchParams.get("month"),
        slug: options.headers["X-Organizer-Slug"],
        resolve,
      });
    });
  });

  return requests;
}

async function render(
  organizerSlug = "example-organizer",
  href = workspaceHref,
) {
  root ??= createRoot(document.body);
  await act(async () =>
    root.render(
      createElement(Operations, {
        section: "calendar",
        organizerSlug,
        workspaceHref: href,
      }),
    ),
  );
}

function button(label) {
  const match = [...document.querySelectorAll("button")].find((node) =>
    label.test(node.getAttribute("aria-label") ?? node.textContent),
  );

  assert.ok(match, `Missing button ${label}`);

  return match;
}

async function reply(request, eventDays) {
  await act(async () => request.resolve(Response.json({ eventDays })));
}

test("grid stacks scheduled events and jumps within the loaded month", async (t) => {
  const requests = mockSchedule(t);
  await render();
  assert.match(document.body.textContent, /Loading calendar/);
  assert.equal(requests[0].slug, "example-organizer");
  assert.equal(requests[0].month, "2026-12-01");
  await reply(requests[0], [
    past,
    overnight,
    later,
    ...["requested", "postponed", "moved", "cancelled"].map((status) => ({
      ...overnight,
      day: "2026-12-07",
      id: status,
      eventType: "Off calendar",
      startsAt: "2026-12-07T01:00:00Z",
      endsAt: "2026-12-07T02:00:00Z",
      status,
    })),
  ]);
  assert.doesNotMatch(document.body.textContent, /Off calendar/);

  const grid = document.querySelector(
    '[aria-label="Event schedule by date and hour"]',
  );
  assert.equal(grid.querySelectorAll("section").length, 31);
  assert.equal(grid.querySelectorAll(".event-grid-event").length, 3);
  const busy = grid.querySelector('[data-date="2026-12-06"]');
  assert.equal(busy.querySelectorAll(".event-grid-lane").length, 2);
  const wedding = button(/^Wedding,/);
  assert.equal(wedding.style.getPropertyValue("--start"), "22");
  assert.equal(wedding.style.getPropertyValue("--length"), "2");
  assert.match(wedding.textContent, /10 PM – 1 AM · next day/);
  assert.equal(
    grid.querySelector('[data-date="2026-12-07"] .event-grid-lanes')
      .textContent,
    "No events",
  );
  await act(async () => button(/^Jump to date/).click());
  assert.ok(document.querySelector("dialog[open]"));
  await act(async () =>
    button(/December 6, 2026, 2 scheduled event days/).click(),
  );
  assert.equal(document.querySelector("dialog"), null);
  assert.equal(grid.querySelectorAll(".event-grid-event").length, 3);
  await act(async () => button(/^Today$/).click());
  assert.equal(requests.length, 1);
});

test("the opening month and Today share the Manila date at the month boundary", async (t) => {
  const requests = mockSchedule(t, false, new Date("2026-11-30T16:30:00Z"));
  await render();
  assert.equal(requests[0].month, "2026-12-01");
  await reply(requests[0], [past]);
  assert.equal(
    document.querySelector('[aria-current="date"]').parentElement.dataset.date,
    "2026-12-01",
  );
  await act(async () => button(/^Jump to date/).click());
  assert.equal(
    button(/^Tuesday, December 1, 2026$/).getAttribute("aria-current"),
    "date",
  );
  assert.equal(document.querySelector('[aria-pressed="true"]'), null);
});

test("changing months and organizer scope discards stale responses and supports retry", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [overnight]);
  await act(async () => button(/^Jump to date/).click());
  await act(async () =>
    button(/December 6, 2026, 1 scheduled event day/).click(),
  );
  await act(async () => button(/^Next month$/).click());
  assert.equal(requests[1].month, "2027-01-01");
  assert.doesNotMatch(document.body.textContent, /Wedding|No events scheduled/);
  assert.equal(document.querySelector('[aria-pressed="true"]'), null);
  await act(async () => button(/^Previous month$/).click());
  assert.equal(requests[2].month, "2026-12-01");
  assert.doesNotMatch(document.body.textContent, /Wedding/);
  await reply(requests[1], [later]);
  assert.doesNotMatch(document.body.textContent, /Reception/);
  await act(async () => {
    requests[2].resolve(
      Response.json({ error: "Could not load schedule." }, { status: 503 }),
    );
  });
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Could not load schedule/,
  );
  await act(async () => button(/^Try again$/).click());
  assert.equal(requests[3].month, "2026-12-01");
  assert.match(document.body.textContent, /Loading calendar/);

  await render("other-organizer", "/app/organizers/other-id");
  assert.equal(requests[4].slug, "other-organizer");
  await reply(requests[3], [overnight]);
  assert.doesNotMatch(document.body.textContent, /Wedding/);
  await reply(requests[4], []);
  assert.match(
    document.body.textContent,
    /No events scheduled for December 2026/,
  );
  assert.equal(document.querySelector("[data-next]"), null);
});

test("next marker advances at the scheduled start and clears when no future rows remain", async (t) => {
  const requests = mockSchedule(t, true);
  await render();
  await reply(requests[0], [past, overnight, later]);
  assert.match(document.querySelector("[data-next]").textContent, /Wedding/);
  await act(async () =>
    t.mock.timers.tick(Date.parse(overnight.startsAt) - Date.now()),
  );
  assert.match(document.querySelector("[data-next]").textContent, /Reception/);
  await act(async () =>
    t.mock.timers.tick(Date.parse(later.startsAt) - Date.now()),
  );
  assert.equal(document.querySelector("[data-next]"), null);
});

test("event details show the exact inquiry and eligible timeline, with booking time zone", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [{ ...overnight, canPrepare: true }, later]);
  await act(async () => button(/^Wedding,/).click());
  const dialog = document.querySelector("dialog[open]");
  assert.match(dialog.textContent, /Morgan/);
  assert.match(dialog.textContent, /Asia\/Manila/);
  assert.match(dialog.textContent, /10 PM – 1 AM · next day/);
  assert.equal(
    dialog.querySelector('a[href*="/preparation/"]').getAttribute("href"),
    workspaceHref + "/preparation/wedding%2Finquiry?tab=timeline&day=overnight",
  );
  assert.equal(
    dialog.querySelector('a[href*="/messages?"]').getAttribute("href"),
    workspaceHref +
      "/messages?inquiry=wedding%2Finquiry&panel=booking&eventDayId=overnight",
  );
  await act(async () => button(/^Close dialog$/).click());
  await act(async () => button(/^Reception,/).click());
  assert.equal(document.querySelector('a[href*="/preparation/"]'), null);
  assert.match(document.querySelector("dialog").textContent, /Asia\/Singapore/);
  assert.equal(requests.length, 1);
});

test("empty month offers return to today and reloads the current month", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await act(async () => button(/^Next month$/).click());
  await reply(requests[1], []);
  assert.match(
    document.body.textContent,
    /No events scheduled for January 2027/,
  );
  await act(async () => button(/^Back to today$/).click());
  assert.equal(requests[2].month, "2026-12-01");
  await reply(requests[2], [past]);
  assert.ok(button(/^Birthday,/));
});

test("a booking across the Manila month boundary stays on its local day and hour", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [
    {
      ...past,
      day: "2026-12-31",
      startsAt: "2027-01-01T01:15:00Z",
      endsAt: "2027-01-01T03:45:00Z",
      timeZone: "America/New_York",
    },
  ]);
  const event = button(/^Birthday,/);
  assert.equal(event.closest("section").dataset.date, "2026-12-31");
  assert.equal(event.style.getPropertyValue("--start"), "20.25");
  assert.equal(event.style.getPropertyValue("--length"), "2.5");
  assert.match(event.textContent, /8:15 PM – 10:45 PM · America\/New_York/);
  assert.match(document.body.textContent, /Event local time/);
});
