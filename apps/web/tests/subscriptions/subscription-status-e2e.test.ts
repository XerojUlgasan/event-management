import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

// Needs a ready `pnpm room`. The test changes subscription dates and adds a
// few rows in that room's own database, never in another one.

type Status = "none" | "active" | "grace" | "expired";
type State = Awaited<ReturnType<BrowserContext["storageState"]>>;

const statuses: Status[] = ["none", "active", "grace", "expired"];
const sizes = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};
const slug = "dapithapon-coastal-events";
const staffToken = "qa-staff-token-".padEnd(43, "a");
const checkout = resolve(
  fileURLToPath(new URL("../../../../", import.meta.url)),
);
const shots = process.env.QA_SCREENSHOT_DIR ?? "test-results/subscriptions";
const users = {
  owner: "admin2@gmail.com",
  customer: "customer2@gmail.com",
  draftCustomer: "customer1@gmail.com",
  member: "customer9@gmail.com",
  setup: "customer10@gmail.com",
};
const noticeText: Record<Exclude<Status, "active">, RegExp> = {
  none: /Subscribe to open your storefront and manage bookings\./,
  grace:
    /Your subscription ended\. You can still send messages until .+\. Renew to manage bookings and reopen your storefront\./,
  expired:
    /Your subscription ended\. Renew to reply to customers, manage bookings and reopen your storefront\./,
};

let database = "";
const ids = {
  organizer: "",
  setupOrganizer: "00000000-0000-4000-8000-00000000a160",
  booking: "",
  conversation: "",
  quotation: "",
  draftBooking: "",
  eventDay: "",
};
const sessions: Partial<Record<keyof typeof users, State>> = {};

function sql(query: string) {
  return execFileSync(
    "docker",
    [
      "exec",
      database,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-Atc",
      query,
    ],
    { encoding: "utf8" },
  ).trim();
}

function setExpiry(expression: string) {
  sql(
    `update organizer_subscriptions set expires_at=${expression} where organizer_id='${ids.organizer}'`,
  );
}

function setStatus(status: Status) {
  setExpiry(
    {
      none: "null",
      active: "now()+interval '30 days'",
      grace: "now()-interval '1 day'",
      expired: "now()-interval '8 days'",
    }[status],
  );
}

function findRoom(origin: string) {
  const inventory = JSON.parse(
    execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
      cwd: checkout,
      encoding: "utf8",
    }),
  ) as {
    rooms: { state: string; web: string; path: string; project: string }[];
  };
  const room = inventory.rooms.find(
    (item) =>
      item.state === "ready" &&
      item.path === checkout &&
      new URL(item.web).origin === origin &&
      /^room-[a-z0-9-]+$/.test(item.project),
  );

  if (!room) throw new Error("A ready room serving this checkout is required");

  return room;
}

async function signIn(browser: Browser, origin: string, email: string) {
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();

  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/app"));
  const state = await context.storageState();

  await context.close();

  return state;
}

async function open(
  browser: Browser,
  who: keyof typeof users | null,
  size: keyof typeof sizes = "desktop",
) {
  const origin = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL!).origin;

  if (who) sessions[who] ??= await signIn(browser, origin, users[who]);
  const context = await browser.newContext({
    baseURL: origin,
    viewport: sizes[size],
    storageState: who ? sessions[who] : undefined,
  });
  const page = await context.newPage();
  const writes: string[] = [];

  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;

    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method()) &&
      path.startsWith("/v1/") &&
      !/\/(auth|notifications)\/|\/read$/.test(path)
    )
      writes.push(`${request.method()} ${path}`);
  });
  page.setDefaultTimeout(15_000);

  return { context, page, writes };
}

async function settle(page: Page) {
  await page
    .waitForLoadState("networkidle", { timeout: 8_000 })
    .catch(() => {});
}

async function visit(page: Page, path: string) {
  await page.goto(path);
  await settle(page);
}

const workspace = (path = "") => `/app/organizers/${ids.organizer}${path}`;
const composer = (page: Page) =>
  page.getByRole("textbox", { name: "Write a message" });
const send = (page: Page) => page.getByRole("button", { name: "Send message" });

function shot(page: Page, name: string) {
  return page.screenshot({ path: join(shots, `${name}.png`) });
}

async function say(page: Page, text: string) {
  await composer(page).fill(text);
  await send(page).click();
  await expect(composer(page)).toHaveValue("");
  await expect(page.getByText(text).last()).toBeVisible();
}

test.use({ actionTimeout: 15_000 });

test.beforeAll(async ({ browser }) => {
  const origin = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL!).origin;

  database = `supabase_db_${findRoom(origin).project}`;
  mkdirSync(shots, { recursive: true });
  ids.organizer = sql(`select id from organizers where slug='${slug}'`);
  [ids.booking, ids.conversation, ids.quotation, ids.eventDay] = sql(
    `select b.id,c.id,q.id,d.id from booking_requests b
     join users u on u.id=b.customer_id and u.email='${users.customer}'
     join conversations c on c.booking_request_id=b.id
     join booking_quotations q on q.booking_request_id=b.id
     join event_days d on d.booking_request_id=b.id
     where b.organizer_id='${ids.organizer}' limit 1`,
  ).split("|");
  ids.draftBooking = sql(
    `select b.id from booking_requests b join users u on u.id=b.customer_id and u.email='${users.draftCustomer}' where b.organizer_id='${ids.organizer}' limit 1`,
  );
  const userId = (email: string) =>
    `(select id from users where email='${email}')`;

  sql(
    `update organizer_memberships set role='owner',activated_at=now() where organizer_id='${ids.organizer}' and user_id=${userId(users.owner)};
     insert into organizers(id,slug,name) values('${ids.setupOrganizer}','qa-setup-studio','QA Setup Studio') on conflict do nothing;
     insert into organizer_memberships(organizer_id,user_id,role,activated_at) values
       ('${ids.organizer}',${userId(users.member)},'customer',null),
       ('${ids.setupOrganizer}',${userId(users.setup)},'owner',now()) on conflict do nothing;
     update event_days set staff_link_token='${staffToken}' where id='${ids.eventDay}';
     insert into event_timeline_items(event_day_id,activity,scheduled_at)
       select '${ids.eventDay}','QA crew task',now() where not exists
       (select 1 from event_timeline_items where event_day_id='${ids.eventDay}' and activity='QA crew task')`,
  );
  setStatus("active");
});

test.afterAll(() => {
  if (database) setStatus("active");
});

for (const size of ["desktop", "mobile"] as const)
  for (const status of statuses)
    test(`owner workspace: ${status}, ${size}`, async ({ browser }) => {
      test.setTimeout(150_000);
      setStatus(status);
      const { context, page, writes } = await open(browser, "owner", size);
      const inventory: Record<string, unknown> = {};
      const screens = {
        overview: "",
        catalog: "/catalog",
        messages: `/messages?conversation=${ids.conversation}`,
        inquiry: `/messages?inquiry=${ids.booking}&panel=booking`,
        planning: `/messages?inquiry=${ids.booking}&panel=planning`,
        quotations: "/quotations",
        changes: "/change-requests",
        calendar: "/calendar",
        details: "/details",
        billing: "/billing",
      };

      for (const [name, path] of Object.entries(screens)) {
        await visit(page, workspace(path));
        await expect.soft(page.getByRole("main").first()).toBeVisible();
        if (status === "active")
          for (const text of Object.values(noticeText))
            await expect.soft(page.getByText(text)).toHaveCount(0);
        else
          await expect
            .soft(page.getByText(noticeText[status]).first(), `${name} notice`)
            .toBeVisible({ timeout: 1_500 });
        inventory[name] = await page
          .locator("button:visible, input[type=submit]:visible")
          .evaluateAll((buttons) =>
            buttons.map((button) => {
              const label =
                button.getAttribute("aria-label") ||
                button.textContent?.trim().replace(/\s+/g, " ");

              return (button as HTMLButtonElement).disabled
                ? `[off] ${label}`
                : label;
            }),
          );
        await shot(page, `${status}-${size}-${name}`);
      }

      writeFileSync(
        join(shots, `buttons-${status}-${size}.json`),
        JSON.stringify(inventory, null, 1),
      );
      await expect
        .soft(page.getByRole("link", { name: "Visit storefront" }))
        .toHaveCount(status === "active" ? 1 : 0);

      if (status !== "active") {
        await expect
          .soft(
            page.getByRole("link", {
              name: status === "none" ? "Subscribe" : "Renew",
              exact: true,
            }),
          )
          .toBeVisible();
        await visit(page, workspace("/details"));
        const save = page.getByRole("button", { name: /^Save/ }).first();

        await expect.soft(save, "details save is off").toBeDisabled();
        const field = page.getByRole("main").getByRole("textbox").first();

        if (await field.isEditable().catch(() => false)) {
          await field.press("Enter");
        }
      }

      if (status === "none" || status === "expired") {
        await visit(
          page,
          workspace(`/messages?conversation=${ids.conversation}`),
        );
        if (await composer(page).isEditable()) {
          await composer(page).fill("must not be sent");
          await composer(page).press("Enter");
        }
        await expect.soft(send(page)).toBeDisabled();
        await expect
          .soft(page.locator("#message-send-blocked"))
          .toHaveText(/(Subscribe|Renew) to continue\./);
      }

      await page.waitForTimeout(500);
      expect.soft(writes, "no write request leaves").toEqual([]);
      await context.close();
    });

for (const status of statuses)
  test(`customer keeps chat and quotation: ${status}`, async ({ browser }) => {
    setStatus(status);
    const { context, page } = await open(browser, "customer");

    await visit(page, `/app/messages?conversation=${ids.conversation}`);
    await say(page, `customer in ${status} ${Date.now()}`);
    await visit(
      page,
      `/app/messages?conversation=${ids.conversation}&quotation=${ids.quotation}`,
    );
    await shot(page, `${status}-customer-quotation`);
    await expect(
      page.getByRole("button", { name: "Accept quotation" }).first(),
    ).toBeEnabled();
    await context.close();
  });

test("grace owner message reaches the customer", async ({ browser }) => {
  setStatus("grace");
  const owner = await open(browser, "owner");
  const customer = await open(browser, "customer");
  const text = `owner in grace ${Date.now()}`;

  await visit(customer.page, `/app/messages?conversation=${ids.conversation}`);
  await visit(
    owner.page,
    workspace(`/messages?conversation=${ids.conversation}`),
  );
  await say(owner.page, text);
  await customer.page.reload();
  await expect(customer.page.getByText(text).last()).toBeVisible();
  await owner.context.close();
  await customer.context.close();
});

test("public pages follow the status", async ({ browser }) => {
  test.setTimeout(120_000);
  setStatus("active");
  const { context, page } = await open(browser, null);
  const unavailable = page.getByRole("heading", {
    name: "Storefront unavailable",
  });

  await visit(page, `/o/${slug}/packages`);
  const listing = await page
    .locator(`a[href^="/o/${slug}/packages/"]`)
    .first()
    .getAttribute("href");

  expect(listing).toBeTruthy();
  await visit(page, `/o/${slug}/packages/missing-listing`);
  await expect
    .soft(page.getByRole("heading", { name: "Page unavailable" }))
    .toBeVisible();

  for (const status of statuses) {
    setStatus(status);
    await visit(page, "/organizers");
    await shot(page, `${status}-directory`);
    const link = page.locator(`a[href="/o/${slug}"]`);

    if (status === "active") await expect.soft(link.first()).toBeVisible();
    else await expect.soft(link, `${status} directory`).toHaveCount(0);

    for (const path of [`/o/${slug}`, listing!]) {
      await visit(page, path);
      await expect
        .soft(unavailable, `${status} ${path}`)
        .toHaveCount(status === "active" ? 0 : 1);
    }
    await shot(page, `${status}-listing`);
  }
  await context.close();
});

test("separate inbox page follows the status", async ({ browser }) => {
  test.setTimeout(90_000);
  const { context, page, writes } = await open(browser, "owner");

  for (const status of statuses) {
    setStatus(status);
    await visit(
      page,
      `/app/organizers/inbox?organizer=${ids.organizer}&conversation=${ids.conversation}`,
    );
    await shot(page, `${status}-inbox`);
    await expect(composer(page)).toBeVisible();
    if (status === "none" || status === "expired") {
      if (await composer(page).isEditable()) {
        await composer(page).fill("must not be sent");
        await composer(page).press("Enter");
      }
      await expect.soft(send(page), `${status} send`).toBeDisabled();
    } else {
      await composer(page).fill("draft");
      await expect.soft(send(page), `${status} send`).toBeEnabled();
    }
  }
  expect.soft(writes).toEqual([]);
  await context.close();
});

test("inquiry-only member sees the notice without a button", async ({
  browser,
}) => {
  const { context, page } = await open(browser, "member", "mobile");

  for (const status of statuses) {
    setStatus(status);
    await visit(page, workspace("/messages"));
    await shot(page, `${status}-member`);
    await expect(
      composer(page).or(page.getByRole("main")).first(),
    ).toBeVisible();
    if (status !== "active") {
      await expect
        .soft(page.getByText(noticeText[status]).first(), `${status} notice`)
        .toBeVisible({ timeout: 4_000 });
      await expect
        .soft(page.getByText("Ask an owner or admin to renew.").first())
        .toBeVisible({ timeout: 1_000 });
    }
    await expect
      .soft(page.getByRole("link", { name: /^(Renew|Subscribe)$/ }))
      .toHaveCount(0);
  }
  await context.close();
});

test("setup organizer sees no notice", async ({ browser }) => {
  const { context, page } = await open(browser, "setup");

  await visit(page, `/app/organizers/${ids.setupOrganizer}/setup`);
  await shot(page, "setup-organizer");
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(page.getByText(/Subscribe to (start|open)/)).toHaveCount(0);
  await context.close();
});

test("staff link: view always, tick only while active", async ({ browser }) => {
  test.setTimeout(90_000);
  const { context, page } = await open(browser, null, "mobile");

  for (const status of statuses) {
    setStatus(status);
    sql(
      `update event_timeline_items set status='pending',finished_at=null where event_day_id='${ids.eventDay}'`,
    );
    await page.goto("about:blank");
    await visit(page, `/staff-timeline#${staffToken}`);
    await expect(page.getByText("QA crew task")).toBeVisible();
    const tick = page
      .getByRole("checkbox")
      .or(page.getByRole("button", { name: /mark|complete|done|finish/i }))
      .first();

    if (await tick.isEnabled()) {
      await tick.click();
      await settle(page);
    }
    await shot(page, `${status}-staff`);
    expect
      .soft(
        sql(
          `select status from event_timeline_items where event_day_id='${ids.eventDay}' and activity='QA crew task'`,
        ),
        `${status} saved task`,
      )
      .toBe(status === "active" ? "completed" : "pending");
    if (status !== "active")
      await expect
        .soft(
          page.getByText(/subscription|unavailable|can.t be|renew/i).first(),
        )
        .toBeVisible({ timeout: 2_000 });
  }
  await context.close();
});

// Sets a date a few seconds ahead and checks the open page follows it, first
// past expiry and then past the end of grace, without a reload.
async function crossBothDates(page: Page, unsaved: () => Promise<void>) {
  const grace = page.getByText(/You can still send messages/).first();

  await expect(grace).toBeVisible({ timeout: 60_000 });
  await unsaved();
  setExpiry("now()-interval '7 days'+interval '20 seconds'");
  // Returning to the tab is how the page learns about the changed date.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(grace).toBeVisible();
  await expect(grace).toBeHidden({ timeout: 60_000 });
  await unsaved();
}

test("open message page crosses both dates", async ({ browser }) => {
  test.setTimeout(150_000);
  setExpiry("now()+interval '20 seconds'");
  const { context, page } = await open(browser, "owner");

  await visit(page, workspace(`/messages?conversation=${ids.conversation}`));
  await composer(page).fill("unsaved words");
  await crossBothDates(page, () =>
    expect(composer(page)).toHaveValue("unsaved words"),
  );
  await context.close();
});

test("open quotation draft crosses both dates", async ({ browser }) => {
  test.setTimeout(180_000);
  setStatus("active");
  const { context, page, writes } = await open(browser, "owner");

  await visit(
    page,
    workspace(`/messages?inquiry=${ids.draftBooking}&panel=booking`),
  );
  setExpiry("now()+interval '40 seconds'");
  await page.reload();
  await settle(page);
  await page.getByRole("tab", { name: "Quotes", exact: true }).click();
  await page
    .getByRole("button", { name: "Prepare quotation", exact: true })
    .click();
  await page.getByLabel("Require down payment").check();
  const field = page.getByRole("textbox", { name: "Percentage (%)" });

  await field.fill("35");
  await crossBothDates(page, () => expect(field).toHaveValue("35"));
  await shot(page, "expired-open-draft");
  expect.soft(writes, "no automatic save").toEqual([]);
  await context.close();
});
