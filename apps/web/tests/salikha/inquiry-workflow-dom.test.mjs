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

test("planning checks and secondary actions", async (t) => {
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
        {
          group: "venue_and_setup",
          status: "works",
          checkedAt: null,
          note: null,
          stale: true,
          scope: [{ label: "Date", value: "2099-02-01" }],
          currentScope: [
            {
              label: "Date",
              value: "2099-04-01 (08:00–10:00), 2099-04-02 (13:00–15:30)",
            },
          ],
        },
        {
          group: "services_and_budget",
          status: "works",
          checkedAt: null,
          note: null,
          stale: false,
          scope: [],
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

      const action = requests.at(-1).action;
      state.revision++;
      state.checks = state.checks.map((check) =>
        check.group === action.group
          ? { ...check, status: action.status, note: action.note, stale: false }
          : check,
      );

      return Response.json(state);
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());
    let changes = 0;

    const render = (props = {}) =>
      act(async () =>
        root.render(
          createElement(
            NotificationProvider,
            null,
            createElement(Panel, {
              organizerId,
              inquiryId,
              onChange: () => changes++,
              ...props,
            }),
          ),
        ),
      );

    const clickText = async (selector, text) => {
      const element = [...container.querySelectorAll(selector)].find((item) =>
        item.textContent.trim().toLowerCase().includes(text.toLowerCase()),
      );

      assert.ok(element, `Missing ${selector}: ${text}`);
      await act(async () => element.click());
    };

    const submit = () =>
      act(async () => {
        const form = container.querySelector(
          '.planning-review textarea[name="note"]',
        )?.form;
        assert.ok(form, "Missing check form");
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });

    await render();

    await t.test(
      "summary counts only current checks and offers stale checks next",
      async () => {
        assert.match(container.textContent, /Event checks/);
        assert.match(container.textContent, /1 of 3 checked/);
        await clickText("button", "Review date and crew");
        assert.match(container.textContent, /Start time\s*12:00 AM/);
        assert.match(container.textContent, /End time\s*6:30 PM/);
        assert.match(container.textContent, /2099-03-01 \(9:00 AM–6:30 PM\)/);
        assert.match(container.textContent, /Budget\s*₱40,000\.00/);

        for (const [value, label] of [
          ["works", "Yes"],
          ["issue", "No"],
          ["unchecked", "Not sure"],
        ]) {
          const radio = container.querySelector(
            `input[type="radio"][name="status"][value="${value}"]`,
          );
          assert.ok(radio, `Missing ${value} radio`);
          assert.match(radio.closest("label").textContent, new RegExp(label));
        }

        assert.equal(
          container.querySelector('input[name="status"][value="unchecked"]')
            .checked,
          true,
        );
      },
    );

    await t.test(
      "failed save keeps draft and retries the same request; not sure stays unchecked",
      async () => {
        const note = container.querySelector(
          '.planning-review textarea[name="note"]',
        );
        assert.ok(note);
        note.value = "Saturday crew booked";
        await submit();
        assert.equal(note.value, "Saturday crew booked");
        assert.match(
          container.querySelector('[role="alert"]').textContent,
          /Try again/,
        );
        assert.equal(changes, 0);
        assert.ok(
          container.querySelector('.planning-review textarea[name="note"]'),
        );
        await submit();
        assert.deepEqual(requests[0], requests[1]);
        assert.ok(requests[0].requestId);
        assert.deepEqual(requests[0].action, {
          kind: "record_check",
          group: "date_and_crew",
          status: "unchecked",
          note: "Saturday crew booked",
        });
        assert.equal(requests[0].expectedRevision, 3);
        assert.equal(requests[0].expectedBookingRevision, bookingRevision);
        assert.equal(changes, 1);
        assert.match(container.textContent, /1 of 3 checked/);
        assert.equal(
          container.querySelector('.planning-review textarea[name="note"]'),
          null,
        );
      },
    );

    await t.test(
      "check rows open their editors and back returns to planning",
      async () => {
        await clickText("button", "Venue and setup");
        const facts = container.querySelector(".planning-review > dl");
        assert.match(
          facts.textContent,
          /2099-04-01 \(8:00 AM–10:00 AM\), 2099-04-02 \(1:00 PM–3:30 PM\)/,
        );
        assert.match(
          container.querySelector(".planning-review details").textContent,
          /February 1, 2099/,
        );
        assert.ok(container.querySelector('input[value="unchecked"]').checked);
        assert.ok(
          container.querySelector('input[name="status"][value="works"]'),
        );
        await clickText("button", "Back to planning");
        assert.match(container.textContent, /Event checks/);
        await clickText("button", "Services and budget");
        assert.ok(
          container.querySelector('input[name="status"][value="works"]'),
        );
        await clickText("button", "Back to planning");
      },
    );

    await t.test("stale check is next and No saves an issue", async () => {
      state.checks[0] = { ...state.checks[0], status: "works" };
      await render({ key: "stale" });
      assert.match(container.textContent, /2 of 3 checked/);
      await clickText("button", "Review venue and setup");
      const no = container.querySelector('input[name="status"][value="issue"]');
      assert.ok(no);
      await act(async () => no.click());
      await submit();
      assert.equal(requests.at(-1).action.group, "venue_and_setup");
      assert.equal(requests.at(-1).action.status, "issue");
      assert.match(container.textContent, /3 of 3 checked/);
    });

    await t.test(
      "more options retains secondary forms and history",
      async () => {
        const more = [...container.querySelectorAll("details")].find((item) =>
          item.querySelector("summary")?.textContent.includes("More options"),
        );

        assert.ok(more);

        for (const label of [
          "Agreed details",
          "Follow-up",
          "Consultation",
          "Private history",
          "Close inquiry",
        ])
          assert.match(more.textContent, new RegExp(label, "i"));

        for (const label of [
          "Save agreed details",
          "Save follow-up",
          "Post consultation",
          "Close inquiry",
        ])
          assert.match(more.textContent, new RegExp(label, "i"));
      },
    );

    await t.test("openDateCheck opens date editor", async () => {
      await render({ key: "open-date", openDateCheck: true });
      assert.match(container.textContent, /Back to planning/);
      assert.ok(
        container.querySelector('input[name="status"][value="unchecked"]'),
      );
    });

    await t.test("terminal inquiries remain read-only", async () => {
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
    });
  } finally {
    await unmount?.();
    globalThis.fetch = originalFetch;
    await server.close();
    browser.close();
    await rm(cache, { recursive: true, force: true });
  }
});
