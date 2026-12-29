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

  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/me")) return profileOf(member(status));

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
        requests: [
          {
            id: "request-1",
            bookingId: "booking-1",
            eventDayId: "day-1",
            customerName: "Ana",
            eventType: "Wedding",
            kind: "cancel",
            status: "pending",
            date: "2099-01-02",
            currentDate: "2099-01-02",
            eventDate: "2099-01-02",
            proposedDate: null,
            reason: "Plans changed",
            declineReason: null,
            createdAt: "2026-12-01T00:00:00Z",
            decidedAt: null,
          },
        ],
      }),
    ),
  );

  const opener = view.container.querySelector('li button[aria-pressed="true"]');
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
  assert.ok(document.querySelector(".change-review a[href*='booking-1']"));
  assert.deepEqual(writes, []);
  await view.close();
  globalThis.fetch = originalFetch;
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
