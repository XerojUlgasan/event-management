import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { dailyCapacityAcknowledgement } from "@event-management/contracts/daily-capacity";
import { confirmInquirySchema } from "@event-management/contracts/inquiry-confirmation";
import { createBookingRequestSchema } from "@event-management/contracts/booking-requests";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { matchRouteFamily } from "../src/edge/match-route.js";
import {
  inquiryBodyLimit,
  messageBodyLimit,
  MESSAGE_UPLOAD_BODY_LIMIT_BYTES,
  bookingBodyLimit,
  INQUIRY_CONFIRMATION_JSON_BODY_LIMIT_BYTES,
  ORGANIZER_INQUIRY_JSON_BODY_LIMIT_BYTES,
  BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  CATALOG_JSON_BODY_LIMIT_BYTES,
  QUOTATION_JSON_BODY_LIMIT_BYTES,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../src/constants/http.js";

test("manual booking submissions have room for service selections and UTF-8 notes", () => {
  assert.equal(
    bookingBodyLimit("/v1/booking-requests"),
    BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  );
  assert.equal(
    bookingBodyLimit("/booking-requests"),
    BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  );
  assert.equal(
    bookingBodyLimit("/v1/booking-requests/id/requested-day-times"),
    SMALL_JSON_BODY_LIMIT_BYTES,
  );
});

test("both intake contracts fit a dated plan larger than the old manual cap", () => {
  const services = Array.from({ length: 100 }, (_, index) => ({
    serviceId: randomUUID(),
    notes: "音".repeat(230) + index,
  }));

  const input = {
    contactName: "Test Customer",
    phoneNumber: "09171234567",
    eventType: "Birthday",
    timeZone: "Asia/Manila",
    submissionKey: randomUUID(),
    requestedDays: [{ date: "2030-01-01", services }],
  };
  const manual = createBookingRequestSchema.parse(input);
  const organizer = organizerInquirySchema.parse(input);

  assert.ok(Buffer.byteLength(JSON.stringify(manual)) > 64 * 1024);
  assert.ok(
    Buffer.byteLength(JSON.stringify(manual)) <
      BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  );
  assert.ok(
    Buffer.byteLength(JSON.stringify(organizer)) <
      ORGANIZER_INQUIRY_JSON_BODY_LIMIT_BYTES,
  );
  assert.equal(
    BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
    ORGANIZER_INQUIRY_JSON_BODY_LIMIT_BYTES,
  );
});

test("Node and Edge path policies accept the cap and reject the first extra byte", async () => {
  for (const prefix of ["/v1", ""]) {
    for (const [route, capFor] of [
      ["/booking-requests", bookingBodyLimit],
      ["/organizer-operations/inquiries/id/workflow", inquiryBodyLimit],
      ["/organizer-operations/inquiries/id/confirmation", inquiryBodyLimit],
      ["/organizer-operations/inquiries/id/quotations/send", inquiryBodyLimit],
    ] as const) {
      const path = prefix + route;
      const maxSize = capFor(path);

      const app = new Hono().post(path, bodyLimit({ maxSize }), async (c) => {
        await c.req.json();

        return c.body(null, 204);
      });

      const request = (bytes: number) =>
        app.request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '"' + "a".repeat(bytes - 2) + '"',
        });

      assert.equal((await request(maxSize)).status, 204, path);
      assert.equal((await request(maxSize + 1)).status, 413, path);
    }
  }
});

test("route families follow the longest owned prefix", () => {
  assert.equal(matchRouteFamily("/v1/ai/agent-profile"), null);
  assert.equal(matchRouteFamily("/v1/admin/ai/agent-settings"), null);
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledge"), null);
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledge/search"), null);
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledge/package/id"), null);
  assert.equal(matchRouteFamily("/v1/admin/ai/documents"), null);
  assert.equal(matchRouteFamily("/v1/admin/ai/documents/id/retry"), null);
  assert.equal(matchRouteFamily("/v1/health"), "health");
  assert.equal(matchRouteFamily("/v1/webhooks/xendit"), "webhooks");
  assert.equal(matchRouteFamily("/v1/organizer-directory"), "platform");
  assert.equal(
    matchRouteFamily("/v1/organizers/alpha/inquiries"),
    "organizers",
  );
  assert.equal(
    matchRouteFamily("/v1/organizer-workspaces/alpha/conversations"),
    "organizers",
  );
  assert.equal(
    matchRouteFamily("/v1/public/organizers/alpha/details"),
    "organizers",
  );
  assert.equal(
    matchRouteFamily("/v1/organizer-workspaces/alpha/details"),
    "organizers",
  );
  assert.equal(matchRouteFamily("/v1/me"), "auth");
  assert.equal(matchRouteFamily("/v1/auth/login"), "auth");
  assert.equal(matchRouteFamily("/v1/messages"), "messages");
  assert.equal(matchRouteFamily("/v1/admin/conversations/abc"), "messages");
  assert.equal(matchRouteFamily("/v1/admin/users"), "users");
  assert.equal(matchRouteFamily("/v1/admin/packages/pkg"), "packages");
  assert.equal(matchRouteFamily("/v1/packages"), "packages");

  for (const path of [
    "showcase-media",
    "showcases",
    "showcases/item",
    "showcases/item/publish",
    "showcases/item/unpublish",
  ]) {
    assert.equal(
      matchRouteFamily("/v1/admin/organizer-catalog/" + path),
      "showcase",
    );
  }

  assert.equal(matchRouteFamily("/v1/admin/organizer-catalog"), "venues");
  assert.equal(
    matchRouteFamily("/v1/admin/organizer-catalog/packages"),
    "packages",
  );
  assert.equal(
    matchRouteFamily("/v1/admin/organizer-catalog/packages/pkg"),
    "packages",
  );
  assert.equal(
    matchRouteFamily("/v1/admin/organizer-catalog/services"),
    "services",
  );
  assert.equal(
    matchRouteFamily("/v1/admin/organizer-catalog/services/svc"),
    "services",
  );
  assert.equal(
    matchRouteFamily("/v1/admin/booking-requests/calendar"),
    "booking-requests",
  );
  assert.equal(
    matchRouteFamily("/v1/booking-requests/mine"),
    "booking-requests",
  );
  assert.equal(
    matchRouteFamily("/v1/admin/booking-requests/id/quotations"),
    "booking-requests",
  );
  assert.equal(
    matchRouteFamily("/v1/booking-requests/id/quotations"),
    "booking-requests",
  );
  assert.equal(
    matchRouteFamily("/v1/admin/booking-requests/id/quotations/send"),
    "booking-requests",
  );
  assert.equal(matchRouteFamily("/v1/quotations/id"), "booking-requests");
  assert.equal(matchRouteFamily("/v1/admin/catalog-media"), "catalog-media");
  assert.equal(matchRouteFamily("/v1/catalog-media/asset"), "catalog-media");
  assert.equal(matchRouteFamily("/v1/services/svc"), "services");
});

test("private custom package payloads use the catalog cap in either runtime path format", () => {
  assert.equal(
    bookingBodyLimit("/v1/admin/booking-requests/id/custom-package"),
    CATALOG_JSON_BODY_LIMIT_BYTES,
  );
  assert.equal(
    bookingBodyLimit("/admin/booking-requests/id/custom-package"),
    CATALOG_JSON_BODY_LIMIT_BYTES,
  );
  assert.equal(
    bookingBodyLimit("/admin/booking-requests/id/status"),
    SMALL_JSON_BODY_LIMIT_BYTES,
  );
});

test("unknown paths and near-miss prefixes stay unmatched", () => {
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledgeable"), null);
  assert.equal(matchRouteFamily("/v1/healthcheck"), null);
  assert.equal(matchRouteFamily("/v1/admin"), null);
  assert.equal(matchRouteFamily("/v1/media"), null);
  assert.equal(matchRouteFamily("/openapi.json"), null);
  assert.equal(matchRouteFamily("/v1/admin/quotations/id/send"), null);
});

test("quotation delivery keeps the full item-list cap in Node and Edge", () => {
  assert.equal(
    bookingBodyLimit("/v1/admin/booking-requests/id/quotations/send"),
    QUOTATION_JSON_BODY_LIMIT_BYTES,
  );
  assert.equal(
    bookingBodyLimit("/admin/booking-requests/id/quotations/send"),
    QUOTATION_JSON_BODY_LIMIT_BYTES,
  );
});

test("package attachment uses the booking route family and small body cap", () => {
  assert.equal(
    matchRouteFamily("/v1/admin/booking-requests/id/package"),
    "booking-requests",
  );
  assert.equal(
    bookingBodyLimit("/v1/admin/booking-requests/id/package"),
    SMALL_JSON_BODY_LIMIT_BYTES,
  );
});

test("message image reads and multipart send caps agree in Node and Edge paths", () => {
  assert.equal(matchRouteFamily("/v1/message-images/id"), "message-images");
  assert.equal(
    matchRouteFamily("/v1/catalog-media/media-id/messages/message-id"),
    "catalog-media",
  );

  for (const path of [
    "/v1/messages/conversation/messages",
    "/messages/conversation/messages",
    "/v1/admin/conversations/id/messages",
    "/guest/conversations/id/messages",
  ]) {
    assert.equal(
      messageBodyLimit(path, "multipart/form-data; boundary=test"),
      MESSAGE_UPLOAD_BODY_LIMIT_BYTES,
    );
    assert.equal(
      messageBodyLimit(path, "application/json"),
      SMALL_JSON_BODY_LIMIT_BYTES,
    );
  }

  assert.equal(
    messageBodyLimit("/guest/conversations/id/claim", "multipart/form-data"),
    SMALL_JSON_BODY_LIMIT_BYTES,
  );
});

test("large whole-booking acknowledgements fit both confirmation paths", () => {
  const confirmation = confirmInquirySchema.parse({
    quotationId: randomUUID(),
    acknowledgedDailyCapacity: Array.from({ length: 300 }, () =>
      dailyCapacityAcknowledgement({
        venueId: randomUUID(),
        date: "2027-04-10",
        count: 3,
        limit: 3,
        projectedCount: 4,
      }),
    ),
  });

  const bodyBytes = Buffer.byteLength(JSON.stringify(confirmation));
  assert.ok(bodyBytes > SMALL_JSON_BODY_LIMIT_BYTES);

  const largest = confirmInquirySchema.parse({
    quotationId: confirmation.quotationId,
    acknowledgedDailyCapacity: Array(1000).fill("\u0001".repeat(300)),
  });
  const escapedBytes = Buffer.byteLength(JSON.stringify(largest));

  assert.equal(
    confirmInquirySchema.safeParse({
      ...confirmation,
      eventDayId: randomUUID(),
    }).success,
    false,
  );
  assert.equal(
    confirmInquirySchema.safeParse({
      ...confirmation,
      budgetRevision: "a".repeat(64),
    }).success,
    false,
  );

  for (const prefix of ["/v1", ""]) {
    const path = prefix + "/organizer-operations/inquiries/id";

    const cap = inquiryBodyLimit(path + "/confirmation");
    assert.equal(cap, INQUIRY_CONFIRMATION_JSON_BODY_LIMIT_BYTES);
    assert.ok(bodyBytes <= cap);
    assert.ok(escapedBytes <= cap);
    assert.equal(
      inquiryBodyLimit(path + "/clear-wait"),
      SMALL_JSON_BODY_LIMIT_BYTES,
    );

    assert.equal(
      inquiryBodyLimit(path + "/quotations/draft"),
      QUOTATION_JSON_BODY_LIMIT_BYTES,
    );
    assert.equal(
      inquiryBodyLimit(path + "/quotations/send"),
      QUOTATION_JSON_BODY_LIMIT_BYTES,
    );
  }
});
