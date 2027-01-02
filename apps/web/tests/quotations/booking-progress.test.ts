import assert from "node:assert/strict";
import { test } from "node:test";
import { bookingProgress } from "../../src/lib/utils/booking-requests/booking-progress.ts";

test("booking progress follows day decisions, the active quote, and final confirmation", () => {
  const now = Date.parse("2026-12-26T00:00:00Z");

  const workflow = (
    status: "requested" | "scheduled",
    confirmedAt: string | null,
  ) => ({
    days: [{ id: "day", status }],
    dayDecisions: [{ eventDayId: "day", confirmedAt, blockedReason: null }],
  });

  const pending = workflow("requested", null);
  const decided = workflow("requested", "2026-12-25T00:00:00Z");
  const scheduled = workflow("scheduled", null);

  const state = (
    response: "accepted" | "changes_requested" | null,
    confirmed = false,
  ) => ({
    currentQuotation: {
      id: "offer",
      customerResponse: response,
      expiresAt: null,
      withdrawnAt: null,
    },
    blockers: [],
    confirmed: confirmed ? { quotation: { id: "offer" } } : null,
  });

  assert.equal(bookingProgress(now, pending), 1);
  assert.equal(bookingProgress(now, pending, state("accepted")), 1);
  assert.equal(bookingProgress(now, decided), 2);
  assert.equal(bookingProgress(now, decided, state(null)), 3);
  assert.equal(bookingProgress(now, decided, state("changes_requested")), 2);
  assert.equal(bookingProgress(now, decided, state("accepted")), 4);
  assert.equal(
    bookingProgress(now, decided, {
      ...state("accepted"),
      blockers: [{ kind: "payment" }],
    }),
    "Awaiting down payment",
  );
  assert.equal(
    bookingProgress(now, decided, {
      ...state("accepted"),
      currentQuotation: {
        ...state("accepted").currentQuotation,
        payment: { venueUnavailableMinor: 1 },
      },
      blockers: [{ kind: "payment" }],
    }),
    "Payment needs review",
  );
  assert.equal(bookingProgress(now, scheduled, state("accepted", true)), 5);
  assert.equal(
    bookingProgress(now, undefined, undefined, "declined"),
    "Booking declined",
  );
  assert.equal(
    bookingProgress(now, scheduled, state("accepted", true), "cancelled"),
    "Booking cancelled",
  );
  const withdrawn = {
    ...state("accepted"),
    currentQuotation: {
      ...state("accepted").currentQuotation,
      withdrawnAt: "2026-12-25T07:00:00Z",
    },
  };
  assert.equal(bookingProgress(now, decided, withdrawn), 2);
  assert.equal(
    bookingProgress(now, decided, {
      ...state("accepted"),
      blockers: [{ kind: "review" }],
    }),
    2,
  );
});

test("completion requires scheduled days with no requested or postponed days", () => {
  const now = Date.parse("2026-12-26T00:00:00Z");
  const state = {
    currentQuotation: null,
    blockers: [],
    confirmed: { quotation: { id: "offer" } },
  };
  const scheduled = { id: "original", status: "scheduled" } as const;
  const declined = { id: "declined", status: "declined" } as const;
  const postponed = { id: "reschedule", status: "postponed" } as const;
  const requested = { id: "added", status: "requested" } as const;

  assert.equal(
    bookingProgress(
      now,
      { days: [scheduled, declined], dayDecisions: [] },
      state,
    ),
    5,
  );
  assert.equal(
    bookingProgress(
      now,
      { days: [scheduled, declined], dayDecisions: [] },
      { ...state, blockers: [{ kind: "quote" }] },
    ),
    2,
  );
  assert.equal(bookingProgress(now, { days: [], dayDecisions: [] }, state), 1);
  assert.equal(
    bookingProgress(now, { days: [declined], dayDecisions: [] }, state),
    1,
  );
  assert.equal(
    bookingProgress(
      now,
      { days: [scheduled, requested], dayDecisions: [] },
      state,
    ),
    1,
  );
  assert.equal(
    bookingProgress(
      now,
      {
        days: [scheduled, requested],
        dayDecisions: [
          {
            eventDayId: requested.id,
            confirmedAt: "2026-12-25T00:00:00Z",
            blockedReason: null,
          },
        ],
      },
      state,
    ),
    2,
  );
  assert.equal(
    bookingProgress(
      now,
      { days: [scheduled, postponed], dayDecisions: [] },
      state,
    ),
    "Reschedule the postponed day",
  );
  assert.equal(
    bookingProgress(now, { days: [postponed], dayDecisions: [] }, state),
    "Reschedule the postponed day",
  );
});
