import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("the booking overview keeps selections and attendance on their own days", async () => {
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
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

  try {
    const [
      { BookingOverview },
      { requestedSummary, CapacityNotice },
      React,
      { renderToStaticMarkup },
    ] = await Promise.all([
      server.ssrLoadModule(
        "/src/components/booking-requests/BookingOverview.tsx",
      ),
      server.ssrLoadModule(
        "/src/components/booking-requests/BookingRequestDisplay.tsx",
      ),
      import("react"),
      import("react-dom/server"),
    ]);

    const service = (name, requestedHours) => ({
      serviceId: name,
      name,
      requestedHours,
      notes: null,
      included: false,
    });

    const item = {
      inquiryDetails: { budget: "50000", notes: "Welcome guests" },
      eventDays: [
        {
          id: "second",
          date: "2027-02-02",
          guestCount: 80,
          venueName: "Hall B",
          venueLocation: { address: "Old street", pin: null },
          packageName: null,
          packageId: null,
          services: [service("Music", 3)],
        },
        {
          id: "first",
          date: "2027-02-01",
          guestCount: 40,
          venueName: "Hall A",
          venueLocation: {
            address: "New entrance",
            pin: { latitude: 14, longitude: 121 },
          },
          packageName: null,
          packageId: null,
          services: [service("Food", 6)],
        },
      ],
    };
    const markup = renderToStaticMarkup(
      React.createElement(BookingOverview, { item }),
    );
    assert.match(
      markup,
      /Feb 1, 2027[\s\S]*Hall A[\s\S]*40[\s\S]*Food · 6 h[\s\S]*Feb 2, 2027[\s\S]*Hall B[\s\S]*80[\s\S]*Music · 3 h/,
    );
    assert.match(markup, /Welcome guests/);
    assert.match(
      markup,
      /Hall A[\s\S]*New entrance[\s\S]*Show map[\s\S]*Hall B[\s\S]*Old street/,
    );
    assert.equal(markup.match(/Show map/g)?.length, 1);
    assert.equal(requestedSummary(item), "Feb 1, 2027 + 1 more");

    const capacityMarkup = renderToStaticMarkup(
      React.createElement(CapacityNotice, {
        booking: {
          ...item,
          eventDays: item.eventDays.map((day) => ({
            ...day,
            // Going over the included guests is not a capacity warning.
            packageMaxGuests: 10,
            packageVenueMaxGuests: day.id === "first" ? 30 : 100,
          })),
        },
      }),
    );

    assert.match(capacityMarkup, /Feb 1, 2027.*capacity of 30/);
    assert.doesNotMatch(capacityMarkup, /Feb 2, 2027/);
  } finally {
    await server.close();
  }
});
