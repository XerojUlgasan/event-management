import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page, type Browser } from "@playwright/test";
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

/** The unavailable page checks for a chat before offering to open it. */
function existingChatLookup(page: Page, pathname: string) {
  return page.waitForResponse((r) => new URL(r.url()).pathname === pathname);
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

  const chats = () =>
    sql(
      `select count(*) from conversations where organizer_id='${organizerId}'`,
    );

  const before = chats();
  const lookup = existingChatLookup(page, "/v1/guest/conversation");
  await page.goto(`/o/${slug}`);
  await hydrate(page);
  await expect(
    page.getByRole("heading", { name: "Storefront unavailable" }),
  ).toBeVisible();
  expect((await lookup).status()).toBe(404);
  await expect(
    page.getByRole("link", { name: "Find an organizer" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open an existing chat" }),
  ).toHaveCount(0);
  expect(chats()).toBe(before);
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
  await expect(
    page.locator(".organizer-overview .overview-loading"),
  ).toHaveCount(0);
  await expect(
    page.locator(".organizer-overview .overview-charts"),
  ).toBeVisible();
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
test("catalog draft is retained when a subscription expires while editing", async ({
  page,
}) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(10000);
  const target = sql(
    "select id from organizers where slug='dapithapon-coastal-events'",
  );
  const original = sql(
    `select coalesce(expires_at::text,'NULL') from organizer_subscriptions where organizer_id='${target}'`,
  );

  const set = (closed: boolean) =>
    sql(
      `insert into organizer_subscriptions (organizer_id,plan_code,expires_at) values ('${target}','starter',now() ${closed ? "-" : "+"} interval '1 day') on conflict (organizer_id) do update set expires_at=excluded.expires_at`,
    );

  try {
    set(false);
    await login(page);
    await page.goto(`/app/organizers/${target}/catalog`);
    await page
      .getByRole("button", { name: "Edit Dapithapon Sunset Dinner Reception" })
      .click();
    const editor = page.getByRole("dialog", { name: "Package editor" });
    const name = editor.getByLabel("Package name");
    await expect(name).toBeVisible();
    await name.fill("Unsaved catalog expiry draft");
    set(true);

    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        /\/admin\/organizer-catalog\/packages\//.test(
          new URL(r.url()).pathname,
        ),
    );

    await editor.getByRole("button", { name: "Save changes" }).click();
    const response = await saved;
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe("subscription_expired");
    await expect(page.getByText("Subscription expired").first()).toBeVisible();

    const retained = await page
      .locator("input")
      .evaluateAll((nodes) =>
        nodes.some(
          (n) =>
            (n as HTMLInputElement).value === "Unsaved catalog expiry draft",
        ),
      );

    expect(retained).toBe(true);
    await page.reload();
    await expect(page.getByText("Subscription expired").first()).toBeVisible();
    await expect(name).toHaveCount(0);
    set(false);
    await page.reload();
    await page
      .getByRole("button", { name: "Edit Dapithapon Sunset Dinner Reception" })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: "Package editor" })
        .getByLabel("Package name"),
    ).toHaveValue("Dapithapon Sunset Dinner Reception");
  } finally {
    if (!original)
      sql(`delete from organizer_subscriptions where organizer_id='${target}'`);
    else
      sql(
        `update organizer_subscriptions set expires_at=${original === "NULL" ? "NULL" : "'" + original + "'::timestamptz"} where organizer_id='${target}'`,
      );
  }
});
test("catalog photo upload is refused after expiry", async ({ page }) => {
  test.setTimeout(60000);
  const target = sql(
    "select id from organizers where slug='dapithapon-coastal-events'",
  );
  const original = sql(
    `select coalesce(expires_at::text,'NULL') from organizer_subscriptions where organizer_id='${target}'`,
  );

  const set = (closed: boolean) =>
    sql(
      `insert into organizer_subscriptions (organizer_id,plan_code,expires_at) values ('${target}','starter',now() ${closed ? "-" : "+"} interval '1 day') on conflict (organizer_id) do update set expires_at=excluded.expires_at`,
    );

  try {
    set(false);
    await login(page);
    await page.goto(`/app/organizers/${target}/catalog`);
    await page
      .getByRole("button", { name: "Edit Dapithapon Sunset Dinner Reception" })
      .click();
    const editor = page.getByRole("dialog", { name: "Package editor" });
    await expect(editor.getByLabel("Package name")).toBeVisible();
    set(true);

    const upload = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/admin/catalog-media"),
    );

    await editor
      .getByLabel("Choose photos")
      .setInputFiles(
        fileURLToPath(
          new URL("../../public/images/wedding.jpg", import.meta.url),
        ),
      );
    const response = await upload;
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe("subscription_expired");
    await expect(page.getByText("Subscription expired").first()).toBeVisible();
  } finally {
    if (!original)
      sql(`delete from organizer_subscriptions where organizer_id='${target}'`);
    else
      sql(
        `update organizer_subscriptions set expires_at=${original === "NULL" ? "NULL" : "'" + original + "'::timestamptz"} where organizer_id='${target}'`,
      );
  }
});
test("renewal restores Dapithapon without changing publishing settings", async ({
  page,
}) => {
  test.setTimeout(60000);
  const target = sql(
    "select id from organizers where slug='dapithapon-coastal-events'",
  );
  const original = sql(
    `select coalesce(expires_at::text,'NULL') from organizer_subscriptions where organizer_id='${target}'`,
  );

  const set = (closed: boolean) =>
    sql(
      `insert into organizer_subscriptions (organizer_id,plan_code,expires_at) values ('${target}','starter',now() ${closed ? "-" : "+"} interval '1 day') on conflict (organizer_id) do update set expires_at=excluded.expires_at`,
    );

  const snapshot = () =>
    sql(
      `select json_build_object('organizer',(select row_to_json(t) from (select published_at from organizers where id='${target}') t),'packages',(select json_agg(t order by id) from (select id,published_at,archived_at from packages where organizer_id='${target}') t),'services',(select json_agg(t order by id) from (select id,published_at,archived_at from services where organizer_id='${target}') t),'venues',(select json_agg(t order by id) from (select id,published_at,archived_at from venues where organizer_id='${target}') t))`,
    );

  const paymentId = randomUUID();

  try {
    set(false);
    const before = snapshot();
    await login(page);
    set(true);
    sql(
      `insert into organizer_subscription_payments (id,subscription_id,plan_code,amount_centavos,currency,status,checkout_expires_at) select '${paymentId}',id,'starter',49950,'PHP','pending',now()+interval '1 hour' from organizer_subscriptions where organizer_id='${target}'`,
    );
    await page.goto("/o/dapithapon-coastal-events");
    await expect(
      page.getByRole("heading", { name: "Storefront unavailable" }),
    ).toBeVisible();
    await page.goto(`/app/organizers/${target}/catalog`);
    await expect(page.getByText("Subscription expired").first()).toBeVisible();
    set(false);
    await page.goto("/o/dapithapon-coastal-events");
    await expect(
      page.getByText("Dapithapon Coastal Events").first(),
    ).toBeVisible();
    await page.goto(
      "/o/dapithapon-coastal-events/packages/dapithapon-sunset-dinner-reception",
    );
    await expect(
      page.getByText("Dapithapon Sunset Dinner Reception").first(),
    ).toBeVisible();
    await page.goto(`/app/organizers/${target}/catalog`);
    await expect(
      page.getByRole("button", {
        name: "Edit Dapithapon Sunset Dinner Reception",
      }),
    ).toBeVisible();
    await page.goto(`/app/organizers/${target}`);
    await expect(page.getByText("Subscription expired")).toHaveCount(0);
    expect(snapshot()).toBe(before);
  } finally {
    sql(`delete from organizer_subscription_payments where id='${paymentId}'`);

    if (!original)
      sql(`delete from organizer_subscriptions where organizer_id='${target}'`);
    else
      sql(
        `update organizer_subscriptions set expires_at=${original === "NULL" ? "NULL" : "'" + original + "'::timestamptz"} where organizer_id='${target}'`,
      );
  }
});

type BookingFixture = {
  page: Page;
  buyer: Page;
  stranger: Page;
  target: string;
  bookingId: string;
  conversationId: string;
  emptyId: string;
  dayId: string;
  ids: { pkg: string; service: string; venue: string };
};

async function withBookingFixture(
  {
    page,
    browser,
    baseURL,
  }: { page: Page; browser: Browser; baseURL?: string },
  run: (fixture: BookingFixture) => Promise<void>,
) {
  page.setDefaultTimeout(10000);
  const target = sql(
    "select id from organizers where slug='dapithapon-coastal-events'",
  );
  const original = sql(
    `select coalesce(expires_at::text,'NULL') from organizer_subscriptions where organizer_id='${target}'`,
  );

  const set = (closed: boolean) =>
    sql(
      `insert into organizer_subscriptions (organizer_id,plan_code,expires_at) values ('${target}','starter',now() ${closed ? "-" : "+"} interval '1 day') on conflict (organizer_id) do update set expires_at=excluded.expires_at`,
    );

  const ids = JSON.parse(
    sql(
      `select json_build_object('pkg',(select id from packages where organizer_id='${target}' and thumbnail_media_id is not null and published_at is not null limit 1),'service',(select id from services where organizer_id='${target}' and thumbnail_media_id is not null and published_at is not null limit 1),'venue',(select id from venues where organizer_id='${target}' and thumbnail_media_id is not null and published_at is not null limit 1))`,
    ),
  ) as { pkg: string; service: string; venue: string };
  const buyerContext = await browser.newContext({ baseURL });
  const buyer = await buyerContext.newPage();
  const strangerContext = await browser.newContext({ baseURL });
  const stranger = await strangerContext.newPage();
  let emptyId = "";
  let bookingId = "";
  let conversationId = "";

  try {
    set(false);
    await login(page);
    await buyer.goto("/login");
    await buyer.getByLabel("Email address").fill(fixtures.customerEmails[0]!);
    await buyer.getByLabel("Password", { exact: true }).fill(fixtures.password);

    const loginResponse = buyer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/v1/auth/login",
    );

    await buyer.getByRole("button", { name: "Sign in", exact: true }).click();
    expect((await loginResponse).ok()).toBeTruthy();
    await buyer.waitForURL((u) => u.pathname.startsWith("/app/"));
    await stranger.goto("/login");
    await stranger
      .getByLabel("Email address")
      .fill(fixtures.customerEmails[1]!);
    await stranger
      .getByLabel("Password", { exact: true })
      .fill(fixtures.password);

    const strangerLogin = stranger.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/v1/auth/login",
    );

    await stranger
      .getByRole("button", { name: "Sign in", exact: true })
      .click();
    expect((await strangerLogin).ok()).toBeTruthy();
    await stranger.waitForURL((u) => u.pathname.startsWith("/app/"));
    const blank = await stranger.request.post("/v1/messages/conversations", {
      data: { organizerSlug: "dapithapon-coastal-events" },
    });
    expect(blank.status()).toBe(201);
    emptyId = (await blank.json()).conversation.id;
    const created = await buyer.request.post(
      `/v1/organizers/${target}/inquiries`,
      {
        data: {
          submissionKey: randomUUID(),
          eventType: "Anniversary",
          contactName: `Expiry QA ${randomUUID()}`,
          phoneNumber: "09171234567",
          timeZone: "Asia/Manila",
          requestedDays: [
            {
              date: "2099-07-08",
              startsAt: "2099-07-08T02:00:00Z",
              endsAt: "2099-07-08T05:00:00Z",
              guestCount: 40,
              packageId: ids.pkg,
              venueId: ids.venue,
              services: [{ serviceId: ids.service, requestedHours: 3 }],
            },
          ],
        },
      },
    );
    expect(created.status()).toBe(201);
    const body = await created.json();
    bookingId = body.inquiryId;
    conversationId = body.conversationId;
    const read = await buyer.request.get(`/v1/booking-requests/${bookingId}`);
    expect(read.status()).toBe(200);
    const booking = (await read.json()).bookingRequest;
    const dayId = booking.eventDays[0].id;
    const headers = { "X-Organizer-Slug": "dapithapon-coastal-events" };
    const inquiry = `/v1/organizer-operations/inquiries/${bookingId}`;
    const planned = await page.request.get(`${inquiry}/workflow`, { headers });
    expect(planned.status()).toBe(200);
    const { revision, bookingRevision } = await planned.json();
    const confirmed = await page.request.post(`${inquiry}/workflow`, {
      headers,
      data: {
        requestId: randomUUID(),
        expectedRevision: revision,
        expectedBookingRevision: bookingRevision,
        action: { kind: "confirm_day", eventDayId: dayId },
      },
    });
    expect(confirmed.status()).toBe(200);
    const path = `${inquiry}/quotations`;
    const prepResponse = await page.request.get(
      `${path}/prepare?eventDayId=${dayId}`,
      { headers },
    );
    expect(prepResponse.status()).toBe(200);
    const preparation = (await prepResponse.json()).preparation;

    const draftResponse = await page.request.post(`${path}/draft`, {
      headers,
      data: {
        eventDayId: dayId,
        expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
        expectedDraftRevision: preparation.draft?.revision ?? null,
        expectedPricingRevision: preparation.expectedPricingRevision,
        expectedScopeRevision: preparation.expectedScopeRevision,
        currentOffer: preparation.currentOffer,
        revisionReason: null,
        terms: null,
        items: preparation.items.map(({ item }: { item: unknown }) => item),
        reviewed: true,
      },
    });

    expect(draftResponse.status()).toBe(200);
    const draft = (await draftResponse.json()).draft;
    const send = await page.request.post(`${path}/send`, {
      headers,
      data: {
        requestId: randomUUID(),
        days: [
          {
            eventDayId: dayId,
            expectedDraftRevision: draft.revision,
            expectedPendingReviewIds: [],
          },
        ],
        terms: null,
        expiryDays: null,
        downPayment: null,
      },
    });
    expect(send.status()).toBe(200);
    set(true);
    await run({
      page,
      buyer,
      stranger,
      target,
      bookingId,
      conversationId,
      emptyId,
      dayId,
      ids,
    });
  } finally {
    await buyerContext.close();
    await strangerContext.close();

    if (emptyId) sql(`delete from conversations where id='${emptyId}'`);

    // Sent quotation history is immutable; this booking stays in the disposable room database.
    if (!original)
      sql(`delete from organizer_subscriptions where organizer_id='${target}'`);
    else
      sql(
        `update organizer_subscriptions set expires_at=${original === "NULL" ? "NULL" : "'" + original + "'::timestamptz"} where organizer_id='${target}'`,
      );
  }
}

test("Node and Edge agree for expired booking workflows", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  await withBookingFixture(
    { page, browser, baseURL },
    async ({
      page,
      buyer,
      stranger,
      target,
      bookingId,
      conversationId,
      emptyId,
      ids,
    }) => {
      test.skip(!room.edge, "Requires Edge runtime");
      const edgeBase = `${room.edge}/v1`;
      const nodeBase = room.api;

      const buyerToken = (await buyer.context().cookies()).find(
        (c) => c.name === "em_session",
      )!.value;

      const strangerToken = (await stranger.context().cookies()).find(
        (c) => c.name === "em_session",
      )!.value;

      const ownerToken = (await page.context().cookies()).find(
        (c) => c.name === "em_session",
      )!.value;

      async function compare(
        path: string,
        method: "GET" | "POST",
        cookie: string,
        data?: object,
        expected = 200,
      ) {
        const responses = [];

        for (const base of [nodeBase, edgeBase]) {
          const res = await page.request.fetch(`${base}${path}`, {
            method,
            headers: {
              cookie: `em_session=${cookie}`,
              "X-Organizer-Slug": "dapithapon-coastal-events",
            },
            ...(data ? { data } : {}),
          });
          const type = res.headers()["content-type"] ?? "";
          responses.push({
            status: res.status(),
            body: type.includes("application/json")
              ? await res.json()
              : (await res.body()).toString("base64"),
          });
        }

        expect(responses[0]!.status).toBe(expected);
        expect(responses[1]).toEqual(responses[0]);

        return responses[0]!;
      }
      await compare(
        "/organizers/dapithapon-coastal-events/catalog",
        "GET",
        buyerToken,
        undefined,
        404,
      );
      const inquiryDenied = await compare(
        `/organizers/${target}/inquiries`,
        "POST",
        buyerToken,
        {
          submissionKey: randomUUID(),
          eventType: "Wedding",
          contactName: "QA",
          phoneNumber: "09171234567",
          timeZone: "Asia/Manila",
          requestedDays: [{ date: "2099-07-08", packageId: ids.pkg }],
        },
        404,
      );
      expect(inquiryDenied.body).toMatchObject({ code: "storefront_closed" });
      const firstDenied = await compare(
        "/messages/conversation/messages",
        "POST",
        strangerToken,
        {
          conversationId: emptyId,
          requestId: randomUUID(),
          body: "Refused parity check",
        },
        409,
      );
      expect(firstDenied.body).toMatchObject({ code: "storefront_closed" });
      await compare(
        "/messages/conversation/messages",
        "POST",
        buyerToken,
        {
          conversationId,
          requestId: randomUUID(),
          body: "Existing chat parity check",
        },
        201,
      );
      await compare(
        `/catalog-media/bookings/${bookingId}/package/${ids.pkg}`,
        "GET",
        ownerToken,
        undefined,
        200,
      );
      await compare(
        `/catalog-media/bookings/${bookingId}/package/${ids.pkg}`,
        "GET",
        strangerToken,
        undefined,
        404,
      );
      await compare(
        `/organizer-operations/conversations/${conversationId}/messages`,
        "POST",
        ownerToken,
        { body: "Owner reply parity check", requestId: randomUUID() },
        201,
      );
    },
  );
});

test("customer retains booking photos and started chat after expiry", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  await withBookingFixture(
    { page, browser, baseURL },
    async ({ buyer, stranger, bookingId, conversationId, emptyId, ids }) => {
      await buyer.goto(`/app/events?bookingRequest=${bookingId}`);
      const dialog = buyer.getByRole("dialog");
      await expect(dialog).toBeVisible();

      for (const kind of ["package", "service", "venue"]) {
        const image = dialog.locator(
          `img[src*="/catalog-media/bookings/${bookingId}/${kind}/"]`,
        );
        await expect(image).toHaveCount(1);
        const response = await buyer.request.get(
          (await image.getAttribute("src")) as string,
        );
        expect(response.status()).toBe(200);
        await expect(image).toBeVisible();
        await expect
          .poll(() =>
            image.evaluate((node: HTMLImageElement) => node.naturalWidth),
          )
          .toBeGreaterThan(0);
        const box = await image.boundingBox();
        expect(box?.height).toBeGreaterThan(0);
      }

      await dialog
        .getByRole("heading", { name: "Package", exact: true })
        .scrollIntoViewIfNeeded();
      await capture(buyer, "booking-overview-desktop.png");
      await buyer.setViewportSize({ width: 390, height: 844 });
      await dialog
        .getByRole("heading", { name: "Package", exact: true })
        .scrollIntoViewIfNeeded();
      await capture(buyer, "booking-overview-mobile.png");
      const privatePhoto = `/v1/catalog-media/bookings/${bookingId}/package/${ids.pkg}`;
      expect((await stranger.request.get(privatePhoto)).status()).toBe(404);
      await dialog.getByRole("button", { name: "View quotation" }).click();
      await expect(
        dialog.getByRole("tabpanel", { name: "Quotation" }),
      ).toBeVisible();
      await stranger.goto(`/app/messages?conversation=${emptyId}`);
      await stranger
        .getByRole("textbox", { name: "Write a message" })
        .fill("New inquiry after expiry");

      const refused = stranger.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname === "/v1/messages/conversation/messages",
      );

      await stranger.getByRole("button", { name: "Send message" }).click();
      const refusal = await refused;
      expect(refusal.status()).toBe(409);
      expect((await refusal.json()).code).toBe("storefront_closed");
      await expect(
        stranger
          .getByText("This organizer isn't accepting new messages right now.")
          .first(),
      ).toBeVisible();
      const unstarted = await stranger.request.post(
        "/v1/messages/conversations",
        { data: { organizerSlug: slug } },
      );
      expect(unstarted.status()).toBe(201);
      expiry(true);
      const noChat = existingChatLookup(stranger, "/v1/messages/conversation");
      await stranger.goto(`/o/${slug}`);
      expect((await noChat).status()).toBe(404);
      await expect(
        stranger.getByRole("button", { name: "Open an existing chat" }),
      ).toHaveCount(0);
      await buyer.goto("/o/dapithapon-coastal-events");
      await buyer
        .getByRole("button", { name: "Open an existing chat" })
        .click();
      await buyer.waitForURL((url) => url.pathname.startsWith("/app/messages"));
      await buyer.goto(`/app/messages?conversation=${conversationId}`);
      const composer = buyer.getByRole("textbox", { name: "Write a message" });
      await composer.fill("Customer after expiry");

      const sent = buyer.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname === "/v1/messages/conversation/messages",
      );

      await buyer.getByRole("button", { name: "Send message" }).click();
      expect((await sent).status()).toBe(201);
      await expect(
        buyer
          .getByRole("region", { name: "Conversation", exact: true })
          .getByText("Customer after expiry", { exact: true }),
      ).toBeVisible();
    },
  );
});

test("owner continues existing booking work after expiry", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  await withBookingFixture(
    { page, browser, baseURL },
    async ({ page, target, bookingId, conversationId, dayId }) => {
      await page.goto(
        `/app/organizers/${target}/messages?inquiry=${bookingId}`,
      );
      const reply = page.getByLabel("Reply", { exact: true });
      await reply.fill("Owner reply after expiry");

      const replyResponse = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          /\/organizer-operations\/conversations\/[^/]+\/messages$/.test(
            new URL(r.url()).pathname,
          ),
      );

      await page.getByRole("button", { name: /send reply/i }).click();
      expect((await replyResponse).status()).toBe(201);
      await expect(
        page.getByText("Owner reply after expiry", { exact: true }).last(),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Reply options", exact: true })
        .click();
      await page.getByRole("button", { name: "Share from catalog" }).click();
      const picker = page.getByRole("dialog", { name: "Share from catalog" });
      await picker.getByRole("button", { name: "Packages" }).click();
      await picker
        .getByRole("button", {
          name: "Preview Dapithapon Sunset Dinner Reception",
        })
        .click();
      await picker.getByRole("button", { name: "Attach to reply" }).click();
      await reply.fill("Listing card after expiry");

      const cardResponse = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          /\/organizer-operations\/conversations\/[^/]+\/messages$/.test(
            new URL(r.url()).pathname,
          ),
      );

      await page.getByRole("button", { name: "Send reply" }).click();
      const deniedCard = await cardResponse;
      expect(deniedCard.status()).toBe(409);
      expect((await deniedCard.json()).error).toBe(
        "This listing is unavailable. Replace the attached card to send.",
      );
      await expect(
        page
          .getByText(
            "This listing is unavailable. Replace the attached card to send.",
          )
          .first(),
      ).toBeVisible();

      await page
        .getByRole("button", { name: "Event details", exact: true })
        .click();
      await page.getByRole("tab", { name: "Quotes", exact: true }).click();
      await page.getByRole("button", { name: "Revise quotation" }).click();
      const editor = page.getByRole("region", {
        name: "Booking quotation editor",
      });
      await editor.getByRole("button", { name: "Add fee" }).click();
      const fee = page.getByRole("dialog", { name: "Add fee" });
      await fee.getByLabel("Name").fill("Expiry QA fee");
      await fee.getByLabel("Amount (₱)").fill("500");
      await fee.getByRole("button", { name: "Save" }).click();
      await editor
        .getByLabel("Reason for this day’s revision")
        .fill("Expiry QA revision");

      const revised = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname.endsWith("/quotations/draft"),
      );

      const issued = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname.endsWith("/quotations/send"),
      );

      await editor.getByRole("button", { name: "Send quotation" }).click();
      expect((await revised).status()).toBe(200);
      expect((await issued).status()).toBe(200);
      sql(
        `update event_days set status='scheduled',starts_at='2099-07-08T02:00:00Z',ends_at='2099-07-08T05:00:00Z' where id='${dayId}'`,
      );
      await page.goto(`/app/organizers/${target}/preparation/${bookingId}`);
      await expect(
        page.getByText("Subscription expired").first(),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: /preparation/i }).first(),
      ).toBeVisible();
    },
  );
});
