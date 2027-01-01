import { strict as assert } from "node:assert";
import { test } from "node:test";
import { resolveVenueLocation } from "../src/services/venues/venue-location.js";
import {
  allowVenueLookup,
  lookupVenueAddress,
} from "../src/services/venues/lookup-address.js";

const response =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status });

test("lookup biases results to the Philippines and maps GeoJSON coordinates", async () => {
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("bias"), "countrycode:ph");
    assert.equal(url.searchParams.get("text"), "Manila");

    return new Response(
      JSON.stringify({
        features: [{ geometry: { coordinates: [120.98, 14.6] } }],
      }),
    );
  };

  assert.deepEqual(await lookupVenueAddress("Manila", "test-key", fetcher), {
    kind: "ok",
    pin: { latitude: 14.6, longitude: 120.98 },
  });
});

test("no match is distinct from unavailable provider", async () => {
  assert.deepEqual(
    await lookupVenueAddress("x", "key", response({ features: [] })),
    { kind: "ok", pin: null },
  );
  assert.deepEqual(await lookupVenueAddress("x", undefined, response({})), {
    kind: "unavailable",
  });

  for (const fetcher of [
    response({}, 429),
    response({}, 500),
    response({}),
    response({ features: [{ geometry: { coordinates: [181, 1] } }] }),
    response({ features: [{ geometry: { coordinates: [1, -91] } }] }),
    async () => {
      throw new Error("secret address and key");
    },
  ]) {
    assert.deepEqual(await lookupVenueAddress("x", "key", fetcher), {
      kind: "unavailable",
    });
  }
});

test("lookup limits attempts per organizer in the current instance", () => {
  const key = `test-${Math.random()}`;

  for (let i = 0; i < 20; i++) assert.equal(allowVenueLookup(key), true);

  assert.equal(allowVenueLookup(key), false);
  assert.equal(allowVenueLookup(`${key}-other`), true);
});

test("a slow provider is aborted and allows manual placement", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const result = lookupVenueAddress(
    "Manila",
    "test",
    (_, options) =>
      new Promise((_, reject) =>
        options?.signal?.addEventListener("abort", () =>
          reject(new Error("timeout")),
        ),
      ),
  );

  t.mock.timers.tick(5000);
  assert.deepEqual(await result, { kind: "unavailable" });
});

test("legacy published addresses may be retained, but new publications need a pin", () => {
  const input = {
    name: "Hall",
    description: "Garden",
    location: "Cebu",
    maxGuests: null,
    published: true,
  };
  const legacy = { location: "Cebu", location_pin: null };
  const previous = { ...legacy, published_at: new Date() };
  assert.deepEqual(resolveVenueLocation(input, previous), {
    location: "Cebu",
    pin: null,
  });
  assert.equal("status" in resolveVenueLocation(input), true);
  assert.equal(
    "status" in resolveVenueLocation(input, { ...legacy, published_at: null }),
    true,
  );
  assert.equal(
    "status" in
      resolveVenueLocation({ ...input, location: "New entrance" }, previous),
    true,
  );
  const pin = { latitude: 10.3, longitude: 123.9 };
  assert.deepEqual(
    resolveVenueLocation({
      ...input,
      locationPin: pin,
      locationConfirmed: true,
    }),
    { location: "Cebu", pin },
  );
});
