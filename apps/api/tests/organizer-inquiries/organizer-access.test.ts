import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, test } from "node:test";
import { subscriptionGraceMilliseconds } from "@event-management/contracts/subscription-status";
import {
  alphaId,
  betaId,
  pool,
  app,
  db,
  buyer,
  stranger,
  alphaAdmin,
  betaAdmin,
  systemAdmin,
  memberSystemAdmin,
  platformAdmin,
  alphaPackageId,
  betaPackageId,
  archivedPackageId,
  alphaServiceId,
  request,
  submission,
} from "../helpers/organizer-inquiries.js";

test("inquiries persist once per customer and organizer, and workspace roles scope their reads and replies", async () => {
  const data = submission();
  const selected = {
    ...data,
    requestedDays: [{ ...data.requestedDays[0], packageId: alphaPackageId }],
  };
  const alphaPath = `/organizers/${alphaId}/inquiries`;
  const betaPath = `/organizers/${betaId}/inquiries`;

  assert.equal((await request(alphaPath, undefined, selected)).status, 401);
  assert.equal((await request(alphaPath, platformAdmin, selected)).status, 403);
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        requestedDays: [{ ...data.requestedDays[0], packageId: betaPackageId }],
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        requestedDays: [
          { ...data.requestedDays[0], packageId: archivedPackageId },
        ],
      })
    ).status,
    404,
  );

  const responses = await Promise.all([
    request(alphaPath, buyer, selected),
    request(alphaPath, buyer, selected),
  ]);

  for (const result of responses)
    assert.equal(result.status, 201, await result.clone().text());

  const [alpha, replay] = await Promise.all(
    responses.map((result) => result.json()),
  );

  assert.deepEqual(replay, alpha);
  const { rows } = await pool.query(
    `select b.id,
      (select count(*) from booking_request_status_history h where h.booking_request_id = b.id)::int as statuses,
      (select count(*) from messages m where m.conversation_id = c.id)::int as messages
      from booking_requests b join conversations c on c.booking_request_id = b.id
      where b.submission_key = $1 and b.organizer_id = $2`,
    [data.submissionKey, alphaId],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, alpha.inquiryId);
  assert.deepEqual([rows[0].statuses, rows[0].messages], [1, 1]);

  const betaResponse = await request(betaPath, buyer, {
    ...data,
    requestedDays: [{ ...data.requestedDays[0], packageId: betaPackageId }],
  });
  assert.equal(betaResponse.status, 201, await betaResponse.clone().text());
  const beta = await betaResponse.json();
  assert.notEqual(beta.inquiryId, alpha.inquiryId);

  const serviceData = submission();
  const serviceResponse = await request(alphaPath, buyer, {
    ...serviceData,
    requestedDays: [
      {
        ...serviceData.requestedDays[0],
        services: [{ serviceId: alphaServiceId }],
      },
    ],
  });
  assert.equal(
    serviceResponse.status,
    201,
    await serviceResponse.clone().text(),
  );
  const service = await serviceResponse.json();

  const memberships = await (
    await request("/organizer-workspaces", alphaAdmin)
  ).json();
  assert.deepEqual(memberships.organizers, [
    { id: alphaId, slug: "alpha", name: "Alpha Events" },
  ]);
  const {
    rows: [{ expires_at: alphaExpiry }],
  } = await pool.query<{ expires_at: Date }>(
    "select expires_at from organizer_subscriptions where organizer_id = $1",
    [alphaId],
  );
  const profile = await (await request("/me", memberSystemAdmin)).json();
  assert.deepEqual(profile.organizerMemberships, [
    {
      ...memberships.organizers[0],
      role: "admin",
      isPublic: true,
      setupRequired: false,
      status: "active",
      expiresAt: alphaExpiry.toISOString(),
      graceEndsAt: new Date(
        alphaExpiry.getTime() + subscriptionGraceMilliseconds,
      ).toISOString(),
    },
  ]);

  assert.equal((await request("/organizer-workspaces", buyer)).status, 200);
  assert.equal(
    (await request("/organizer-workspaces", systemAdmin)).status,
    403,
  );

  for (const cookie of [stranger, systemAdmin, platformAdmin]) {
    assert.equal(
      (await request("/organizer-workspaces/alpha/conversations", cookie))
        .status,
      403,
    );
  }

  const alphaInboxPath = "/organizer-workspaces/alpha/conversations";
  const betaInboxPath = "/organizer-workspaces/beta/conversations";
  assert.equal((await request(alphaInboxPath)).status, 401);
  assert.equal((await request(betaInboxPath, alphaAdmin)).status, 403);
  const alphaInbox = await (
    await request(alphaInboxPath + "?limit=1", alphaAdmin)
  ).json();
  assert.deepEqual(
    alphaInbox.conversations.map(({ id }: { id: string }) => id),
    [service.conversationId],
  );
  assert.ok(alphaInbox.nextCursor);
  assert.equal(
    (
      await request(
        betaInboxPath + "?cursor=" + encodeURIComponent(alphaInbox.nextCursor),
        betaAdmin,
      )
    ).status,
    400,
  );
  const pageTwo = await (
    await request(
      alphaInboxPath + "?cursor=" + encodeURIComponent(alphaInbox.nextCursor),
      alphaAdmin,
    )
  ).json();
  assert.deepEqual(
    pageTwo.conversations.map(({ id }: { id: string }) => id),
    [alpha.conversationId],
  );
  const betaInbox = await (await request(betaInboxPath, betaAdmin)).json();
  assert.deepEqual(
    betaInbox.conversations.map(({ id }: { id: string }) => id),
    [beta.conversationId],
  );

  const alphaBookingPath =
    "/organizer-workspaces/alpha/inquiries/" + alpha.inquiryId;
  const betaBookingPath =
    "/organizer-workspaces/beta/inquiries/" + beta.inquiryId;
  const alphaThreadPath = `${alphaInboxPath}/${alpha.conversationId}`;
  assert.equal(
    (await request(`${alphaInboxPath}/${beta.conversationId}`, alphaAdmin))
      .status,
    404,
  );
  assert.equal(
    (
      await request(
        `/organizer-workspaces/alpha/inquiries/${beta.inquiryId}`,
        alphaAdmin,
      )
    ).status,
    404,
  );

  const { bookingRequest: alphaBooking } = await (
    await request(alphaBookingPath, alphaAdmin)
  ).json();
  assert.equal(alphaBooking.eventDays[0].packageId, alphaPackageId);
  assert.equal(alphaBooking.organizerName, "Alpha Events");
  assert.equal(alphaBooking.eventDays[0].guestCount, 55);
  assert.equal(alphaBooking.eventDays[0].packageMaxGuests, 50);
  assert.equal(alphaBooking.status, "under_review");
  assert.equal(alphaBooking.inquiryDetails.budget, "15000 PHP");
  const { bookingRequest: betaBooking } = await (
    await request(betaBookingPath, betaAdmin)
  ).json();
  assert.equal(betaBooking.eventDays[0].packageId, betaPackageId);
  assert.equal(alphaBooking.eventDays[0].packageName, "Garden Wedding");
  assert.equal(
    betaBooking.eventDays[0].packageName,
    alphaBooking.eventDays[0].packageName,
  );
  assert.equal(betaBooking.inquiryDetails.notes, "Garden setup");
  const serviceThread = await (
    await request(`${alphaInboxPath}/${service.conversationId}`, alphaAdmin)
  ).json();
  assert.equal(serviceThread.messages[0].body, "Garden setup");

  const reply = { requestId: randomUUID(), body: "Hello from Alpha Events" };
  assert.equal(
    (
      await request(
        `${alphaInboxPath}/${beta.conversationId}/messages`,
        alphaAdmin,
        reply,
      )
    ).status,
    404,
  );
  const organizerReply = await request(
    alphaThreadPath + "/messages",
    alphaAdmin,
    reply,
  );
  assert.equal(organizerReply.status, 201, await organizerReply.clone().text());
  const repeatedReply = await request(
    alphaThreadPath + "/messages",
    alphaAdmin,
    reply,
  );
  assert.deepEqual(await repeatedReply.json(), await organizerReply.json());

  const customerBookingPath = "/booking-requests/" + alpha.inquiryId;
  const customerThreadPath = "/messages/conversations/" + alpha.conversationId;
  assert.equal((await request(customerBookingPath, buyer)).status, 200);
  assert.equal((await request(customerBookingPath, stranger)).status, 404);
  assert.equal((await request(customerThreadPath, stranger)).status, 404);
  const customerInbox = await (
    await request("/messages/conversations", buyer)
  ).json();
  assert.deepEqual(
    new Set(customerInbox.conversations.map(({ id }: { id: string }) => id)),
    new Set([
      alpha.conversationId,
      beta.conversationId,
      service.conversationId,
    ]),
  );

  const customerEvents = await (
    await request("/booking-requests/mine", buyer)
  ).json();
  assert.deepEqual(
    new Set(customerEvents.bookingRequests.map(({ id }: { id: string }) => id)),
    new Set([alpha.inquiryId, beta.inquiryId, service.inquiryId]),
  );

  const customerThread = await (
    await request(customerThreadPath, buyer)
  ).json();
  assert.equal(customerThread.conversation.organizerName, "Alpha Events");
  assert.equal(customerThread.messages.at(-1).body, reply.body);
  const customerReply = {
    conversationId: alpha.conversationId,
    requestId: randomUUID(),
    body: "Thanks, Alpha Events",
  };
  assert.equal(
    (await request("/messages/conversation/messages", stranger, customerReply))
      .status,
    404,
  );
  const customerSent = await request(
    "/messages/conversation/messages",
    buyer,
    customerReply,
  );
  assert.equal(customerSent.status, 201);
  assert.ok((await customerSent.json()).message);
  const organizerThread = await (
    await request(alphaThreadPath, alphaAdmin)
  ).json();
  assert.equal(organizerThread.messages.at(-1).body, customerReply.body);

  assert.equal(
    (await request("/admin/conversations/" + alpha.conversationId, systemAdmin))
      .status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/conversations/" + alpha.conversationId + "/ai",
        systemAdmin,
        { aiEnabled: true, expectedAiVersion: 0 },
        "PATCH",
      )
    ).status,
    403,
  );
  assert.equal(
    (await request("/admin/booking-requests/" + alpha.inquiryId, systemAdmin))
      .status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/booking-requests/" + alpha.inquiryId + "/quotations",
        systemAdmin,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/auth/realtime-token", systemAdmin, {
        conversationId: alpha.conversationId,
      })
    ).status,
    404,
  );
  assert.equal(
    (await request("/admin/conversations", systemAdmin)).status,
    403,
  );
  assert.equal(
    (await request("/admin/booking-requests", systemAdmin)).status,
    403,
  );

  assert.equal(
    Number(
      (await pool.query("select count(*) from booking_requests")).rows[0].count,
    ),
    3,
  );
  // The two staff notifications send no email, and nothing else is queued.
  assert.deepEqual(
    (
      await pool.query(
        "select type, count(*)::int from background_jobs group by type",
      )
    ).rows,
    [{ type: "send_notification_email", count: 5 }],
  );
  assert.equal(
    Number(
      (await pool.query("select count(*) from notifications")).rows[0].count,
    ),
    7,
  );
});

test("Edge dispatch exposes the same organizer routes and OpenAPI document", async () => {
  const { app: edge } = await import("../../src/edge/server.js");
  const response = await edge.request("/v1/organizers/alpha/catalog");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).organizer.id, alphaId);

  const workspaces = await edge.request("/v1/organizer-workspaces", {
    headers: { cookie: betaAdmin },
  });
  assert.deepEqual(await workspaces.json(), {
    organizers: [{ id: betaId, slug: "beta", name: "Beta Events" }],
  });

  const documentation = await edge.request("/openapi.json");
  assert.equal(documentation.status, 200);
  const { paths } = await documentation.json();
  assert.ok(paths["/v1/organizers/{organizerId}/inquiries"].post);
  assert.ok(paths["/v1/organizer-operations/inquiries/{id}/catalog"].get);
  assert.ok(paths["/v1/organizer-operations/inquiries/{id}/clear-wait"].post);
  const confirmationPath =
    "/v1/organizer-operations/inquiries/{id}/confirmation";
  assert.ok(paths[confirmationPath].get);
  assert.ok(paths[confirmationPath].post);
  assert.deepEqual(
    paths[confirmationPath].get.parameters.map(
      ({ name }: { name: string }) => name,
    ),
    ["id"],
  );
  const confirmBody =
    paths[confirmationPath].post.requestBody.content["application/json"].schema;
  assert.deepEqual(confirmBody.required, ["quotationId"]);
  assert.equal(confirmBody.additionalProperties, false);
  assert.equal(paths[`${confirmationPath}/budget`], undefined);
  assert.equal(paths[`${confirmationPath}/rule`], undefined);
  const deskResponse = await edge.request(
    "/v1/organizer-operations/inquiries?filter=new",
    {
      headers: { cookie: alphaAdmin, "X-Organizer-Id": alphaId },
    },
  );
  assert.equal(deskResponse.status, 200);
  assert.equal(typeof (await deskResponse.json()).counts.history, "number");
  assert.ok(
    paths["/v1/organizer-workspaces/{slug}/conversations/{id}/messages"].post,
  );
});

test("Messages inquiry and the legacy form can compete for the same thread and package", async () => {
  const { id: customerId } = await db
    .selectFrom("users")
    .select("id")
    .where("email", "=", "Stranger@example.test")
    .executeTakeFirstOrThrow();
  const { id: conversationId } = await db
    .insertInto("conversations")
    .values({ customer_id: customerId, organizer_id: alphaId })
    .returning("id")
    .executeTakeFirstOrThrow();
  const reviewed = submission();
  const legacy = {
    conversationId,
    submissionKey: reviewed.submissionKey,
    eventType: reviewed.eventType,
    contactName: reviewed.contactName,
    phoneNumber: reviewed.phoneNumber,
    timeZone: reviewed.timeZone,
    requestedDays: [
      { ...reviewed.requestedDays[0], packageId: alphaPackageId },
    ],
  };

  const results = await Promise.all([
    request("/booking-requests", stranger, legacy),
    request(`/organizers/${alphaId}/inquiries`, stranger, {
      ...reviewed,
      conversationId,
      requestedDays: legacy.requestedDays,
    }),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  const reread = await (
    await request(`/messages/conversations/${conversationId}`, stranger)
  ).json();
  assert.ok(reread.conversation.bookingRequestId);
});

test("closed storefront replay, atomic recovery, and member inbox notification revocation", async (t) => {
  const path = `/organizers/${alphaId}/inquiries`;
  const memberPath = `/organizer-workspaces/${alphaId}`;
  const operationsPath = "/organizer-operations";
  const memberId = (await (await request("/me", buyer)).json()).id;
  const platformId = (await (await request("/me", platformAdmin)).json()).id;
  const submitted = submission();
  const input = {
    ...submitted,
    requestedDays: [
      { ...submitted.requestedDays[0], packageId: alphaPackageId },
    ],
  };

  const operations = (suffix: string, cookie: string, id = alphaId) =>
    app.request(`/v1${operationsPath}${suffix}`, {
      headers: { cookie, "X-Organizer-Id": id },
    });

  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'customer'), ($3, $4, 'customer')",
    [betaId, memberId, alphaId, platformId],
  );

  t.after(async () => {
    await pool.query(
      "update organizers set published_at=now(), slug='alpha', name='Alpha Events' where id=$1",
      [alphaId],
    );
    await pool.query("update packages set archived_at=null where id=$1", [
      alphaPackageId,
    ]);
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'customer') on conflict do nothing",
      [alphaId, memberId],
    );
    await pool.query(
      "delete from organizer_memberships where (organizer_id, user_id) in (($1, $2), ($3, $4))",
      [betaId, memberId, alphaId, platformId],
    );
  });

  // Force the linked conversation insert to fail inside this submission's transaction.
  await pool.query(`
    create function fail_inquiry_conversation() returns trigger language plpgsql as $$
    begin
      raise exception 'fixture rejects conversation write';
    end $$;
    create trigger fail_inquiry_conversation before insert on conversations
      for each row execute function fail_inquiry_conversation();
  `);

  try {
    assert.equal(
      (
        await request(path, buyer, {
          ...input,
          expectedCustomerId: randomUUID(),
        })
      ).status,
      403,
    );
    const before = await pool.query("select count(*) from notifications");
    assert.equal((await request(path, buyer, input)).status, 500);
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key = $1",
          [input.submissionKey],
        )
      ).rowCount,
      0,
    );
    assert.deepEqual(
      (await pool.query("select count(*) from notifications")).rows,
      before.rows,
    );
  } finally {
    await pool.query(
      "drop trigger fail_inquiry_conversation on conversations; drop function fail_inquiry_conversation()",
    );
  }

  const response = await request(path, buyer, input);
  assert.equal(response.status, 201, await response.clone().text());
  const receipt = await response.json();

  const customerFollowUp = await request(
    "/messages/conversation/messages",
    buyer,
    {
      conversationId: receipt.conversationId,
      requestId: randomUUID(),
      body: "We now expect 75 guests.",
    },
  );
  assert.equal(customerFollowUp.status, 201);

  await pool.query(
    "update organizers set published_at = null, slug = 'alpha-renamed', name = 'Alpha Events Renamed' where id = $1",
    [alphaId],
  );
  await pool.query("update packages set archived_at = now() where id = $1", [
    alphaPackageId,
  ]);

  const retry = await request(path, buyer, input);
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), receipt);

  for (const [cookie, body] of [
    [buyer, { ...input, submissionKey: randomUUID() }],
    [stranger, input],
  ] as const) {
    const closed = await request(path, cookie, body);
    assert.equal(closed.status, 404);
    assert.equal((await closed.json()).code, "storefront_closed");
  }

  const customerRecord = await (
    await request(`/booking-requests/${receipt.inquiryId}`, buyer)
  ).json();
  assert.equal(customerRecord.bookingRequest.id, receipt.inquiryId);
  assert.equal(
    customerRecord.bookingRequest.organizerName,
    "Alpha Events Renamed",
  );
  assert.equal(customerRecord.bookingRequest.inquiryDetails.notes, input.notes);
  const inquiry = await operations(`/inquiries/${receipt.inquiryId}`, buyer);
  assert.equal(inquiry.status, 200);
  assert.equal((await inquiry.json()).bookingRequest.id, receipt.inquiryId);
  assert.equal(
    (await operations(`/inquiries/${receipt.inquiryId}`, buyer, betaId)).status,
    404,
  );
  assert.equal(
    (await operations(`/inquiries/${receipt.inquiryId}`, betaAdmin)).status,
    403,
  );
  assert.equal(
    (await operations(`/inquiries/${receipt.inquiryId}`, platformAdmin)).status,
    200,
  );
  assert.equal(
    (await operations("/schedule?month=2099-08-01", buyer)).status,
    403,
  );
  assert.equal((await request(`${memberPath}/details`, buyer)).status, 403);

  const threadPath = `${memberPath}/conversations/${receipt.conversationId}`;
  assert.equal((await request(threadPath, stranger)).status, 403);
  const thread = await (await request(threadPath, buyer)).json();
  assert.equal(thread.conversation.bookingRequestId, receipt.inquiryId);
  assert.equal(thread.messages.at(-1).body, "We now expect 75 guests.");
  const reply = { requestId: randomUUID(), body: "We received your update." };
  assert.equal(
    (await request(`${threadPath}/messages`, platformAdmin, reply)).status,
    201,
  );

  const customerThread = await (
    await request(`/messages/conversations/${receipt.conversationId}`, buyer)
  ).json();
  assert.equal(customerThread.messages.at(-1).body, reply.body);

  const notificationsPath = `/notifications?organizerId=${alphaId}&includeBookingDetails=1`;
  const notifications = await (await request(notificationsPath, buyer)).json();

  const notification = notifications.notifications.find(
    (item: { payload: { bookingRequestId?: string } }) =>
      item.payload.bookingRequestId === receipt.inquiryId,
  );

  assert.equal(notification.payload.organizerId, alphaId);
  assert.equal(notification.payload.bookingRequestId, receipt.inquiryId);
  assert.equal(notification.booking.eventType, input.eventType);
  const unrelated = await (await request(notificationsPath, betaAdmin)).json();
  assert.deepEqual(unrelated, {
    notifications: [],
    unreadCount: 0,
    nextCursor: null,
  });

  await pool.query(
    "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
    [alphaId, memberId],
  );
  assert.equal((await operations("/inquiries", buyer)).status, 403);
  assert.equal((await request(threadPath, buyer)).status, 403);
  assert.equal(
    (await request(`${threadPath}/messages`, buyer, reply)).status,
    403,
  );
  assert.equal(
    (await request(`/notifications/${notification.id}/read`, buyer, {})).status,
    404,
  );
  assert.deepEqual(
    await (await request(notificationsPath, buyer)).json(),
    unrelated,
  );
  assert.equal(
    (await request(`/booking-requests/${receipt.inquiryId}`, buyer)).status,
    200,
  );
});
