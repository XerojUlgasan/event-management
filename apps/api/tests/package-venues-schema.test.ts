import { strict as assert } from "node:assert";
import { test } from "node:test";
import { contentSchema } from "../src/controllers/packages/schemas.js";
import { requestedVenueIds } from "../src/data/packages/package-venues.js";

const id = "a0000000-0000-4000-8000-000000000001";
const other = "b0000000-0000-4000-8000-000000000002";

const base = {
  name: "Package",
  maxGuests: 50,
  price: {
    kind: "fixed" as const,
    currency: "PHP" as const,
    amountMinor: 10000,
  },
};

test("venue options override legacy venue and empty options clear it", () => {
  assert.deepEqual(
    requestedVenueIds(
      contentSchema.parse({ ...base, venueId: id, venueIds: [other] }),
    ),
    [other],
  );
  assert.deepEqual(
    requestedVenueIds(
      contentSchema.parse({ ...base, venueId: id, venueIds: [] }),
    ),
    [],
  );
  assert.deepEqual(requestedVenueIds(contentSchema.parse(base), [id, other]), [
    id,
    other,
  ]);
  assert.deepEqual(
    requestedVenueIds(contentSchema.parse({ ...base, venueId: null }), [id]),
    [],
  );
});

test("venue options reject duplicate identifiers regardless of case", () => {
  assert.equal(
    contentSchema.safeParse({ ...base, venueIds: [id, id.toUpperCase()] })
      .success,
    false,
  );
});
