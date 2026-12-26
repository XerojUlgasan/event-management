import { createBookingRequestInTransaction } from "../src/services/booking-requests/create-booking-request.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import {
  createExpiryFixture,
  type ExpiryFixture,
} from "./helpers/expiry-fixture.js";

let f: ExpiryFixture;

before(async () => {
  f = await createExpiryFixture();
});
after(() => f?.close());
test("intake rejects new work after expiry but replays prior submissions", async () => {
  const { cookie, userId } = await f.session("Buyer");
  const {
    rows: [pkg],
  } = await f.pool.query(
    "insert into packages (organizer_id,name,slug,max_guests,price,published_at) values ($1,'Package','package',100,10000,now()) returning id",
    [f.alphaId],
  );
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Buyer",
    phoneNumber: "09123456789",
    requestedDays: [{ date: "2099-01-02", packageId: pkg.id }],
  };
  const inquiry = { ...input, submissionKey: randomUUID() };

  const post = (path: string, body: unknown) =>
    f.request(path, { cookie, body });

  const inquiryPath = `/organizers/${f.alphaId}/inquiries`;
  const first = await post("/booking-requests", input);
  const firstInquiry = await post(inquiryPath, inquiry);
  assert.equal(first.status, 201);
  assert.equal(firstInquiry.status, 201);
  const original = await first.json();
  const originalInquiry = await firstInquiry.json();
  await f.setExpiry(f.alphaId, "-1 second");

  const counts = async () =>
    (
      await f.pool.query(
        "select (select count(*) from booking_requests) as bookings, (select count(*) from conversations) as conversations, (select count(*) from messages) as messages, (select count(*) from notifications) as notifications",
      )
    ).rows[0];

  const before = await counts();

  const direct = await f.db.transaction().execute((trx) =>
    createBookingRequestInTransaction(trx, userId, {
      ...input,
      submissionKey: randomUUID(),
    }),
  );

  assert.equal("code" in direct && direct.code, "storefront_closed");
  const refused = await post("/booking-requests", {
    ...input,
    submissionKey: randomUUID(),
  });
  assert.equal(refused.status, 404);
  assert.equal((await refused.json()).code, "storefront_closed");
  const rejectedInquiry = await post(inquiryPath, {
    ...inquiry,
    submissionKey: randomUUID(),
  });
  assert.equal(rejectedInquiry.status, 404);
  assert.equal((await rejectedInquiry.json()).code, "storefront_closed");
  assert.deepEqual(
    await (await post("/booking-requests", input)).json(),
    original,
  );
  assert.deepEqual(
    await (await post(inquiryPath, inquiry)).json(),
    originalInquiry,
  );
  assert.deepEqual(await counts(), before);
});
