import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const { GATHER_TEST_API_URL: api, GATHER_DEMO_PASSWORD: password } =
  process.env;

test(
  "two organizer workflows through the running API",
  { skip: !api || !password },
  async () => {
    const target = new URL(api);
    assert.ok(
      ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) &&
        target.port,
      "Point this write test at your isolated local application.",
    );
    const customer = "customer@gather.test";
    const amacAdmin = "admin@amac.gather.test";
    const lunaAdmin = "admin@luna.gather.test";

    const actor = () => new Map();

    const call = async (jar, slug, path, expected, body, method) => {
      const response = await fetch(api + path, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: {
          ...(slug ? { "X-Organizer-Slug": slug } : {}),
          ...(jar.size ? { Cookie: [...jar.values()].join("; ") } : {}),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

      const result = await response.json().catch(() => null);

      assert.equal(
        response.status,
        expected,
        `${slug ?? "global"} ${path} ${result?.error ?? ""}`,
      );

      for (const line of response.headers.getSetCookie()) {
        const pair = line.split(";")[0];
        jar.set(pair.split("=")[0], pair);
      }

      return result;
    };

    const shared = actor(),
      amac = actor(),
      luna = actor(),
      anonymous = actor(),
      other = actor();

    const sign = (jar, slug, email) =>
      call(jar, slug, "/auth/login", 200, { email, password });

    await call(anonymous, "invalid-organizer", "/organizer", 404);
    assert.equal(
      (await call(anonymous, "amac", "/organizer", 200)).slug,
      "amac",
    );
    assert.equal(
      (await call(anonymous, "luna", "/organizer", 200)).slug,
      "luna",
    );
    assert.equal((await sign(amac, "amac", amacAdmin)).role, "admin");
    assert.equal((await sign(luna, "luna", lunaAdmin)).role, "admin");
    assert.equal((await sign(shared, null, customer)).role, "customer");
    const email = `luna-only-${randomUUID()}@gather.test`;
    await call(other, "luna", "/auth/register", 201, {
      email,
      password,
      displayName: "Luna-only fixture",
    });
    assert.equal((await call(amac, "luna", "/me", 200)).role, "customer");
    await call(amac, "luna", "/admin/users", 403);
    await call(luna, "amac", "/admin/users", 403);
    await call(amac, null, "/admin/users", 403);
    await call(anonymous, null, "/account/organizers", 401);
    await call(amac, "luna", "/account/organizers", 400);
    assert.deepEqual(
      (await call(amac, null, "/account/organizers", 200)).organizers,
      [{ slug: "amac", name: "Styled by AMAC" }],
    );
    assert.deepEqual(
      (await call(luna, null, "/account/organizers", 200)).organizers,
      [{ slug: "luna", name: "Luna Events Studio" }],
    );
    assert.deepEqual(
      (await call(shared, null, "/account/organizers", 200)).organizers,
      [],
    );
    console.log(
      "Organizer resolution, membership links and role boundary passed",
    );

    const catalog = async (slug) =>
      (await call(anonymous, slug, "/packages", 200)).packages;

    const [amacCatalog, lunaCatalog, legacyCatalog] = await Promise.all(
      ["amac", "luna", null].map(catalog),
    );

    const signature = (list) =>
      list.find((p) => p.slug === "signature-celebration");

    const ap = signature(amacCatalog),
      lp = signature(lunaCatalog);
    assert.ok(ap && lp && ap.id !== lp.id && ap.description !== lp.description);
    assert.equal(signature(legacyCatalog), undefined);
    await call(anonymous, "luna", `/packages/${ap.id}`, 404);
    await call(anonymous, "amac", `/packages/${lp.id}`, 404);
    console.log("Published catalog and direct ID boundary passed");
    const date = new Date(Date.now() + 28 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const draft = {
      eventType: "Wedding",
      durationMode: "one_day",
      requestedDays: [{ date }],
      timeZone: "Asia/Manila",
      guestCount: 30,
      contactName: "Synthetic customer",
      phoneNumber: "09171234567",
      preferredVenueLocation: "Synthetic venue",
      specialRequests: `Acceptance ${randomUUID()}`,
    };

    const create = (jar, slug, pkg) =>
      call(jar, slug, "/booking-requests", 201, {
        ...draft,
        packageId: pkg.id,
        packageUpdatedAt: pkg.updatedAt,
      }).then((r) => r.bookingRequest);

    const a = await create(shared, "amac", ap),
      l = await create(shared, "luna", lp),
      o = await create(other, "luna", lp);

    const own = (result, id) => result.bookingRequests.some((r) => r.id === id);

    const aOnly = await call(shared, "amac", "/booking-requests/mine", 200),
      lOnly = await call(shared, "luna", "/booking-requests/mine", 200);
    assert.ok(own(aOnly, a.id) && !own(aOnly, l.id));
    assert.ok(own(lOnly, l.id) && !own(lOnly, a.id) && !own(lOnly, o.id));
    const all = await call(shared, null, "/account/bookings", 200);
    const firstPage = await call(
      shared,
      null,
      "/account/bookings?limit=1",
      200,
    );
    assert.ok(firstPage.nextCursor);
    const secondPage = await call(
      shared,
      null,
      `/account/bookings?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
      200,
    );
    assert.notEqual(
      firstPage.bookingRequests[0].id,
      secondPage.bookingRequests[0].id,
    );
    await call(
      other,
      null,
      `/account/bookings?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
      400,
    );
    assert.ok(own(all, a.id) && own(all, l.id) && !own(all, o.id));

    for (const [row, slug] of [
      [a, "amac"],
      [l, "luna"],
    ]) {
      const item = all.bookingRequests.find((r) => r.id === row.id);

      assert.equal(item.organizer.slug, slug);
      assert.equal(item.href, `/${slug}/app/events?bookingRequest=${row.id}`);
    }

    await call(shared, "amac", "/account/bookings", 400);
    await call(anonymous, null, "/account/bookings", 401);
    await call(amac, "amac", `/admin/booking-requests/${l.id}`, 404);
    await call(luna, "luna", `/admin/booking-requests/${a.id}`, 404);
    const ad = await call(amac, "amac", "/admin/users", 200),
      ld = await call(luna, "luna", "/admin/users", 200);
    assert.ok(
      ad.customers.some((c) => c.email === customer) &&
        !ad.customers.some((c) => c.email === email),
    );
    assert.ok(
      ld.customers.some((c) => c.email === customer) &&
        ld.customers.some((c) => c.email === email),
    );
    console.log(
      "Booking create, aggregate ownership, direct API and customer directory passed",
    );
    const guests = {};

    for (const slug of ["amac", "luna"])
      guests[slug] = (
        await call(anonymous, slug, "/guest/conversation", 200, {})
      ).conversation.id;

    assert.notEqual(guests.amac, guests.luna);
    assert.equal(
      (await call(anonymous, "amac", "/guest/conversation", 200, {}))
        .conversation.id,
      guests.amac,
    );
    await call(anonymous, "luna", `/guest/conversations/${guests.amac}`, 404);

    for (const [key, value] of anonymous) shared.set(key, value);

    await call(
      shared,
      "luna",
      `/guest/conversations/${guests.amac}/claim`,
      404,
      {},
    );
    await call(
      shared,
      "amac",
      `/guest/conversations/${guests.amac}/claim`,
      200,
      {},
    );
    await call(anonymous, "amac", `/guest/conversations/${guests.amac}`, 404);
    await call(anonymous, "luna", `/guest/conversations/${guests.luna}`, 200);
    const aInbox = await call(amac, "amac", "/admin/conversations", 200);

    const aConversation = aInbox.conversations.find(
      (c) => c.bookingRequestId === a.id,
    );

    assert.ok(aConversation);
    await call(luna, "luna", `/admin/conversations/${aConversation.id}`, 404);
    await call(
      amac,
      "amac",
      `/admin/conversations/${aConversation.id}/messages`,
      201,
      { requestId: randomUUID(), body: "We have received your AMAC inquiry." },
    );
    const aThread = await call(
      shared,
      "amac",
      `/messages/conversations/${aConversation.id}`,
      200,
    );
    assert.ok(
      aThread.messages.some(
        (m) => m.body === "We have received your AMAC inquiry.",
      ),
    );
    await call(
      shared,
      "luna",
      `/messages/conversations/${aConversation.id}`,
      404,
    );
    console.log(
      "Separate guest resume and claim, conversation authorization and messages passed",
    );
    const quotePath = `/admin/booking-requests/${a.id}/quotations`;
    const prep = (await call(amac, "amac", `${quotePath}/prepare`, 200))
      .preparation;
    const {
      expectedBookingUpdatedAt,
      packageId,
      expectedPackageUpdatedAt,
      currentOffer,
    } = prep;
    const sent = (
      await call(amac, "amac", `${quotePath}/send`, 200, {
        expectedBookingUpdatedAt,
        packageId,
        expectedPackageUpdatedAt,
        currentOffer,
        requestId: randomUUID(),
        revisionReason: null,
        items: [],
      })
    ).quotation;
    await call(shared, "amac", `/quotations/${sent.id}`, 200);
    await call(shared, "luna", `/quotations/${sent.id}`, 404);

    const notices = async (jar, slug) =>
      (await call(jar, slug, "/notifications", 200)).notifications;

    assert.ok(
      (await notices(shared, "amac")).some(
        (n) => n.payload.quotationId === sent.id,
      ),
    );
    assert.ok(
      !(await notices(shared, "luna")).some(
        (n) => n.payload.quotationId === sent.id,
      ),
    );
    assert.ok(
      (await notices(amac, "amac")).some(
        (n) => n.payload.bookingRequestId === a.id,
      ),
    );
    assert.ok(
      !(await notices(luna, "luna")).some(
        (n) => n.payload.bookingRequestId === a.id,
      ),
    );
    console.log(
      "Quotation prepare/send/read and recipient notification boundaries passed",
    );
    const accepted = (
      await call(
        amac,
        "amac",
        `/admin/booking-requests/${a.id}/status`,
        200,
        { status: "accepted" },
        "PATCH",
      )
    ).bookingRequest;
    const timed = (
      await call(
        shared,
        "amac",
        `/booking-requests/${a.id}/requested-days/${date}/times`,
        200,
        {
          startsAt: `${date}T13:00:00+08:00`,
          endsAt: `${date}T17:00:00+08:00`,
          expectedUpdatedAt: accepted.updatedAt,
        },
        "PATCH",
      )
    ).bookingRequest;
    const schedule = {
      bookingRequestId: a.id,
      expectedUpdatedAt: timed.updatedAt,
    };
    await call(
      luna,
      "luna",
      "/admin/event-days/schedule-requested-days",
      404,
      schedule,
    );
    const days = await call(
      amac,
      "amac",
      "/admin/event-days/schedule-requested-days",
      200,
      schedule,
    );
    assert.equal(days.eventDays[0]?.bookingRequestId, a.id);
    const deniedDays = await call(
      luna,
      "luna",
      `/admin/event-days?bookingRequestId=${a.id}`,
      200,
    );
    assert.deepEqual(deniedDays.eventDays, []);
    console.log("Booking status and event-day scheduling boundary passed");
    await call(amac, "amac", `/admin/ai/knowledge/package/${ap.id}`, 200);
    await call(luna, "luna", `/admin/ai/knowledge/package/${ap.id}`, 404);
    await call(amac, "amac", "/admin/ai/agent-settings", 200);
    await call(luna, "luna", "/admin/ai/agent-settings", 200);
    console.log("Admin AI catalog and settings boundaries passed");
  },
);
