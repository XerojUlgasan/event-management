import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const checkout = resolve(
  fileURLToPath(new URL("../../../../", import.meta.url)),
);

const { rooms } = JSON.parse(
  execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
    cwd: checkout,
    encoding: "utf8",
  }),
) as {
  rooms: {
    state: string;
    web: string;
    path: string;
    project: string;
    api: string;
    edge?: string;
  }[];
};

const room = rooms.find(
  (r) =>
    r.state === "ready" &&
    r.path === checkout &&
    process.env.PLAYWRIGHT_TEST_BASE_URL &&
    new URL(r.web).origin ===
      new URL(process.env.PLAYWRIGHT_TEST_BASE_URL).origin &&
    /^room-[a-z0-9-]+$/.test(r.project),
);

if (!room)
  throw new Error(
    "Expiry tests require a ready isolated room for this checkout and PLAYWRIGHT_TEST_BASE_URL",
  );

const project = room.project;
const screenshotDir = process.env.EXPIRY_QA_SCREENSHOTS;

async function capture(page: Page, name: string) {
  if (screenshotDir)
    await page.screenshot({ path: resolve(screenshotDir, name) });
}

const organizerId = randomUUID();

const slug = `expiry-qa-${organizerId}`;

const ownerEmail = fixtures.organizerAdminEmails.dapithapon;

function sql(query: string) {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      `supabase_db_${project}`,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: query, encoding: "utf8" },
  ).trim();
}

function expiry(expired: boolean) {
  sql(
    `insert into organizer_subscriptions (organizer_id,plan_code,expires_at) values ('${organizerId}','starter',now() ${expired ? "-" : "+"} interval '1 day') on conflict (organizer_id) do update set expires_at=excluded.expires_at`,
  );
}

async function hydrate(page: Page) {
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(ownerEmail);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await response).ok()).toBeTruthy();
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const me = await page.request.get("/v1/me");
  expect(
    (await me.json()).organizerMemberships.some(
      (m: { id: string; role: string }) =>
        m.id === organizerId && m.role === "owner",
    ),
  ).toBeTruthy();
}

test.beforeAll(() => {
  sql(
    `insert into organizers (id,slug,name,published_at) values ('${organizerId}','${slug}','Expiry QA Events',now()); insert into organizer_memberships (organizer_id,user_id,role,activated_at) select '${organizerId}',id,'owner',now() from users where email='${ownerEmail}'; insert into packages (organizer_id,slug,name,max_guests,price,published_at) values ('${organizerId}','expiry-package','Expiry QA Package',100,10000,now());`,
  );
});
test.beforeEach(() => expiry(false));
test.afterAll(() => {
  sql(
    `create temporary table qa_guest_ids as select guest_identity_id as id from conversations where organizer_id='${organizerId}' and guest_identity_id is not null; delete from conversations where organizer_id='${organizerId}'; delete from guest_chat_identities where id in (select id from qa_guest_ids); delete from organizer_subscriptions where organizer_id='${organizerId}'; delete from packages where organizer_id='${organizerId}'; delete from organizer_memberships where organizer_id='${organizerId}'; delete from organizers where id='${organizerId}';`,
  );
});
test("published listing closes and reopens", async ({ page }) => {
  await page.goto(`/o/${slug}/packages/expiry-package`);
  await expect(page.getByText("Expiry QA Package").first()).toBeVisible();
  expiry(true);
  await page.reload();
  await expect(page.getByText("Expiry QA Package")).toHaveCount(0);
  await page.goto(`/o/${slug}`);
  await hydrate(page);
  await expect(
    page.getByRole("heading", { name: "Storefront unavailable" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open an existing chat" }).click();
  await expect(
    page
      .getByText("No existing conversation is available for this storefront.")
      .first(),
  ).toBeVisible();
  await capture(page, "unavailable-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "unavailable-mobile.png");
  expiry(false);
  await page.goto(`/o/${slug}/packages/expiry-package`);
  await expect(page.getByText("Expiry QA Package").first()).toBeVisible();
});
test("owner closed and open sections", async ({ page }) => {
  await login(page);
  await page.goto(`/app/organizers/${organizerId}/overview`);
  await expect(page.getByText("Subscription expired")).toHaveCount(0);
  await capture(page, "active-overview-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "active-overview-mobile.png");
  await page.setViewportSize({ width: 1280, height: 720 });
  expiry(true);

  for (const section of [
    "overview",
    "catalog",
    "details",
    "supporting-documents",
  ]) {
    await page.goto(`/app/organizers/${organizerId}/${section}`);
    await expect(page.getByText("Subscription expired").first()).toBeVisible();
    await expect(
      page.getByRole("link", { name: /billing/i }).first(),
    ).toBeVisible();
  }

  await capture(page, "notice-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "notice-mobile.png");
  await page.getByRole("link", { name: "Renew", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/app/organizers/${organizerId}/billing`),
  );

  for (const [section, label] of [
    ["messages", "Messages"],
    ["quotations", "Quotations"],
    ["change-requests", "Change requests"],
    ["calendar", "Schedule"],
    ["billing", "Billing"],
  ]) {
    await page.goto(`/app/organizers/${organizerId}/${section}`);
    await expect(
      page.getByText("Your management sections are unavailable."),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: label, exact: true }).first(),
    ).toBeVisible();
  }

  await capture(page, "open-section-mobile.png");
  await page.setViewportSize({ width: 1280, height: 720 });
  await capture(page, "open-section-desktop.png");
});
test("details draft when expiry occurs during editing", async ({ page }) => {
  page.setDefaultTimeout(5000);
  await login(page);
  await page.goto(`/app/organizers/${organizerId}/details`);
  const intro = page.getByLabel("Short introduction");
  await expect(intro).toBeVisible();
  await intro.fill("Unsaved expiry draft");
  await page.getByLabel("Preferred contact email").fill("owner@example.test");

  if (!(await page.getByLabel("Service area", { exact: true }).isVisible()))
    await page
      .locator("summary")
      .filter({ hasText: "Service coverage" })
      .click();

  await page.getByLabel("Service area", { exact: true }).fill("Metro Manila");
  expiry(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Subscription expired").first()).toBeVisible();
  await expect(intro).toHaveValue("Unsaved expiry draft");
  await page.reload();
  await expect(page.getByText("Subscription expired").first()).toBeVisible();
  await expect(intro).toHaveCount(0);
  expiry(false);
  await page.reload();
  await expect(intro).not.toHaveValue("Unsaved expiry draft");
});
test("open inquiry retains values when term lapses before submission", async ({
  page,
}) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(10000);
  await page.goto("/login");
  await page.getByLabel("Email address").fill(fixtures.customerEmails[0]!);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const loginResponse = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await loginResponse).ok()).toBeTruthy();
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  await page.goto(`/o/${slug}/packages/expiry-package`);
  await hydrate(page);
  await page
    .getByRole("button", { name: "Inquire about this package" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Tell us about your event" });
  await dialog.getByRole("radio", { name: "Wedding" }).check();
  await dialog.getByLabel("Contact name").fill("Expiry Test Buyer");
  await dialog.getByLabel("Phone number").fill("09171234567");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Number of event days").fill("1");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: /^Start date:/ }).click();
  await page
    .getByRole("dialog", { name: "Choose start date" })
    .getByRole("button", { name: "In a week", exact: true })
    .click();
  await page.getByLabel("Start time", { exact: true }).fill("18:00");
  await page.getByLabel("End time", { exact: true }).fill("23:00");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Review request" }).click();
  const review = page.getByRole("dialog", {
    name: "Review your booking request",
  });
  await expect(review).toBeVisible();
  expiry(true);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      /\/v1\/organizers\/[^/]+\/inquiries$/.test(new URL(r.url()).pathname),
  );

  await review.getByRole("button", { name: "Submit Booking Request" }).click();
  expect((await response).status()).toBe(404);
  await expect(
    page.getByText(
      "This organizer is unavailable for new inquiries. Your details are saved.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Contact name")).toHaveValue(
    "Expiry Test Buyer",
  );
  await expect(page.getByLabel("Phone number")).toHaveValue("09171234567");
});
test("guest resumes a started chat after expiry", async ({ page }) => {
  page.setDefaultTimeout(10000);
  await page.goto(`/o/${slug}`);
  await hydrate(page);

  const open = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/guest/conversation",
  );

  await page.getByRole("button", { name: "Chat with us", exact: true }).click();
  expect((await open).ok()).toBeTruthy();
  const box = page.getByRole("textbox", { name: "Your message" });
  await box.fill("Guest message before expiry");

  const sent = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      /\/v1\/guest\/conversations\/[^/]+\/messages$/.test(
        new URL(r.url()).pathname,
      ),
  );

  await page.getByRole("button", { name: "Send message", exact: true }).click();
  expect((await sent).ok()).toBeTruthy();
  expiry(true);
  await page.goto(`/o/${slug}`);
  await hydrate(page);
  await page.getByRole("button", { name: "Open an existing chat" }).click();
  await expect(page.getByText("Guest message before expiry")).toBeVisible();
  await capture(page, "resumed-guest-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "resumed-guest-mobile.png");
  await box.fill("Guest message after expiry");

  const later = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      /\/v1\/guest\/conversations\/[^/]+\/messages$/.test(
        new URL(r.url()).pathname,
      ),
  );

  await page.getByRole("button", { name: "Send message", exact: true }).click();
  expect((await later).ok()).toBeTruthy();
  await expect(page.getByText("Guest message after expiry")).toBeVisible();
});
test("expired legacy organizer uses general footer without closing another storefront", async ({
  page,
}) => {
  const legacy = "00000000-0000-4000-8000-000000000001";
  expect(
    sql(
      `select count(*) from organizer_subscriptions where organizer_id='${legacy}'`,
    ),
  ).toBe("0");

  try {
    sql(
      `insert into organizer_subscriptions (organizer_id,plan_code,expires_at) values ('${legacy}','starter',now()-interval '1 day')`,
    );
    await page.goto("/packages");
    const footer = page.getByRole("contentinfo");
    await expect(
      footer
        .getByRole("navigation", { name: "Footer" })
        .getByRole("link", { name: "Packages" }),
    ).toBeVisible();
    await expect(
      footer.getByRole("heading", { name: "Contact", exact: true }),
    ).toHaveCount(0);
    await footer.scrollIntoViewIfNeeded();
    await capture(page, "expired-amac-footer-desktop.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await footer.scrollIntoViewIfNeeded();
    await capture(page, "expired-amac-footer-mobile.png");
    await page.goto(`/o/${slug}/packages/expiry-package`);
    await expect(page.getByText("Expiry QA Package").first()).toBeVisible();
  } finally {
    sql(`delete from organizer_subscriptions where organizer_id='${legacy}'`);
  }
});
test("Node and Edge agree on expired directory and owner guards", async ({
  page,
}) => {
  await login(page);
  const cookies = await page.context().cookies();

  const session = cookies.find((c) => c.name === "em_session");

  expect(session).toBeTruthy();
  const headers = {
    cookie: `em_session=${session!.value}`,
    "X-Organizer-Slug": slug,
  };
  test.skip(!room.edge, "Requires an Edge-enabled room");
  const node = room.api;
  const edge = `${room.edge}/v1`;
  expiry(true);

  for (const [path, method] of [
    ["/admin/organizer-catalog/packages", "POST"],
    ["/organizer-operations/conversation-inbox", "GET"],
  ] as const) {
    const results = [];

    for (const base of [node, edge]) {
      const res = await page.request.fetch(`${base}${path}`, {
        method,
        headers,
        ...(method === "POST" ? { data: {} } : {}),
      });
      results.push({ status: res.status(), body: await res.json() });
    }

    expect(results[0]).toEqual(results[1]);
    expect(results[0]!.status).toBe(method === "POST" ? 403 : 200);
  }

  const results = [];

  for (const base of [node, edge]) {
    const res = await page.request.get(`${base}/organizer-directory`);
    const data = await res.json();
    results.push({
      status: res.status(),
      present: data.organizers.some((o: { slug: string }) => o.slug === slug),
    });
  }

  expect(results).toEqual([
    { status: 200, present: false },
    { status: 200, present: false },
  ]);
});
