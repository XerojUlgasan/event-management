import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

let server, quotations, confirmation, latest;
const originalFetch = globalThis.fetch;

const calls = [];

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    server: { middlewareMode: true },
    appType: "custom",
  });
  quotations = await server.ssrLoadModule(
    "/src/lib/data/quotations/quotations.ts",
  );
  confirmation = await server.ssrLoadModule(
    "/src/lib/data/booking-requests/inquiry-confirmation.ts",
  );
  latest = await server.ssrLoadModule(
    "/src/lib/services/quotations/latest-sent-quotation.ts",
  );
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), ...init });

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
});

test("latest offer never returns another booking", async () => {
  let options;

  const result = await latest.getLatestSentQuotation(
    "booking",
    false,
    async (_id, _admin, input) => {
      options = input;

      return { currentOffer: { bookingRequestId: "other" } };
    },
  );

  assert.equal(options, undefined);
  assert.equal(result, null);
});
after(async () => {
  globalThis.fetch = originalFetch;
  await server.close();
});

test("daily read routes carry the selected day and organizer scope", async () => {
  calls.length = 0;
  await quotations.getQuotations("inquiry/1", true, {
    organizerId: "org-1",
    cursor: "next",
  });
  await quotations.prepareQuotation("inquiry/1", "day-2", "org-1");
  await quotations.getQuotationComparison("org-1", "inquiry/1", "day-2");
  await confirmation.getInquiryConfirmation("org-1", "inquiry/1", "day-2");
  assert.deepEqual(
    calls.map((call) => new URL(call.url).pathname),
    [
      "/v1/organizer-operations/inquiries/inquiry%2F1/quotations",
      "/v1/organizer-operations/inquiries/inquiry%2F1/quotations/prepare",
      "/v1/organizer-operations/inquiries/inquiry%2F1/quotations/comparison",
      "/v1/organizer-operations/inquiries/inquiry%2F1/confirmation",
    ],
  );

  for (const call of calls) {
    assert.equal(
      new URL(call.url).searchParams.get("eventDayId"),
      call === calls[0] ? null : "day-2",
    );
    assert.equal(call.method, "GET");
    assert.equal(call.headers["X-Organizer-Id"], "org-1");
  }

  assert.equal(new URL(calls[0].url).searchParams.get("cursor"), "next");
});

test("keep and confirm submit the exact day and quotation", async () => {
  calls.length = 0;
  const keep = {
    eventDayId: "day-2",
    quotationId: "quote-3",
    expectedQuotationUpdatedAt: "revision",
    expectedPendingReviewIds: ["review-1"],
  };
  await quotations.keepQuotation("org-1", "inquiry-1", keep);
  await confirmation.confirmInquiry("org-1", "inquiry-1", {
    eventDayId: "day-2",
    quotationId: "quote-3",
  });
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST", "POST"],
  );
  assert.deepEqual(JSON.parse(calls[0].body), keep);
  assert.deepEqual(JSON.parse(calls[1].body), {
    eventDayId: "day-2",
    quotationId: "quote-3",
  });
});
