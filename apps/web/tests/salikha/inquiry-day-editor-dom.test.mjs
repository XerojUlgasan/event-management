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
    const hall = "94d99ed1-4097-494b-adcb-e800866b75f4";
    let hallResponse;
    let booked = 2;

    const capacity = (venueId, date, count) => ({
      venueId,
      venueName: venueId === hall ? "Package hall" : day.venueName,
      date,
      count,
      limit: 3,
      projectedCount: count + 1,
      acknowledgement: venueId + ":" + count,
    });

    globalThis.fetch = async (url) => {
      const request = new URL(url);

      if (request.pathname.endsWith("/daily-capacity")) {
        const isHall = request.pathname.includes(hall);

        if (isHall && hallResponse)
          return hallResponse(request.searchParams.get("date"));

        return Response.json(
          capacity(
            isHall ? hall : day.venueId,
            request.searchParams.get("date"),
            booked,
          ),
        );
      }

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
          venueId: null,
        });
      }

      if (request.pathname.includes("/organizer-catalog/services/")) {
        return Response.json({
          id: request.pathname.split("/").at(-1),
          name: "Lighting",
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
          customPackage: { id: day.packageId, name: day.packageName },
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

    assert.match(
      host.querySelector(".badge-success").textContent,
      /2 of 3 booked/,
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

    const renderMove = (withHall = false, capacityAdvisories = []) =>
      act(async () =>
        root.render(
          createElement(InquiryDayEditor, {
            key: withHall ? "move-with-hall" : "move",
            capacityAdvisories,
            organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
            organizerSlug: "test-organizer",
            inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
            day: {
              ...day,
              ...(withHall && {
                packageVenueId: hall,
                packageVenueName: "Package hall",
              }),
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

    const pickDate = () =>
      act(async () =>
        host.querySelector('[role="grid"] button:not([disabled])').click(),
      );

    await renderMove();
    await pickDate();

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

    booked = 3;

    // Select March 2 for both ends of the range to move the start date.
    const selectSecond = () =>
      act(async () =>
        host.querySelector('button[aria-label*="March 2, 2099"]').click(),
      );

    await selectSecond();
    await selectSecond();
    const moveSubmit = host.querySelector('button[type="submit"]');
    assert.equal(moveSubmit.disabled, true);
    assert.equal(host.textContent.match(/3 of 3 booked/g)?.length, 1);
    assert.match(
      host.querySelector('[role="alert"]').textContent,
      /4 if moved/,
    );
    await act(async () => host.querySelector('input[name="capacity"]').click());
    assert.equal(moveSubmit.disabled, false);
    await act(async () => moveSubmit.click());
    assert.deepEqual(saved.acknowledgedDailyCapacity, [day.venueId + ":3"]);
    booked = 2;

    // One failed venue must not hide the other venue or look like an unset limit.
    hallResponse = () => new Response(null, { status: 503 });
    await renderMove(true);
    await pickDate();
    assert.match(host.textContent, /Garden .*2 of 3 booked/);
    assert.match(
      host.textContent,
      /Daily booking count unavailable for Package hall/,
    );
    hallResponse = undefined;
    await act(async () => button("Retry").click());
    assert.ok(!button("Retry"));
    assert.match(host.textContent, /Package hall .*2 of 3 booked/);

    // A move conflict replaces all counts, including any venue now below its limit.
    const full = capacity(day.venueId, day.date, 3);
    await renderMove(true, [full, capacity(hall, day.date, 1)]);
    assert.match(
      host.querySelector('[role="alert"]').textContent,
      /4 if moved/,
    );
    assert.match(host.textContent, /Package hall .*1 of 3 booked/);
    assert.doesNotMatch(host.textContent, /2 of 3 booked/);
    assert.ok(host.querySelector('button[type="submit"]').disabled);
    await act(async () => host.querySelector('input[name="capacity"]').click());
    await act(async () => host.querySelector('button[type="submit"]').click());
    assert.deepEqual(saved.acknowledgedDailyCapacity, [full.acknowledgement]);

    // If the hall no longer has a limit it is omitted from the next conflict.
    await renderMove(true, [capacity(day.venueId, day.date, 4)]);
    assert.ok(!host.querySelector(".daily-capacity-count"));
    assert.ok(!host.querySelector('input[name="capacity"]').checked);

    // A late failure for the old date must not replace a successful, unlimited lookup.
    const delayed = Promise.withResolvers();
    hallResponse = (date) =>
      date === day.date
        ? delayed.promise
        : Response.json({
            ...capacity(hall, date, 0),
            limit: null,
            acknowledgement: null,
          });
    await renderMove();
    await renderMove(true);
    await pickDate();
    await selectSecond();
    await selectSecond();
    await act(async () => delayed.resolve(new Response(null, { status: 503 })));
    assert.ok(!button("Retry"));
    assert.equal(host.querySelectorAll(".daily-capacity-count").length, 1);
    assert.match(
      host.querySelector(".daily-capacity-count").textContent,
      /Garden .*Mar 2.*2 of 3 booked/,
    );
    hallResponse = undefined;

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
    assert.equal(host.querySelector('[name="additionalGuests"]').value, "15");
    assert.equal(host.querySelector('[name="venueHours"]').value, "3");
    await setTime("additionalGuests", "20");
    assert.match(host.textContent, /70 guests.*Venue capacity is 66 guests/);
    assert.ok(host.querySelector('[role="status"].planning-decision-warning'));
    await setTime("start", "13:00");
    assert.equal(host.querySelector('[name="end"]').value, "18:00");
    await setTime("addon-hour", "2");
    assert.equal(host.querySelector('[name="end"]').value, "19:00");
    await setTime("end", "20:00");
    assert.equal(host.querySelector('[name="addon-hour"]').value, "2");
    assert.equal(host.querySelector('[name="venueHours"]').value, "3");
    await setTime("venueHours", "7.5");
    assert.match(host.textContent, /2 hr included \+ 5.5 hr overtime/);
    assert.equal(host.querySelector('[name="end"]').value, "20:00");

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
    assert.equal(saved.day.endsAt, "2099-03-02T12:00:00.000Z");
    assert.equal(saved.day.venueMinutes, 450);
    assert.deepEqual(saved.day.packageAddons, [
      { addonId: "hour", quantity: 2 },
      { addonId: "item", quantity: 2 },
    ]);

    await renderSecond("reopened", {
      ...second,
      endsAt: saved.day.endsAt,
      guestCount: saved.day.guestCount,
      venueExcessMinutes: 330,
      packageAddons: second.packageAddons.map((addon) =>
        addon.id === "hour" ? { ...addon, quantity: 2 } : addon,
      ),
    });
    assert.equal(host.querySelector('[name="additionalGuests"]').value, "20");
    assert.equal(host.querySelector('[name="addon-hour"]').value, "2");
    assert.equal(host.querySelector('[name="end"]').value, "20:00");
    assert.equal(host.querySelector('[name="venueHours"]').value, "7.5");

    await renderSecond("replace-package", second);
    await act(async () =>
      host
        .querySelector('[aria-label="Replace package Private package"]')
        .click(),
    );
    await act(async () => button("Garden package").click());
    assert.equal(host.querySelector('[name="end"]').value, "18:00");
    await submit();
    assert.equal(saved.day.packageId, "a2cdd394-c206-447d-a49d-1ef340e906fc");
    assert.equal(saved.day.endsAt, "2099-03-02T10:00:00.000Z");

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
    assert.match(host.textContent, /Not set · 50 included/);
    assert.equal(host.querySelector('[name="additionalGuests"]').value, "");
    await setTime("end", "18:00");
    await submit();
    assert.equal(saved.day.guestCount, null);
    await setTime("additionalGuests", "0");
    await submit();
    assert.equal(saved.day.guestCount, 50);

    {
      const access = await subscriptionHarness(server, { createElement, act });
      let saves = 0;
      let updates = 0;
      const host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () =>
        root.render(
          access.wrap(
            createElement(InquiryDayEditor, {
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
