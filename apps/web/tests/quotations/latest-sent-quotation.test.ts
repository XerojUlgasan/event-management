import assert from "node:assert/strict";
import test from "node:test";
import type { BookingQuotation as Quotation } from "@event-management/contracts/quotations";
import { getLatestSentQuotation } from "../../src/lib/services/quotations/latest-sent-quotation.ts";

const quotation = (
  version: number,
  status: Quotation["status"],
  sentAt: string,
): Quotation => ({
  id: `quotation-${version}`,
  bookingRequestId: "booking-1",
  version,
  currency: "PHP",
  totalAmountMinor: 100_000,
  status,
  createdAt: `2090-01-${String(version).padStart(2, "0")}T00:00:00.000Z`,
  updatedAt: `2090-01-${String(version).padStart(2, "0")}T00:00:00.000Z`,
  sentAt,
  supersededAt: status === "superseded" ? "2090-02-01T00:00:00.000Z" : null,
  expiredAt: status === "outdated" ? "2090-02-02T00:00:00.000Z" : null,
  terms: null,
  previousQuotationId: version > 1 ? `quotation-${version - 1}` : null,
  days: [],
  expiryDays: null,
  expiresAt: null,
  downPaymentMinor: null,
  payment: {
    required: false,
    autoConfirm: false,
    appliedCreditMinor: 0,
    paidMinor: 0,
    dueMinor: 0,
    balanceMinor: 100_000,
    excessMinor: 0,
    unappliedMinor: 0,
    canPay: false,
  },
  customerResponse: null,
  respondedAt: null,
  responseMessage: null,
  withdrawnAt: null,
  canWithdraw: false,
  canRespond: status === "sent",
});

for (const admin of [false, true]) {
  test(`latest offer uses the selected booking for ${admin ? "admins" : "customers"}`, async () => {
    const latest = quotation(2, "sent", "2090-02-02T00:00:00.000Z");
    const calls: unknown[][] = [];

    const actual = await getLatestSentQuotation(
      "booking-1",
      admin,
      async (...args) => {
        calls.push(args);

        return {
          quotations: [],
          bookingRequestId: "booking-1",
          nextCursor: "more-history",
          currentOffer: latest,
        };
      },
    );

    assert.equal(actual, latest);
    assert.deepEqual(calls, [["booking-1", admin]]);
  });
}

test("latest offer rejects a different booking", async () => {
  const latest = {
    ...quotation(2, "sent", "2090-02-02T00:00:00.000Z"),
    bookingRequestId: "booking-2",
  };

  const actual = await getLatestSentQuotation("booking-1", false, async () => ({
    bookingRequestId: "booking-2",
    quotations: [latest],
    nextCursor: null,
    currentOffer: latest,
  }));

  assert.equal(actual, null);
});

test("does not select a superseded quote when there is no current offer", async () => {
  const previous = quotation(1, "superseded", "2090-02-01T00:00:00.000Z");

  const actual = await getLatestSentQuotation("booking-1", false, async () => ({
    bookingRequestId: "booking-1",
    quotations: [previous],
    nextCursor: null,
    currentOffer: null,
  }));

  assert.equal(actual, null);
});
