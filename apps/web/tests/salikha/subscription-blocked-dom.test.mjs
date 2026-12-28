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

  context = await load("workspaces/organizer/SubscriptionContext.tsx");
  access = await load("workspaces/organizer/write-access.tsx");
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
