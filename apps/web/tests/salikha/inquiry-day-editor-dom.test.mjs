import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("day editor preserves that day's selections when changing its date", async () => {
  const browser = new Window({ url: "http://localhost/app" });
  const cache = await mkdtemp(join(tmpdir(), "day-editor-"));
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir: cache,
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  let root;
  let act;
  const originalFetch = globalThis.fetch;

  try {
    for (const name of [
      "window",
      "document",
      "navigator",
      "HTMLElement",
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
    const react = await import("react");
    act = react.act;
    const { createElement } = react;
    const { createRoot } = await import("react-dom/client");
    const { InquiryDayEditor } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/operations/InquiryDayEditor.tsx",
    );
    const { inquiryWorkflowActionSchema } = await server.ssrLoadModule(
      "@event-management/contracts/inquiry-workflow",
    );
    const day = {
      id: "c3fa0d6a-3d28-453d-adcc-c9863b225489",
      date: "2099-03-01",
      startsAt: null,
      endsAt: null,
      endDate: null,
      guestCount: 45,
      venueId: "402e6d55-9d7e-41c5-adb2-c40783b92839",
      venueName: "Garden",
      packageId: "323e6d55-9d7e-41c5-adb2-c40783b92839",
      packageName: "Private package",
      packageMaxGuests: null,
      setup: "Indoor",
      notes: "Keep",
      services: [
        {
          serviceId: "743eca12-23a4-48de-b293-ba4ceaaccf09",
          name: "DJ",
          requestedHours: 6,
          notes: "Bring a second speaker",
          included: false,
        },
      ],
      status: "requested",
      replacementEventDayId: null,
      updatedAt: "2026-12-06T02:00:00Z",
    };
    const secondId = "71f54b82-038a-4377-a749-c5fae45cb8cd";
    globalThis.fetch = async (url) => {
      if (new URL(url).pathname.endsWith("/catalog"))
        return Response.json({ items: [], nextCursor: null });

      assert.ok(
        [day.id, secondId].includes(
          new URL(url).searchParams.get("eventDayId"),
        ),
      );

      return new Response(
        JSON.stringify({
          package: null,
          bookingUpdatedAt: day.updatedAt,
          customPackage: { id: day.packageId, name: day.packageName },
        }),
        { status: 200 },
      );
    };
    let saved;
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root.render(
        createElement(InquiryDayEditor, {
          organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          day,
          move: false,
          state: { bookingTimeZone: "Asia/Manila" },
          pending: false,
          feedback: null,
          onSave: (action) => {
            saved = action;
          },
          onCancel() {},
        }),
      ),
    );

    const choose = async (number) =>
      act(async () =>
        [...host.querySelectorAll('[role="grid"] button')]
          .find((item) => item.textContent === String(number))
          .click(),
      );

    assert.equal(host.querySelector('[name="setup"]'), null);
    assert.equal(host.querySelector("textarea[placeholder]"), null);
    await act(async () =>
      host.querySelector('[aria-label="Edit note"]').click(),
    );
    assert.equal(host.querySelector("textarea[placeholder]").value, "Keep");
    await act(async () =>
      host.querySelector('[aria-label="Edit note"]').click(),
    );
    const serviceNote = host.querySelector(".day-service-fields textarea");
    const serviceButton = host.querySelector('[aria-label="Edit note for DJ"]');
    assert.ok(serviceNote.closest("[hidden]"));
    await act(async () => serviceButton.click());
    assert.equal(serviceNote.value, "Bring a second speaker");
    await act(async () => serviceButton.click());
    assert.ok(serviceNote.closest("[hidden]"));
    await choose(2);
    await choose(2);
    await act(async () =>
      host
        .querySelector("form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.deepEqual(inquiryWorkflowActionSchema.parse(saved), {
      kind: "save_day",
      eventDayId: day.id,
      day: {
        date: "2099-03-02",
        startsAt: null,
        endsAt: null,
        guestCount: 45,
        venueId: day.venueId,
        packageId: day.packageId,
        setup: "Indoor",
        notes: "Keep",
        services: [
          {
            serviceId: day.services[0].serviceId,
            requestedHours: 6,
            notes: "Bring a second speaker",
          },
        ],
      },
    });
    await choose(3);
    await act(async () =>
      host
        .querySelector('[aria-label="Quick start time"] button:last-child')
        .click(),
    );
    await act(async () =>
      host
        .querySelector('[aria-label="Quick end time"] button:first-child')
        .click(),
    );
    await act(async () =>
      host
        .querySelector("form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(saved.day.startsAt, "2099-03-02T10:00:00.000Z");
    assert.equal(saved.day.endsAt, "2099-03-03T04:00:00.000Z");
    assert.equal(host.textContent.includes("Add custom service"), false);
    assert.equal(host.textContent.includes("Use a custom venue"), false);

    const button = (label) =>
      [...host.querySelectorAll("button")].find((item) =>
        item.textContent.includes(label),
      );

    await choose(4);
    await act(async () => button("6 hr").click());
    assert.equal(host.querySelector('[name="end"]').value, "00:00");
    assert.equal(host.querySelector('[data-range="first"]').textContent, "4");
    assert.equal(host.querySelector('[data-range="last"]').textContent, "5");

    await act(async () =>
      host.querySelector('[aria-label="Remove package"]').click(),
    );
    await act(async () => button("Use private package").click());
    await act(async () =>
      host
        .querySelector("form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(saved.day.packageId, day.packageId);
    await act(async () =>
      root.render(
        createElement(InquiryDayEditor, {
          key: secondId,
          organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          day: { ...day, id: secondId, packageId: null, packageName: null },
          move: false,
          state: { bookingTimeZone: "Asia/Manila" },
          pending: false,
          feedback: null,
          onSave: (action) => {
            saved = action;
          },
          onCancel() {},
        }),
      ),
    );
    await act(async () => button("Use private package").click());
    await act(async () =>
      host
        .querySelector("form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(saved.eventDayId, secondId);
    assert.equal(saved.day.packageId, day.packageId);
    await act(async () =>
      root.render(
        createElement(InquiryDayEditor, {
          key: "move",
          organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          day: {
            ...day,
            status: "scheduled",
            startsAt: "2099-03-01T10:00:00.000Z",
            endsAt: "2099-03-01T13:00:00.000Z",
          },
          move: true,
          state: { bookingTimeZone: "Asia/Manila" },
          pending: false,
          feedback: null,
          onSave: (action) => {
            saved = action;
          },
          onCancel() {},
        }),
      ),
    );
    await act(async () =>
      host.querySelector('[role="grid"] button:not([disabled])').click(),
    );

    for (const checkbox of host.querySelectorAll(".planning-move-check input"))
      await act(async () => checkbox.click());

    const moveNote = host.querySelector('[name="date_and_crew-note"]');
    const moveButton = host.querySelector(
      '[aria-label="Add note for the Date and crew check"]',
    );
    assert.ok(moveNote.closest("[hidden]"));
    await act(async () => moveButton.click());
    await act(async () => {
      moveNote.value = "Crew confirmed";
      moveNote.dispatchEvent(new browser.Event("input", { bubbles: true }));
    });
    await act(async () => moveButton.click());
    assert.ok(moveNote.closest("[hidden]"));
    await act(async () =>
      host
        .querySelector("form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    const move = inquiryWorkflowActionSchema.parse(saved);
    assert.equal(move.kind, "move_day");
    assert.equal(move.checks.date_and_crew.note, "Crew confirmed");
    assert.equal(move.checks.services.note, null);
  } finally {
    if (root) await act(async () => root.unmount());

    globalThis.fetch = originalFetch;

    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
