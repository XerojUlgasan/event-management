import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

test("postponed event days only offer move or cancel and outdated organizer quotes stay visible", async (t) => {
  const browser = new Window({ url: "http://localhost/app" });
  const cache = await mkdtemp(join(tmpdir(), "salikha-postponed-day-"));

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

  const originalAnimationFrame = globalThis.requestAnimationFrame;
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

    globalThis.requestAnimationFrame =
      browser.requestAnimationFrame.bind(browser);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { InquiryPlanning } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/operations/InquiryPlanning.tsx",
    );
    const { inquiryWorkflowSchema } = await server.ssrLoadModule(
      "@event-management/contracts/inquiry-workflow",
    );
    const state = inquiryWorkflowSchema.parse({
      revision: 1,
      bookingRevision: "2026-12-23T00:00:00Z",
      terminalState: "confirmed",
      closedAt: null,
      timeZone: "Asia/Manila",
      bookingTimeZone: "Asia/Manila",
      canManageDays: true,
      days: [
        {
          id: "c3fa0d6a-3d28-453d-adcc-c9863b225489",
          date: "2099-03-01",
          startsAt: "2099-03-01T01:00:00Z",
          endsAt: "2099-03-01T10:30:00Z",
          endDate: "2099-03-01",
          guestCount: 22,
          venueId: null,
          venueVersionId: null,
          latestVenueVersionId: null,
          venueName: null,
          venueIsSeparate: false,
          venueMaxGuests: null,
          venueIncludedMinutes: null,
          venueExcessMinutes: 0,
          venueOvertimeRateMinor: null,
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
          setup: null,
          notes: null,
          services: [],
          status: "postponed",
          replacementEventDayId: null,
          declineReason: null,
          updatedAt: "2026-12-23T00:00:00Z",
        },
      ],
      dayDecisions: [],
      followUp: null,
      consultations: [],
      history: [],
      historyNextCursor: null,
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());

    await act(async () =>
      root.render(
        createElement(InquiryPlanning, {
          state,
          organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          selectedDayId: state.days[0].id,
          onSelectDay: () => assert.fail("Postponed day selection changed"),
          pending: false,
          onDayCommand: () => {},
          onConfirm: async () => assert.fail("Postponed day exposed a save"),
        }),
      ),
    );

    assert.match(container.textContent, /Postponed/);
    assert.doesNotMatch(
      container.textContent,
      /\b(Edit day details|Remove day|Postpone day)\b/,
    );
    assert.match(container.textContent, /Move day/);
    assert.match(container.textContent, /Cancel day/);
    assert.ok(!container.querySelector("input, textarea, select"));

    await t.test(
      "organizer quote history shows outdated status and when the dates changed",
      async () => {
        const { OrganizerOperations } = await server.ssrLoadModule(
          "/src/components/workspaces/organizer/operations/OrganizerOperations.tsx",
        );
        const outdated = {
          id: "outdated-version",
          dayCount: 1,
          inquiryId: "ce6122b5-faa6-4dce-9c9a-0c0f0911199d",
          eventDayId: "c3fa0d6a-3d28-453d-adcc-c9863b225489",
          eventDate: "2099-03-01",
          eventType: "Wedding",
          contactName: "Customer Example",
          version: 4,
          status: "outdated",
          amountMinor: 150000,
          currency: "PHP",
          sentAt: "2026-12-04T04:00:00.000Z",
          expiredAt: "2026-12-23T05:00:00.000Z",
        };

        globalThis.fetch = async (url, options) => {
          assert.equal(options.credentials, "include");
          assert.equal(options.headers["X-Organizer-Slug"], "organizer-one");
          const { pathname } = new URL(url);

          if (pathname === "/v1/organizer-operations/quotations")
            return Response.json({
              quotations: [outdated],
              totalBookings: 1,
              nextCursor: null,
            });

          if (pathname === `/v1/organizer-operations/quotations/${outdated.id}`)
            return Response.json({
              ...outdated,
              days: [],
              downPaymentMinor: 50000,
              payment: {
                required: true,
                paidMinor: 0,
                appliedCreditMinor: 0,
                dueMinor: 50000,
                balanceMinor: 100000,
              },
            });

          assert.fail(`Unexpected request ${pathname}`);
        };

        await act(async () =>
          root.render(
            createElement(OrganizerOperations, {
              section: "quotations",
              organizerSlug: "organizer-one",
              organizerId: "3e7746a7-79bd-4475-a160-db1a002c088a",
              workspaceHref: "/app/organizers/organizer-one",
            }),
          ),
        );
        assert.match(container.textContent, /Version 4.*Outdated/);
        assert.match(container.textContent, /Event dates changed/);

        const receipt = container.querySelector(
          'aside[aria-label="Quotation details"]',
        );
        assert.ok(receipt);
        assert.ok(!container.querySelector("dialog"));
        assert.match(
          receipt.textContent,
          /Event dates changed on Dec 23, 2026/,
        );
        assert.match(
          receipt.textContent,
          /Quoted down payment.*After down payment/,
        );
        assert.doesNotMatch(receipt.textContent, /Down payment due/);
      },
    );
  } finally {
    await unmount?.();
    globalThis.requestAnimationFrame = originalAnimationFrame;
    globalThis.fetch = originalFetch;
    await server.close();
    browser.close();
    await rm(cache, { recursive: true, force: true });
  }
});
