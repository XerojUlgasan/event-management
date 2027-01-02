import {
  insertPackageFixture,
  insertServiceFixture,
  insertPackageServiceFixture,
  revisePackageFixture,
  insertVenueFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { hashSessionToken } from "../../src/utils/session.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";
import {
  alphaId,
  betaId,
  pool,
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

test("unpublished organizers stay out of public discovery and inquiries, including legacy routes", async () => {
  const privateId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name) values ($1, 'private', 'Private Events')",
    [privateId],
  );

  const pkg = await insertPackageFixture(db, {
    organizer_id: privateId,
    name: "Private Package",
    slug: "private-package",
    max_guests: 40,
    price: 5000,
  }).then((row) => ({ rows: [row] }));

  const service = await insertServiceFixture(db, {
    organizer_id: privateId,
    name: "Private Service",
    slug: "private-service",
    description: "Hidden",
    base_price_minor: 100000,
  }).then((row) => ({ rows: [row] }));

  const asset = await pool.query(
    "insert into media_assets (organizer_id, kind, source, url) values ($1, 'image', 'sample', '/images/wedding.jpg') returning id",
    [privateId],
  );
  await pool.query(
    "insert into showcase_records (organizer_id, slug, title, description, cover_media_id, published_at) values ($1, 'private-showcase', 'Private Showcase', 'Hidden', $2, now())",
    [privateId, asset.rows[0].id],
  );

  const directory = await (await request("/organizer-directory")).json();
  assert.deepEqual(
    directory.organizers.map(({ slug }: { slug: string }) => slug),
    ["alpha", "beta"],
  );

  for (const path of [
    "/organizers/private/catalog",
    "/organizers/private/catalog/packages/private-package",
    `/packages/${pkg.rows[0].id}`,
    "/packages/slug/private-package",
    `/services/${service.rows[0].id}`,
    "/services/slug/private-service",
    "/showcase-records/private-showcase",
  ])
    assert.equal((await request(path)).status, 404, path);

  assert.equal(
    (await request(`/organizers/${privateId}/inquiries`, buyer, submission()))
      .status,
    404,
  );

  for (const [path, key, id] of [
    ["/packages?limit=50", "packages", pkg.rows[0].id],
    ["/services?limit=50", "services", service.rows[0].id],
    ["/showcase-records?limit=50", "showcases", "private-showcase"],
  ]) {
    const body = await (await request(path)).json();
    assert.equal(
      body[key].some(
        (item: { id: string; slug: string }) =>
          item.id === id || item.slug === id,
      ),
      false,
      path,
    );
  }

  await assert.rejects(
    insertPackageServiceFixture(db, {
      organizer_id: alphaId,
      package_id: alphaPackageId,
      service_id: service.rows[0].id,
    }),
  );
  const linked = await request(`/packages/${alphaPackageId}`);
  assert.equal(linked.status, 200);
  assert.ok(
    !(await linked.json()).services.some(
      (item: { serviceId: string }) => item.serviceId === service.rows[0].id,
    ),
  );

  await revisePackageFixture(db, alphaPackageId, {
    contents: '{"inclusions":[],"exclusions":[]}',
  });
  assert.equal((await request(`/packages/${alphaPackageId}`)).status, 200);
  assert.equal((await request("/services/slug/florals")).status, 200);
  assert.equal((await request("/showcase-records/garden")).status, 200);
  const platform = await (
    await request("/platform/organizers", platformAdmin)
  ).json();
  assert.ok(
    platform.organizers.some(
      ({ slug }: { slug: string }) => slug === "private",
    ),
  );

  // Public pages need publication and an active subscription.
  await activateOrganizerSubscription(pool, privateId);
  await pool.query("update organizers set published_at = now() where id = $1", [
    privateId,
  ]);
  assert.equal((await request("/organizers/private/catalog")).status, 200);
  assert.equal(
    (await request("/organizers/private/catalog/packages/private-package"))
      .status,
    200,
  );
  assert.equal((await request(`/packages/${pkg.rows[0].id}`)).status, 200);
  assert.equal((await request(`/services/${service.rows[0].id}`)).status, 200);
  assert.equal(
    (await request("/showcase-records/private-showcase")).status,
    200,
  );
  await pool.query("update organizers set published_at = null where id = $1", [
    privateId,
  ]);
});

test("ordinary bookings remain scoped to their organizer in multi-organizer mode", async () => {
  const { notes, requestedDays, ...fields } = submission();
  const created = await request("/booking-requests", buyer, {
    ...fields,
    requestedDays: [{ ...requestedDays[0], packageId: alphaPackageId }],
    specialRequests: notes,
  });
  assert.equal(created.status, 201, await created.clone().text());

  const { bookingRequest } = await created.json();
  const bookingPath = "/admin/booking-requests/" + bookingRequest.id;
  assert.equal((await request(bookingPath, systemAdmin)).status, 403);
  assert.equal((await request(bookingPath, memberSystemAdmin)).status, 403);
  assert.equal(
    (
      await request(
        "/organizer-workspaces/alpha/inquiries/" + bookingRequest.id,
        alphaAdmin,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await request(
        "/organizer-workspaces/beta/inquiries/" + bookingRequest.id,
        betaAdmin,
      )
    ).status,
    404,
  );
  const { conversations } = await (
    await request("/organizer-workspaces/alpha/conversations", alphaAdmin)
  ).json();

  const conversation = conversations.find(
    ({ bookingRequestId }: { bookingRequestId: string }) =>
      bookingRequestId === bookingRequest.id,
  );

  assert.equal(
    (
      await request(
        `/admin/conversations/${conversation.id}/messages`,
        alphaAdmin,
        { body: "Reply" },
      )
    ).status,
    403,
  );
});

test("inquiry rejects flexible dates and invalid daily selections without partial writes", async () => {
  const venue = await insertVenueFixture(db, {
    organizer_id: alphaId,
    name: "Garden Hall",
    slug: "inquiry-hall",
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const otherService = await insertServiceFixture(db, {
    organizer_id: betaId,
    name: "Beta Music",
    slug: "inquiry-beta",
    description: "Music",
  }).then((row) => ({ rows: [row] }));

  const path = `/organizers/${alphaId}/inquiries`;
  const base = submission();
  const day = {
    date: "2099-07-08",
    guestCount: 55,
    packageId: alphaPackageId,
    venueId: venue.rows[0].id,
    services: [
      { serviceId: alphaServiceId, requestedHours: 3, notes: "Ivory roses" },
    ],
  };

  for (const invalid of [
    { requestedDays: [] },
    {
      requestedDays: [day],
      dateFlexible: true,
      datePreference: "Any Saturday",
    },
    { requestedDays: [{}] },
    {
      requestedDays: [
        {
          ...day,
          services: [
            { serviceId: alphaServiceId },
            { serviceId: alphaServiceId },
          ],
        },
      ],
    },
    { requestedDays: [{ ...day, services: [{ customName: "Host" }] }] },
  ]) {
    const submissionKey = randomUUID();
    const response = await request(path, buyer, {
      ...base,
      submissionKey,
      ...invalid,
    });
    assert.equal(response.status, 400, await response.clone().text());
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key = $1",
          [submissionKey],
        )
      ).rowCount,
      0,
    );
  }

  for (const selection of [
    { packageId: betaPackageId },
    { packageId: archivedPackageId },
    { venueId: randomUUID() },
    { services: [{ serviceId: otherService.rows[0].id }] },
  ]) {
    const submissionKey = randomUUID();
    const response = await request(path, buyer, {
      ...base,
      submissionKey,
      requestedDays: [{ ...day, ...selection }],
    });
    assert.equal(response.status, 404, await response.clone().text());
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key = $1",
          [submissionKey],
        )
      ).rowCount,
      0,
    );
  }

  const input = { ...base, requestedDays: [day] };
  const responses = await Promise.all([
    request(path, buyer, input),
    request(path, buyer, input),
  ]);

  for (const response of responses)
    assert.equal(response.status, 201, await response.clone().text());

  const [receipt, retry] = await Promise.all(
    responses.map((response) => response.json()),
  );

  assert.deepEqual(retry, receipt);
  const saved = await pool.query(
    `select d.event_date::text as date, d.guest_count, p.package_id, v.venue_id,
      s.service_id, s.requested_hours::text as hours, s.notes
     from event_days d join event_days_package p on p.event_day_id = d.id
     join event_days_venue v on v.event_day_id = d.id
     join event_days_services s on s.event_day_id = d.id
     where d.booking_request_id = $1`,
    [receipt.inquiryId],
  );
  assert.deepEqual(saved.rows, [
    {
      date: day.date,
      guest_count: 55,
      package_id: alphaPackageId,
      venue_id: venue.rows[0].id,
      service_id: alphaServiceId,
      hours: "3",
      notes: "Ivory roses",
    },
  ]);
});

test("My events filters use daily selections across pages and stay customer scoped", async () => {
  const {
    rows: [venue],
  } = await insertVenueFixture(db, {
    organizer_id: alphaId,
    name: "Courtyard",
    slug: "filters-courtyard",
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const {
    rows: [betaService],
  } = await insertServiceFixture(db, {
    organizer_id: betaId,
    name: "Alpha Florals",
    slug: "filter-florals",
    description: "Fresh flowers",
    base_price_minor: 100000,
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const {
    rows: [organizerService, dayService],
  } = await Promise.all([
    insertServiceFixture(db, {
      organizer_id: alphaId,
      name: "Organizer Florals",
      slug: "filter-organizer-florals",
      description: "Flowers",
      base_price_minor: 100000,
      published_at: new Date(),
    }),
    insertServiceFixture(db, {
      organizer_id: alphaId,
      name: "Day Florals",
      slug: "filter-day-florals",
      description: "Flowers",
      base_price_minor: 100000,
      published_at: new Date(),
    }),
  ]).then((rows) => ({ rows }));

  async function submit(organizerId: string, day: Record<string, unknown>) {
    const result = await request(
      `/organizers/${organizerId}/inquiries`,
      buyer,
      {
        ...submission(),
        requestedDays: [{ date: "2099-07-08", guestCount: 25, ...day }],
      },
    );
    assert.equal(result.status, 201, await result.clone().text());

    return (await result.json()).inquiryId as string;
  }

  const older = await submit(alphaId, {
    packageId: alphaPackageId,
    services: [{ serviceId: alphaServiceId }],
    venueId: venue.id,
  });
  const newer = await submit(betaId, {
    packageId: betaPackageId,
    services: [{ serviceId: betaService.id }],
  });
  const latest = await submit(alphaId, {
    packageId: alphaPackageId,
    services: [{ serviceId: alphaServiceId }],
  });

  await pool.query(
    `insert into event_days_services (event_day_id, service_id, service_version_id, added_by)
     select id, $2, (select current_version_id from services where id=$2), 'organizer' from event_days where booking_request_id=$1`,
    [older, organizerService.id],
  );
  await pool.query(
    `insert into event_days_services (event_day_id, service_id, service_version_id, added_by)
     select id, $2, (select current_version_id from services where id=$2), 'customer' from event_days where booking_request_id=$1`,
    [older, dayService.id],
  );

  const path = "/booking-requests/mine";

  async function page(query: string, cookie = buyer) {
    const result = await request(`${path}?${query}`, cookie);
    assert.equal(result.status, 200, await result.clone().text());

    return result.json();
  }

  const first = await page("limit=1&includeFilterOptions=true");
  assert.equal(first.bookingRequests[0].id, latest);
  assert.ok(first.nextCursor);
  assert.deepEqual(
    new Set(
      first.filterOptions.packages
        .filter(({ name }: { name: string }) => name === "Garden Wedding")
        .map(({ id }: { id: string }) => id),
    ),
    new Set([alphaPackageId, betaPackageId]),
  );
  assert.deepEqual(
    new Set(
      first.filterOptions.services
        .filter(({ name }: { name: string }) => name === "Alpha Florals")
        .map(({ id }: { id: string }) => id),
    ),
    new Set([alphaServiceId, betaService.id]),
  );
  assert.deepEqual(
    first.filterOptions.venues.find(
      ({ id }: { id: string }) => id === venue.id,
    ),
    {
      id: venue.id,
      name: "Courtyard",
      organizerId: alphaId,
    },
  );

  for (const filter of [
    `organizerId=${betaId}`,
    `packageId=${betaPackageId}`,
    `serviceId=${betaService.id}`,
  ]) {
    const result = await page(`limit=1&${filter}`);
    assert.equal(result.bookingRequests[0]?.id, newer);
    assert.equal("filterOptions" in result, false);
  }

  const venueResult = await page(
    `venueId=${venue.id}&includeFilterOptions=true`,
  );
  assert.deepEqual(
    venueResult.bookingRequests.map(({ id }: { id: string }) => id),
    [older],
  );
  assert.deepEqual(venueResult.filterOptions, first.filterOptions);

  const combined = await page(
    `limit=1&organizerId=${alphaId}&serviceId=${alphaServiceId}`,
  );
  assert.equal(combined.bookingRequests[0].id, latest);
  assert.ok(combined.nextCursor);
  const next = await page(
    `limit=1&serviceId=${alphaServiceId.toUpperCase()}&cursor=${combined.nextCursor}&organizerId=${alphaId}`,
  );
  assert.equal(next.bookingRequests[0].id, older);
  assert.equal(
    (await page(`limit=1&packageId=${alphaPackageId}&venueId=${venue.id}`))
      .bookingRequests[0].id,
    older,
  );

  for (const serviceId of [organizerService.id, dayService.id]) {
    assert.equal(
      (await page(`serviceId=${serviceId}`)).bookingRequests[0].id,
      older,
    );
  }

  for (const filter of [
    `packageId=${archivedPackageId}&venueId=${venue.id}`,
    `organizerId=${betaId}&venueId=${venue.id}`,
  ]) {
    assert.deepEqual((await page(filter)).bookingRequests, []);
  }

  for (const query of [
    "organizerId=nope",
    "packageId=nope",
    "serviceId=nope",
    "venueId=nope",
    `venueId=${venue.id}&cursor=${first.nextCursor}`,
  ]) {
    assert.equal((await request(`${path}?${query}`, buyer)).status, 400);
  }

  const other = await page(
    `venueId=${venue.id}&includeFilterOptions=true`,
    stranger,
  );
  assert.deepEqual(other.bookingRequests, []);
  assert.ok(
    !other.filterOptions.venues.some(
      ({ id }: { id: string }) => id === venue.id,
    ),
  );
  assert.equal(
    (await request(`${path}?cursor=${first.nextCursor}`, stranger)).status,
    400,
  );
  assert.equal(
    (await request(`/booking-requests/${older}`, stranger)).status,
    404,
  );
});

test("daily inquiry selections persist by date and invalid catalog choices roll back", async () => {
  const path = `/organizers/${alphaId}/inquiries`;
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Daily Customer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [
      {
        date: "2099-08-02",
        startsAt: "2099-08-02T20:30:00+08:00",
        endsAt: "2099-08-04T07:15:00+08:00",
        guestCount: 25,
        packageId: alphaPackageId,
        services: [{ serviceId: alphaServiceId, requestedHours: 3 }],
      },
      {
        date: "2099-08-01",
        guestCount: 12,
        services: [{ serviceId: alphaServiceId, requestedHours: 2 }],
      },
    ],
  };
  assert.equal((await request(path, platformAdmin, input)).status, 403);
  const timeKey = randomUUID();
  const invalidTimes = await request(path, buyer, {
    ...input,
    submissionKey: timeKey,
    requestedDays: [{ ...input.requestedDays[0], startsAt: null }],
  });
  assert.equal(invalidTimes.status, 400, await invalidTimes.clone().text());
  assert.equal(
    (
      await pool.query(
        "select id from booking_requests where submission_key=$1",
        [timeKey],
      )
    ).rowCount,
    0,
  );
  const invalidKey = randomUUID();
  const invalid = await request(path, buyer, {
    ...input,
    submissionKey: invalidKey,
    requestedDays: [{ ...input.requestedDays[0], packageId: betaPackageId }],
  });
  assert.equal(invalid.status, 404, await invalid.clone().text());
  assert.equal((await invalid.json()).code, "listing_unavailable");
  assert.equal(
    Number(
      (
        await pool.query(
          "select count(*) from booking_requests where submission_key=$1",
          [invalidKey],
        )
      ).rows[0].count,
    ),
    0,
  );
  const first = await request(path, buyer, input);
  assert.equal(first.status, 201, await first.clone().text());
  const receipt = await first.json();
  const retry = await request(path, buyer, input);
  assert.equal(retry.status, 201, await retry.clone().text());
  assert.deepEqual(await retry.json(), receipt);
  const rows = await pool.query(
    `select d.id, d.event_date::text as date, d.guest_count, d.starts_at, d.ends_at, p.package_id,
    s.service_id, s.requested_hours::text as hours from event_days d
    left join event_days_package p on p.event_day_id=d.id
    left join event_days_services s on s.event_day_id=d.id
    where d.booking_request_id=$1 order by d.event_date`,
    [receipt.inquiryId],
  );
  assert.deepEqual(
    rows.rows.map(({ date, guest_count, package_id, service_id, hours }) => ({
      date,
      guest_count,
      package_id,
      service_id,
      hours,
    })),
    [
      {
        date: "2099-08-01",
        guest_count: 12,
        package_id: null,
        service_id: alphaServiceId,
        hours: "2",
      },
      {
        date: "2099-08-02",
        guest_count: 25,
        package_id: alphaPackageId,
        service_id: alphaServiceId,
        hours: "3",
      },
    ],
  );
  assert.equal(new Set(rows.rows.map((row) => row.id)).size, 2);
  assert.equal(
    rows.rows[1].starts_at.toISOString(),
    "2099-08-02T12:30:00.000Z",
  );
  assert.equal(rows.rows[1].ends_at, null);
});

test("inquiry intake validates the package window and permission before writing", async () => {
  const pkg = await insertPackageFixture(db, {
    organizer_id: alphaId,
    name: "Limited reception",
    slug: "limited-reception",
    max_guests: 50,
    price: 10000,
    duration_minutes: 360,
    addons: JSON.stringify([
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 200000 },
    ]),
  });
  const booth = await insertServiceFixture(db, {
    organizer_id: alphaId,
    name: "Limited booth",
    slug: "limited-booth",
    description: "Photo booth",
    pricing_mode: "base_excess",
    base_price_minor: 150000,
    included_minutes: 240,
    extra_hour_rate_minor: 100000,
  });
  const duo = await insertServiceFixture(db, {
    organizer_id: alphaId,
    name: "Limited duo",
    slug: "limited-duo",
    description: "Live music",
    pricing_mode: "base_excess",
    base_price_minor: 300000,
    included_minutes: 240,
  });
  await insertPackageServiceFixture(db, {
    organizer_id: alphaId,
    package_id: pkg.id,
    service_id: booth.id,
  });
  await insertPackageServiceFixture(db, {
    organizer_id: alphaId,
    package_id: pkg.id,
    service_id: duo.id,
    add_price_minor: 200000,
    sort_order: 1,
  });

  const path = `/organizers/${alphaId}/inquiries`;
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Limited hours customer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
  };
  const day = {
    date: "2099-09-01",
    startsAt: "2099-09-01T19:00:00+08:00",
    guestCount: 50,
    packageId: pkg.id,
  };

  const submit = (requestDay: object) =>
    request(path, buyer, { ...input, requestedDays: [requestDay] });

  const reject = async (requestDay: object, message: RegExp) => {
    const response = await submit(requestDay);
    assert.equal(response.status, 400, await response.clone().text());
    assert.match((await response.json()).error, message);
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key=$1",
          [input.submissionKey],
        )
      ).rowCount,
      0,
    );
  };

  await reject(
    { ...day, services: [{ serviceId: booth.id, requestedHours: 7 }] },
    /Limited booth: Service time exceeds the package limit of 6 hours/,
  );
  await reject(
    { ...day, services: [{ serviceId: duo.id, requestedHours: 7 }] },
    /Limited duo: Service time exceeds the package limit of 6 hours/,
  );
  await reject(
    { ...day, services: [{ serviceId: duo.id, requestedHours: 5 }] },
    /Limited duo: Extra hours are not available/,
  );

  const response = await submit({
    ...day,
    packageAddons: [{ addonId: "hour", quantity: 1 }],
    services: [
      { serviceId: booth.id, requestedHours: 7 },
      { serviceId: duo.id },
    ],
  });
  assert.equal(response.status, 201, await response.clone().text());
  const receipt = await response.json();
  const result = await pool.query(
    `select s.service_id, s.requested_hours::text as hours, d.ends_at
    from event_days_services s join event_days d on d.id = s.event_day_id
    where d.booking_request_id = $1`,
    [receipt.inquiryId],
  );
  assert.equal(result.rows.length, 2);
  assert.equal(
    result.rows.find(({ service_id }) => service_id === booth.id)?.hours,
    "7",
  );
  assert.equal(
    result.rows.find(({ service_id }) => service_id === duo.id)?.hours,
    null,
  );
  assert.equal(
    result.rows[0].ends_at.toISOString(),
    "2099-09-01T18:00:00.000Z",
  );
});

test("submission evidence fixes source across retries and scopes inquiry-only access", async () => {
  const base = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Evidence Buyer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [
      { date: "2099-09-03", guestCount: 25, packageId: alphaPackageId },
    ],
  };
  const storefrontPath = `/organizers/${alphaId}/inquiries`;
  const first = await request(storefrontPath, buyer, base);
  assert.equal(first.status, 201, await first.clone().text());
  const inquiry = await first.json();
  const retry = await request(storefrontPath, buyer, base);
  assert.equal(retry.status, 201, await retry.clone().text());
  assert.deepEqual(await retry.json(), inquiry);
  assert.equal((await request("/booking-requests", buyer, base)).status, 409);

  const evidence = await pool.query(
    `select a.action, a.organizer_id = b.organizer_id as organizer_matches,
      a.actor_id = b.customer_id as customer_matches,
      a.created_at = b.submitted_at as timestamp_matches
     from audit_events a join booking_requests b on b.id = a.entity_id
     where a.entity_type = 'booking_request' and b.id = $1
       and a.action like 'booking_request.submitted_%'`,
    [inquiry.inquiryId],
  );
  assert.deepEqual(evidence.rows, [
    {
      action: "booking_request.submitted_storefront",
      organizer_matches: true,
      customer_matches: true,
      timestamp_matches: true,
    },
  ]);

  const ownerId = (
    await pool.query("select user_id from sessions where token_hash=$1", [
      hashSessionToken(alphaAdmin.slice("em_session=".length)),
    ])
  ).rows[0].user_id;
  const ownerPath = `/organizer-workspaces/alpha/inquiries/${inquiry.inquiryId}`;
  assert.equal((await request(ownerPath, alphaAdmin)).status, 200);
  await pool.query(
    "update organizer_memberships set activated_at=null where organizer_id=$1 and user_id=$2",
    [alphaId, ownerId],
  );

  try {
    assert.equal((await request(ownerPath, alphaAdmin)).status, 403);
  } finally {
    await pool.query(
      "update organizer_memberships set activated_at=now() where organizer_id=$1 and user_id=$2",
      [alphaId, ownerId],
    );
  }

  const inquiryPath = `/organizer-workspaces/alpha/inquiries/${inquiry.inquiryId}`;
  const conversationPath = `/organizer-workspaces/alpha/conversations/${inquiry.conversationId}`;
  assert.equal((await request(inquiryPath, buyer)).status, 200);
  assert.equal((await request(conversationPath, buyer)).status, 200);
  assert.equal(
    (await request(`/admin/booking-requests/${inquiry.inquiryId}`, alphaAdmin))
      .status,
    403,
  );

  // A one-microsecond mismatch must fail even though JavaScript Date loses it.
  await pool.query(
    `update audit_events set created_at = created_at + interval '1 microsecond'
     where entity_type = 'booking_request' and entity_id = $1
       and action = 'booking_request.submitted_storefront'`,
    [inquiry.inquiryId],
  );
  assert.equal((await request(inquiryPath, buyer)).status, 404);
  assert.equal((await request(conversationPath, buyer)).status, 404);
  assert.equal((await request(inquiryPath, alphaAdmin)).status, 200);
  assert.equal((await request(storefrontPath, buyer, base)).status, 409);

  const manualInput = { ...base, submissionKey: randomUUID() };
  const manualResponse = await request("/booking-requests", buyer, manualInput);
  assert.equal(manualResponse.status, 201, await manualResponse.clone().text());
  const { bookingRequest: manual } = await manualResponse.json();
  assert.equal(
    (await request(`/organizer-workspaces/alpha/inquiries/${manual.id}`, buyer))
      .status,
    404,
  );
  assert.equal(
    (
      await request(
        `/organizer-workspaces/alpha/inquiries/${manual.id}`,
        alphaAdmin,
      )
    ).status,
    200,
  );
  assert.equal(
    (await request(`/admin/booking-requests/${manual.id}`, alphaAdmin)).status,
    403,
  );
  assert.equal((await request(storefrontPath, buyer, manualInput)).status, 409);
});
