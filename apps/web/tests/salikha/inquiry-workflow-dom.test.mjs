import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const organizerId = "3e7746a7-79bd-4475-a160-db1a002c088a";
const inquiryId = "ce6122b5-faa6-4dce-9c9a-0c0f0911199d";
const bookingRevision = "2026-12-06T02:00:00.000001Z";

test("workflow form keeps an unsaved note and retries the same scoped request", async () => {
  const browser = new Window({ url: "http://localhost/app" });
  const cache = await mkdtemp(join(tmpdir(), "salikha-workflow-"));
  const server = await createServer({
    root: rootDir,
    cacheDir: cache,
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
      "FormData",
      "MutationObserver",
    ])
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: Panel } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/operations/InquiryWorkflowPanel.tsx",
    );
    const uiPath = fileURLToPath(
      new URL("../../../../packages/ui/src/index.ts", import.meta.url),
    );
    const { NotificationProvider } = await server.ssrLoadModule(
      `/@fs${uiPath}`,
    );
    const state = {
      revision: 3,
      bookingRevision,
      terminalState: null,
      closedAt: null,
      confirmedAt: null,
      timeZone: "Asia/Manila",
      submittedScope: { guestCount: 80 },
      agreedScope: null,
      checks: [
        {
          group: "date_and_crew",
          status: "unchecked",
          checkedAt: null,
          note: null,
          stale: false,
          scope: [
            { label: "Start time", value: "00:00" },
            { label: "End time", value: "18:30" },
            { label: "Date", value: "2099-03-01 (09:00–18:30)" },
            { label: "Budget", value: "PHP 40,000" },
          ],
        },
      ],
      followUp: null,
      consultation: null,
      history: [],
      historyNextCursor: null,
    };
    const requests = [];
    globalThis.fetch = async (input, options) => {
      assert.equal(
        new URL(input).pathname,
        `/v1/organizer-operations/inquiries/${inquiryId}/workflow`,
      );
      assert.equal(options.headers["X-Organizer-Id"], organizerId);
      assert.equal(options.credentials, "include");

      if (options.method === "GET") return Response.json(state);

      requests.push(JSON.parse(options.body));

      if (requests.length === 1)
        return Response.json({ error: "Try again" }, { status: 503 });

      return Response.json({ ...state, revision: 4 });
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());
    let changes = 0;
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(Panel, {
            organizerId,
            inquiryId,
            onChange: () => changes++,
          }),
        ),
      ),
    );
    assert.match(container.textContent, /Start time12:00 AM/);
    assert.match(container.textContent, /End time6:30 PM/);
    assert.match(container.textContent, /2099-03-01 \(9:00 AM–6:30 PM\)/);
    assert.match(container.textContent, /Budget₱40,000\.00/);
    const form = container.querySelector("form");
    const note = form.querySelector('textarea[name="note"]');
    note.value = "Saturday crew booked";

    const submit = () =>
      act(async () =>
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
      );

    await submit();
    assert.equal(note.value, "Saturday crew booked");
    assert.match(
      container.querySelector('[role="alert"]').textContent,
      /Try again/,
    );
    assert.equal(changes, 0);
    await submit();
    assert.deepEqual(requests[0], requests[1]);
    assert.deepEqual(requests[0].action, {
      kind: "record_check",
      group: "date_and_crew",
      status: "unchecked",
      note: "Saturday crew booked",
    });
    assert.equal(requests[0].expectedRevision, 3);
    assert.equal(requests[0].expectedBookingRevision, bookingRevision);
    assert.equal(changes, 1);

    for (const terminalState of [
      "cancelled",
      "declined",
      "closed",
      "confirmed",
    ]) {
      state.terminalState = terminalState;
      await act(async () =>
        root.render(
          createElement(
            NotificationProvider,
            null,
            createElement(Panel, {
              key: terminalState,
              organizerId,
              inquiryId,
              onChange: () => changes++,
            }),
          ),
        ),
      );
      const message =
        terminalState === "cancelled" || terminalState === "declined"
          ? `Planning is read-only for ${terminalState} inquiries.`
          : "Planning is read-only.";
      assert.equal(
        container.querySelector(".inquiry-workflow-read-only").textContent,
        message,
      );
      assert.equal(container.querySelectorAll("form").length, 0);
      assert.match(container.textContent, /Consultation/);
      assert.match(container.textContent, /Agreed details/);
    }
  } finally {
    await unmount?.();
    globalThis.fetch = originalFetch;
    await server.close();
    browser.close();
    await rm(cache, { recursive: true, force: true });
  }
});
