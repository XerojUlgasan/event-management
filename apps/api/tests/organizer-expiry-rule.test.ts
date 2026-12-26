import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { isOrganizerExpiredData } from "../src/data/organizer-subscriptions/is-organizer-expired.js";
import {
  createExpiryFixture,
  type ExpiryFixture,
} from "./helpers/expiry-fixture.js";

let f: ExpiryFixture;

before(async () => {
  f = await createExpiryFixture();
});
after(() => f?.close());

test("a term ends exactly at its saved expiry and never without a date", async () => {
  const expired = () => isOrganizerExpiredData(f.db, f.alphaId);

  assert.equal(await expired(), false, "no subscription record");
  await f.setExpiry(f.alphaId, null);
  assert.equal(await expired(), false, "no expiry date");
  await f.setExpiry(f.alphaId, "1 minute");
  assert.equal(await expired(), false, "before expiry");
  // The check runs in a later statement, so this is at or just past the expiry.
  await f.setExpiry(f.alphaId, "0 seconds");
  assert.equal(await expired(), true, "at expiry");
  assert.equal(
    await isOrganizerExpiredData(f.db, f.betaId),
    false,
    "another organizer is unaffected",
  );
  await f.setExpiry(f.alphaId, "1 month");
  assert.equal(await expired(), false, "renewed");
});

test("the profile and Billing report the same state for the selected organizer", async () => {
  const { cookie } = await f.session("Owner", "customer", {
    id: f.alphaId,
    role: "owner",
  });

  const state = async () => {
    const me = await (await f.request("/me", { cookie })).json();
    const billing = await (
      await f.request("/organizer-operations/subscription", {
        cookie,
        headers: { "X-Organizer-Slug": "alpha" },
      })
    ).json();

    return [
      me.organizerMemberships[0].subscriptionExpired,
      (billing.subscription ?? billing).active,
    ];
  };

  await f.setExpiry(f.alphaId, "1 hour");
  assert.deepEqual(await state(), [false, true]);
  await f.setExpiry(f.alphaId, "-1 second");
  assert.deepEqual(await state(), [true, false]);
});

test("the shared storefront lookup closes on expiry and reopens on renewal", async () => {
  const status = async (slug: string) =>
    (await f.request(`/organizers/${slug}/catalog`)).status;

  await f.setExpiry(f.alphaId, "-1 second");
  assert.deepEqual([await status("alpha"), await status("beta")], [404, 200]);
  await f.setExpiry(f.alphaId, "1 month");
  assert.equal(await status("alpha"), 200);
});
