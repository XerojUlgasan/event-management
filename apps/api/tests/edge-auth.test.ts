import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

// Run against `pnpm dev` or `pnpm dev:edge` after building the current bundle.
const api =
  process.env.EDGE_API_URL ?? "http://127.0.0.1:54321/functions/v1/api";

test("only the email and reminder workers remain and require a signed request", async () => {
  for (const path of [
    "/_internal/image-messages",
    "/_internal/catalog-index",
  ]) {
    const response = await fetch(api + path, { method: "POST" });
    assert.equal(response.status, 404);
  }

  for (const path of [
    "/_internal/notification-emails",
    "/_internal/subscription-reminders",
  ]) {
    const response = await fetch(api + path, { method: "POST" });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Invalid worker token" });
  }
});

test("the Edge auth router loads and rejects a missing session", async () => {
  const response = await fetch(`${api}/v1/me`);
  assert.equal(response.status, 401, await response.clone().text());
  assert.deepEqual(await response.json(), { error: "Not signed in" });
});

test("Edge password verification rejects an unknown account without a runtime error", async () => {
  const response = await fetch(`${api}/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: `argon2-edge-${randomUUID()}@example.test`,
      password: "edge-regression-password",
    }),
  });
  assert.equal(response.status, 401, await response.clone().text());
  assert.deepEqual(await response.json(), {
    error: "Incorrect email or password.",
  });
});

test("Edge OpenAPI loads every router including auth", async () => {
  const response = await fetch(`${api}/openapi.json`);
  assert.equal(response.status, 200, await response.clone().text());
  const document = await response.json();
  assert.ok(document.paths["/v1/auth/login"]);
  assert.ok(document.paths["/v1/organizer-onboarding"].get);
  assert.ok(document.paths["/v1/organizer-onboarding/checkout"].post);
  assert.ok(document.paths["/v1/organizer-onboarding/business"].patch);
  assert.deepEqual(document.paths["/v1/webhooks/xendit"].post.security, [
    { XenditCallbackToken: [] },
  ]);
  assert.equal(
    document.components.securitySchemes.XenditCallbackToken.name,
    "x-callback-token",
  );
  assert.equal(document.paths["/v1/admin/ai/documents"], undefined);
  assert.equal(document.paths["/v1/admin/ai/knowledge"], undefined);
  assert.equal(document.paths["/v1/guest/conversation"], undefined);
  const adminBooking = "/v1/admin/booking-requests/{id}";
  assert.ok(document.paths[`${adminBooking}/quotations`].get);
  assert.equal(document.paths[`${adminBooking}/quotations`].post, undefined);
  assert.ok(document.paths[`${adminBooking}/quotations/prepare`].get);
  assert.ok(document.paths[`${adminBooking}/quotations/send`].post);
  assert.equal(document.paths[`${adminBooking}/addons`], undefined);
  assert.equal(document.paths[`${adminBooking}/addons/{addonId}`], undefined);
  assert.equal(document.paths[`${adminBooking}/package`].post, undefined);
  const inquiry = "/v1/organizer-operations/inquiries/{id}";
  const quotes = `${inquiry}/quotations`;

  for (const suffix of ["draft", "send", "keep"])
    assert.ok(document.paths[`${quotes}/${suffix}`].post);

  function queryParameters(path: string) {
    const parameters: { in: string; name: string; required: boolean }[] =
      document.paths[path].get.parameters;

    return parameters.filter((param) => param.in === "query");
  }

  for (const path of [
    quotes,
    `${adminBooking}/quotations`,
    "/v1/booking-requests/{id}/quotations",
  ]) {
    const params = queryParameters(path);
    assert.equal(
      params.some(({ name }) => name === "eventDayId"),
      false,
      path,
    );
    assert.ok(
      params.some(({ name, required }) => name === "quotationId" && !required),
      path,
    );
  }

  for (const path of [
    `${quotes}/prepare`,
    `${quotes}/comparison`,
    `${adminBooking}/quotations/prepare`,
    `${adminBooking}/package`,
  ]) {
    assert.ok(
      queryParameters(path).some(
        ({ name, required }) => name === "eventDayId" && required,
      ),
      path,
    );
  }

  const confirm = document.paths[`${inquiry}/confirmation`].post;
  const body = confirm.requestBody.content["application/json"].schema;
  assert.deepEqual(body.required, ["quotationId"]);
  assert.equal(body.properties.eventDayId, undefined);
  assert.equal(body.properties.acknowledgedDailyCapacity.items.type, "string");
  const conflict = confirm.responses[409].content["application/json"].schema;
  assert.ok(
    conflict.properties.dailyCapacity.items.required.includes(
      "acknowledgement",
    ),
  );

  assert.equal(
    document.paths[`${adminBooking}/custom-package/addons/{addonId}`],
    undefined,
  );
  assert.ok(document.paths["/v1/booking-requests/{id}/quotations"]);
  assert.equal(document.paths["/v1/admin/quotations/{id}/send"], undefined);
  assert.equal(document.paths["/v1/quotations/{id}/accept"], undefined);
  assert.equal(document.paths["/v1/quotations/{id}/revision"], undefined);
  assert.equal(document.paths["/v1/admin/quotations/{id}/revision"], undefined);
  const quotation =
    document.paths["/v1/quotations/{id}"].get.responses[200].content[
      "application/json"
    ].schema.properties.quotation;
  assert.deepEqual(quotation.properties.status.enum, [
    "sent",
    "superseded",
    "outdated",
  ]);
  assert.equal(quotation.properties.eventDayId, undefined);
  assert.ok(quotation.required.includes("days"));
  assert.ok(quotation.properties.days.items.required.includes("eventDayId"));
  assert.equal("acceptedAt" in quotation.properties, false);
  assert.equal(quotation.required.includes("acceptedAt"), false);
});

test("Edge protects every Starter onboarding route with the account session", async () => {
  for (const [method, path] of [
    ["GET", "/organizer-onboarding"],
    ["POST", "/organizer-onboarding/checkout"],
    ["PATCH", "/organizer-onboarding/business"],
  ]) {
    const response = await fetch(`${api}/v1${path}`, { method });
    assert.equal(response.status, 401, await response.clone().text());
  }
});

test("Edge loads nested and top-level quotation/private package routes with authentication", async () => {
  const id = randomUUID();

  for (const path of [
    `/admin/booking-requests/${id}/quotations`,
    `/admin/booking-requests/${id}/quotations/prepare`,
    `/booking-requests/${id}/quotations`,
    `/admin/booking-requests/${id}/package`,
    `/quotations/${id}`,
  ]) {
    const response = await fetch(`${api}/v1${path}`);
    assert.equal(
      response.status,
      401,
      `${path}: ${await response.clone().text()}`,
    );
  }
});

test("Edge protects quotation delivery and daily review and draft changes", async () => {
  const id = randomUUID();
  const daily = `/organizer-operations/inquiries/${id}/quotations`;

  for (const [method, path] of [
    ["POST", `/admin/booking-requests/${id}/quotations/send`],
    ["POST", `${daily}/draft`],
    ["POST", `${daily}/keep`],
    ["GET", `${daily}/comparison`],
    ["PATCH", `/admin/booking-requests/${id}/custom-package`],
  ]) {
    const response = await fetch(`${api}/v1${path}`, { method });
    assert.equal(
      response.status,
      401,
      `${path}: ${await response.clone().text()}`,
    );
  }
});
