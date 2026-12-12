import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { confirmInquirySchema } from "@event-management/contracts/inquiry-confirmation";
import { matchRouteFamily } from "../src/edge/match-route.js";
import {
  inquiryBodyLimit,
  messageBodyLimit,
  MESSAGE_UPLOAD_BODY_LIMIT_BYTES,
  bookingBodyLimit,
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

test("storefront service notes fit within the authenticated inquiry body limit", () => {
  const services = Array.from({ length: 100 }, (_, index) => ({
    customName: "Service " + index,
    notes: "A" + "\u0001".repeat(3999),
  }));

  const size = Buffer.byteLength(JSON.stringify({ services }));
  assert.ok(size > BOOKING_CREATE_JSON_BODY_LIMIT_BYTES);
  assert.ok(size < ORGANIZER_INQUIRY_JSON_BODY_LIMIT_BYTES);
});

test("route families follow the longest owned prefix", () => {
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledge"), "ai");
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledge/search"), "ai");
  assert.equal(matchRouteFamily("/v1/admin/ai/knowledge/package/id"), "ai");
  assert.equal(matchRouteFamily("/v1/admin/ai/documents"), "ai");
  assert.equal(matchRouteFamily("/v1/admin/ai/documents/id/retry"), "ai");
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

test("private canvas payloads use the catalog cap in either runtime path format", () => {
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

test("confirmation caps fit maximum UTF-8 and JSON-escaped tasks in both runtime path formats", () => {
  const full = confirmInquirySchema.parse({
    quotationId: randomUUID(),
    ruleRevision: randomUUID(),
    evidence: "証".repeat(2000),
    tasks: Array.from({ length: 30 }, () => ({
      action: "準".repeat(500),
      dueOn: "2099-07-10",
    })),
  });

  const json = JSON.stringify(full);
  const encoded = Buffer.byteLength(json);
  const escaped = json
    .replaceAll("準", String.raw`\u6e96`)
    .replaceAll("証", String.raw`\u8a3c`);
  assert.deepEqual(JSON.parse(escaped), full);
  assert.ok(encoded > SMALL_JSON_BODY_LIMIT_BYTES);

  for (const prefix of ["/v1", ""]) {
    const path = prefix + "/organizer-operations/inquiries/id";
    assert.ok(
      Buffer.byteLength(escaped) <= inquiryBodyLimit(path + "/confirmation"),
    );
    assert.equal(
      inquiryBodyLimit(path + "/confirmation/rule"),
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
