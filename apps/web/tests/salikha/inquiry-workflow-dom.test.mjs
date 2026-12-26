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
const venueId = "402e6d55-9d7e-41c5-adb2-c40783b92839";
const serviceId = "743eca12-23a4-48de-b293-ba4ceaaccf09";
const packageId = "b4a9302f-405c-4f05-b1c5-b8d14c716d19";
const bookingRevision = "2026-12-06T02:00:00.000001Z";

test("inquiry Overview and Planning workflows", async (t) => {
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
  const originalAnimationFrame = globalThis.requestAnimationFrame;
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

    globalThis.requestAnimationFrame =
      browser.requestAnimationFrame.bind(browser);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { act, createElement, useState } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: Panel } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/operations/InquiryWorkflowPanel.tsx",
    );
    const { inquiryWorkflowSchema, saveInquiryWorkflowSchema } =
      await server.ssrLoadModule(
        "@event-management/contracts/inquiry-workflow",
      );
    const uiPath = fileURLToPath(
      new URL("../../../../packages/ui/src/index.ts", import.meta.url),
    );
    const { NotificationProvider } = await server.ssrLoadModule(
      `/@fs${uiPath}`,
    );
    const { inquiryCatalogItemSchema } = await server.ssrLoadModule(
      "@event-management/contracts/inquiry-desk",
    );
    const { calendarDateInTimeZone } = await server.ssrLoadModule(
      "@event-management/contracts/calendar-date",
    );
    const existingService = {
      serviceId: "643eca12-23a4-48de-b293-ba4ceaaccf09",
      name: "On-site coordinator",
      requestedHours: 4,
      notes: null,
      included: false,
      updatedAt: null,
    };
    const plannedDay = {
      id: dayId,
      date: "2099-03-01",
      status: "requested",
      startsAt: "2099-03-01T01:00:00Z",
      endsAt: "2099-03-01T10:30:00Z",
      endDate: "2099-03-01",
      replacementEventDayId: null,
      venueId: "502e6d55-9d7e-41c5-adb2-c40783b92839",
      venueName: "Garden Hall",
      guestCount: 22,
      packageId: null,
      packageName: null,
      packageMaxGuests: null,
      notes: null,
      updatedAt: bookingRevision,
      setup: "Indoor",
      services: [existingService],
    };
    const plannedDayWrite = {
      date: plannedDay.date,
      startsAt: plannedDay.startsAt,
      endsAt: plannedDay.endsAt,
      guestCount: plannedDay.guestCount,
      venueId: plannedDay.venueId,
      packageId: plannedDay.packageId,
      setup: plannedDay.setup,
      notes: plannedDay.notes,
      services: [{ serviceId: existingService.serviceId, requestedHours: 4 }],
    };

    const check = (id, group, detail = {}) => ({
      eventDayId: id,
      group,
      status: "unchecked",
      checkedBy: null,
      checkedAt: null,
      note: null,
      stale: false,
      scope: [],
      ...detail,
    });

    const historyItem = {
      id: "cf13e407-2e09-4154-9869-c4e6e6cf433f",
      at: bookingRevision,
      summary: "Inquiry reviewed",
      note: "Call venue before confirming",
      scope: [{ label: "Guest count", value: "22" }],
    };
    const olderHistoryItem = {
      ...historyItem,
      id: "7eaa0262-2730-4288-8ec4-8152e474466a",
      at: "2026-12-05T08:00:00Z",
      summary: "Inquiry received",
      note: null,
      scope: [],
    };
    const initialState = {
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
      planningAvailable: true,
      hasPackage: false,
      hasVenuePreference: false,
      packageServices: [],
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
      submittedScope: { guestCount: 22, budget: "PHP 40,000" },
      agreedDetails: {},
      resolvedDetails: { guestCount: 22, budget: "PHP 40,000" },
      checks: [
        check(dayId, "date_and_crew"),
        check(dayId, "venue_and_setup", {
          status: "works",
          stale: true,
          checkedAt: bookingRevision,
          scope: [{ label: "Date", value: "2099-02-01" }],
          currentScope: [{ label: "Date", value: "2099-03-01 (09:00–18:30)" }],
        }),
        check(dayId, "services", {
          status: "works",
          checkedAt: bookingRevision,
        }),
        check(secondDayId, "date_and_crew", {
          blockedReason: "Enter the start time.",
        }),
        check(secondDayId, "venue_and_setup", {
          blockedReason: "Enter the start time.",
          status: "works",
          checkedAt: bookingRevision,
        }),
      ],
      followUp: {
        action: "Call venue",
        dueOn: "2099-02-01",
        timeZone: "America/New_York",
      },
      consultations: [],
      history: [historyItem],
      historyNextCursor: 2,
    };

    const catalog = {
      venue: inquiryCatalogItemSchema.parse({
        id: venueId,
        kind: "venue",
        name: "Lakeside Hall",
        organizerName: "Test organizer",
        photoUrl: null,
        summary: null,
      }),
      service: inquiryCatalogItemSchema.parse({
        id: serviceId,
        kind: "service",
        name: "Event lighting",
        organizerName: "Test organizer",
        photoUrl: null,
        summary: null,
      }),
      package: inquiryCatalogItemSchema.parse({
        id: packageId,
        kind: "package",
        name: "Lakeside Celebration",
        organizerName: "Test organizer",
        photoUrl: null,
        summary: null,
      }),
    };

    const requests = [];
    const reads = [];
    let state;
    let failNextWrite;
    let changes;

    function makeDay(day, id, status) {
      const prior = state.days.find((entry) => entry.id === id) ?? plannedDay;

      return {
        ...prior,
        ...day,
        id,
        status,
        endDate: day.endsAt
          ? calendarDateInTimeZone(new Date(day.endsAt), state.bookingTimeZone)
          : null,
        replacementEventDayId: null,
        venueName: day.venueId === venueId ? "Lakeside Hall" : null,
        packageName:
          day.packageId === packageId
            ? "Lakeside Celebration"
            : day.packageId === prior.packageId
              ? prior.packageName
              : null,
        packageMaxGuests: null,
        updatedAt: bookingRevision,
        services: (day.services ?? []).map((service) => ({
          ...service,
          name:
            service.serviceId === serviceId
              ? "Event lighting"
              : "On-site coordinator",
          requestedHours: service.requestedHours ?? null,
          notes: service.notes ?? null,
          included: false,
        })),
      };
    }

    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      const base = `/v1/organizer-operations/inquiries/${inquiryId}`;
      assert.equal(options.headers["X-Organizer-Id"], organizerId);
      assert.equal(options.credentials, "include");

      if (url.pathname === `${base}/catalog`) {
        assert.equal(options.method, "GET");
        const kind = url.searchParams.get("kind");
        assert.ok(catalog[kind], `Unexpected catalog kind: ${kind}`);

        return Response.json({ items: [catalog[kind]], nextCursor: null });
      }

      if (url.pathname === `${base}/package`)
        return Response.json({
          package: null,
          customPackage: null,
          bookingUpdatedAt: bookingRevision,
        });

      assert.equal(url.pathname, `${base}/workflow`);

      if (options.method === "GET") {
        const before = url.searchParams.get("before");
        reads.push(before);
        const page =
          before === "2"
            ? { ...state, history: [olderHistoryItem], historyNextCursor: null }
            : state;

        return Response.json(inquiryWorkflowSchema.parse(page));
      }

      const request = saveInquiryWorkflowSchema.parse(JSON.parse(options.body));
      requests.push(request);
      assert.equal(request.expectedRevision, state.revision);
      assert.equal(request.expectedBookingRevision, state.bookingRevision);

      if (failNextWrite) {
        failNextWrite = false;

        return Response.json({ error: "Try again" }, { status: 503 });
      }

      const { action } = request;
      state.revision++;

      switch (action.kind) {
        case "record_check": {
          const existing = state.checks.find(
            ({ group, eventDayId: id }) =>
              group === action.group && id === action.eventDayId,
          );

          assert.ok(existing);
          Object.assign(existing, {
            status: action.status,
            note: action.note,
            stale: false,
            checkedAt: bookingRevision,
          });
          break;
        }
        case "save_day": {
          const updated = makeDay(
            action.day,
            action.eventDayId ?? addedDayId,
            "requested",
          );
          state.days = action.eventDayId
            ? state.days.map((day) => (day.id === updated.id ? updated : day))
            : [...state.days, updated];
          break;
        }
        case "set_date_options":
          state.datesAreAlternatives = action.datesAreAlternatives;
          break;
        case "remove_day":
          state.days = state.days.filter(({ id }) => id !== action.eventDayId);
          state.checks = state.checks.filter(
            ({ eventDayId: id }) => id !== action.eventDayId,
          );
          break;
        case "postpone_day":
        case "cancel_day":
        case "move_day": {
          const day = state.days.find(({ id }) => id === action.eventDayId);

          assert.ok(day);

          if (action.kind === "move_day") {
            day.status = "moved";
            day.replacementEventDayId = addedDayId;
            state.days.push(makeDay(action.day, addedDayId, "scheduled"));
          } else {
            day.status =
              action.kind === "cancel_day" ? "cancelled" : "postponed";
          }

          break;
        }
        case "cancel_booking":
          state.terminalState = "cancelled";

          for (const day of state.days)
            if (["scheduled", "postponed"].includes(day.status))
              day.status = "cancelled";

          break;
        case "record_agreement":
          Object.assign(state.agreedDetails, action.scope);
          Object.assign(state.resolvedDetails, action.scope);
          break;
        case "set_follow_up":
          state.followUp = {
            action: action.action,
            dueOn: action.dueOn,
            timeZone: state.timeZone,
          };
          break;
        case "complete_follow_up":
          state.followUp = null;
          break;
        case "close":
          state.terminalState = "closed";
          state.closedAt = bookingRevision;
          break;
        default:
          assert.fail(`Unexpected workflow write: ${action.kind}`);
      }

      return Response.json(inquiryWorkflowSchema.parse(state));
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());
    let key = 0;

    function ControlledPanel(props) {
      const [selectedDayId, onSelectDay] = useState(dayId);

      return createElement(Panel, {
        ...props,
        selectedDayId: props.selectedDayId ?? selectedDayId,
        onSelectDay,
      });
    }

    const render = (props = {}) =>
      act(async () => {
        root.render(
          createElement(
            NotificationProvider,
            null,
            createElement(ControlledPanel, {
              key,
              organizerId,
              inquiryId,
              eventType: "Wedding",
              datePreference: "A weekend with afternoon light",
              dateFlexible: true,
              planningActive: true,
              planningRequest: 0,
              refreshVersion: 0,
              onChange: () => changes++,
              children: ({ overview, planning, saving }) =>
                createElement(
                  "div",
                  { "aria-busy": saving },
                  createElement("div", { "aria-label": "Overview" }, overview),
                  planning,
                ),
              ...props,
            }),
          ),
        );
      });

    const reset = async (patch = {}) => {
      state = structuredClone({ ...initialState, ...patch });
      requests.length = 0;
      reads.length = 0;
      changes = 0;
      failNextWrite = false;
      key++;
      await render();
    };

    const find = (selector, scope = container) => {
      const item = scope.querySelector(selector);
      assert.ok(item, `Missing ${selector}`);

      return item;
    };

    const overview = () => find('[aria-label="Overview"]');

    const planning = () => find('[aria-label="Event planning"]');

    const command = () => find(".planning-day-action", planning());

    const editor = () => find(".inquiry-inline-editor", planning());

    const button = (label, scope = container) => {
      const item = [...scope.querySelectorAll("button")].find(
        (candidate) =>
          (
            candidate.getAttribute("aria-label") ?? candidate.textContent
          ).trim() === label && !candidate.closest("[hidden]"),
      );

      assert.ok(item, `Missing button: ${label}`);

      return item;
    };

    const click = (label, scope) =>
      act(async () => button(label, scope).click());

    const dialog = (title) => {
      const item = find("dialog[open]");
      assert.equal(
        document.getElementById(item.getAttribute("aria-labelledby"))
          .textContent,
        title,
      );

      return item;
    };

    const selectDay = (date) =>
      act(async () => {
        const rail = find('[aria-label="Event days"]');
        find(`button:has(time[datetime="${date}"])`, rail).click();
      });

    const checkbox = (group) =>
      find(`input[type="checkbox"][name="${group}"]`, editor());

    const clock = (name) =>
      find(`input[type="time"][name="${name}"]`, editor());

    const changeClock = (input, value) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          browser.HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });

    const submit = (form) =>
      act(async () => {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });

    const assertFollowUpFocus = async (label) => {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
      assert.ok(
        document.activeElement === button(label, overview()),
        `Focus should be on ${label}`,
      );
    };

    const openFollowUp = async (label) => {
      button(label, overview()).focus();
      await click(label, overview());

      return dialog(label);
    };

    const waitForAutoSave = () =>
      act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

    await t.test(
      "follow-up offers timezone-aware quick dates and completion",
      async () => {
        await reset();
        assert.equal(
          button("Edit follow-up", overview()).textContent.trim(),
          "",
        );
        const modal = await openFollowUp("Edit follow-up");
        const { action, dueOn } = find("form", modal).elements;
        assert.equal(action.value, "Call venue");
        assert.equal(dueOn.value, "2099-02-01");

        for (const [offset, label] of [
          [0, "Today"],
          [1, "Tomorrow"],
          [7, "In a week"],
        ]) {
          const firstToday = calendarDateInTimeZone(new Date(), state.timeZone);
          await click(label, modal);
          const lastToday = calendarDateInTimeZone(new Date(), state.timeZone);

          const expected = [firstToday, lastToday].map((today) => {
            const date = new Date(`${today}T00:00:00Z`);
            date.setUTCDate(date.getUTCDate() + offset);

            return date.toISOString().slice(0, 10);
          });

          assert.ok(expected.includes(dueOn.value));
          assert.equal(
            button(label, modal).getAttribute("aria-pressed"),
            "true",
          );
        }

        action.value = "Send quote";
        const due = dueOn.value;
        await click("Save follow-up", modal);
        assert.deepEqual(requests.at(-1).action, {
          kind: "set_follow_up",
          action: "Send quote",
          dueOn: due,
        });
        assert.match(overview().textContent, /Send quote/);
        assert.equal(find(`time[datetime="${due}"]`, overview()).dateTime, due);
        await assertFollowUpFocus("Edit follow-up");
        await click("Complete follow-up", await openFollowUp("Edit follow-up"));
        assert.deepEqual(requests.at(-1).action, {
          kind: "complete_follow_up",
        });
        assert.match(overview().textContent, /No follow-up scheduled/);
        await assertFollowUpFocus("Set follow-up");
      },
    );

    await t.test(
      "setting or cancelling a follow-up returns focus to its current trigger",
      async () => {
        await reset({ followUp: null });
        assert.match(overview().textContent, /No follow-up scheduled\./);

        await click("Cancel", await openFollowUp("Set follow-up"));
        assert.ok(!container.querySelector("dialog"));
        assert.equal(requests.length, 0);
        await assertFollowUpFocus("Set follow-up");

        const modal = await openFollowUp("Set follow-up");
        find("form", modal).elements.action.value = "Send quote";
        await click("Save follow-up", modal);
        assert.equal(requests.at(-1).action.kind, "set_follow_up");
        await assertFollowUpFocus("Edit follow-up");

        await click("Cancel", await openFollowUp("Edit follow-up"));
        assert.equal(requests.length, 1);
        await assertFollowUpFocus("Edit follow-up");
      },
    );

    await t.test(
      "private history paginates and close keeps private and customer text separate",
      async () => {
        await reset();

        const summary = [...overview().querySelectorAll("summary")].find(
          (node) => node.textContent === "Private history",
        );

        assert.ok(summary);
        await act(async () => summary.click());
        const history = summary.closest("details");
        assert.match(
          history.textContent,
          /Inquiry reviewed.*Call venue before confirming/,
        );
        await click("Load older history", history);
        assert.deepEqual(reads, [null, "2"]);
        assert.match(history.textContent, /Inquiry reviewed.*Inquiry received/);
        assert.doesNotMatch(
          planning().textContent,
          /Call venue before confirming/,
        );

        await click("Close inquiry", overview());
        const modal = dialog("Close inquiry");
        const form = find("form", modal);
        form.elements.reason.value = "other";
        form.elements.note.value = "Private staffing note";
        form.elements.publicExplanation.value =
          "We cannot accept this request.";
        await click("Close inquiry", modal);
        assert.deepEqual(requests.at(-1).action, {
          kind: "close",
          reason: "other",
          note: "Private staffing note",
          publicExplanation: "We cannot accept this request.",
        });
        assert.ok(!container.querySelector("dialog"));
        assert.match(planning().textContent, /Planning is read-only/);
        assert.equal(document.activeElement.textContent, "Follow-up");
      },
    );

    await t.test(
      "an inquiry that closes elsewhere closes the follow-up editor",
      async () => {
        await reset();
        await openFollowUp("Edit follow-up");
        state.terminalState = "declined";
        await render({ refreshVersion: 1 });
        await act(
          async () => new Promise((resolve) => setTimeout(resolve, 50)),
        );
        assert.ok(!container.querySelector("dialog"));
        assert.equal(document.activeElement.textContent, "Follow-up");
        assert.equal(requests.length, 0);
      },
    );

    await t.test(
      "a saved package-only day needs only the crew check",
      async () => {
        await reset({
          hasVenuePreference: true,
          submittedScope: {
            ...initialState.submittedScope,
            venue: "Garden Hall",
          },
          days: [
            {
              ...plannedDay,
              packageId: "a4a9302f-405c-4f05-b1c5-b8d14c716d19",
              venueId: null,
              venueName: null,
              setup: null,
              services: [],
            },
          ],
          checks: [check(dayId, "date_and_crew")],
        });
        assert.equal(checkbox("date_and_crew").disabled, false);
        assert.doesNotMatch(
          editor().textContent,
          /Choose a venue|Venue available|Services can be delivered/,
        );
        assert.match(editor().textContent, /0 of 1 checked/);
        await act(async () => checkbox("date_and_crew").click());
        assert.equal(requests.at(-1).action.group, "date_and_crew");
        assert.match(editor().textContent, /1 of 1 checked/);
        assert.match(planning().textContent, /1 of 1 days ready/);
        assert.match(
          find('[aria-label="Event days"]', planning()).textContent,
          /Ready/,
        );
      },
    );

    await t.test(
      "saved empty days stay incomplete and a missing applicable check blocks Ready",
      async () => {
        const venueOnly = { ...plannedDay, packageId: null, services: [] };
        const emptyDay = { ...venueOnly, venueId: null, venueName: null };
        const crew = check(dayId, "date_and_crew", { status: "works" });
        const venue = check(dayId, "venue_and_setup", { status: "works" });

        const rail = () => find('[aria-label="Event days"]', planning());

        await reset({ days: [emptyDay], checks: [] });
        assert.match(rail().textContent, /0 of 1 days ready.*Incomplete/);
        assert.match(editor().textContent, /Add a package, venue, or service/);
        assert.doesNotMatch(editor().textContent, /0 of 0 checked/);

        await reset({ days: [venueOnly], checks: [crew] });
        assert.match(rail().textContent, /0 of 1 days ready/);
        assert.match(editor().textContent, /1 of 2 checked/);

        await reset({ days: [venueOnly], checks: [crew, venue] });
        assert.match(rail().textContent, /1 of 1 days ready.*Ready/);
        await click(`Remove venue ${venueOnly.venueName}`, editor());
        assert.match(rail().textContent, /0 of 1 days ready.*Unsaved changes/);
        await waitForAutoSave();
        assert.equal(requests.at(-1).action.day.venueId, null);
        assert.match(rail().textContent, /0 of 1 days ready.*Incomplete/);

        key++;
        await render();
        assert.match(rail().textContent, /0 of 1 days ready.*Incomplete/);
      },
    );

    await t.test(
      "checklist writes revisioned day checks and locks incomplete days",
      async () => {
        await reset();
        assert.doesNotMatch(planning().textContent, /Flexible date/);
        const endDate = find('input[type="date"]', editor());
        assert.equal(endDate.min, plannedDay.date);
        assert.equal(endDate.value, plannedDay.endDate);
        assert.equal(checkbox("services").checked, true);
        assert.equal(checkbox("venue_and_setup").checked, false);
        assert.ok(!editor().querySelector('input[name="budget"]'));
        const previous = find(
          "details",
          checkbox("venue_and_setup").closest(".inquiry-inline-check"),
        );
        assert.match(
          previous.textContent,
          /Previous check details.*February 1, 2099/,
        );

        const venue = checkbox("venue_and_setup");
        failNextWrite = true;
        await act(async () => venue.click());
        assert.equal(checkbox("venue_and_setup").checked, false);
        assert.match(
          find('[role="alert"]', planning()).textContent,
          /Try again/,
        );
        assert.equal(changes, 0);
        await act(async () => checkbox("venue_and_setup").click());
        assert.deepEqual(requests[0], requests[1]);
        assert.deepEqual(requests[1].action, {
          kind: "record_check",
          eventDayId: dayId,
          group: "venue_and_setup",
          status: "works",
          note: null,
        });
        assert.equal(checkbox("venue_and_setup").checked, true);
        assert.equal(changes, 1);
        await act(async () => checkbox("venue_and_setup").click());
        assert.equal(requests.at(-1).expectedRevision, 4);
        assert.notEqual(requests.at(-1).requestId, requests[1].requestId);
        assert.equal(requests.at(-1).action.status, "unchecked");

        await selectDay("2099-03-07");
        assert.equal(clock("start").value, "");
        assert.equal(checkbox("venue_and_setup").checked, true);
        assert.equal(
          checkbox("date_and_crew").closest("fieldset").disabled,
          true,
        );
        assert.match(editor().textContent, /Locked/);
        const count = requests.length;
        await act(async () => checkbox("date_and_crew").click());
        assert.equal(requests.length, count);
      },
    );

    await t.test(
      "clock edits autosave overnight, retry the same request and keep the selected day",
      async () => {
        await reset();
        assert.equal(clock("start").value, "09:00");
        assert.equal(clock("end").value, "18:30");
        await changeClock(clock("start"), "23:00");
        await click(
          "2 hr",
          find('[aria-label="Set end time by duration"]', editor()),
        );
        assert.equal(clock("end").value, "01:00");
        assert.match(editor().textContent, /Ends the next day/);
        assert.equal(checkbox("services").closest("fieldset").disabled, true);
        failNextWrite = true;
        await waitForAutoSave();
        assert.equal(requests.length, 1);
        assert.match(editor().textContent, /Day changes are still unsaved/);
        assert.equal(clock("start").value, "23:00");
        assert.equal(clock("end").value, "01:00");
        await click("Retry save", editor());
        await waitForAutoSave();
        assert.deepEqual(requests[0], requests[1]);
        assert.deepEqual(requests[1].action, {
          kind: "save_day",
          eventDayId: dayId,
          day: {
            ...plannedDayWrite,
            startsAt: "2099-03-01T15:00:00.000Z",
            endsAt: "2099-03-01T17:00:00.000Z",
          },
        });
        assert.equal(find("h2 time", editor()).dateTime, plannedDay.date);
        assert.match(editor().textContent, /Ends the next day/);
        assert.equal(checkbox("services").closest("fieldset").disabled, false);
      },
    );

    await t.test(
      "switching days while saves are queued keeps both drafts",
      async () => {
        await reset();
        await changeClock(clock("start"), "10:00");
        await selectDay("2099-03-07");
        await changeClock(clock("start"), "13:00");
        await waitForAutoSave();
        await waitForAutoSave();

        assert.deepEqual(
          requests.map(({ expectedRevision, action }) => [
            expectedRevision,
            action.eventDayId,
            action.day.startsAt,
          ]),
          [
            [3, dayId, "2099-03-01T02:00:00.000Z"],
            [4, secondDayId, "2099-03-07T05:00:00.000Z"],
          ],
        );
        assert.equal(find("h2 time", editor()).dateTime, "2099-03-07");
        assert.equal(clock("start").value, "13:00");
      },
    );

    await t.test(
      "venue and service dialogs autosave the selected day with existing scope intact",
      async () => {
        await reset();
        await click("Change venue", editor());
        await click("Lakeside Hall", dialog("Choose a venue"));
        await waitForAutoSave();
        assert.deepEqual(requests.at(-1).action, {
          kind: "save_day",
          eventDayId: dayId,
          day: { ...plannedDayWrite, venueId },
        });
        assert.match(editor().textContent, /Lakeside Hall/);

        await click("Edit services", editor());
        const picker = dialog("Choose services");
        await click("Event lighting", picker);
        assert.equal(
          button("Event lighting", picker).getAttribute("aria-pressed"),
          "true",
        );
        assert.equal(requests.length, 1);
        await click("Apply services", picker);
        await waitForAutoSave();
        assert.deepEqual(requests.at(-1).action, {
          kind: "save_day",
          eventDayId: dayId,
          day: {
            ...plannedDayWrite,
            venueId,
            services: [...plannedDayWrite.services, { serviceId }],
          },
        });
        assert.match(
          find('[aria-label="Selected services"]', editor()).textContent,
          /On-site coordinator.*Event lighting/,
        );
        assert.equal(state.days[1].venueId, plannedDay.venueId);
        assert.equal(state.days[1].services.length, 1);
      },
    );

    await t.test(
      "the package and service rows follow the selected day",
      async () => {
        const packageDay = {
          ...plannedDay,
          packageId: "a4a9302f-405c-4f05-b1c5-b8d14c716d19",
          packageName: "Garden Wedding Reception",
        };
        const plainDay = {
          ...plannedDay,
          id: secondDayId,
          date: "2099-03-07",
          startsAt: "2099-03-07T01:00:00Z",
          endsAt: "2099-03-07T10:30:00Z",
          endDate: "2099-03-07",
          venueName: "Garden Hall Annex",
        };

        const field = (label) => {
          const item = [...editor().querySelectorAll("label")].find((node) =>
            node.textContent.startsWith(`${label} for On-site coordinator`),
          );

          assert.ok(item, `Missing ${label} field`);

          return find("input", item);
        };

        const blur = (input) =>
          act(async () =>
            input.dispatchEvent(new Event("focusout", { bubbles: true })),
          );

        await reset({ days: [packageDay, plainDay] });
        assert.match(editor().textContent, /Garden Wedding Reception/);
        assert.equal(field("Hours").value, "4");

        // An invalid entry stays with the day it was typed on.
        await changeClock(field("Hours"), "-1");
        await blur(field("Hours"));
        assert.match(editor().textContent, /Enter hours above 0/);
        await selectDay(plainDay.date);
        assert.ok(button("Add package", editor()));
        assert.match(editor().textContent, /Garden Hall Annex/);
        assert.doesNotMatch(
          editor().textContent,
          /Garden Wedding Reception|Enter hours above 0/,
        );
        assert.equal(field("Hours").value, "4");

        await changeClock(field("Hours"), "6");
        await blur(field("Hours"));
        await waitForAutoSave();
        await changeClock(field("Guests"), "18");
        await blur(field("Guests"));
        await waitForAutoSave();
        assert.equal(requests.length, 2);
        assert.equal(requests.at(-1).action.eventDayId, secondDayId);
        assert.deepEqual(requests.at(-1).action.day.services, [
          {
            serviceId: existingService.serviceId,
            requestedHours: 6,
            requestedPax: 18,
          },
        ]);

        key++;
        await render();
        assert.equal(field("Hours").value, "4");
        await selectDay(plainDay.date);
        assert.equal(field("Hours").value, "6");
        assert.equal(field("Guests").value, "18");

        await reset({
          terminalState: "closed",
          closedAt: bookingRevision,
          days: [packageDay, { ...plainDay, services: [] }],
        });
        assert.match(
          editor().textContent,
          /Garden Wedding Reception.*Garden Hall.*On-site coordinator4 hours/,
        );
        assert.ok(!editor().querySelector('input[type="number"]'));
        await selectDay(plainDay.date);
        assert.match(
          editor().textContent,
          /No package selected.*Services.*Not requested/,
        );
      },
    );

    await t.test(
      "one tap adds or changes the package on the selected day and a failed save retries",
      async () => {
        const savedPackageId = "a4a9302f-405c-4f05-b1c5-b8d14c716d19";
        await reset({
          days: [
            plannedDay,
            {
              ...plannedDay,
              id: secondDayId,
              date: "2099-03-07",
              startsAt: "2099-03-07T01:00:00Z",
              endsAt: "2099-03-07T10:30:00Z",
              endDate: "2099-03-07",
              packageId: savedPackageId,
              packageName: "Garden Wedding Reception",
            },
          ],
        });
        await click("Add package", editor());
        failNextWrite = true;
        await click("Lakeside Celebration", dialog("Choose a package"));
        assert.ok(!container.querySelector("dialog"));
        await waitForAutoSave();
        assert.match(editor().textContent, /Day changes are still unsaved/);
        assert.match(editor().textContent, /Lakeside Celebration/);
        assert.ok(document.activeElement === button("Change package"));
        await click("Retry save", editor());
        await waitForAutoSave();
        assert.deepEqual(requests[0], requests[1]);
        assert.deepEqual(requests[1].action, {
          kind: "save_day",
          eventDayId: dayId,
          day: { ...plannedDayWrite, packageId },
        });
        assert.equal(state.days[1].packageId, savedPackageId);

        await selectDay("2099-03-07");
        assert.match(editor().textContent, /Garden Wedding Reception/);
        await click("Change package", editor());
        await click("Lakeside Celebration", dialog("Choose a package"));
        await waitForAutoSave();
        assert.equal(requests.length, 3);
        assert.equal(requests[2].action.eventDayId, secondDayId);
        assert.equal(requests[2].action.day.packageId, packageId);

        await click("Change package", editor());
        await click("Lakeside Celebration", dialog("Choose a package"));
        await waitForAutoSave();
        assert.equal(requests.length, 3);
      },
    );

    await t.test(
      "editing the start preserves an existing next-morning end",
      async () => {
        const overnight = {
          ...plannedDay,
          startsAt: "2099-03-01T12:00:00.000Z",
          endsAt: "2099-03-02T00:00:00.000Z",
          endDate: "2099-03-02",
        };
        await reset({ days: [overnight] });
        await changeClock(clock("start"), "07:00");
        await waitForAutoSave();
        assert.equal(
          requests.at(-1).action.day.startsAt,
          "2099-02-28T23:00:00.000Z",
        );
        assert.equal(requests.at(-1).action.day.endsAt, overnight.endsAt);
        assert.match(editor().textContent, /Ends the next day/);
      },
    );

    await t.test(
      "retrying a service change retains assignments added by another organizer",
      async () => {
        await reset();
        await click("Edit services", editor());
        const picker = dialog("Choose services");
        await click("Event lighting", picker);
        failNextWrite = true;
        await click("Apply services", picker);
        await waitForAutoSave();

        state.revision++;
        const concurrentService = {
          ...existingService,
          serviceId: "843eca12-23a4-48de-b293-ba4ceaaccf09",
          name: "Additional staff",
        };
        state.days[0].services.push(concurrentService);
        await click("Reload workflow", planning());
        await click("Retry save", editor());
        await waitForAutoSave();
        assert.equal(requests.at(-1).expectedRevision, 4);
        assert.deepEqual(
          requests.at(-1).action.day.services.map(({ serviceId }) => serviceId),
          [existingService.serviceId, concurrentService.serviceId, serviceId],
        );
      },
    );

    await t.test(
      "refresh returns to the rail when another organizer removes the command target",
      async () => {
        await reset();
        await click("Remove day", editor());
        assert.match(command().textContent, /Remove day/);
        state.revision++;
        state.days = state.days.filter(({ id }) => id !== dayId);
        await render({ refreshVersion: 1 });
        assert.ok(!planning().querySelector(".planning-day-action"));
        assert.ok(!editor().closest("[hidden]"));
        assert.equal(find("h2 time", editor()).dateTime, "2099-03-07");
      },
    );

    await t.test(
      "opening Planning for a specific day selects it without writing",
      async () => {
        await reset();
        assert.equal(find("h2 time", editor()).dateTime, plannedDay.date);

        await render({ selectedDayId: secondDayId, planningRequest: 1 });

        const date = "2099-03-07";
        const rail = find('[aria-label="Event days"]');
        assert.equal(find("h2 time", editor()).dateTime, date);
        assert.equal(
          find(`button:has(time[datetime="${date}"])`, rail).getAttribute(
            "aria-pressed",
          ),
          "true",
        );
        assert.equal(requests.length, 0);
      },
    );

    await t.test(
      "inquiry-only access can read planning without changing a day",
      async () => {
        await reset({ canManageDays: false, checks: [] });
        assert.match(
          planning().textContent,
          /Only organizer managers can edit event days/,
        );
        assert.doesNotMatch(planning().textContent, /\d+ of \d+ days ready/);
        assert.doesNotMatch(planning().textContent, /\d+ \/ \d+ checks/);
        assert.ok(!planning().querySelector(".inquiry-inline-checklist"));
        assert.match(
          find('[aria-label="Event days"]', planning()).textContent,
          /Planned/,
        );
        assert.match(editor().textContent, /Garden Hall/);
        assert.match(editor().textContent, /On-site coordinator/);
        assert.equal(clock("start").readOnly, true);
        assert.equal(clock("end").readOnly, true);
        assert.doesNotMatch(
          planning().textContent,
          /Add day|Remove day|Edit services/,
        );
        await selectDay("2099-03-07");
        assert.equal(find("h2 time", editor()).dateTime, "2099-03-07");
        assert.equal(requests.length, 0);
        assert.doesNotMatch(overview().textContent, /Edit agreed details/);
      },
    );

    await t.test(
      "manage a confirmed day independently and record whole-booking cancellation separately",
      async () => {
        await reset({
          terminalState: "confirmed",
          confirmedAt: bookingRevision,
          days: [
            { ...plannedDay, status: "scheduled" },
            {
              ...initialState.days[1],
              status: "scheduled",
              startsAt: "2099-03-07T01:00:00Z",
              endsAt: "2099-03-07T10:30:00Z",
              endDate: "2099-03-07",
            },
          ],
        });
        assert.doesNotMatch(
          container.textContent,
          /Add day|Edit day|Remove day|Close inquiry/,
        );
        await click("Postpone day", planning());
        await click("Postpone day", command());
        assert.deepEqual(requests.at(-1).action, {
          kind: "postpone_day",
          eventDayId: dayId,
        });
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["postponed", "scheduled"],
        );

        await click("Move day", planning());
        const form = container.querySelector(".planning-day-editor");
        assert.equal(form.elements.date_and_crew.disabled, true);

        const pickDate = async (number) =>
          act(async () =>
            [...form.querySelectorAll('[role="grid"] button')]
              .find((item) => item.textContent === String(number))
              .click(),
          );

        await pickDate(9);
        const count = requests.length;
        await submit(form);
        assert.equal(requests.length, count);

        const groups = ["date_and_crew", "venue_and_setup", "services"];

        for (const group of groups)
          await act(async () => form.elements[group].click());

        await pickDate(10);
        await pickDate(10);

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
        assert.equal(requests.at(-1).action.eventDayId, dayId);
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["moved", "scheduled", "scheduled"],
        );
        await selectDay("2099-03-01");
        assert.match(editor().textContent, /Moved to\s*March 10, 2099/);
        await selectDay("2099-03-07");

        await click("Cancel day", planning());
        await click("Cancel day", command());
        assert.deepEqual(requests.at(-1).action, {
          kind: "cancel_day",
          eventDayId: secondDayId,
        });
        assert.deepEqual(
          state.days.map(({ status }) => status),
          ["moved", "cancelled", "scheduled"],
        );

        await click("Cancel booking", planning());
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

    await t.test(
      "scheduled and requested days remain independently manageable",
      async () => {
        await reset({
          terminalState: null,
          days: [{ ...plannedDay, status: "scheduled" }, initialState.days[1]],
        });
        await click("Postpone day", planning());
        await click("Postpone day", command());
        assert.equal(state.days[0].status, "postponed");
        await selectDay("2099-03-07");
        assert.ok(button("Edit day details", editor()));
        assert.equal(state.days[1].status, "requested");
      },
    );

    await t.test(
      "cancelled, declined and closed inquiries retain read-only details",
      async () => {
        for (const terminalState of ["cancelled", "declined", "closed"]) {
          await reset({
            terminalState,
            closedAt: bookingRevision,
            consultations: [
              {
                id: "9b2f4a52-6f0e-4c55-9f0a-2f6f7b1f2a10",
                kind: "call",
                date: "2099-02-02",
                time: "10:00",
                timeZone: "Asia/Manila",
                location: "Phone",
                status: "scheduled",
                decisions: null,
              },
            ],
          });
          assert.match(planning().textContent, /Planning is read-only/);
          assert.match(overview().textContent, /Call venue/);
          assert.ok(
            !overview().querySelector(
              '[aria-label^="Edit "], [aria-label="Set follow-up"]',
            ),
          );
          assert.match(overview().textContent, /Follow-up/);
          assert.match(
            overview().textContent,
            /Private history.*Inquiry reviewed/,
          );
          assert.doesNotMatch(
            overview().textContent,
            /Edit agreed details|Set follow-up|Edit follow-up|Close inquiry|Add consultation/,
          );
          assert.equal(clock("start").readOnly, true);
          assert.equal(checkbox("services").closest("fieldset").disabled, true);
          assert.equal(container.querySelectorAll("form").length, 0);
          assert.equal(requests.length, 0);
        }
      },
    );
  } finally {
    await unmount?.();
    globalThis.fetch = originalFetch;
    globalThis.requestAnimationFrame = originalAnimationFrame;
    await server.close();
    browser.close();
    await rm(cache, { recursive: true, force: true });
  }
});
