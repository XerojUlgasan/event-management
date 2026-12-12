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

test("planning retries edits, shows prior checks and targets each consultation independently", async () => {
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

      state.revision++;

      return Response.json(state);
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

    const submit = (target = form) =>
      act(async () =>
        target.dispatchEvent(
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

    const agreement = container.querySelector(".inquiry-agreement-form");
    assert.match(agreement.textContent, /Original request · 22/);

    const input = (element, name) => element.querySelector(`[name="${name}"]`);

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
    assert.match(container.textContent, /Works · Review needed/);
    assert.match(container.textContent, /Previous check details/);
    assert.match(container.textContent, /2099-03-01 \(9:00 AM–6:30 PM\)/);
    assert.match(agreement.textContent, /Original request · 22/);

    const consultations = container.querySelector(".inquiry-consultations");

    const button = (element, label) =>
      Array.from(element.querySelectorAll("button")).find(
        (item) => item.textContent === label,
      );

    const click = (element, label) =>
      act(async () => button(element, label).click());

    const row = (type) =>
      Array.from(consultations.querySelectorAll("details")).find((element) =>
        element.getAttribute("aria-label")?.startsWith(type),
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
    assert.doesNotMatch(row("Video call").textContent, /Private access notes/);
    assert.equal(input(container, "action").value, "Send quote");
    assert.equal(input(container, "dueOn").value, "");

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
  } finally {
    await unmount?.();
    globalThis.fetch = originalFetch;
    await server.close();
    browser.close();
    await rm(cache, { recursive: true, force: true });
  }
});
