import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("Planning saves only the edited day and preserves its booking choices", async () => {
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
      "/src/components/booking-requests/InquiryDayEditor.tsx",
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
      packageVersionId: "85135fa7-4cfc-4307-94d3-32d3f106a871",
      latestPackageVersionId: "df832995-922d-445c-b3f1-fc18b3750a9f",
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
    let freshVenueCapacities = false;
    let venueResponseGate = null;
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

      if (request.pathname.includes("/organizer-catalog/packages/")) {
        return Response.json({
          id: request.pathname.split("/").at(-1),
          name: "Garden package",
          durationMinutes: 360,
          maxGuests: 80,
          addons: [],
          services: [],
          venueId: null,
          venueIds: ["small-hall", "large-hall"],
        });
      }

      if (request.pathname.includes("/admin/venues/")) {
        const id = request.pathname.split("/").at(-1);

        if (venueResponseGate) await venueResponseGate;

        return Response.json({
          id,
          name: id,
          maxGuests: freshVenueCapacities
            ? id === "small-hall"
              ? 100
              : 120
            : id === "small-hall" ||
                id === "a2cdd394-c206-447d-a49d-1ef340e906fc"
              ? 40
              : 100,
          includedMinutes: 120,
        });
      }

      if (request.pathname.includes("/organizer-catalog/services/")) {
        return Response.json({
          id: request.pathname.split("/").at(-1),
          name: "Lighting",
          addons: [
            { id: "lamp", label: "Lamp", unit: "item", priceMinor: 500 },
          ],
        });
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
          customPackage: {
            id: day.packageId,
            name: day.packageName,
            services: [],
          },
        }),
        { status: 200 },
      );
    };
    let saved;
    let versionUpdate;
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root.render(
        createElement(InquiryDayEditor, {
          organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
          organizerSlug: "test-organizer",
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          day,
          move: false,
          state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
          pending: false,
          feedback: null,
          onUseLatestVersion: (selection) => {
            versionUpdate = selection;
          },
          onSave: (action) => {
            saved = action;
          },
          onCancel() {},
        }),
      ),
    );

    const latest = host.querySelector(
      'button[aria-label="Use latest version of Private package"]',
    );
    assert.ok(latest);
    assert.equal(latest.disabled, false);
    await act(async () => latest.click());
    assert.deepEqual(versionUpdate, {
      kind: "package",
      itemId: day.packageId,
      eventDayId: day.id,
      expectedDayUpdatedAt: day.updatedAt,
    });
    assert.equal(saved, undefined);

    const setInput = (selector, value) =>
      act(async () => {
        const input = host.querySelector(selector);
        assert.ok(input, selector);
        Object.getOwnPropertyDescriptor(
          browser.HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new browser.Event("input", { bubbles: true }));
      });

    const setTime = (name, value) => setInput(`input[name="${name}"]`, value);

    const submit = () =>
      act(async () =>
        host
          .querySelector("form")
          .dispatchEvent(
            new browser.Event("submit", { bubbles: true, cancelable: true }),
          ),
      );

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
      ["Total hours", "Total guests"],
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

    const legacyAction = (action) => {
      const { venueKind, ...day } = action.day;

      return {
        ...action,
        day: {
          ...day,
          services: day.services.map(
            ({ addonQuantities, ...service }) => service,
          ),
        },
      };
    };

    assert.equal(saved.day.venueKind, "separate");
    assert.deepEqual(saved.day.services[0].addonQuantities, []);
    assert.deepEqual(inquiryWorkflowActionSchema.parse(legacyAction(saved)), {
      kind: "save_day",
      eventDayId: day.id,
      day: {
        date: "2099-03-02",
        startsAt: null,
        endsAt: null,
        guestCount: 45,
        venueId: day.venueId,
        packageId: day.packageId,
        packageAddons: [],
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

    const lamp = [...host.querySelectorAll("input")]
      .filter((input) => input.closest("label")?.textContent.includes("Lamp"))
      .at(-1);

    assert.ok(lamp);
    await setInput(`[id="${lamp.id}"]`, "2");
    await submit();
    assert.deepEqual(
      saved.day.services.find(
        (service) => service.serviceId !== day.services[0].serviceId,
      ).addonQuantities,
      [{ addonId: "lamp", quantity: 2 }],
    );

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
          organizerSlug: "test-organizer",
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
          organizerSlug: "test-organizer",
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          day: {
            ...day,
            status: "scheduled",
            packageIncludedMinutes: 180,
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
    const move = inquiryWorkflowActionSchema.parse(legacyAction(saved));
    assert.equal(move.kind, "move_day");
    assert.ok(!("checks" in move));

    const first = { ...day, guestCount: 65 };
    const second = {
      ...first,
      id: secondId,
      date: "2099-03-02",
      startsAt: "2099-03-02T04:00:00.000Z",
      endsAt: "2099-03-02T09:00:00.000Z",
      packageMaxGuests: 50,
      packageIncludedMinutes: 240,
      packageAddons: [
        {
          id: "hour",
          unit: "hour",
          label: "Overtime",
          priceMinor: 500,
          quantity: 1,
        },
        {
          id: "item",
          unit: "item",
          label: "Table",
          priceMinor: 100,
          quantity: 2,
        },
        {
          id: "guest",
          unit: "guest",
          label: "Extra guest",
          priceMinor: 50,
          quantity: 15,
        },
      ],
      venueMaxGuests: 66,
      venueIncludedMinutes: 120,
      venueExcessMinutes: 60,
      services: [
        {
          ...day.services[0],
          requestedPax: 45,
        },
      ],
    };

    const renderSecond = (key, record) =>
      act(async () =>
        root.render(
          createElement(InquiryDayEditor, {
            key,
            organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
            organizerSlug: "test-organizer",
            inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
            day: record,
            move: false,
            state: {
              bookingTimeZone: "Asia/Manila",
              dayDecisions: [],
              days: [first, record],
            },
            pending: false,
            feedback: null,
            onSave: (action) => {
              saved = action;
            },
            onCancel() {},
          }),
        ),
      );

    const openVenue = async () => {
      const trigger =
        host.querySelector('[aria-label="Change venue"]') ??
        host.querySelector('button[aria-label^="Replace venue "]');
      assert.ok(trigger);
      await act(async () => trigger.click());
    };

    const closeVenue = async () =>
      act(async () =>
        host.querySelector('dialog button[aria-label="Close dialog"]').click(),
      );

    const chooseVenue = async (name) => {
      await openVenue();
      await act(async () => button(name).click());
    };

    const enterVenue = async (name, address) => {
      await setInput(".choice-venue-details input:first-of-type", name);
      const input = host.querySelectorAll(".choice-venue-details input")[1];
      await setInput(`[id="${input.id}"]`, address);
    };

    freshVenueCapacities = true;
    await renderSecond("fresh-default", undefined);
    await setInput('input[name="guestCount"]', "120");
    await act(async () => button("Add package").click());
    await act(async () => button("Garden package").click());
    await openVenue();
    assert.ok(button("small-hall").disabled);
    assert.equal(button("large-hall").getAttribute("aria-pressed"), "true");
    await closeVenue();

    for (const choice of ["No venue", "Help requested", "External venue"]) {
      await renderSecond(`fresh-${choice}`, undefined);
      await chooseVenue(choice);

      if (choice === "External venue") {
        await enterVenue("Hotel", "Main Street");
        await act(async () => button("Save venue").click());
      }

      await setInput('input[name="guestCount"]', "120");
      await act(async () => button("Add package").click());
      await act(async () => button("Garden package").click());
      await openVenue();
      assert.equal(button(choice).getAttribute("aria-pressed"), "true");
      assert.equal(button("large-hall").getAttribute("aria-pressed"), "false");

      if (choice === "External venue") {
        await act(async () => button(choice).click());
        assert.equal(
          host.querySelector(".choice-venue-details input").value,
          "Hotel",
        );
        await act(async () => button("Cancel").click());
      } else await closeVenue();
    }

    await renderSecond("fresh-catalog-choice", undefined);
    await setInput('input[name="guestCount"]', "120");
    await openVenue();
    await act(async () => button("Garden package").click());
    await act(async () => button("Add package").click());
    await act(async () => button("Garden package").click());
    assert.ok(
      host.querySelector(
        '[aria-label="Replace venue a2cdd394-c206-447d-a49d-1ef340e906fc"]',
      ),
    );
    await openVenue();
    assert.equal(button("large-hall").getAttribute("aria-pressed"), "false");
    await closeVenue();

    await renderSecond("fresh-delayed-choice", undefined);
    await setInput('input[name="guestCount"]', "120");
    let releaseVenues;
    venueResponseGate = new Promise((resolve) => {
      releaseVenues = resolve;
    });
    await act(async () => button("Add package").click());
    await act(async () => button("Garden package").click());
    await chooseVenue("No venue");
    await act(async () => {
      releaseVenues();
      await venueResponseGate;
    });
    venueResponseGate = null;
    await openVenue();
    assert.equal(button("No venue").getAttribute("aria-pressed"), "true");
    assert.equal(button("large-hall").getAttribute("aria-pressed"), "false");
    await closeVenue();
    freshVenueCapacities = false;

    for (const [mode, guestRate, hourRate] of [
      ["checked", 10000, 1000000],
      ["own", 50000, 1000000],
    ]) {
      await renderSecond(`resolved-${mode}`, {
        ...second,
        services: [
          {
            ...day.services[0],
            included: true,
            includedPax: 50,
            includedMinutes: 300,
            requestedPax: 60,
            requestedHours: 7,
            allowExtraGuests: true,
            allowExtraHours: true,
            extraPaxRateMinor: guestRate,
            extraHourRateMinor: hourRate,
          },
        ],
      });
      const summary = host.querySelector(
        ".planning-service-name small",
      ).textContent;
      assert.match(summary, /50 included \+ 10 additional/);
      assert.match(summary, /5 included \+ 2 additional/);
      assert.match(
        summary,
        mode === "checked" ? /₱100 per guest/ : /₱500 per guest/,
      );
      assert.match(summary, /₱10,000 per hour/);
    }

    await renderSecond("day-two", second);
    assert.equal(host.querySelector('[name="guestCount"]').value, "65");
    assert.equal(host.querySelector('[name="additionalGuests"]').max, "16");
    assert.equal(host.querySelector('[name="venueHours"]').value, "3");
    await act(async () =>
      host.querySelector('[aria-label="Replace venue Garden"]').click(),
    );
    assert.match(
      host.querySelector("dialog").textContent,
      /Capacity 40; requires 65 guests/,
    );
    assert.ok(host.querySelector(".inquiry-planning-picker-result").disabled);
    await act(async () =>
      host.querySelector('dialog button[aria-label="Close dialog"]').click(),
    );
    await setTime("guestCount", "81");
    assert.equal(host.querySelector('[name="guestCount"]').value, "81");
    assert.equal(host.querySelector('[name="additionalGuests"]').value, "31");
    await setTime("guestCount", "70");
    assert.match(host.textContent, /previous venue does not fit/);
    assert.match(host.textContent, /No venue/);
    await setTime("start", "13:00");
    assert.equal(host.querySelector('[name="end"]').value, "18:00");
    await setTime("addon-hour", "2");
    assert.equal(host.querySelector('[name="end"]').value, "19:00");
    assert.equal(host.querySelector('[name="end"]').readOnly, true);
    assert.equal(host.querySelector('[name="addon-hour"]').value, "2");
    assert.ok(!host.querySelector('[name="venueHours"]'));

    const hours = ".planning-service-quantity input:first-of-type";
    const pax = ".planning-service-quantity label:nth-child(2) input";
    saved = undefined;
    await setInput(pax, "61");
    await setInput(hours, "7");
    assert.doesNotMatch(host.textContent, /Maximum \d/);
    await submit();
    assert.equal(saved.eventDayId, secondId);
    assert.equal(saved.day.guestCount, 70);
    assert.equal(first.guestCount, 65);
    assert.equal(saved.day.endsAt, "2099-03-02T11:00:00.000Z");
    assert.equal(saved.day.venueId, null);
    assert.deepEqual(saved.day.packageAddons, [
      { addonId: "hour", quantity: 2 },
      { addonId: "item", quantity: 2 },
    ]);

    await renderSecond("reopened", {
      ...second,
      startsAt: saved.day.startsAt,
      endsAt: saved.day.endsAt,
      guestCount: saved.day.guestCount,
      venueId: null,
      venueName: null,
      venueExcessMinutes: 0,
      packageAddons: second.packageAddons.map((addon) =>
        addon.id === "hour" ? { ...addon, quantity: 2 } : addon,
      ),
    });
    assert.equal(host.querySelector('[name="guestCount"]').value, "70");
    assert.equal(host.querySelector('[name="addon-hour"]').value, "2");
    assert.equal(host.querySelector('[name="end"]').value, "19:00");
    assert.ok(!host.querySelector('[name="venueHours"]'));

    await renderSecond("replace-package", second);
    await act(async () =>
      host
        .querySelector('[aria-label="Replace package Private package"]')
        .click(),
    );
    await act(async () => button("Garden package").click());
    assert.equal(host.querySelector('[name="end"]').value, "18:00");
    assert.match(host.textContent, /Garden/);
    await openVenue();
    assert.ok(button("small-hall").disabled);
    assert.equal(button("large-hall").getAttribute("aria-pressed"), "false");
    await act(async () => button("No venue").click());
    await submit();
    assert.equal(saved.day.venueKind, "none");
    assert.equal(saved.day.venueId, null);
    assert.equal(saved.day.packageId, "a2cdd394-c206-447d-a49d-1ef340e906fc");
    assert.equal(saved.day.endsAt, "2099-03-02T10:00:00.000Z");

    await renderSecond("help-arrangement", {
      ...second,
      venueId: null,
      venueName: null,
      venueKind: "help_requested",
    });
    await submit();
    assert.equal(saved.day.venueKind, "help_requested");
    assert.equal(saved.day.venueId, null);
    await chooseVenue("External venue");
    await act(async () => button("Save venue").click());
    const firstVenueInput = host.querySelector(".choice-venue-details input");
    assert.ok(document.activeElement === firstVenueInput);
    await setInput(".choice-venue-details input:first-of-type", "  Hotel  ");
    await act(async () => button("Save venue").click());
    assert.ok(
      document.activeElement ===
        host.querySelectorAll(".choice-venue-details input")[1],
    );
    const venueInputs = host.querySelectorAll(".choice-venue-details input");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set.call(venueInputs[1], "  Main Street  ");
      venueInputs[1].dispatchEvent(
        new browser.Event("input", { bubbles: true }),
      );
    });
    await act(async () => button("Save venue").click());
    await submit();
    assert.deepEqual(saved.day.customerVenue, {
      name: "Hotel",
      address: "Main Street",
      instructions: null,
    });
    assert.equal(saved.day.venueKind, "customer_provided");

    await chooseVenue("External venue");
    await setInput(".choice-venue-details input:first-of-type", "Changed");
    await act(async () => button("Cancel").click());
    assert.match(host.textContent, /Hotel/);
    await chooseVenue("Help requested");
    await chooseVenue("External venue");
    assert.equal(
      host.querySelectorAll(".choice-venue-details input")[0].value,
      "",
    );
    assert.equal(
      host.querySelectorAll(".choice-venue-details input")[1].value,
      "",
    );
    await act(async () => button("Cancel").click());
    await chooseVenue("No venue");
    await submit();
    assert.equal(saved.day.venueKind, "none");
    assert.equal(saved.day.customerVenue, undefined);

    await renderSecond("venue-only", {
      ...second,
      packageId: null,
      packageName: null,
      packageMaxGuests: null,
      packageIncludedMinutes: null,
      packageAddons: [],
    });
    await setTime("start", "13:00");
    assert.equal(host.querySelector('[name="end"]').value, "16:00");
    await setTime("venueHours", "7.5");
    assert.equal(host.querySelector('[name="end"]').value, "20:30");
    await setTime("end", "21:00");
    await submit();
    assert.equal(saved.day.endsAt, "2099-03-02T13:00:00.000Z");
    assert.equal(saved.day.venueMinutes, 450);

    await renderSecond("guest-count-unset", { ...second, guestCount: null });
    assert.equal(host.querySelector('[name="guestCount"]').value, "");
    await setTime("end", "18:00");
    await submit();
    assert.equal(saved.day.guestCount, null);
    await setTime("guestCount", "50");
    await submit();
    assert.equal(saved.day.guestCount, 50);

    {
      const sharedId = day.services[0].serviceId;
      const original = {
        ...second,
        services: [
          {
            ...second.services[0],
            included: true,
            includedPax: 10,
            includedMinutes: 120,
            allowExtraGuests: false,
            allowExtraHours: false,
          },
        ],
      };
      const packageB = {
        id: "package-b",
        name: "Package B",
        collection: "packages",
        maxGuests: 50,
        durationMinutes: 360,
        packageVenueIds: [],
        packageAddons: [],
        packageServices: [
          {
            serviceId: sharedId,
            name: "DJ",
            useStandaloneConfig: false,
            pricingMode: "base_excess",
            rateUnit: null,
            basePriceMinor: 0,
            includedPax: 20,
            includedMinutes: 180,
            allowExtraGuests: true,
            allowExtraHours: true,
            extraPaxRateMinor: 100,
            extraHourRateMinor: 200,
            standalone: {},
          },
        ],
      };
      const plan = {
        date: second.date,
        startsAt: second.startsAt,
        endsAt: second.endsAt,
        guestCount: 45,
        packageId: packageB.id,
        venueId: null,
        venueKind: "none",
        packageAddons: [],
        services: [
          {
            serviceId: sharedId,
            requestedPax: 25,
            requestedHours: 4,
            notes: null,
            addonQuantities: [],
          },
        ],
      };

      const renderDraft = async (key, draft) =>
        act(async () =>
          root.render(
            createElement(InquiryDayEditor, {
              key,
              organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
              organizerSlug: "test-organizer",
              inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
              day: original,
              initialPlan: draft,
              customerCatalog: { items: [packageB] },
              move: false,
              state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
              pending: false,
              feedback: null,
              onSave() {},
              onReview() {},
              onCancel() {},
            }),
          ),
        );

      await renderDraft("changed-package-back-to-edit", plan);
      let row = host.querySelector(".planning-service-row");
      assert.match(row.textContent, /20 included \+ 5 additional/);
      assert.match(row.textContent, /3 included \+ 1 additional/);
      assert.equal(
        row.querySelectorAll(".planning-service-quantity input")[0].disabled,
        false,
      );
      assert.equal(
        row.querySelectorAll(".planning-service-quantity input")[1].disabled,
        false,
      );
      await renderDraft("unchanged-package-back-to-edit", {
        ...plan,
        packageId: original.packageId,
      });
      row = host.querySelector(".planning-service-row");
      assert.match(row.textContent, /10 included \+ 15 additional/);
      assert.equal(
        row.querySelectorAll(".planning-service-quantity input")[1].disabled,
        true,
      );
    }

    {
      const { PlanningPreviewContext } = await server.ssrLoadModule(
        "/src/components/booking-requests/planning-preview.ts",
      );
      const previews = [];
      await act(async () =>
        root.render(
          createElement(
            PlanningPreviewContext.Provider,
            { value: (item) => previews.push(item) },
            createElement(InquiryDayEditor, {
              key: "preview-editor",
              organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
              organizerSlug: "test-organizer",
              inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
              day,
              move: false,
              state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
              pending: false,
              feedback: null,
              onSave() {},
              onCancel() {},
            }),
          ),
        ),
      );
      await setInput('input[name="guestCount"]', "47");

      for (const [entity, id, name] of [
        ["package", day.packageId, day.packageName],
        ["venue", day.venueId, day.venueName],
        ["service", day.services[0].serviceId, day.services[0].name],
      ]) {
        const trigger = host.querySelector(
          `[aria-label="Preview ${entity} ${name}"]`,
        );
        assert.ok(trigger);
        assert.equal(trigger.type, "button");
        await act(async () => trigger.click());
        assert.deepEqual(previews.at(-1), { entity, id });
        assert.equal(
          host.querySelector('input[name="guestCount"]').value,
          "47",
        );
      }

      assert.ok(!host.querySelector("button button"));
    }

    {
      const access = await subscriptionHarness(server, { createElement, act });
      let saves = 0;
      let updates = 0;
      const host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () =>
        root.render(
          access.gate(({ manageBlocked }) =>
            createElement(InquiryDayEditor, {
              manageBlocked,
              organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
              organizerSlug: "test-organizer",
              inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
              day,
              move: false,
              state: { bookingTimeZone: "Asia/Manila", dayDecisions: [] },
              pending: false,
              feedback: null,
              onUseLatestVersion: () => {
                updates++;
              },
              onSave: () => {
                saves++;
              },
              onCancel() {},
            }),
          ),
        ),
      );

      const submit = () => host.querySelector('form button[type="submit"]');

      assert.equal(access.off(submit()), false);
      await access.set("expired");
      access.blocked(submit());
      await access.noWrite(submit());
      assert.equal(saves, 0);
      const latest = host.querySelector('[aria-label^="Use latest version"]');

      access.blocked(latest);
      await access.noWrite(latest);
      assert.equal(updates, 0);
    }
  } finally {
    if (root) await act(async () => root.unmount());

    globalThis.fetch = originalFetch;

    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
