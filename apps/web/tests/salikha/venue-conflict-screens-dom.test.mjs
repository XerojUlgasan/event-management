import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const status = (id) =>
  `10000000-0000-4000-8000-${String(id).padStart(12, "0")}`;

const venueConflict = {
  venueId: status(1),
  eventDayId: status(2),
  startsAt: "2027-03-12T23:00:00.000Z",
  endsAt: "2027-03-13T10:00:00.000Z",
  taken: 1,
  requested: 1,
  limit: 1,
};

const request = {
  id: status(3),
  bookingId: status(4),
  eventDayId: status(2),
  customerName: "Ana",
  eventType: "Wedding",
  kind: "reschedule",
  status: "pending",
  date: "2027-03-27",
  proposedDate: "2027-03-13",
  startsAt: null,
  endsAt: null,
  timeZone: "Asia/Manila",
  declineReason: null,
  replacementDayId: null,
  createdAt: "2027-01-02T00:00:00.000Z",
  decidedAt: null,
  payload: {
    before: { date: "2027-03-27", startsAt: null, endsAt: null },
    after: { date: "2027-03-13", startsAt: null, endsAt: null },
  },
};

test("a venue conflict in the approval dialog shows the shared alert", async () => {
  const browser = new Window({
    url: "http://localhost/app/organizers/org/change-requests",
  });
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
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
  const originalFetch = globalThis.fetch;
  let unmount;

  try {
    for (const name of [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "HTMLDialogElement",
      "HTMLFormElement",
      "Element",
      "Node",
      "Event",
      "MouseEvent",
      "FormData",
      "MutationObserver",
      "requestAnimationFrame",
    ])
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { ChangeRequestReview, DecisionDialog } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/operations/ChangeRequestReview.tsx",
    );
    let response = {
      status: 409,
      body: {
        error:
          "This venue is full at the requested time. Choose another time, date or venue.",
        venueConflict,
      },
    };
    const posts = [];

    globalThis.fetch = async (input, options) => {
      posts.push({
        url: String(input),
        body: JSON.parse(options.body),
        method: options.method,
      });

      return Response.json(response.body, { status: response.status });
    };

    function Screen() {
      const [decision, setDecision] = React.useState(null);

      return React.createElement(
        React.Fragment,
        null,
        React.createElement(ChangeRequestReview, {
          request,
          workspaceHref: "/app/organizers/org",
          onDecision: (action) => setDecision({ action }),
        }),
        decision &&
          React.createElement(DecisionDialog, {
            request,
            slug: "org",
            decision: decision.action,
            onClose: () => setDecision(null),
            onDecided: () => assert.fail("unexpected successful decision"),
          }),
      );
    }

    const host = document.createElement("div");

    document.body.append(host);
    const root = createRoot(host);

    unmount = () => act(async () => root.unmount());
    await act(async () => root.render(React.createElement(Screen)));

    const button = (label, scope = host) =>
      [...scope.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === label,
      );

    const dialog = () => host.querySelector("dialog[open]");

    const submit = () =>
      act(async () => {
        dialog()
          .querySelector("form")
          .dispatchEvent(
            new browser.Event("submit", { bubbles: true, cancelable: true }),
          );
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

    await act(async () => button("Approve reschedule").click());
    await act(async () =>
      dialog().querySelector('input[name="availability"]').click(),
    );
    await submit();

    assert.equal(posts.length, 1);
    assert.equal(posts[0].method, "POST");
    assert.match(posts[0].url, /\/decision$/);
    assert.deepEqual(posts[0].body, {
      decision: "approve",
      availabilityConfirmed: true,
    });

    const alert = dialog().querySelector(".venue-conflict-alert");

    assert.ok(alert);
    assert.equal(alert.getAttribute("role"), "alert");
    assert.match(alert.textContent, /This venue is full at this time\./);
    assert.match(
      alert.textContent,
      /March 13, 7:00 AM – 6:00 PM · 1 of 1 taken/,
    );
    assert.doesNotMatch(dialog().textContent, /Reload the page/);
    assert.equal(button("Reload requests", dialog()), undefined);
    assert.equal(button("Approve reschedule", dialog()).disabled, true);

    await act(async () => button("Go back", dialog()).click());
    assert.equal(host.querySelector("dialog[open]"), null);
    assert.equal(button("Decline").disabled, false);

    await act(async () => button("Decline").click());
    assert.match(dialog().textContent, /Decline request\?/);
    assert.equal(button("Go back", dialog()).disabled, false);

    await act(async () => button("Go back", dialog()).click());

    response = {
      status: 409,
      body: { error: "The event day changed after this request." },
    };
    await act(async () => button("Approve reschedule").click());
    await act(async () =>
      dialog().querySelector('input[name="availability"]').click(),
    );
    await submit();
    assert.equal(dialog().querySelector(".venue-conflict-alert"), null);
    assert.match(
      dialog().querySelector('[role="alert"]').textContent,
      /The event day changed after this request\. Reload the page to review the latest state\./,
    );
    assert.ok(button("Reload requests", dialog()));
  } finally {
    globalThis.fetch = originalFetch;
    await unmount?.();
    await server.close();
    await browser.happyDOM.close();
  }
});
