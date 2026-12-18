import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("admin event days use the booking read and link managed bookings to Planning", async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), "admin-event-days-"));
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, ws: false },
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
    logLevel: "silent",
  });

  try {
    const { AdminEventDays } = await server.ssrLoadModule(
      "/src/components/workspaces/admin/event-days/AdminEventDays.tsx",
    );
    const booking = {
      id: "managed booking",
      organizerId: "managed organizer",
      status: "accepted",
      salesMilestone: "booking_confirmed",
      timeZone: "Asia/Manila",
      eventDays: [
        {
          id: "day",
          date: "2026-12-20",
          startsAt: "2026-12-20T09:00:00Z",
          endsAt: "2026-12-20T11:00:00Z",
          endDate: "2026-12-20",
          status: "postponed",
          venueId: null,
          venueName: "Garden Hall",
          venueDetails: null,
          setup: null,
          services: [],
          replacementEventDayId: null,
        },
      ],
    };

    const render = (item) =>
      renderToStaticMarkup(createElement(AdminEventDays, { booking: item }));

    const managed = render(booking);
    assert.match(managed, /Postponed/);
    assert.match(managed, /Garden Hall/);
    assert.match(
      managed,
      /href="\/app\/organizers\/managed%20organizer\/messages\?inquiry=managed\+booking&amp;panel=planning&amp;eventDayId=day"/,
    );
    assert.doesNotMatch(
      managed,
      /Cancel day|Move day|Schedule ready|Create event day/,
    );

    const withoutWorkspace = render({ ...booking, organizerId: undefined });
    assert.match(withoutWorkspace, /Postponed/);
    assert.doesNotMatch(withoutWorkspace, /Manage days in Planning/);
  } finally {
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
