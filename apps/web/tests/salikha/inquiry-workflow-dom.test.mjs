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
      submittedScope: {
        guestCount: 22,
        eventDate: "2099-03-01",
        timeZone: "Asia/Manila",
      },
      agreedDetails: {},
      resolvedDetails: {
        guestCount: 22,
        eventDate: "2099-03-01",
        timeZone: "Asia/Manila",
      },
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
      followUp: {
        action: "Call venue",
        dueOn: "2099-02-01",
        timeZone: "Asia/Manila",
      },
      consultations: [],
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

    const submit = (target) =>
      act(async () => {
        const form =
          target ??
          container.querySelector('.planning-review textarea[name="note"]')
            ?.form;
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
          "Add consultation",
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

    await t.test(
      "agreements and consultations keep their independent actions",
      async () => {
        await render({ key: "coordination" });
        const agreement = container.querySelector(".inquiry-agreement-form");
        assert.match(agreement.textContent, /Original request · 22/);

        const input = (element, name) =>
          element.querySelector(`[name="${name}"]`);

        input(agreement, "guestCount").value = "22";
        input(agreement, "timeZone").value = "Asia/Manila";
        state.agreedDetails = { guestCount: 22, timeZone: "Asia/Manila" };
        await submit(agreement);
        assert.deepEqual(requests.at(-1).action, {
          kind: "record_agreement",
          scope: { guestCount: 22, timeZone: "Asia/Manila" },
        });
        assert.equal(input(agreement, "guestCount").value, "22");

        input(agreement, "guestCount").value = "30";
        input(agreement, "clear-eventDate").checked = true;
        state.agreedDetails = {
          ...state.agreedDetails,
          guestCount: 30,
          eventDate: null,
        };
        state.resolvedDetails = { ...state.agreedDetails };
        Object.assign(state.checks[0], {
          status: "works",
          stale: true,
          checkedAt: "2026-12-07T08:00:00.000Z",
        });
        await submit(agreement);
        assert.deepEqual(requests.at(-1).action, {
          kind: "record_agreement",
          scope: { guestCount: 30, eventDate: null },
        });
        assert.match(agreement.textContent, /Cleared/);
        assert.equal(input(agreement, "eventDate").value, "");
        assert.equal(input(agreement, "guestCount").value, "30");
        await clickText("button", "Date and crew");
        assert.match(container.textContent, /Previous check/);
        assert.match(container.textContent, /2099-03-01 \(9:00 AM–6:30 PM\)/);
        await clickText("button", "Back to planning");
        assert.match(agreement.textContent, /Original request · 22/);

        const consultations = container.querySelector(".inquiry-consultations");

        const button = (element, label) =>
          Array.from(element.querySelectorAll("button")).find(
            (item) => item.textContent === label,
          );

        const click = (element, label) =>
          act(async () => button(element, label).click());

        const row = (type) =>
          Array.from(consultations.querySelectorAll("details")).find(
            (element) => element.getAttribute("aria-label")?.startsWith(type),
          );

        const add = consultations.querySelector("form");
        assert.match(consultations.textContent, /Add consultation/);
        const call = {
          id: crypto.randomUUID(),
          kind: "call",
          date: "2099-02-25",
          time: "10:00",
          timeZone: "Asia/Manila",
          location: "https://meet.example.test/team",
          status: "scheduled",
          decisions: null,
        };
        const visit = {
          ...call,
          id: crypto.randomUUID(),
          kind: "visit",
          time: "11:00",
          location: "Garden reception hall",
        };

        for (const appointment of [call, visit]) {
          input(add, "type").value = appointment.kind;
          input(add, "date").value = appointment.date;
          input(add, "time").value = appointment.time;
          input(add, "location").value = appointment.location;
          state.consultations.push(appointment);
          await submit(add);
          assert.deepEqual(requests.at(-1).action, {
            kind: "schedule_consultation",
            type: appointment.kind,
            date: appointment.date,
            time: appointment.time,
            location: appointment.location,
          });
          assert.equal(input(add, "location").value, "");
        }

        assert.match(row("Video call").textContent, /10:00 AM/);
        assert.match(row("Site visit").textContent, /11:00 AM/);
        await click(row("Video call"), "Reschedule");
        const move = row("Video call").querySelector("form");
        assert.equal(input(move, "location").value, call.location);
        input(move, "time").value = "14:00";
        call.time = "14:00";
        state.consultations.reverse();
        await submit(move);
        assert.deepEqual(requests.at(-1).action, {
          kind: "reschedule_consultation",
          consultationId: call.id,
          type: "call",
          date: call.date,
          time: "14:00",
          location: call.location,
        });
        assert.match(row("Video call").textContent, /2:00 PM/);
        call.status = "cancelled";
        await click(row("Video call"), "Cancel consultation");
        assert.deepEqual(requests.at(-1).action, {
          kind: "cancel_consultation",
          consultationId: call.id,
        });
        assert.match(row("Video call").textContent, /cancelled/);
        assert.equal(row("Video call").querySelectorAll("button").length, 0);

        await click(row("Site visit"), "Record outcome");
        const outcome = row("Site visit").querySelector("form");
        assert.match(
          outcome.textContent,
          /This replaces the current next action, Call venue/,
        );
        input(outcome, "decisions").value = "Private access notes";
        input(outcome, "nextAction").value = "Send quote";
        Object.assign(visit, {
          status: "completed",
          decisions: "Private access notes",
        });
        state.followUp = {
          action: "Send quote",
          dueOn: null,
          timeZone: "Asia/Manila",
        };
        await submit(outcome);
        assert.deepEqual(requests.at(-1).action, {
          kind: "record_consultation_outcome",
          consultationId: visit.id,
          decisions: visit.decisions,
          nextAction: "Send quote",
          dueOn: null,
        });
        assert.match(row("Site visit").textContent, /Private access notes/);
        assert.doesNotMatch(
          row("Video call").textContent,
          /Private access notes/,
        );
        assert.equal(input(container, "action").value, "Send quote");
        assert.equal(input(container, "dueOn").value, "");
        assert.doesNotMatch(
          container.querySelector(".planning-upcoming").textContent,
          /Video call|Site visit/,
        );
      },
    );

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
        assert.match(container.textContent, /Private access notes/);
        assert.match(container.textContent, /Cleared/);
        assert.doesNotMatch(
          container.textContent,
          /Add consultation|Cancel consultation|Reschedule|Record outcome/,
        );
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
