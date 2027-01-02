import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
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
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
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
    globalThis.cancelAnimationFrame =
      browser.cancelAnimationFrame.bind(browser);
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
      serviceLineId: "b52b0e1a-62f8-4f43-b3f8-11e90fd7a111",
      serviceId: "643eca12-23a4-48de-b293-ba4ceaaccf09",
      serviceVersionId: "9f63fcab-86ad-4ac7-aa85-d13ed96d2cd7",
      latestServiceVersionId: "9f63fcab-86ad-4ac7-aa85-d13ed96d2cd7",
      name: "On-site coordinator",
      requestedHours: 4,
      notes: null,
      included: false,
      includedPax: null,
      includedMinutes: null,
      allowExtraGuests: false,
      allowExtraHours: false,
      extraPaxRateMinor: null,
      extraHourRateMinor: null,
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
      declineReason: null,
      venueId: "502e6d55-9d7e-41c5-adb2-c40783b92839",
      venueVersionId: "b930fbab-8522-48b7-80e6-e26821554ab8",
      latestVenueVersionId: "b930fbab-8522-48b7-80e6-e26821554ab8",
      venueName: "Garden Hall",
      venueIsSeparate: true,
      venueMaxGuests: null,
      venueIncludedMinutes: null,
      venueExcessMinutes: 0,
      venueOvertimeRateMinor: null,
      guestCount: 22,
      packageId: null,
      packageVersionId: null,
      latestPackageVersionId: null,
      packageName: null,
      packageMaxGuests: null,
      packageIncludedMinutes: null,
      packageAddons: [],
      packageVenueId: null,
      packageVenueName: null,
      packageVenueMaxGuests: null,
      notes: null,
      updatedAt: bookingRevision,
      setup: "Indoor",
      services: [existingService],
    };

    const decision = (eventDayId, blockedReason = null) => ({
      eventDayId,
      blockedReason,
      confirmedAt: null,
      confirmedBy: null,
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
      dayDecisions: [
        decision(dayId),
        decision(secondDayId, "Enter the start time."),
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
    };

    const requests = [];
    const reads = [];
    let state;
    let failNextWrite;
    let holdWrite;
    let nextWriteError;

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
        declineReason: null,
        venueVersionId: day.venueId ? plannedDay.venueVersionId : null,
        latestVenueVersionId: day.venueId
          ? plannedDay.latestVenueVersionId
          : null,
        venueName: day.venueId === venueId ? "Lakeside Hall" : null,
        venueIsSeparate: Boolean(day.venueId),
        packageName: null,
        packageMaxGuests: null,
        updatedAt: bookingRevision,
        services: (day.services ?? []).map((service, index) => ({
          ...service,
          serviceLineId: `b52b0e1a-62f8-4f43-b3f8-${String(index + 1).padStart(12, "0")}`,
          serviceVersionId: existingService.serviceVersionId,
          latestServiceVersionId: existingService.latestServiceVersionId,
          name:
            service.serviceId === serviceId
              ? "Event lighting"
              : "On-site coordinator",
          requestedHours: service.requestedHours ?? null,
          notes: service.notes ?? null,
          included: false,
          includedPax: null,
          includedMinutes: null,
          allowExtraGuests: false,
          allowExtraHours: false,
          extraPaxRateMinor: null,
          extraHourRateMinor: null,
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

      if (holdWrite) await holdWrite;

      if (nextWriteError) {
        const { status, body } = nextWriteError;

        nextWriteError = undefined;

        return Response.json(body, { status });
      }

      if (failNextWrite) {
        failNextWrite = false;

        return Response.json({ error: "Try again" }, { status: 503 });
      }

      const { action } = request;
      state.revision++;

      switch (action.kind) {
        case "confirm_day": {
          const existing = state.dayDecisions.find(
            ({ eventDayId }) => eventDayId === action.eventDayId,
          );

          existing.confirmedAt = "2026-12-06T02:00:00Z";
          break;
        }
        case "decline_day": {
          const day = state.days.find(({ id }) => id === action.eventDayId);

          Object.assign(day, {
            status: "declined",
            declineReason: action.reason,
          });
          state.dayDecisions = state.dayDecisions.filter(
            ({ eventDayId }) => eventDayId !== day.id,
          );

          if (state.days.every(({ status }) => status === "declined"))
            state.terminalState = "declined";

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
          state.dayDecisions = [
            ...state.dayDecisions.filter(
              ({ eventDayId }) => eventDayId !== updated.id,
            ),
            decision(updated.id, null),
          ];
          state.terminalState = null;
          break;
        }
        case "set_date_options":
          state.datesAreAlternatives = action.datesAreAlternatives;
          break;
        case "remove_day":
          state.days = state.days.filter(({ id }) => id !== action.eventDayId);
          state.dayDecisions = state.dayDecisions.filter(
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

    const access = await subscriptionHarness(server, { createElement, act });

    function ControlledPanel(props) {
      const [selectedDayId, onSelectDay] = useState(dayId);

      return access.wrap(
        createElement(Panel, {
          ...props,
          selectedDayId: props.selectedDayId ?? selectedDayId,
          onSelectDay,
        }),
      );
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
              onChange: () => {},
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
      failNextWrite = false;
      holdWrite = undefined;
      nextWriteError = undefined;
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

    const submit = (form) =>
      act(async () => {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });

    const changeReason = (field, value) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          browser.HTMLTextAreaElement.prototype,
          "value",
        ).set.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });

    const afterFocus = () =>
      act(async () => new Promise((resolve) => requestAnimationFrame(resolve)));

    const assertFollowUpFocus = async (label) => {
      await afterFocus();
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
        assert.ok(!planning().querySelector('[aria-label="Delete day"]'));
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
      "the plan is read only until Edit and can discard changes",
      async () => {
        await reset();
        assert.ok(!planning().querySelector("input, textarea, select"));
        assert.match(planning().textContent, /Garden Hall/);
        assert.match(planning().textContent, /On-site coordinator/);
        await click("Edit", planning());
        const form = find(".planning-day-editor");
        assert.equal(document.activeElement.tagName, "H2");
        assert.equal(find("input[name=start]", form).value, "09:00");
        assert.equal(find("input[name=end]", form).value, "18:30");
        await click("6 hr", form);
        await click("Cancel", form);
        await click("Discard changes", dialog("Discard changes?"));
        assert.ok(!planning().querySelector("input, textarea, select"));
        assert.equal(requests.length, 0);
      },
    );

    await t.test(
      "Planning shows and can clear an unavailable package add-on",
      async () => {
        await reset({
          days: [
            {
              ...plannedDay,
              packageId: "61b89bc0-5365-464c-96d0-42f731bd2afd",
              packageVersionId: "df8a3294-27e8-4152-8e38-2edfe96be98b",
              latestPackageVersionId: "df8a3294-27e8-4152-8e38-2edfe96be98b",
              packageName: "Celebration package",
              unavailablePackageAddonCount: 1,
            },
            ...initialState.days.slice(1),
          ],
        });
        assert.match(
          planning().textContent,
          /1 selected add-on is no longer available in this package/,
        );
        await click("Edit", planning());
        const editor = find(".planning-day-editor");
        assert.match(
          editor.textContent,
          /1 selected add-on is no longer available in this package/,
        );
        await click("Clear unavailable add-ons", editor);
        assert.equal(requests.length, 0);
        assert.doesNotMatch(
          editor.textContent,
          /1 selected add-on is no longer available in this package/,
        );
      },
    );

    await t.test(
      "confirmation keeps pending state and retries failed writes",
      async () => {
        await reset();
        let release;
        holdWrite = new Promise((resolve) => {
          release = resolve;
        });
        failNextWrite = true;
        await click("Confirm day", planning());
        assert.ok(button("Confirming…", planning()).disabled);
        assert.equal(requests.length, 1);
        await act(async () => release());
        assert.match(find(".planning-decision").textContent, /Try again/);
        await click("Confirm day", planning());
        assert.deepEqual(requests.at(-1).action, {
          kind: "confirm_day",
          eventDayId: dayId,
        });
        assert.equal(requests[0].requestId, requests[1].requestId);
        assert.match(planning().textContent, /You confirmed this day/);
        assert.match(planning().textContent, /1 of 2 days confirmed/);
      },
    );

    await t.test(
      "a venue conflict shows the shared alert in the editor and action dialog",
      async () => {
        const conflict = {
          error:
            "This venue is full at the requested time. Choose another time, date or venue.",
          venueConflict: {
            venueId,
            eventDayId: dayId,
            startsAt: "2099-03-01T01:00:00.000Z",
            endsAt: "2099-03-01T10:30:00.000Z",
            taken: 1,
            requested: 1,
            limit: 1,
          },
        };

        await reset();
        await click("Edit", planning());
        const editor = find(".planning-day-editor");
        const start = find('input[name="start"]', editor);

        await act(async () => {
          Object.getOwnPropertyDescriptor(
            browser.HTMLInputElement.prototype,
            "value",
          ).set.call(start, "10:00");
          start.dispatchEvent(new browser.Event("input", { bubbles: true }));
        });
        nextWriteError = { status: 409, body: conflict };
        await submit(editor);
        await act(
          async () => new Promise((resolve) => setTimeout(resolve, 20)),
        );
        const editorAlert = find(".venue-conflict-alert", editor);

        assert.match(
          editorAlert.textContent,
          /This venue is full at this time\./,
        );
        assert.match(
          editorAlert.textContent,
          /March 1, 9:00 AM – 6:30 PM · 1 of 1 taken/,
        );
        assert.match(
          editorAlert.textContent,
          /Includes setup and cleanup time\. Choose another time, date or venue\./,
        );
        assert.equal(find('input[name="start"]', editor).value, "10:00");
        assert.equal(editor.querySelector(".inquiry-workflow-error"), null);
        assert.ok(button("Save changes", editor));

        await reset();
        await click("Decline", planning());
        const modal = dialog("Decline March 1?");
        const reason = find("textarea", modal);

        await changeReason(reason, "Crew unavailable");
        nextWriteError = { status: 409, body: conflict };
        await submit(find("form", modal));
        await act(
          async () => new Promise((resolve) => setTimeout(resolve, 20)),
        );
        const dialogAlert = find(".venue-conflict-alert", modal);

        assert.match(
          dialogAlert.textContent,
          /March 1, 9:00 AM – 6:30 PM · 1 of 1 taken/,
        );
        assert.equal(find("textarea", modal).value, "Crew unavailable");
        assert.equal(modal.querySelector(".inquiry-workflow-error"), null);
        assert.ok(button("Keep day", modal));
      },
    );

    await t.test(
      "a missing end stays unset and the blocker opens the editor",
      async () => {
        await reset({
          days: [{ ...plannedDay, endsAt: null, endDate: null }],
          dayDecisions: [decision(dayId, "Enter the end time.")],
        });
        assert.match(
          find(".planning-day-choice").textContent,
          /9:00 AM – Not set/,
        );
        assert.match(
          find(".planning-schedule-summary").textContent,
          /EndsNot set/,
        );
        assert.ok(button("Confirm day", planning()).disabled);
        assert.ok(!button("Decline", planning()).disabled);
        await click("Edit day", planning());
        const form = find(".planning-day-editor");
        assert.equal(document.activeElement.tagName, "H2");
        assert.equal(find("input[name=end]", form).value, "");
        await click("Cancel", form);
        assert.equal(requests.length, 0);
      },
    );

    await t.test(
      "a blocked final day can be declined with a required reason",
      async () => {
        await reset({
          days: [initialState.days[1]],
          dayDecisions: [decision(secondDayId, "Enter the start time.")],
        });
        assert.match(
          planning().textContent,
          /Needs decision.*Finish this day first.*Enter the start time/,
        );
        assert.match(planning().textContent, /0 of 1 day confirmed/);
        assert.ok(button("Confirm day", planning()).disabled);
        await click("Decline", planning());
        const modal = dialog("Decline March 7?");
        assert.match(modal.textContent, /The customer will be notified/);
        assert.match(modal.textContent, /last open day/);
        assert.match(modal.textContent, /0\/500/);
        const reason = find("textarea", modal);
        assert.equal(reason.maxLength, 500);
        await submit(find("form", modal));
        assert.equal(reason.getAttribute("aria-invalid"), "true");
        assert.match(modal.textContent, /Enter a reason/);
        assert.ok(document.activeElement === reason);
        assert.equal(requests.length, 0);

        await changeReason(reason, "a".repeat(501));
        await submit(find("form", modal));
        assert.equal(reason.getAttribute("aria-invalid"), "true");
        assert.match(modal.textContent, /Use 500 characters or fewer/);
        assert.equal(requests.length, 0);
        await changeReason(reason, "Crew unavailable");
        await submit(find("form", modal));
        assert.deepEqual(requests.at(-1).action, {
          kind: "decline_day",
          eventDayId: secondDayId,
          reason: "Crew unavailable",
        });
        assert.match(
          planning().textContent,
          /You declined this dayCrew unavailable/,
        );
        await afterFocus();
        assert.ok(
          document.activeElement ===
            find(".planning-day-rail-header h2", planning()),
        );
      },
    );

    await t.test("deleting a day asks first", async () => {
      await reset();
      await click("Delete day", planning());
      const modal = dialog("Delete March 1?");
      assert.match(modal.textContent, /You can't undo this/);
      assert.equal(requests.length, 0);
      await click("Keep day", modal);
      await afterFocus();
      assert.ok(document.activeElement === button("Delete day", planning()));
      assert.equal(requests.length, 0);
      await click("Delete day", planning());
      await submit(find("form", dialog("Delete March 1?")));
      assert.deepEqual(requests.at(-1).action, {
        kind: "remove_day",
        eventDayId: dayId,
      });
      await afterFocus();
      assert.ok(
        document.activeElement ===
          find('.planning-day-choice[aria-pressed="true"]', planning()),
      );
    });

    await t.test(
      "a confirmed booking can add and act on a requested day",
      async () => {
        await reset({
          days: [{ ...plannedDay, status: "scheduled" }],
          dayDecisions: [],
          terminalState: "confirmed",
        });
        await click("Add day", planning());
        const form = find(".planning-day-editor");
        await click("In a week", form);
        await submit(form);
        assert.equal(requests.at(-1).action.kind, "save_day");
        assert.equal(requests.at(-1).action.eventDayId, null);

        await click("Edit", planning());
        const editor = find(".planning-day-editor");
        await act(async () => {
          for (const [name, value] of [
            ["start", "10:00"],
            ["end", "14:00"],
          ]) {
            const input = find(`input[name="${name}"]`, editor);
            Object.getOwnPropertyDescriptor(
              browser.HTMLInputElement.prototype,
              "value",
            ).set.call(input, value);
            input.dispatchEvent(new browser.Event("input", { bubbles: true }));
          }
        });
        await submit(editor);
        assert.equal(requests.at(-1).action.eventDayId, addedDayId);

        await click("Confirm day", planning());
        assert.deepEqual(requests.at(-1).action, {
          kind: "confirm_day",
          eventDayId: addedDayId,
        });

        await click("Decline", planning());
        await click("Keep day", find("dialog[open]"));
        assert.ok(button("Delete day", planning()));
        await click("Delete day", planning());
        await submit(find("form", find("dialog[open]")));
        assert.deepEqual(requests.at(-1).action, {
          kind: "remove_day",
          eventDayId: addedDayId,
        });

        await click("Add day", planning());
        await click("In a week", find(".planning-day-editor"));
        await submit(find(".planning-day-editor"));
        await click("Decline", planning());
        const decline = find("dialog[open]");
        await changeReason(find("textarea", decline), "Crew unavailable");
        await submit(find("form", decline));
        assert.deepEqual(requests.at(-1).action, {
          kind: "decline_day",
          eventDayId: addedDayId,
          reason: "Crew unavailable",
        });
      },
    );

    await t.test(
      "a day menu regains focus on Escape and after postponing",
      async () => {
        await reset({
          days: [{ ...plannedDay, status: "scheduled" }],
          dayDecisions: [],
          terminalState: "confirmed",
        });
        const more = find(".customer-day-menu summary", planning());
        const details = more.closest("details");
        details.open = true;
        await click("Postpone day", planning());
        await act(async () => {
          dialog("Postpone March 1?").dispatchEvent(
            new Event("cancel", { bubbles: true, cancelable: true }),
          );
        });
        await afterFocus();
        assert.ok(document.activeElement === more);
        assert.equal(requests.length, 0);
        assert.equal(details.open, false);

        details.open = true;
        await click("Postpone day", planning());
        await submit(find("form", dialog("Postpone March 1?")));
        await afterFocus();
        assert.ok(document.activeElement === more);
        assert.equal(details.open, false);
        assert.equal(requests.at(-1).action.kind, "postpone_day");
        assert.match(
          document.querySelector(".ui-notification-stack").textContent,
          /Day postponed\./,
        );
      },
    );

    await t.test(
      "inquiry-only access can read planning without changing a day",
      async () => {
        await reset({ canManageDays: false });
        assert.match(planning().textContent, /Garden Hall/);
        assert.ok(
          !planning().querySelector('[aria-label="Delete day"], input'),
        );
        await selectDay("2099-03-07");
        assert.match(
          find(".planning-detail-header").textContent,
          /March 7, 2099/,
        );
        assert.equal(requests.length, 0);
      },
    );

    await t.test(
      "subscription: an open day decision cannot be saved",
      async () => {
        await reset();
        await click("Decline", planning());
        const modal = find("dialog[open]");
        const reason = find("textarea", modal);

        const submitButton = () => find('button[type="submit"]', modal);

        const setter = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(reason),
          "value",
        ).set;

        await act(async () => {
          setter.call(reason, "Kept reason");
          reason.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await access.set("grace");
        access.blocked(submitButton());
        assert.ok(
          modal.contains(
            document.getElementById(
              submitButton().getAttribute("aria-describedby"),
            ),
          ),
        );
        await access.noWrite(submitButton());
        access.blocked(button("Decline", planning()));
        await access.set("active");
        assert.equal(access.off(submitButton()), false);
        assert.equal(reason.value, "Kept reason");
      },
    );
  } finally {
    await unmount?.();
    globalThis.fetch = originalFetch;
    globalThis.requestAnimationFrame = originalAnimationFrame;
    globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    await server.close();
    browser.close();
    await rm(cache, { recursive: true, force: true });
  }
});
