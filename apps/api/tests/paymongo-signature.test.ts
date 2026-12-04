import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyPaymongoSignature } from "../src/services/paymongo-webhooks/signature.js";

test("checks the raw test-mode payload and timestamp", async () => {
  const encode = (body: string) => new TextEncoder().encode(body).buffer;

  const body = '{"data": {"x":"₱"}}';
  const raw = encode(body);
  const t = 1700000000;
  const secret = "whsec_fixture";
  const signature = createHmac("sha256", secret)
    .update(`${t}.${body}`)
    .digest("hex");
  const header = `t=${t},te=${signature},li=`;
  assert.equal(
    await verifyPaymongoSignature(raw, header, secret, t * 1000),
    true,
  );
  assert.equal(
    await verifyPaymongoSignature(
      encode('{"data":{"x":"₱"}}'),
      header,
      secret,
      t * 1000,
    ),
    false,
  );
  assert.equal(
    await verifyPaymongoSignature(
      raw,
      `t=${t},te=,li=${signature}`,
      secret,
      t * 1000,
    ),
    false,
  );
  assert.equal(
    await verifyPaymongoSignature(raw, header, secret, (t + 301) * 1000),
    false,
  );
  assert.equal(
    await verifyPaymongoSignature(
      raw,
      `${header},te=${signature}`,
      secret,
      t * 1000,
    ),
    false,
  );
});
