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
          notes: null,
          included: false,
        },
      ],
      status: "requested",
      replacementEventDayId: null,
      updatedAt: "2026-12-06T02:00:00Z",
    };
    const secondId = "71f54b82-038a-4377-a749-c5fae45cb8cd";
    globalThis.fetch = async (url) => {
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
    const date = host.querySelector('input[name="date"]');

    const next = Array.from(
      date.closest("fieldset").querySelectorAll("[role=grid] button"),
    ).find((item) =>
      item.getAttribute("aria-label")?.includes("March 2, 2099"),
    );

    assert.ok(next);
    await act(async () => next.click());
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
        services: [{ serviceId: day.services[0].serviceId, requestedHours: 6 }],
      },
    });
    assert.equal(host.textContent.includes("Add custom service"), false);
    assert.equal(host.textContent.includes("Use a custom venue"), false);

    const button = (label) =>
      [...host.querySelectorAll("button")].find((item) =>
        item.textContent.includes(label),
      );

    await act(async () => button("Remove package").click());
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
  } finally {
    if (root) await act(async () => root.unmount());

    globalThis.fetch = originalFetch;

    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
