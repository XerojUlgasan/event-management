import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createExpiryFixture } from "./helpers/expiry-fixture.js";
import { setTestConfig } from "./helpers/set-test-config.js";

test("failed payment leaves an expired organizer closed; verified capture renews it", async () => {
  const f = await createExpiryFixture();
  const originalFetch = globalThis.fetch;
  setTestConfig({
    XENDIT_WEBHOOK_SECRET: "test-callback-token",
    XENDIT_SECRET_KEY: "test-secret",
  });

  try {
    const owner = await f.session("payment-owner", "customer", {
      id: f.betaId,
      role: "owner",
    });
    await f.setExpiry(f.betaId, "-1 day");
    const original = (
      await f.pool.query(
        "select id,expires_at from organizer_subscriptions where organizer_id=$1",
        [f.betaId],
      )
    ).rows[0];
    const published = (
      await f.pool.query("select published_at from organizers where id=$1", [
        f.betaId,
      ])
    ).rows[0].published_at;
    const paymentId = randomUUID();
    await f.pool.query(
      "insert into organizer_subscription_payments (id,subscription_id,plan_code,amount_centavos,currency,status,checkout_expires_at) values ($1,$2,'starter',49950,'PHP','pending',now()+interval '1 hour')",
      [paymentId, original.id],
    );
    const capturedAt = new Date().toISOString();
    const providerId = `pay_${randomUUID()}`;
    const data = {
      payment_id: providerId,
      payment_request_id: `pr_${randomUUID()}`,
      type: "PAY",
      business_id: "business_test_123",
      reference_id: paymentId,
      status: "SUCCEEDED",
      currency: "PHP",
      request_amount: 499.5,
      capture_method: "AUTOMATIC",
      captures: [
        {
          capture_id: `cap_${randomUUID()}`,
          capture_amount: 499.5,
          capture_timestamp: capturedAt,
        },
      ],
    };
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );

      if (
        url.origin === "https://api.xendit.co" &&
        url.pathname === `/v3/payments/${providerId}`
      )
        return Response.json(data);

      throw new Error("Unexpected external fetch in fake payment test");
    };
    async function webhook(payload: object) {
      return f.app.request("/v1/webhooks/xendit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-callback-token": "test-callback-token",
        },
        body: JSON.stringify(payload),
      });
    }
    const base = { business_id: "business_test_123", created: capturedAt };
    const failed = await webhook({
      ...base,
      event: "payment.failure",
      data: { ...data, status: "FAILED" },
    });
    assert.equal(failed.status, 200);
    assert.equal(
      (
        await f.pool.query(
          "select expires_at from organizer_subscriptions where id=$1",
          [original.id],
        )
      ).rows[0].expires_at.toISOString(),
      original.expires_at.toISOString(),
    );
    assert.equal(
      (
        await f.pool.query(
          "select status from organizer_subscription_payments where id=$1",
          [paymentId],
        )
      ).rows[0].status,
      "pending",
    );

    const directory = async () =>
      (await (await f.request("/organizer-directory")).json()).organizers.some(
        (o: { slug: string }) => o.slug === "beta",
      );

    const catalog = () =>
      f.request("/admin/organizer-catalog", {
        cookie: owner.cookie,
        headers: { "X-Organizer-Slug": "beta" },
      });

    assert.equal(await directory(), false);
    assert.equal((await catalog()).status, 403);
    const paid = await webhook({ ...base, event: "payment.capture", data });
    assert.equal(paid.status, 200, await paid.clone().text());
    assert.ok(
      (
        await f.pool.query(
          "select expires_at from organizer_subscriptions where id=$1",
          [original.id],
        )
      ).rows[0].expires_at.getTime() > Date.now(),
    );
    assert.equal(await directory(), true);
    assert.equal((await catalog()).status, 200);
    assert.deepEqual(
      (
        await f.pool.query("select published_at from organizers where id=$1", [
          f.betaId,
        ])
      ).rows[0].published_at,
      published,
    );
  } finally {
    globalThis.fetch = originalFetch;
    await f.close();
  }
});
