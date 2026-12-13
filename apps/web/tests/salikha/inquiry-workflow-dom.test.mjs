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
const dayId = "c3fa0d6a-3d28-453d-adcc-c9863b225489";
const secondDayId = "71f54b82-038a-4377-a749-c5fae45cb8cd";
const addedDayId = "edc20133-eb68-40bf-8a98-a3d175a0416a";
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
    const { saveInquiryWorkflowSchema } = await server.ssrLoadModule(
      "@event-management/contracts/inquiry-workflow",
    );
    const uiPath = fileURLToPath(
      new URL("../../../../packages/ui/src/index.ts", import.meta.url),
    );
    const { NotificationProvider } = await server.ssrLoadModule(
      `/@fs${uiPath}`,
    );
    const plannedDay = {
      id: dayId,
      date: "2099-03-01",
      status: "requested",
      startsAt: "2099-03-01T01:00:00Z",
      endsAt: "2099-03-01T10:30:00Z",
      endDate: "2099-03-01",
      replacementEventDayId: null,
      venueId: null,
      venueName: "Garden Hall",
      venueDetails: null,
      setup: "Indoor",
      services: [],
    };
    const state = {
      revision: 3,
      bookingRevision,
      budgetRevision: "a".repeat(64),
      terminalState: null,
      closedAt: null,
      confirmedAt: null,
      timeZone: "America/New_York",
      bookingTimeZone: "Asia/Manila",
      canManageDays: true,
      datesAreAlternatives: false,
      days: [
        plannedDay,
        {
          ...plannedDay,
          id: secondDayId,
          date: "2099-03-07",
          startsAt: null,
          endsAt: null,
          endDate: null,
        },
      ],
      servicePreferences: [],
      submittedScope: { guestCount: 22 },
      agreedDetails: {},
      resolvedDetails: { guestCount: 22, budget: "PHP 40,000" },
      checks: [
        {
          dayId,
          group: "date_and_crew",
          status: "unchecked",
          checkedAt: null,
          note: null,
          stale: false,
          scope: [
            { label: "Start time", value: "00:00" },
            { label: "End time", value: "18:30" },
            { label: "Date", value: "2099-03-01 (09:00–18:30)" },
          ],
        },
        {
          dayId,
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
          dayId,
          group: "services",
          status: "works",
          checkedAt: null,
          note: null,
          stale: false,
          scope: [],
        },
        {
          dayId: null,
          group: "budget",
          status: "unchecked",
          checkedAt: null,
          note: null,
          stale: false,
          scope: [{ label: "Budget", value: "PHP 40,000" }],
        },
        {
          dayId: secondDayId,
          group: "venue_and_setup",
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
        check.group === action.group && check.dayId === action.dayId
          ? { ...check, status: action.status, note: action.note, stale: false }
          : check,
      );

      if (action.kind === "save_day") {
        const day = {
          ...action.day,
          id: action.dayId ?? addedDayId,
          status: "requested",
          endDate: null,
          replacementEventDayId: null,
        };
        state.days = action.dayId
          ? state.days.map((row) => (row.id === day.id ? day : row))
          : [...state.days, day];
      }

      if (action.kind === "set_date_options")
        state.datesAreAlternatives = action.datesAreAlternatives;

      if (action.kind === "remove_day")
        state.days = state.days.filter(({ id }) => id !== action.dayId);

      if (action.kind === "postpone_day")
        state.days = state.days.map((day) =>
          day.id === action.dayId ? { ...day, status: "postponed" } : day,
        );

      if (action.kind === "move_day") {
        state.days = state.days.map((day) =>
          day.id === action.dayId
            ? { ...day, status: "moved", replacementEventDayId: addedDayId }
            : day,
        );
        state.days.push({
          ...action.day,
          id: addedDayId,
          status: "scheduled",
          endDate: null,
          replacementEventDayId: null,
        });
      }

      if (action.kind === "cancel_day")
        state.days = state.days.map((day) =>
          day.id === action.dayId ? { ...day, status: "cancelled" } : day,
        );

      if (action.kind === "cancel_booking") {
        state.terminalState = "cancelled";
        state.days = state.days.map((day) =>
          ["postponed", "scheduled"].includes(day.status)
            ? { ...day, status: "cancelled" }
            : day,
        );
      }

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

    await render({
      datePreference: "A weekend with afternoon light",
      dateFlexible: true,
    });

    await t.test(
      "summary displays checks by day with current readiness",
      async () => {
        assert.match(container.textContent, /Event days/);
        assert.match(
          container.textContent,
          /Customer preferences.*A weekend with afternoon light/,
        );
        assert.match(container.textContent, /1 of 3 checks ready/);
        await clickText("button", "Date and crew");
        assert.match(container.textContent, /Start time\s*12:00 AM/);
        assert.match(container.textContent, /End time\s*6:30 PM/);
        assert.match(container.textContent, /2099-03-01 \(9:00 AM–6:30 PM\)/);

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
          dayId,
          group: "date_and_crew",
          status: "unchecked",
          note: "Saturday crew booked",
        });
        assert.equal(requests[0].expectedRevision, 3);
        assert.equal(requests[0].expectedBookingRevision, bookingRevision);
        assert.equal(changes, 1);
        assert.match(container.textContent, /1 of 3 checks ready/);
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
        assert.match(container.textContent, /Event days/);
        await clickText("button", "Services");
        assert.ok(
          container.querySelector('input[name="status"][value="works"]'),
        );
        await clickText("button", "Back to planning");
      },
    );

    await t.test("No saves an issue only on the selected day", async () => {
      state.checks[0] = { ...state.checks[0], status: "works" };
      await render({ key: "stale" });
      assert.match(container.textContent, /2 of 3 checks ready/);
      await clickText("button", "Venue and setup");
      const no = container.querySelector('input[name="status"][value="issue"]');
      assert.ok(no);
      await act(async () => no.click());
      await submit();
      assert.equal(requests.at(-1).action.group, "venue_and_setup");
      assert.equal(requests.at(-1).action.status, "issue");
      assert.equal(requests.at(-1).action.dayId, dayId);
      assert.equal(
        state.checks.find((check) => check.dayId === secondDayId).status,
        "works",
      );
      assert.match(container.textContent, /2 of 3 checks ready/);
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

    await t.test(
      "budget check sends its own revision without a day",
      async () => {
        await clickText("button", "Budget");
        assert.match(container.textContent, /Budget\s*₱40,000\.00/);
        await act(async () =>
          container.querySelector('input[value="works"]').click(),
        );
        await submit();
        const request = saveInquiryWorkflowSchema.parse(requests.at(-1));
        assert.deepEqual(request.action, {
          kind: "record_check",
          dayId: null,
          group: "budget",
          expectedBudgetRevision: state.budgetRevision,
          status: "works",
          note: null,
        });
      },
    );

    await t.test(
      "edits keep day ID, new day starts without times and alternatives can be resolved",
      async () => {
        await clickText("button", "Mark as date alternatives");
        assert.deepEqual(requests.at(-1).action, {
          kind: "set_date_options",
          datesAreAlternatives: true,
        });
        await clickText("button", "Edit day");
        const editor = container.querySelector(".planning-day-editor");
        assert.equal(editor.elements.start.value, "09:00");
        assert.equal(editor.elements.end.value, "18:30");
        editor.elements.start.value = "23:00";
        editor.elements.end.value = "01:00";
        await submit(editor);
        assert.match(editor.textContent, /End time must be after start time/);
        editor.elements.endDate.value = "2099-03-02";
        await submit(editor);
        assert.deepEqual(requests.at(-1).action, {
          kind: "save_day",
          dayId,
          day: {
            date: "2099-03-01",
            startsAt: "2099-03-01T15:00:00.000Z",
            endsAt: "2099-03-01T17:00:00.000Z",
            venueId: null,
            venueName: "Garden Hall",
            venueDetails: null,
            setup: "Indoor",
            services: [],
          },
        });
        await clickText("button", "Add day");
        const add = container.querySelector(".planning-day-editor");
        add.elements.date.value = "2099-03-08";
        await submit(add);
        assert.equal(requests.at(-1).action.dayId, null);
        assert.equal(requests.at(-1).action.day.startsAt, null);
        const newDay =
          container.querySelector(".planning-days").lastElementChild;
        assert.match(newDay.textContent, /Time not set/);
        await act(async () =>
          [...newDay.querySelectorAll("button")]
            .find((button) => button.textContent === "Remove day")
            .click(),
        );
        await clickText(".planning-day-action button", "Remove day");
        assert.deepEqual(requests.at(-1).action, {
          kind: "remove_day",
          dayId: addedDayId,
        });
        await clickText("button", "Keep all days together");
        assert.deepEqual(requests.at(-1).action, {
          kind: "set_date_options",
          datesAreAlternatives: false,
        });
      },
    );

    await t.test(
      "agreements and consultations keep their independent actions",
      async () => {
        await render({ key: "coordination" });
        const agreement = container.querySelector(".inquiry-agreement-form");
        assert.match(agreement.textContent, /Original request · 22/);

        const input = (element, name) =>
          element.querySelector(`[name="${name}"]`);

        input(agreement, "guestCount").value = "22";
        input(agreement, "budget").value = "PHP 40,000";
        state.agreedDetails = { guestCount: 22, budget: "PHP 40,000" };
        await submit(agreement);
        assert.deepEqual(requests.at(-1).action, {
          kind: "record_agreement",
          scope: { guestCount: 22, budget: "PHP 40,000" },
        });
        assert.equal(input(agreement, "guestCount").value, "22");

        input(agreement, "guestCount").value = "30";
        input(agreement, "clear-budget").checked = true;
        state.agreedDetails = {
          ...state.agreedDetails,
          guestCount: 30,
          budget: null,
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
          scope: { guestCount: 30, budget: null },
        });
        assert.match(agreement.textContent, /Cleared/);
        assert.equal(input(agreement, "budget").value, "");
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

    await t.test(
      "inquiry-only access can read the plan and cannot write day checks",
      async () => {
        state.canManageDays = false;
        await render({ key: "inquiry-only" });
        assert.doesNotMatch(
          container.textContent,
          /Add day|Edit day|Remove day/,
        );
        const count = requests.length;
        await clickText("button", "Date and crew");
        assert.doesNotMatch(container.textContent, /Save check/);
        assert.equal(requests.length, count);
        state.canManageDays = true;
      },
    );

    await t.test(
      "manage a confirmed day independently and record whole-booking cancellation separately",
      async () => {
        state.terminalState = "confirmed";
        state.days = [
          plannedDay,
          { ...plannedDay, id: secondDayId, date: "2099-03-07" },
        ].map((day) => ({ ...day, status: "scheduled" }));
        await render({ key: "confirmed" });
        assert.doesNotMatch(
          container.textContent,
          /Add day|Edit day|Remove day|Close inquiry/,
        );
        await clickText("button", "Postpone day");
        await clickText(".planning-day-action button", "Postpone day");
        assert.deepEqual(requests.at(-1).action, {
          kind: "postpone_day",
          dayId,
        });
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["postponed", "scheduled"],
        );

        await clickText("button", "Move day");
        const form = container.querySelector(".planning-day-editor");
        form.elements.date.value = "2099-03-09";
        const count = requests.length;
        await submit(form);
        assert.equal(requests.length, count);

        const groups = ["date_and_crew", "venue_and_setup", "services"];

        for (const group of groups)
          await act(async () => form.elements[group].click());

        await act(async () => {
          form.elements.date.value = "2099-03-10";
          form.elements.date.dispatchEvent(
            new Event("input", { bubbles: true }),
          );
        });

        for (const group of groups) {
          assert.equal(form.elements[group].checked, false);
          await act(async () => form.elements[group].click());
        }

        await submit(form);
        assert.deepEqual(requests.at(-1).action.checks, {
          date_and_crew: { status: "works", note: null },
          venue_and_setup: { status: "works", note: null },
          services: { status: "works", note: null },
        });
        assert.equal(requests.at(-1).action.dayId, dayId);
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["moved", "scheduled", "scheduled"],
        );
        assert.match(container.textContent, /Moved toMarch 10, 2099/);

        await clickText("button", "Cancel day");
        await clickText(".planning-day-action button", "Cancel day");
        assert.deepEqual(requests.at(-1).action, {
          kind: "cancel_day",
          dayId: secondDayId,
        });
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["moved", "cancelled", "scheduled"],
        );

        await clickText("button", "Cancel booking");
        const cancellation = container.querySelector(".planning-day-editor");
        cancellation.elements.reason.value = "Customer requested cancellation";
        await submit(cancellation);
        assert.deepEqual(requests.at(-1).action, {
          kind: "cancel_booking",
          reason: "Customer requested cancellation",
        });
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["moved", "cancelled", "cancelled"],
        );
      },
    );

    await t.test("terminal inquiries remain read-only", async () => {
      for (const terminalState of ["cancelled", "declined", "closed"]) {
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
