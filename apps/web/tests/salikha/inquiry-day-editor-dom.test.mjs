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
      const request = new URL(url);

      if (request.pathname.endsWith("/catalog")) {
        const kind = request.searchParams.get("kind");
        const item = {
          kind,
          id: "a2cdd394-c206-447d-a49d-1ef340e906fc",
          name: kind === "service" ? "Lighting" : "Garden package",
          photoUrl: null,
          summary: "For outdoor receptions",
        };

        return Response.json({ items: [item], nextCursor: null });
      }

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
          state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
          pending: false,
          feedback: null,
          onSave: (action) => {
            saved = action;
          },
          onCancel() {},
        }),
      ),
    );

    const setTime = (name, value) =>
      act(async () => {
        const input = host.querySelector(`input[name="${name}"]`);
        Object.getOwnPropertyDescriptor(
          browser.HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new browser.Event("input", { bubbles: true }));
      });

    await setTime("start", "12:00");
    await setTime("end", "11:00");
    assert.match(
      host.querySelector('[role="alert"]').textContent,
      /End must follow start/,
    );
    assert.equal(
      host.querySelector('input[name="end"]').getAttribute("aria-invalid"),
      "true",
    );
    await setTime("start", "");
    await setTime("end", "");
    assert.ok(!host.querySelector('[role="alert"]'));

    const choose = async (number) =>
      act(async () =>
        [...host.querySelectorAll('[role="grid"] button')]
          .find((item) => item.textContent === String(number))
          .click(),
      );

    assert.ok(!host.querySelector('[name="setup"]'));
    assert.equal(host.querySelector("textarea").value, "Keep");
    assert.equal(
      host.querySelector(".planning-service-row textarea").value,
      "Bring a second speaker",
    );
    assert.deepEqual(
      [...host.querySelectorAll(".planning-service-quantity label")].map(
        (label) => label.textContent,
      ),
      ["Hours", "Guests"],
    );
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

    const button = (label) =>
      [...host.querySelectorAll("button")].find((item) =>
        item.textContent.includes(label),
      );

    await act(async () => button("Add services").click());
    assert.match(host.querySelector("dialog").textContent, /1 selected/);
    await act(async () => button("Lighting").click());
    await act(async () => button("Update services").click());
    assert.equal(host.querySelectorAll(".planning-service-row").length, 2);

    await act(async () =>
      host
        .querySelector('[aria-label="Replace package Private package"]')
        .click(),
    );
    assert.ok(host.querySelector('input[aria-label="Search packages"]'));
    assert.ok(
      host
        .querySelector(".inquiry-planning-picker-result")
        .textContent.includes("Garden package"),
    );
    assert.doesNotMatch(
      host.querySelector("dialog").textContent,
      /Preview Garden package/,
    );
    await act(async () =>
      host.querySelector('dialog button[aria-label="Close dialog"]').click(),
    );
    await act(async () =>
      host
        .querySelector('[aria-label="Remove package Private package"]')
        .click(),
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
          state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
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
          state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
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

    assert.ok(!host.querySelector('input[type="checkbox"]'));
    await act(async () =>
      host
        .querySelector("form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    const move = inquiryWorkflowActionSchema.parse(saved);
    assert.equal(move.kind, "move_day");
    assert.ok(!("checks" in move));
  } finally {
    if (root) await act(async () => root.unmount());

    globalThis.fetch = originalFetch;

    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
