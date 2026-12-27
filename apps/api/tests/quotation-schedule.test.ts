import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  MAX_QUOTATION_ITEMS,
  quotationInputItemsSchema,
  quotationSchema,
  type QuotationItemInput,
} from "@event-management/contracts/quotations";
import { quotationItemAmount } from "../src/data/quotations/find-quotation.js";
import { draftRevision } from "../src/services/quotations/daily-quotation.js";
import { z } from "zod";

const service: QuotationItemInput = {
  id: "a002ce5d-ecdd-49be-bcdd-051652fa9941",
  type: "service",
  packageId: null,
  venueId: null,
  serviceId: "a002ce5d-ecdd-49be-bcdd-051652fa9942",
  name: "DJ",
  description: null,
  fixedPriceMinor: 500000,
  totalHours: 6,
  sortOrder: 0,
};

test("draft revision distinguishes microseconds and quotation identity", () => {
  const id = "a002ce5d-ecdd-49be-bcdd-051652fa9943";
  const timestamp = "2099-12-20T14:00:00.123456Z";
  const revision = draftRevision(id, timestamp);
  assert.equal(z.uuid().safeParse(revision).success, true);
  assert.equal(draftRevision(id, timestamp), revision);
  assert.notEqual(draftRevision(id, "2099-12-20T14:00:00.123457Z"), revision);
  assert.notEqual(draftRevision(service.id, timestamp), revision);
});

test("service prices ignore total hours and only service lines carry them", () => {
  assert.equal(quotationItemAmount(service), 500000);
  assert.equal(quotationItemAmount({ ...service, totalHours: null }), 500000);
  assert.equal(
    quotationItemAmount({
      ...service,
      type: "venue",
      venueId: service.id,
      serviceId: null,
    }),
    null,
  );
  assert.equal(
    quotationItemAmount({ ...service, fixedPriceMinor: null }),
    null,
  );
});

test("public daily quote rejects obsolete booking-wide event scope", () => {
  const timestamp = "2099-12-20T14:00:00.000Z";
  const quote = {
    id: "a002ce5d-ecdd-49be-bcdd-051652fa9943",
    eventDayId: "a002ce5d-ecdd-49be-bcdd-051652fa9944",
    version: 1,
    currency: "PHP",
    status: "sent",
    terms: null,
    previousQuotationId: null,
    revisionReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    sentAt: timestamp,
    supersededAt: null,
    items: [
      {
        ...service,
        part: "base",
        addonId: null,
        quantity: 1,
        unitPriceMinor: 500000,
        amountMinor: 500000,
      },
    ],
    totalAmountMinor: 500000,
  };
  assert.equal(quotationSchema.safeParse(quote).success, true);
  assert.equal(
    quotationSchema.safeParse({ ...quote, scope: { days: [] } }).success,
    false,
  );
});

test("extra catalog lines have room beyond the original base item limit", () => {
  const base = Array.from({ length: MAX_QUOTATION_ITEMS }, () => ({
    ...service,
    id: randomUUID(),
    serviceId: randomUUID(),
  }));

  const extras = base.flatMap((item) =>
    ["hours", "guests"].map((part) => ({
      ...item,
      id: randomUUID(),
      part,
      quantity: 1,
      unitPriceMinor: 500000,
      totalHours: null,
    })),
  );

  assert.equal(
    quotationInputItemsSchema.safeParse([...base, ...extras]).success,
    true,
  );
  assert.equal(
    quotationInputItemsSchema.safeParse([
      ...base,
      { ...service, id: randomUUID() },
    ]).success,
    false,
  );
});
