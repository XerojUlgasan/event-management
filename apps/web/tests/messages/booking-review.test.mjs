import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let server, cacheDir, BookingOverview;

before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "clemora-booking-review-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    BookingOverview,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
    logLevel: "silent",
  });
  ({ BookingOverview } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingOverview.tsx",
  ));
});

after(async () => {
  await server?.close();

  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

test("booking details show daily requested services and budget", () => {
  const item = {
    eventDays: [
      {
        id: "day-1",
        date: "2027-06-12",
        venueName: null,
        guestCount: null,
        packageName: null,
        services: [
          {
            serviceId: null,
            name: "Bilingual host",
            requestedHours: 3,
            notes: "If possible",
            included: false,
          },
        ],
      },
    ],
    inquiryDetails: { budget: "PHP 50,000", notes: null },
  };
  const html = renderToStaticMarkup(createElement(BookingOverview, { item }));

  for (const value of ["Bilingual host", "3 h", "50,000"])
    assert.ok(html.includes(value));

  assert.doesNotMatch(html, /If possible/);
  const empty = renderToStaticMarkup(
    createElement(BookingOverview, {
      item: { eventDays: [], inquiryDetails: { budget: null, notes: null } },
    }),
  );
  assert.equal(empty, "");
});

test("organizer details preserve requested hours and planning notes without offer pricing", () => {
  const item = {
    eventDays: [
      {
        id: "day-1",
        date: "2027-06-12",
        venueName: null,
        guestCount: null,
        packageName: null,
        services: [
          {
            serviceId: null,
            name: "Photography",
            requestedHours: 3,
            notes: "Include rehearsal",
            included: false,
          },
        ],
      },
    ],
    inquiryDetails: { budget: null, notes: null },
  };
  const html = renderToStaticMarkup(
    createElement(BookingOverview, { item, showPlanningNotes: true }),
  );
  assert.match(html, /Requested services/);
  assert.match(html, /Photography · 3 h · Include rehearsal/);
  assert.doesNotMatch(html, /Offered|Original rate/);
});
