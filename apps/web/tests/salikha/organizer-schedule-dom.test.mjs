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

test("calendar counts scheduled rows, filters by date, and uses scoped inquiry links", async (t) => {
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

  const agenda = document.querySelector(
    ".organizer-schedule-layout > section:last-child",
  );
  assert.equal(agenda.querySelectorAll("h3").length, 2);
  assert.match(agenda.textContent, /3 scheduled event days for December 2026/);
  assert.equal(document.querySelector(".ui-month-calendar-legend"), null);
  const next = agenda.querySelector("[data-next]");
  assert.match(next.textContent, /Wedding.*Morgan/);
  assert.match(
    next.textContent,
    /10:00\s*PM – Dec 7, 2026, 1:00\s*AM.*Asia\/Manila/i,
  );
  assert.equal(
    next.querySelector("a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=wedding%2Finquiry&panel=booking&eventDayId=overnight`,
  );
  assert.match(agenda.textContent, /Reception.*Asia\/Singapore/);

  const scheduled = button(/December 6, 2026, 2 scheduled event days/);
  scheduled.focus();
  await act(async () => scheduled.click());
  assert.equal(scheduled.getAttribute("aria-pressed"), "true");
  assert.equal(document.activeElement, scheduled);
  assert.match(agenda.querySelector("h2").textContent, /Sun, Dec 6/);
  assert.equal(agenda.querySelector(".organizer-schedule-date"), null);
  assert.match(agenda.textContent, /2 scheduled event days for Sun, Dec 6/);
  assert.doesNotMatch(agenda.textContent, /Birthday/);
  await act(async () => scheduled.click());
  assert.equal(scheduled.getAttribute("aria-pressed"), "false");
  assert.match(agenda.textContent, /Birthday/);

  await act(async () =>
    button(/December 4, 2026, 1 scheduled event day/).click(),
  );
  assert.equal(agenda.querySelector("[data-next]"), null);
  const empty = button(/^Monday, December 7, 2026$/);
  assert.equal(empty.querySelector("strong"), null);
  await act(async () => empty.click());
  assert.match(agenda.textContent, /No events scheduled for Mon, Dec 7/);
  assert.equal(agenda.querySelectorAll("a").length, 0);
  assert.equal(scheduled.querySelector("strong").textContent, "2");
  await act(async () => button(/^Show full month$/).click());
  assert.equal(document.activeElement, agenda.querySelector("h2"));
  assert.equal(agenda.querySelector("h2").textContent, "Agenda");
  assert.equal(empty.getAttribute("aria-pressed"), "false");
  assert.doesNotMatch(agenda.textContent, /Show full month/);
  assert.match(agenda.textContent, /Birthday/);
  assert.equal(requests.length, 1);
});

test("the opening month and Today share the Manila date at the month boundary", async (t) => {
  const requests = mockSchedule(t, false, new Date("2026-11-30T16:30:00Z"));
  await render();
  assert.equal(requests[0].month, "2026-12-01");
  assert.equal(
    document.querySelector('[aria-current="date"]'),
    button(/^Tuesday, December 1, 2026$/),
  );
  assert.equal(document.querySelector('[aria-pressed="true"]'), null);
});

test("changing months and organizer scope discards stale responses and supports retry", async (t) => {
  const requests = mockSchedule(t);
  await render();
  await reply(requests[0], [overnight]);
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

test("Schedule opens the selected day's timeline and preserves the inquiry link", async () => {
  const inquiryId = "inquiry-1";
  root = createRoot(document.body);
  const { ScheduleAgenda } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/ScheduleAgenda.tsx",
  );

  const eventDays = [1, 2, 3].map((n) => ({
    id: `day-${n}`,
    inquiryId,
    day: `2026-10-0${n}`,
    startsAt: `2026-10-0${n}T02:00:00Z`,
    endsAt: `2026-10-0${n}T05:00:00Z`,
    timeZone: "Asia/Manila",
    eventType: "Wedding",
    canPrepare: n !== 3,
  }));

  await act(async () =>
    root.render(
      createElement(ScheduleAgenda, {
        workspaceHref,
        eventDays,
        month: "2026-10",
        selectedDate: "",
      }),
    ),
  );
  const cards = [...document.querySelectorAll("article")];
  assert.equal(cards.length, 3);
  assert.deepEqual(
    cards.map((card) =>
      card.querySelector('a[href*="/preparation/"]')?.getAttribute("href"),
    ),
    [
      `${workspaceHref}/preparation/${inquiryId}?tab=timeline&day=day-1`,
      `${workspaceHref}/preparation/${inquiryId}?tab=timeline&day=day-2`,
      undefined,
    ],
  );
  assert.deepEqual(
    cards.map((card) =>
      card.querySelector('a[href*="/messages?"]').getAttribute("href"),
    ),
    [1, 2, 3].map(
      (n) =>
        `${workspaceHref}/messages?inquiry=${inquiryId}&panel=booking&eventDayId=day-${n}`,
    ),
  );
});
