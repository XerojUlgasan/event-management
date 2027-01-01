import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const window = new Window({ url: "http://localhost/app/organizers/org-1" });

for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "Node",
  "Event",
  "CustomEvent",
])
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === "window" ? window : window[key],
  });

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const member = (status) => ({
  id: "org-1",
  name: "Synthetic Organizer",
  role: "owner",
  status,
  expiresAt: "2099-01-01T00:00:00Z",
  graceEndsAt: "2099-01-08T00:00:00Z",
});

const active = member("active");

let server, React, createRoot, context, access, studio;

let requests = [];

let remoteStatus = "expired";

before(async () => {
  globalThis.fetch = async (input, init) => {
    requests.push(`${init?.method ?? "GET"} ${String(input)}`);

    const profile = {
      organizerMemberships: [member(remoteStatus)],
      organizerInquiryMemberships: [],
    };

    return Response.json({ ...profile, profile });
  };

  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, hmr: false, ws: false },
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));

  const load = (path) => server.ssrLoadModule(`/src/components/${path}`);

  context = await load(
    "workspaces/organizer/subscription/SubscriptionContext.tsx",
  );
  access = await load("workspaces/organizer/subscription/write-access.ts");
  studio = await load("catalog/CatalogStudioEditor.tsx");
});

after(async () => {
  await server.close();
  await window.happyDOM.close();
});

async function render(element) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);

  await React.act(async () => root.render(element));

  return {
    container,
    close: async () => {
      await React.act(async () => root.unmount());
      container.remove();
    },
  };
}

const provide = (initial, child) =>
  React.createElement(
    context.SubscriptionProvider,
    { organizerId: "org-1", initial },
    child,
  );

test("each status blocks only what it should", async () => {
  const expected = {
    active: [undefined, undefined],
    grace: ["Renew to continue.", undefined],
    expired: ["Renew to continue.", "Renew to continue."],
    none: ["Subscribe to continue.", "Subscribe to continue."],
  };

  for (const [status, [manage, send]] of Object.entries(expected)) {
    let seen;

    const view = await render(
      provide(
        member(status),
        React.createElement(() => {
          seen = access.useWriteAccess();

          return null;
        }),
      ),
    );

    assert.equal(seen.manageBlocked, manage, status);
    assert.equal(seen.messageBlocked, send, status);
    await view.close();
  }
});

test("pages without a provider are not blocked", async () => {
  let seen;

  const view = await render(
    React.createElement(() => {
      seen = access.useWriteAccess();

      return null;
    }),
  );

  assert.equal(seen.manageBlocked, undefined);
  assert.equal(seen.messageBlocked, undefined);
  await view.close();
});

test("an open catalog editor keeps typed text and stops saving", async () => {
  let saves = 0;

  function Editor() {
    const { manageBlocked } = access.useWriteAccess();

    return React.createElement(studio.CatalogStudioEditor, {
      initial: { name: "" },
      entity: "venue",
      isNew: true,
      saveLabel: "Save venue",
      blockedReason: manageBlocked,
      onClose: () => {},
      onSaved: () => {},
      onSave: async () => {
        saves += 1;
      },
      renderFields: (content, setContent) =>
        React.createElement("input", {
          "aria-label": "Name",
          value: content.name,
          onChange: (event) => setContent({ name: event.target.value }),
        }),
    });
  }

  const view = await render(provide(active, React.createElement(Editor)));
  const input = view.container.querySelector('[aria-label="Name"]');

  const save = [...view.container.querySelectorAll("button")].find((button) =>
    button.textContent.includes("Save venue"),
  );

  await React.act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, "Garden Hall");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.equal(save.disabled, false);

  await React.act(async () => {
    window.dispatchEvent(new window.Event("clemora:subscription-inactive"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  requests = [];

  assert.equal(save.disabled, true);
  assert.equal(input.value, "Garden Hall");
  assert.ok(input.closest("fieldset[disabled]") !== null);
  assert.equal(
    view.container.querySelector(`#${save.getAttribute("aria-describedby")}`)
      .textContent,
    "Renew to continue.",
  );

  await React.act(async () => save.click());
  assert.equal(saves, 0);
  assert.deepEqual(requests, []);
  await view.close();
});

const profileOf = (membership) => {
  const profile = {
    organizerMemberships: [membership],
    organizerInquiryMemberships: [],
  };

  return Response.json({ ...profile, profile });
};

const settle = () =>
  React.act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function watch(initial) {
  let value;

  const view = await render(
    provide(
      initial,
      React.createElement(() => {
        value = context.useSubscription();

        return null;
      }),
    ),
  );

  return { ...view, value: () => value };
}

test("boundary timers, 30 s retry, stale responses and focus", async () => {
  const originalSet = window.setTimeout;
  const originalClear = window.clearTimeout;
  const originalFetch = globalThis.fetch;
  const timers = new Map();
  const replies = [];
  let next = 0;

  window.setTimeout = (run, delay) => {
    timers.set(++next, { run, delay });

    return next;
  };

  window.clearTimeout = (id) => timers.delete(id);
  globalThis.fetch = () =>
    new Promise((resolve) => {
      replies.push(resolve);
    });

  const soon = (ms) => new Date(Date.now() + ms).toISOString();

  const start = {
    ...active,
    expiresAt: soon(60_000),
    graceEndsAt: soon(120_000),
  };
  const view = await watch(start);

  const only = () => {
    assert.equal(timers.size, 1);

    return [...timers.values()][0];
  };

  const near = (delay, expected) =>
    assert.ok(Math.abs(delay - expected) < 2000, `${delay} != ${expected}`);

  const answer = async (membership) => {
    replies.shift()(profileOf(membership));
    await settle();
  };

  near(only().delay, 60_000);
  await React.act(async () => only().run());
  await answer({ ...start, status: "grace" });
  assert.equal(view.value().status, "grace");
  near(only().delay, 120_000);

  const overdue = { ...start, status: "grace", graceEndsAt: soon(-1000) };

  await React.act(async () => only().run());
  await answer(overdue);
  assert.equal(only().delay, 30_000);
  await React.act(async () => only().run());
  replies.shift()(new Response("{}", { status: 500 }));
  await settle();
  assert.equal(view.value().status, "grace");
  assert.equal(only().delay, 30_000);

  await React.act(async () => window.dispatchEvent(new window.Event("focus")));
  await React.act(async () => window.dispatchEvent(new window.Event("focus")));
  assert.equal(replies.length, 2);
  const [older, newer] = replies.splice(0);

  newer(profileOf({ ...start, status: "expired" }));
  await settle();
  older(profileOf({ ...start, status: "active" }));
  await settle();
  assert.equal(view.value().status, "expired");

  await view.close();
  window.setTimeout = originalSet;
  window.clearTimeout = originalClear;
  globalThis.fetch = originalFetch;
});

test("a refused write refreshes the status and keeps typed text", async () => {
  const originalFetch = globalThis.fetch;
  const { decideDayChange } = await server.ssrLoadModule(
    "/src/lib/data/booking-requests/change-requests.ts",
  );

  globalThis.fetch = async (input) =>
    String(input).endsWith("/me")
      ? profileOf(member("expired"))
      : Response.json(
          { code: "subscription_inactive", error: "Subscription inactive." },
          { status: 403 },
        );
  let value;

  const view = await render(
    provide(
      active,
      React.createElement(() => {
        value = context.useSubscription();

        return React.createElement("input", { defaultValue: "Kept" });
      }),
    ),
  );

  await React.act(async () => {
    await decideDayChange("org-1", "request-1", {
      decision: "approve",
    }).catch(() => {});
  });
  await settle();
  assert.equal(value.status, "expired");
  assert.equal(view.container.querySelector("input").value, "Kept");
  await view.close();
  globalThis.fetch = originalFetch;
});

test("a refused write blocks changes when the status cannot be refreshed", async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => Response.json({}, { status: 500 });
  let value;

  const view = await render(
    provide(
      active,
      React.createElement(() => {
        value = context.useSubscription();

        return React.createElement("input", { defaultValue: "Kept" });
      }),
    ),
  );

  await React.act(async () => {
    window.dispatchEvent(new window.Event("focus"));
  });
  await settle();
  assert.equal(value.canManage, true);

  await React.act(async () => {
    window.dispatchEvent(new window.Event("clemora:subscription-inactive"));
  });
  await settle();
  assert.equal(value.canManage, false);
  assert.equal(value.failed, true);
  assert.equal(view.container.querySelector("input").value, "Kept");
  await view.close();
  globalThis.fetch = originalFetch;
});

test("billing refreshes the status after reading the subscription", async () => {
  const originalFetch = globalThis.fetch;
  const { OrganizerBilling } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/settings/OrganizerBilling.tsx",
  );
  const seen = [];

  globalThis.fetch = async (input) => {
    seen.push(String(input));

    return String(input).endsWith("/me")
      ? profileOf(member("active"))
      : Response.json({ subscription: null, payments: [] });
  };

  const view = await render(
    provide(
      member("expired"),
      React.createElement(OrganizerBilling, {
        organizerSlug: "org-1",
        organizerName: "Synthetic Organizer",
      }),
    ),
  );

  await settle();
  assert.ok(
    seen.some((url) => url.endsWith("/me")),
    seen.join(" "),
  );
  await view.close();
  globalThis.fetch = originalFetch;
});

test("change requests stay readable when decisions are blocked during confirmation", async () => {
  const { OrganizerChangeRequestsPage } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerChangeRequestsPage.tsx",
  );
  const originalFetch = globalThis.fetch;
  const writes = [];
  let status = "active";
  const entry = {
    id: "11111111-1111-4111-8111-111111111111",
    bookingId: "22222222-2222-4222-8222-222222222222",
    eventDayId: "33333333-3333-4333-8333-333333333333",
    customerName: "Ana",
    eventType: "Wedding",
    kind: "cancel",
    status: "pending",
    date: "2099-01-02",
    startsAt: null,
    endsAt: null,
    timeZone: "Asia/Manila",
    proposedDate: null,
    declineReason: null,
    replacementDayId: null,
    createdAt: "2026-12-01T00:00:00Z",
    decidedAt: null,
  };

  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/me")) return profileOf(member(status));

    if (String(input).includes("requestId="))
      return Response.json({ requests: [{ ...entry, payload: {} }] });

    writes.push(`${init?.method} ${String(input)}`);

    return Response.json({});
  };

  const view = await render(
    provide(
      active,
      React.createElement(OrganizerChangeRequestsPage, {
        slug: "org-1",
        workspaceHref: "/app/organizers/org-1",
        error: "",
        loading: false,
        setRequests: () => {},
        requests: [entry],
      }),
    ),
  );

  const opener = view.container.querySelector(
    'li button[aria-pressed="false"]',
  );
  await React.act(async () => opener.click());
  await settle();
  const panel = document.getElementById(opener.getAttribute("aria-controls"));
  assert.equal(panel.getAttribute("aria-label"), "Request details");
  assert.match(panel.textContent, /Ana/);
  assert.ok(!document.querySelector("dialog"));
  const actions = [
    ...document.querySelectorAll(".change-review > .change-actions button"),
  ];
  const [decline, approve] = actions;
  assert.equal(actions.length, 2);
  assert.equal(approve.textContent, "Approve cancellation");
  await React.act(async () => approve.click());
  const submit = document.querySelector(
    '.change-confirm button[type="submit"]',
  );
  assert.equal(submit.disabled, false);
  status = "expired";
  await React.act(async () =>
    window.dispatchEvent(new window.Event("clemora:subscription-inactive")),
  );
  await settle();

  for (const control of [decline, approve, submit]) {
    assert.equal(control.disabled, true);
    assert.equal(
      document.getElementById(control.getAttribute("aria-describedby"))
        .textContent,
      "Renew to continue.",
    );
    await React.act(async () => control.click());
  }

  assert.notEqual(
    approve.getAttribute("aria-describedby"),
    submit.getAttribute("aria-describedby"),
  );
  assert.equal(opener.disabled, false);
  assert.ok(
    document.querySelector(
      ".change-review a[href*='22222222-2222-4222-8222-222222222222']",
    ),
  );
  assert.deepEqual(writes, []);
  await view.close();
  globalThis.fetch = originalFetch;
});

test("organizer opens a redacted venue proposal and reviews one decision", async () => {
  const { OrganizerChangeRequestsPage } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerChangeRequestsPage.tsx",
  );
  const originalFetch = globalThis.fetch;
  const entry = {
    id: "11111111-1111-4111-8111-111111111111",
    bookingId: "22222222-2222-4222-8222-222222222222",
    eventDayId: "33333333-3333-4333-8333-333333333333",
    customerName: "Ana",
    eventType: "Wedding",
    kind: "venue_change",
    status: "pending",
    date: "2099-01-02",
    startsAt: null,
    endsAt: null,
    timeZone: "Asia/Manila",
    proposedDate: null,
    declineReason: null,
    replacementDayId: null,
    createdAt: "2026-12-01T00:00:00Z",
    decidedAt: null,
  };
  let reads = 0;
  globalThis.fetch = async (input) => {
    if (String(input).endsWith("/me")) return profileOf(member("active"));

    reads++;

    if (String(input).includes("/organizer-operations/inquiries/")) return Response.json({ bookingRequest: { eventDays: [{ id: entry.eventDayId, venueKind: "customer_provided", customerVenue: { name: "Changed hotel", address: "New street", instructions: null }, services: [] }] } });

    return Response.json({
      requests: [
        {
          ...entry,
          payload: {
            venueKind: "customer_provided",
            customerVenue: {
              name: "Hotel",
              address: "Private street",
              instructions: null,
            },
            display: {
              before: {
                venueKind: "included",
                venueId: "44444444-4444-4444-8444-444444444444",
                name: "Original hall",
                customerVenue: null,
              },
              after: {
                venueKind: "customer_provided",
                venueId: null,
                name: "Hotel",
                customerVenue: {
                  name: "Hotel",
                  address: "Private street",
                  instructions: null,
                },
              },
            },
          },
        },
      ],
    });
  };

  const view = await render(
    provide(
      active,
      React.createElement(OrganizerChangeRequestsPage, {
        slug: "org-1",
        workspaceHref: "/app/organizers/org-1",
        error: "",
        loading: false,
        setRequests: () => {},
        requests: [entry],
      }),
    ),
  );

  assert.equal(reads, 0);
  assert.doesNotMatch(view.container.textContent, /Private street/);
  await React.act(async () =>
    view.container.querySelector("li button").click(),
  );
  await settle();
  assert.equal(reads, 2);
  assert.match(view.container.textContent, /Changed hotel/);
  assert.match(view.container.textContent, /New street/);
  assert.match(view.container.textContent, /Original hall/);
  assert.match(view.container.textContent, /Private street/);
  assert.equal(
    [...view.container.querySelectorAll(".change-actions button")].filter(
      (button) => button.textContent === "Approve venue change",
    ).length,
    1,
  );
  await view.close();
  globalThis.fetch = originalFetch;
});

test("pending plan never crosses requests or organizer changes", async () => {
  const { OrganizerChangeRequestsPage } = await server.ssrLoadModule("/src/components/workspaces/organizer/operations/OrganizerChangeRequestsPage.tsx");
  const oldFetch = globalThis.fetch;
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const days = ["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
  const bookings = ["55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666"];

  const entries = ids.map((id, i) => ({ id, bookingId: bookings[i], eventDayId: days[i], customerName: `Customer ${i}`, eventType: "Event", kind: "venue_change", status: "pending", date: "2099-01-02", startsAt: null, endsAt: null, timeZone: "Asia/Manila", proposedDate: null, declineReason: null, replacementDayId: null, createdAt: "2026-12-01T00:00:00Z", decidedAt: null }));

  const waiting = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/me")) return profileOf(member("active"));

    const url = new URL(input);

    if (url.pathname.includes("/organizer-operations/inquiries/")) return new Promise((resolve) => waiting.push({ resolve, slug: init.headers["X-Organizer-Slug"], booking: url.pathname.split("/").at(-1) }));

    const entry = entries.find((item) => item.id === url.searchParams.get("requestId"));

    return Response.json({ requests: [{ ...entry, payload: { venueKind: "catalog", venueId: bookings[0], display: { before: { venueKind: "none", venueId: null, name: null, customerVenue: null }, after: { venueKind: "catalog", venueId: bookings[0], name: "Proposal", customerVenue: null } } } }] });
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  const props = { slug: "org-a", workspaceHref: "/app", requests: entries, setRequests: () => {}, error: "", loading: false };

  let beforeEffects = "";
  function Probe({ slug }) {
    React.useLayoutEffect(() => { beforeEffects = host.textContent; }, [slug]);

    return provide(active, React.createElement(OrganizerChangeRequestsPage, { ...props, slug }));
  }

  const mount = (overrides = {}) => React.createElement(Probe, { slug: overrides.slug ?? props.slug });

  await React.act(async () => root.render(mount()));
  await React.act(async () => host.querySelectorAll("li button")[0].click());
  await settle();
  await React.act(async () => host.querySelectorAll("li button")[1].click());
  await settle();
  assert.equal(waiting.length, 2);

  const result = (index, name) => Response.json({ bookingRequest: { eventDays: [{ id: days[index], venueName: name, venueKind: "separate", services: [] }] } });

  await React.act(async () => waiting[0].resolve(result(0, "Old secret")));
  await settle();
  assert.doesNotMatch(host.textContent, /Old secret/);
  assert.equal([...host.querySelectorAll(".change-actions button")].find((button) => button.textContent === "Approve venue change").disabled, true);
  await React.act(async () => waiting[1].resolve(result(1, "Live B Hall")));
  await settle();
  assert.match(host.textContent, /Live B Hall/);
  await React.act(async () => root.render(mount({ slug: "org-b" })));
  assert.doesNotMatch(beforeEffects, /Live B Hall/);
  assert.doesNotMatch(host.textContent, /Live B Hall/);
  await settle();
  assert.equal(waiting.at(-1).slug, "org-b");
  await React.act(async () => root.unmount());
  host.remove();
  globalThis.fetch = oldFetch;
});

test("organizer reviews service operations as one proposal", async () => {
  const { ChangeRequestReview } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/ChangeRequestReview.tsx",
  );
  const entry = {
    id: "11111111-1111-4111-8111-111111111111",
    bookingId: "22222222-2222-4222-8222-222222222222",
    eventDayId: "33333333-3333-4333-8333-333333333333",
    customerName: "Ana",
    eventType: "Wedding",
    kind: "service_change",
    status: "pending",
    date: "2099-01-02",
    startsAt: null,
    endsAt: null,
    timeZone: "Asia/Manila",
    proposedDate: null,
    declineReason: null,
    replacementDayId: null,
    createdAt: "2026-12-01T00:00:00Z",
    decidedAt: null,
    payload: {
      changes: [
        { op: "remove", serviceLineId: "line" },
        { op: "update", serviceLineId: "other", values: { requestedPax: 30 } },
      ],
      display: {
        changes: [
          {
            name: "Former service",
            before: {
              addonQuantities: [
                { addonId: "private-id", name: "Lights", quantity: 2 },
              ],
            },
            after: null,
          },
          {
            name: "Catering",
            before: { requestedPax: 20 },
            after: { requestedPax: 30, addonQuantities: [] },
          },
        ],
      },
    },
  };

  const view = await render(
    provide(
      active,
      React.createElement(ChangeRequestReview, {
        request: entry,
        workspaceHref: "/app/organizers/org-1",
        onDecision: () => {},
      }),
    ),
  );

  assert.match(view.container.textContent, /Former service/);
  assert.match(view.container.textContent, /Lights: 2/);
  assert.match(view.container.textContent, /20 guests/);
  assert.match(view.container.textContent, /30 guests/);
  assert.match(view.container.textContent, /No add-ons/);
  assert.doesNotMatch(view.container.textContent, /private-id/);
  assert.equal(
    view.container.querySelectorAll(".change-actions button").length,
    2,
  );
  await view.close();

  const denied = await render(provide(active, React.createElement(ChangeRequestReview, {
    request: entry, workspaceHref: "/app/organizers/org-1", onDecision: () => {},
    liveError: "Could not load the current plan. Retry or decline this request.", onRetryLive: () => {},
  })));

  const controls = [...denied.container.querySelectorAll(".change-actions button")];
  assert.equal(controls.find((button) => button.textContent === "Decline").disabled, false);
  assert.equal(controls.find((button) => button.textContent === "Approve service change").disabled, true);
  assert.match(denied.container.textContent, /Retry or decline/);
  await denied.close();
});

test("schedule loads one booking for two selected days", async () => {
  const { ScheduleEventDetails } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/ScheduleEventDetails.tsx",
  );
  const oldFetch = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async () => {
    reads++;

    return Response.json({
      bookingRequest: {
        eventDays: [
          { id: "day1", venueKind: "help_requested" },
          { id: "bday", venueKind: "help_requested" },
          {
            id: "day2",
            venueKind: "customer_provided",
            customerVenue: {
              name: "Hotel",
              address: "Street",
              instructions: null,
            },
          },
        ],
      },
    });
  };
  const event = {
    id: "day1",
    inquiryId: "booking",
    contactName: "Ana",
    eventType: "Event",
    date: "Jan 1",
    day: "2099-01-01",
    lastDay: "2099-01-01",
    start: 10,
    endHour: 12,
    startMs: 0,
    endMs: 7200000,
    endDate: "2099-01-01",
    zone: "Asia/Manila",
    overnight: false,
  };
  const other = { ...event, id: "day2" };
  const middle = { ...event, id: "bday", inquiryId: "booking-b" };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  const props = {
    day: event.day,
    selected: event,
    choose: () => {},
    entries: [event, middle, other],
    periodStart: event.day,
    phone: false,
    collapse: () => {},
    week: true,
    viewWeek: () => {},
    workspaceHref: "/app",
    organizerSlug: "org",
    events: [event, middle, other],
  };

  await React.act(async () =>
    root.render(React.createElement(ScheduleEventDetails, props)),
  );
  await settle();
  assert.match(host.textContent, /Help finding a venue requested/);
  await React.act(async () => root.render(React.createElement(ScheduleEventDetails, { ...props, selected: middle })));
  await settle();
  await React.act(async () =>
    root.render(
      React.createElement(ScheduleEventDetails, { ...props, selected: other }),
    ),
  );
  await settle();
  assert.equal(reads, 2);
  assert.match(host.textContent, /Hotel/);
  await React.act(async () => window.dispatchEvent(new window.Event("clemora:session-check")));
  assert.doesNotMatch(host.textContent, /Hotel/);
  await React.act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Retry").click());
  await settle();
  assert.equal(reads, 3);
  assert.match(host.textContent, /Hotel/);
  await React.act(async () => root.unmount());
  host.remove();
  globalThis.fetch = oldFetch;
});

test("storefront names a closed storefront and a missing listing apart", async () => {
  const { OrganizerStorefront } = await server.ssrLoadModule(
    "/src/components/public/site/OrganizerStorefront.tsx",
  );
  const { renderToString } = await import("react-dom/server");

  const page = (props) =>
    renderToString(
      React.createElement(OrganizerStorefront, {
        collection: undefined,
        listing: null,
        resume: null,
        unavailable: true,
        ...props,
      }),
    );

  // An organizer who is not active has no public catalog.
  const closed = page({ catalog: undefined });

  assert.match(closed, /Storefront unavailable/);
  assert.doesNotMatch(closed, /Page unavailable/);

  const missing = page({
    catalog: {
      organizer: { slug: "org", name: "Synthetic Organizer", profile: null },
      items: [],
    },
  });

  assert.match(missing, /Page unavailable/);
  assert.doesNotMatch(missing, /Storefront unavailable/);
});

test("organizer details keep typed text and cannot be saved while blocked", async () => {
  const { OrganizerDetailsPage } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/settings/OrganizerDetailsPage.tsx",
  );
  const { organizerDetailsSchema } = await server.ssrLoadModule(
    "@event-management/contracts/organizer-details",
  );
  const originalFetch = globalThis.fetch;
  const writes = [];
  let status = "active";

  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/me")) return profileOf(member(status));

    if ((init?.method ?? "GET") !== "GET") writes.push(init.method);

    return Response.json({
      details: organizerDetailsSchema.parse({ name: "Synthetic Organizer" }),
      version: "1",
    });
  };

  const view = await render(
    provide(
      active,
      React.createElement(OrganizerDetailsPage, {
        slug: "org-1",
        onSaved: () => {},
      }),
    ),
  );

  await settle();
  const form = view.container.querySelector("form");
  const name = form.querySelector("input");
  const save = form.querySelector('button[type="submit"]');

  const change = async (next) => {
    status = next;
    await React.act(async () =>
      window.dispatchEvent(new window.Event("clemora:subscription-inactive")),
    );
    await settle();
  };

  await React.act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(name, "Kept name");
    name.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await change("grace");
  assert.equal(save.disabled, true);
  assert.equal(
    document.getElementById(save.getAttribute("aria-describedby")).textContent,
    "Renew to continue.",
  );
  await React.act(async () => {
    save.click();
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  assert.deepEqual(writes, []);
  await change("active");
  assert.equal(save.disabled, false);
  assert.equal(name.value, "Kept name");
  await view.close();
  globalThis.fetch = originalFetch;
});
