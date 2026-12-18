import assert from "node:assert/strict";
import test from "node:test";
import type { Quotation } from "../../src/lib/data/quotations/quotations";
import { getLatestSentQuotation } from "../../src/lib/services/quotations/latest-sent-quotation.ts";

const quotation = (
  version: number,
  status: Quotation["status"],
  sentAt: string,
): Quotation => ({
  id: `quotation-${version}`,
  eventDayId: "day-1",
  version,
  currency: "PHP",
  totalAmountMinor: 100_000,
  status,
  createdAt: `2090-01-${String(version).padStart(2, "0")}T00:00:00.000Z`,
  updatedAt: `2090-01-${String(version).padStart(2, "0")}T00:00:00.000Z`,
  sentAt,
  supersededAt: status === "superseded" ? "2090-02-01T00:00:00.000Z" : null,
  terms: null,
  previousQuotationId: version > 1 ? `quotation-${version - 1}` : null,
  revisionReason: null,
  items: [],
});

for (const admin of [false, true]) {
  test(`latest offer uses the selected day for ${admin ? "admins" : "customers"}`, async () => {
    const latest = quotation(2, "sent", "2090-02-02T00:00:00.000Z");
    const calls: unknown[][] = [];

    const actual = await getLatestSentQuotation(
      "booking-1",
      admin,
      "day-1",
      async (...args) => {
        calls.push(args);

        return {
          quotations: [],
          eventDayId: "day-1",
          nextCursor: "more-history",
          currentOffer: latest,
        };
      },
    );

    assert.equal(actual, latest);
    assert.deepEqual(calls, [["booking-1", admin, { eventDayId: "day-1" }]]);
  });
}

test("latest offer rejects a different day", async () => {
  const latest = {
    ...quotation(2, "sent", "2090-02-02T00:00:00.000Z"),
    eventDayId: "day-2",
  };

  const actual = await getLatestSentQuotation(
    "booking-1",
    false,
    "day-1",
    async () => ({
      eventDayId: "day-2",
      quotations: [latest],
      nextCursor: null,
      currentOffer: latest,
    }),
  );

  assert.equal(actual, null);
});

test("does not select a superseded quote when there is no current offer", async () => {
  const previous = quotation(1, "superseded", "2090-02-01T00:00:00.000Z");

  const actual = await getLatestSentQuotation(
    "booking-1",
    false,
    "day-1",
    async () => ({
      eventDayId: "day-1",
      quotations: [previous],
      nextCursor: null,
      currentOffer: null,
    }),
  );

  assert.equal(actual, null);
});
