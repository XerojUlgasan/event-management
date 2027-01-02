import "dotenv/config";
import assert from "node:assert/strict";
import { after, before } from "node:test";
import { randomUUID } from "node:crypto";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import { createApiTestContext, createTestSession } from "./api-test-context.js";
import { createFakeImageStore } from "./fake-image-store.js";
import { testOrganizerId } from "./test-organizer.js";

export let app: typeof import("../../src/app.js").app;
export let db: typeof import("../../src/db/client.js").db;
export let pool: Awaited<ReturnType<typeof createApiTestContext>>["pool"];
export let adminCookie: string;
export let customerCookie: string;
export let otherCustomerCookie: string;
export let store: Awaited<ReturnType<typeof createFakeImageStore>>;
let context: Awaited<ReturnType<typeof createApiTestContext>>;

before(async () => {
  store = await createFakeImageStore();
  context = await createApiTestContext({ organizer: true });
  ({ db, pool } = context);
  ({ app } = await import("../../src/app.js"));
  adminCookie = (await createTestSession(db, "admin", testOrganizerId)).cookie;
  otherCustomerCookie = (await createTestSession(db, "customer")).cookie;
  customerCookie = (await createTestSession(db, "customer")).cookie;
});
after(async () => {
  try { await store?.cleanup(); } finally { await context?.cleanup(); }
});

export function call(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
  origin?: string,
) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export async function saveDaySelections(
  booking: { id: string; organizerId: string },
  eventDayId: string,
  changes: {
    endsAt?: string;
    packageId?: string | null;
    services?: { serviceId: string; requestedHours?: number; notes?: string }[];
  },
) {
  const path = `/v1/organizer-operations/inquiries/${booking.id}/workflow`;
  const headers = {
    Cookie: adminCookie,
    "X-Organizer-Id": booking.organizerId,
  };
  const state = await read(await app.request(path, { headers }), 200);

  const day = state.days.find(
    (entry: { id: string }) => entry.id === eventDayId,
  );

  assert.ok(day);

  const response = await app.request(path, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId: randomUUID(),
      expectedRevision: state.revision,
      expectedBookingRevision: state.bookingRevision,
      action: {
        kind: "save_day",
        eventDayId,
        day: {
          date: day.date,
          startsAt: day.startsAt,
          endsAt: day.endsAt,
          guestCount: day.guestCount,
          venueId: day.venueId,
          packageId: day.packageId,
          setup: day.setup,
          notes: day.notes,
          services: day.services.map(
            ({
              serviceId,
              requestedHours,
              notes,
            }: {
              serviceId: string;
              requestedHours: number | null;
              notes: string | null;
            }) => ({
              serviceId,
              ...(requestedHours !== null && { requestedHours }),
              ...(notes !== null && { notes }),
            }),
          ),
          ...changes,
        },
      },
    }),
  });

  return read(response, 200);
}

export async function sendDayQuotation(
  bookingId: string,
  eventDayId: string,
  packageFeeMinor?: number,
) {
  const organizerId = (
    await pool.query(
      "select organizer_id from booking_requests where id = $1",
      [bookingId],
    )
  ).rows[0].organizer_id as string;
  const base = `/v1/organizer-operations/inquiries/${bookingId}/quotations`;
  const headers = {
    Cookie: adminCookie,
    "X-Organizer-Id": organizerId,
    "Content-Type": "application/json",
  };

  const prepareDay = async (dayId: string) => {
    const { preparation } = await read(
      await app.request(`${base}/prepare?eventDayId=${dayId}`, { headers }),
      200,
    );

    return preparation;
  };

  const workflowPath = `/v1/organizer-operations/inquiries/${bookingId}/workflow`;
  let workflow = inquiryWorkflowSchema.parse(
    await read(await app.request(workflowPath, { headers }), 200),
  );

  for (const decision of workflow.dayDecisions) {
    if (decision.confirmedAt) continue;

    workflow = inquiryWorkflowSchema.parse(
      await read(
        await app.request(workflowPath, {
          method: "POST",
          headers,
          body: JSON.stringify({
            requestId: randomUUID(),
            expectedRevision: workflow.revision,
            expectedBookingRevision: workflow.bookingRevision,
            action: { kind: "confirm_day", eventDayId: decision.eventDayId },
          }),
        }),
        200,
      ),
    );
  }

  const activeDays = workflow.days
    .filter(({ status }) => status === "requested" || status === "scheduled")
    .map(({ id }) => id);

  for (const dayId of activeDays) {
    const preparation = await prepareDay(dayId);

    const items: any[] = preparation.items.map(
      (entry: { item: any }) => entry.item,
    );

    if (dayId === eventDayId && packageFeeMinor !== undefined) {
      const packageItem = items.find((item: any) => item.type === "package") as
        { fixedPriceMinor: number } | undefined;

      assert.ok(packageItem);
      assert.ok(packageItem.fixedPriceMinor > packageFeeMinor);
      items.push({
        id: randomUUID(),
        type: "discount",
        packageId: null,
        venueId: null,
        serviceId: null,
        name: "Package price adjustment",
        description: null,
        fixedPriceMinor: packageItem.fixedPriceMinor - packageFeeMinor,
        totalHours: null,
        sortOrder: items.length,
      });
    }

    await read(
      await app.request(`${base}/draft`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          eventDayId: dayId,
          expectedScopeRevision: preparation.expectedScopeRevision,
          expectedPricingRevision: preparation.expectedPricingRevision,
          expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
          currentOffer: preparation.currentOffer,
          expectedDraftRevision: preparation.draft?.revision ?? null,
          revisionReason: preparation.currentOffer ? "Quotation update" : null,
          items,
          reviewed: true,
        }),
      }),
      200,
    );
  }

  const days = [];

  for (const dayId of activeDays) {
    const preparation = await prepareDay(dayId);
    assert.ok(preparation.draft);
    const comparison = await read(
      await app.request(`${base}/comparison?eventDayId=${dayId}`, { headers }),
      200,
    );

    days.push({
      eventDayId: dayId,
      expectedDraftRevision: preparation.draft.revision,
      expectedPendingReviewIds: (comparison?.reviews ?? [])
        .filter((review: { status: string }) => review.status === "pending")
        .map((review: { id: string }) => review.id),
    });
  }

  const { quotation } = await read(
    await app.request(`${base}/send`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: randomUUID(),
        days,
        expiryDays: null,
        downPayment: null,
      }),
    }),
    200,
  );

  const dayQuote = quotation.days.find(
    (day: { eventDayId: string }) => day.eventDayId === eventDayId,
  );

  assert.ok(dayQuote);

  return {
    ...quotation,
    items: dayQuote.items,
    totalAmountMinor: dayQuote.totalAmountMinor,
  };
}

export const data = {
  name: "Celebration",
  description: "An elegant celebration with thoughtful details.",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 12000000 },
};

export async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.status === 204 ? null : response.json();
}

export const servicePricing = { pricingMode: "base_excess", basePriceMinor: 50000 };

export const followsService = {
  useStandaloneConfig: true,
  pricingMode: null,
  rateUnit: null,
  basePriceMinor: null,
  includedPax: null,
  includedMinutes: null,
  allowExtraGuests: false,
  extraPaxRateMinor: null,
  allowExtraHours: false,
  extraHourRateMinor: null,
  sortOrder: 0,
};

/** A package's own settings. `base_excess` unless overridden. */
export const ownSettings = {
  ...followsService,
  useStandaloneConfig: false,
  pricingMode: "base_excess",
  basePriceMinor: 0,
};

export type Pinnable = { id: string; serviceVersionId: string };

export const packageService = (service: Pinnable) => ({
  serviceId: service.id,
  serviceVersionId: service.serviceVersionId,
  ...followsService,
});

export async function createService(content: object) {
  return read(
    await call(
      "/admin/services",
      "POST",
      { ...servicePricing, ...content },
      adminCookie,
    ),
    201,
  );
}

export async function uploadCatalogMedia(
  bytes: Uint8Array,
  mime: string,
  cookie = adminCookie,
  organizerSlug?: string,
) {
  const form = new FormData();
  form.set("file", new Blob([Buffer.from(bytes)], { type: mime }), "media");

  return app.request("/v1/admin/catalog-media", {
    method: "POST",
    headers: {
      Cookie: cookie,
      ...(organizerSlug ? { "X-Organizer-Slug": organizerSlug } : {}),
    },
    body: form,
  });
}

export async function mediaStorageRecord(id: string) {
  const result = await pool.query(
    "SELECT id, created_by, storage_key, mime_type, kind FROM media_assets WHERE id=$1",
    [id],
  );
  assert.equal(result.rowCount, 1, `Media asset ${id} is missing`);

  return result.rows[0] as {
    id: string;
    created_by: string | null;
    storage_key: string | null;
    mime_type: string | null;
    kind: string;
  };
}
