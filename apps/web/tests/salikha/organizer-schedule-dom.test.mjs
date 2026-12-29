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

const clock = new Date("2026-12-06T04:00:00Z");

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
  assert.equal(grid.querySelectorAll(".day-row").length, 7);
  assert.equal(grid.querySelectorAll(".bar").length, 3);
  const busy = grid.querySelector('[data-date="2026-12-06"]');
  assert.equal(busy.querySelectorAll(".slot").length, 2);
  const wedding = button(/^Wedding,/);
  const tail = grid.querySelector('[data-date="2026-12-07"] .bar');
  assert.ok(tail);
  assert.equal(tail.dataset.event, wedding.dataset.event);
  assert.match(document.body.textContent, /2 events this week/);
  assert.ok(
    Math.abs(
      parseFloat(wedding.parentElement.style.getPropertyValue("--start")) -
        (100 * 22) / 24,
    ) < 0.001,
  );
  assert.ok(
    Math.abs(
      parseFloat(wedding.parentElement.style.getPropertyValue("--length")) -
        (100 * 2) / 24,
    ) < 0.001,
  );
  assert.equal(tail.parentElement.style.getPropertyValue("--start"), "0%");
  assert.ok(
    Math.abs(
      parseFloat(tail.parentElement.style.getPropertyValue("--length")) -
        100 / 24,
    ) < 0.001,
  );
  assert.match(wedding.getAttribute("aria-label"), /10 PM – 1 AM · next day/);
  assert.match(wedding.textContent, /10 PM – 12 AM/);
  assert.match(tail.textContent, /12 AM – 1 AM/);
  assert.equal(
    grid.querySelector('[data-date="2026-12-08"] .tracks').textContent,
    "No events",
  );
  await act(async () => button(/^Jump to date/).click());
  assert.ok(document.querySelector(".picker"));
  assert.equal(requests[1].month, "2026-11-01");
  await reply(requests[1], []);
  assert.ok(button(/December 7, 2026, 1 scheduled event/));
  await act(async () => button(/December 6, 2026, 2 scheduled events/).click());
  assert.ok(!document.querySelector("dialog"));
  assert.equal(grid.querySelectorAll(".bar").length, 3);
  await act(async () => button(/^Today$/).click());
  assert.equal(requests.length, 2);
});

test("the opening month and Today share the Manila date at the month boundary", async (t) => {
  const requests = mockSchedule(t, false, new Date("2026-11-30T16:30:00Z"));
  await render();
  assert.deepEqual(
    requests.map((r) => r.month),
    ["2026-11-01", "2026-12-01"],
  );
  await reply(requests[1], [past]);
  assert.match(document.body.textContent, /Loading calendar/);
  await reply(requests[0], [
    {
      ...past,
      id: "nov",
      day: "2026-11-29",
      startsAt: "2026-11-29T01:00:00Z",
      endsAt: "2026-11-29T04:00:00Z",
    },
  ]);
  assert.equal(document.querySelectorAll(".bar").length, 2);
  assert.equal(
    document.querySelector('[aria-current="date"]').parentElement.dataset.date,
    "2026-12-01",
  );
  await act(async () => button(/^Today$/).click());
  assert.match(
    document.querySelector("#schedule-details").textContent,
    /No events scheduled for Tuesday/,
  );
  await act(async () => button(/^Jump to date/).click());
  assert.equal(
    button(/^Tuesday, December 1, 2026$/).getAttribute("aria-current"),
    "date",
  );
  assert.ok(document.querySelector('.picker [aria-pressed="true"]'));
});

test("changing months and organizer scope discards stale responses and supports retry", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [overnight]);
  await act(async () => button(/^Month$/).click());
  assert.deepEqual(
    requests.slice(1).map((r) => r.month),
    ["2026-11-01", "2026-12-01", "2027-01-01"],
  );
  await act(async () => button(/^Next month$/).click());
  assert.equal(requests[5].month, "2027-01-01");
  assert.doesNotMatch(document.body.textContent, /Wedding|No events scheduled/);
  await act(async () => button(/^Previous month$/).click());
  assert.equal(requests[8].month, "2026-12-01");

  for (const r of requests.slice(1, 7)) await reply(r, [later]);

  assert.doesNotMatch(document.body.textContent, /Reception/);
  await act(async () =>
    requests[8].resolve(
      Response.json({ error: "Could not load schedule." }, { status: 503 }),
    ),
  );
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /Could not load schedule/,
  );
  await act(async () => button(/^Try again$/).click());
  assert.equal(requests[11].month, "2026-12-01");
  assert.match(document.body.textContent, /Loading calendar/);
  await render("other-organizer", "/app/organizers/other-id");
  assert.equal(requests[13].slug, "other-organizer");

  for (const r of requests.slice(10, 13)) await reply(r, [overnight]);

  assert.doesNotMatch(document.body.textContent, /Wedding/);
  await reply(requests[13], []);
  assert.match(document.body.textContent, /No events scheduled for this week/);
  assert.ok(!document.querySelector("[data-next]"));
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
  assert.ok(!document.querySelector("[data-next]"));
});

test("event details show the exact inquiry and eligible timeline, with booking time zone", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [{ ...overnight, canPrepare: true }, later]);
  await act(async () => button(/^Wedding,/).click());
  assert.ok(!document.querySelector("dialog"));
  const panel = document.querySelector("#schedule-details");
  assert.match(panel.textContent, /Morgan/);
  assert.match(panel.textContent, /Manila time \(UTC\+8\)/);
  assert.match(panel.textContent, /10 PM3 hr1 AM/);
  assert.match(panel.textContent, /Ends Dec 7/);
  assert.match(panel.textContent, /1 hr overlap/);
  assert.equal(
    panel.querySelector('a[href*="/preparation/"]').getAttribute("href"),
    workspaceHref + "/preparation/wedding%2Finquiry?tab=timeline&day=overnight",
  );
  assert.equal(
    panel.querySelector('a[href*="/messages?"]').getAttribute("href"),
    workspaceHref +
      "/messages?inquiry=wedding%2Finquiry&panel=booking&eventDayId=overnight",
  );
  await act(async () => button(/^Next event$/).click());
  assert.equal(button(/^Reception,/).getAttribute("aria-pressed"), "true");
  assert.ok(!document.querySelector('a[href*="/preparation/"]'));
  assert.match(panel.textContent, /Asia\/Singapore/);
  assert.equal(requests.length, 1);
});

test("empty month offers return to today and reloads the current month", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [overnight]);
  await act(async () => button(/^Month$/).click());

  for (const r of requests.slice(1))
    await reply(r, r.month === "2026-12-01" ? [overnight, later] : []);

  assert.match(document.body.textContent, /2 events this month/);
  assert.equal(document.querySelectorAll(".cell").length, 35);
  assert.equal(document.querySelectorAll(".mini").length, 3);
  await act(async () => button(/^Next month$/).click());

  for (const r of requests.slice(4)) await reply(r, []);

  assert.match(
    document.body.textContent,
    /No events scheduled for January 2027/,
  );
  await act(async () => button(/^Back to today$/).click());
  assert.equal(requests[8].month, "2026-12-01");

  for (const r of requests.slice(7))
    await reply(r, r.month === "2026-12-01" ? [overnight] : []);

  await act(async () => button(/^View week of Dec 6/).click());
  await reply(requests.at(-1), [overnight]);
  assert.equal(button(/^Wedding,/).getAttribute("aria-pressed"), "true");
});

test("a booking across the Manila month boundary stays on its local day and hour", async (t) => {
  const requests = mockSchedule(t, false, new Date("2026-12-30T00:00:00Z"));
  await render();
  await reply(requests[1], []);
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
  assert.equal(event.closest("[data-date]").dataset.date, "2026-12-31");
  assert.match(event.textContent, /8:15 PM – 10:45 PM/);
  assert.match(
    document.querySelector("#schedule-details").textContent,
    /America\/New_York/,
  );
  assert.match(document.body.textContent, /Event local time/);
  await act(async () => button(/^Show 24 hours/).click());
  const style = event.parentElement.style;
  assert.equal(parseFloat(style.getPropertyValue("--start")), 84.375);
  assert.ok(
    Math.abs(
      parseFloat(style.getPropertyValue("--length")) - (100 * 2.5) / 24,
    ) < 0.001,
  );
});

test("returning to a loaded week while Month is pending waits for fresh events", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [overnight]);
  await act(async () => button(/^Month$/).click());
  await act(async () => button(/^Week$/).click());
  assert.match(document.body.textContent, /Loading calendar/);
  assert.doesNotMatch(document.body.textContent, /Wedding/);
  await reply(requests.at(-1), [later]);
  assert.ok(button(/^Reception,/));
  assert.equal(requests.at(-1).month, "2026-12-01");
});

test("a Saturday overnight continues into a new week and month with one booking", async (t) => {
  const requests = mockSchedule(t, false, new Date("2026-11-01T00:30:00Z"));
  await render();
  assert.deepEqual(
    requests.map((r) => r.month),
    ["2026-10-01", "2026-11-01"],
  );
  const party = {
    ...overnight,
    day: "2026-10-31",
    eventType: "Countdown party",
    startsAt: "2026-10-31T11:00:00Z",
    endsAt: "2026-10-31T17:00:00Z",
    canPrepare: true,
  };
  const midnight = { ...party, id: "midnight", endsAt: "2026-10-31T16:00:00Z" };
  await reply(requests[0], [party, midnight]);
  await reply(requests[1], []);
  assert.match(document.body.textContent, /1 event this week/);
  assert.equal(document.querySelectorAll(".bar").length, 1);
  const tail = button(/^Countdown party, Sunday, November 1/);
  assert.equal(tail.closest("[data-date]").dataset.date, "2026-11-01");
  assert.match(tail.textContent, /12 AM – 1 AM/);
  assert.equal(tail.parentElement.style.getPropertyValue("--start"), "0%");
  await act(async () => tail.click());
  const panel = document.querySelector("#schedule-details");
  assert.match(panel.textContent, /Saturday, October 31, 2026/);
  assert.match(panel.textContent, /7 PM6 hr1 AM/);
  assert.match(panel.textContent, /Ends Nov 1/);
  assert.match(
    panel.querySelector('a[href*="/preparation/"]').href,
    /day=overnight$/,
  );
  assert.ok(!panel.querySelector(".other"));
  await act(async () => button(/^Month$/).click());

  for (const request of requests.slice(2))
    await reply(
      request,
      request.month === "2026-10-01" ? [party, midnight] : [],
    );

  assert.match(document.body.textContent, /1 event this month/);
  const cell = button(/^Sunday, November 1, 2026, 1 event$/);
  assert.equal(cell.getAttribute("aria-pressed"), "true");
  assert.match(cell.textContent, /12 AM/);
  assert.equal(document.querySelectorAll(".mini").length, 1);
});
