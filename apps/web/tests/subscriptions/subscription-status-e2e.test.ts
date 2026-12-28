import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";

import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

// Needs a ready `pnpm room`. The test changes subscription dates and adds a
// few rows in that room's own database, never in another one. Signed-in
// sessions are kept in the ignored .scratch folder, because the app allows only
// ten sign-ins per account in 15 minutes.

type Status = "none" | "active" | "grace" | "expired";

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

const sessionDirectory = join(checkout, ".scratch/e2e-sessions");

const refusal = "This organizer isn't accepting new inquiries right now.";
const viewOnly = "This checklist is view-only right now.";
const shots = process.env.QA_SCREENSHOT_DIR ?? "test-results/subscriptions";

const users = {
  // Added as a second member: the room seed refuses to start if a seeded
  // admin's own role changes.
  owner: "customer7@gmail.com",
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

// Inquiry-only members have no dates, so their grace notice names no day.
const memberNotice: typeof noticeText = {
  ...noticeText,
  grace:
    /Your subscription ended\. You can still send messages during the grace period\. Renew to manage bookings and reopen your storefront\./,
};

let database = "";
let project = "";
let apiUrl = "";

const ids = {
  organizer: "",
  setupOrganizer: "00000000-0000-4000-8000-00000000a160",
  booking: "",
  conversation: "",
  quotation: "",
  draftBooking: "",
  eventDay: "",
};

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
    rooms: {
      state: string;
      web: string;
      api: string;
      path: string;
      project: string;
    }[];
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

// Returns a file with a signed-in session, signing in only when there is none
// or the saved one has ended.
async function session(
  browser: Browser,
  origin: string,
  who: keyof typeof users,
) {
  const file = join(sessionDirectory, `${project}-${who}.json`);

  if (existsSync(file)) {
    const saved = await browser.newContext({
      baseURL: origin,
      storageState: file,
    });
    const me = await saved.request.get(`${apiUrl}/me`);

    if (me.ok()) await saved.storageState({ path: file });

    await saved.close();

    if (me.ok()) return file;

    if (me.status() >= 500)
      throw new Error(`Session check failed with ${me.status()}`);
  }

  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();

  await page.goto("/login");
  await page.getByLabel("Email address").fill(users[who]);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await posted;

  if (!response.ok())
    throw new Error(`Sign-in for ${who} failed with ${response.status()}`);

  await page.waitForURL((url) => url.pathname.startsWith("/app"));
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  await context.storageState({ path: file });
  chmodSync(file, 0o600);
  await context.close();

  return file;
}

async function open(
  browser: Browser,
  who: keyof typeof users | null,
  size: keyof typeof sizes = "desktop",
) {
  const origin = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL!).origin;

  const context = await browser.newContext({
    baseURL: origin,
    viewport: sizes[size],
    storageState: who ? await session(browser, origin, who) : undefined,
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
  page.getByRole("textbox", { name: /^(Write a message|Reply)$/ });

const send = (page: Page) =>
  page.getByRole("button", { name: /^Send (message|reply)$/ });

async function listingPath(page: Page) {
  await visit(page, `/o/${slug}/packages`);
  const href = await page
    .locator(`a[href^="/o/${slug}/packages/"]`)
    .first()
    .getAttribute("href");

  expect(href).toBeTruthy();

  return href!;
}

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

test.beforeAll(() => {
  const origin = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL!).origin;

  const room = findRoom(origin);

  project = room.project;
  apiUrl = room.api;
  database = `supabase_db_${project}`;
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
    `insert into organizers(id,slug,name) values('${ids.setupOrganizer}','qa-setup-studio','QA Setup Studio') on conflict do nothing;
     insert into organizer_memberships(organizer_id,user_id,role,activated_at) values
       ('${ids.organizer}',${userId(users.owner)},'owner',now()),
       ('${ids.organizer}',${userId(users.member)},'customer',null),
       ('${ids.setupOrganizer}',${userId(users.setup)},'owner',now())
       on conflict (organizer_id,user_id) do update
       set role=excluded.role,activated_at=excluded.activated_at;
     update event_days set staff_link_token='${staffToken}' where id='${ids.eventDay}';
     insert into event_timeline_items(event_day_id,activity,scheduled_at)
       select '${ids.eventDay}','QA crew task',now() where not exists
       (select 1 from event_timeline_items where event_day_id='${ids.eventDay}' and activity='QA crew task')`,
  );
  setStatus("active");
});

// Every case starts and ends from a known date, so it can run alone and an
// interrupted run cannot leave a wrong status behind.
test.beforeEach(() => setStatus("active"));
test.afterEach(() => setStatus("active"));

for (const size of ["desktop", "mobile"] as const)
  for (const status of statuses)
    test(`case 1: owner workspace: ${status}, ${size}`, async ({ browser }) => {
      test.setTimeout(180_000);
      setStatus(status);
      const { context, page, writes } = await open(browser, "owner", size);
      const inventory: Record<string, unknown> = {};
      const screens = {
        overview: "",
        catalog: "/catalog",
        messages: `/messages?conversation=${ids.conversation}`,
        inquiry: `/messages?inquiry=${ids.booking}&panel=booking`,
        planning: `/messages?inquiry=${ids.booking}&panel=planning`,
        preparation: `/preparation/${ids.booking}`,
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

              return (button as HTMLButtonElement).disabled ||
                button.getAttribute("aria-disabled") === "true"
                ? `[off] ${label}`
                : label;
            }),
          );

        if (name === "catalog") {
          const closed = page.getByText(
            "Your storefront is closed. Customers can see published listings again once your subscription is active.",
          );

          if (status === "active") await expect.soft(closed).toHaveCount(0);
          else {
            await expect.soft(closed, "catalog closed text").toBeVisible();
            await expect
              .soft(page.getByRole("link", { name: "View listing" }))
              .toHaveCount(0);
          }
        }

        await shot(page, `${status}-${size}-${name}`);
      }

      writeFileSync(
        join(shots, `buttons-${status}-${size}.json`),
        JSON.stringify(inventory, null, 1),
      );

      // On a phone the link sits in the navigation drawer.
      if (size === "mobile")
        await page.getByRole("button", { name: "Open navigation" }).click();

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
          .soft(page.getByText(/(Subscribe|Renew) to continue\./).first())
          .toBeVisible();
      }

      await page.waitForTimeout(500);
      expect.soft(writes, "no write request leaves").toEqual([]);
      await context.close();
    });

// Some buttons stay on so their dialog or tab can be read. What they lead to
// must be off, say why, and save nothing.
test("case 1: dialogs behind the remaining buttons are blocked", async ({
  browser,
}) => {
  setStatus("expired");
  const { context, page, writes } = await open(browser, "owner");
  const seen: Record<string, unknown> = {};

  const buttons = (scope: Locator) =>
    scope
      .locator(
        "button:visible, input:visible, select:visible, textarea:visible",
      )
      .evaluateAll((controls) =>
        controls.map((control) => {
          const label =
            control.getAttribute("aria-label") ||
            control.textContent?.trim().replace(/\s+/g, " ") ||
            control.getAttribute("name");

          return (control as HTMLButtonElement).disabled ||
            control.getAttribute("aria-disabled") === "true"
            ? `[off] ${label}`
            : label;
        }),
      );

  for (const tab of ["Checklist", "Customer Requirements", "Event Timeline"]) {
    await visit(page, workspace(`/preparation/${ids.booking}`));
    await page
      .getByRole("tab", { name: tab })
      .or(page.getByRole("button", { name: tab }))
      .first()
      .click();
    await settle(page);
    seen[tab] = await buttons(page.getByRole("main"));
    await shot(page, `expired-preparation-${tab.replaceAll(" ", "-")}`);
  }

  await visit(page, workspace(`/preparation/${ids.booking}`));
  await expect
    .soft(page.getByRole("button", { name: "Add task" }), "add task is off")
    .toBeDisabled();
  await expect
    .soft(page.getByText(/(Subscribe|Renew) to continue\./).first())
    .toBeVisible();

  await visit(page, workspace(`/preparation/${ids.booking}`));
  await page.getByRole("tab", { name: "Event Timeline" }).click();
  await page.getByRole("button", { name: "Manage staff link" }).click();
  await settle(page);
  seen["Manage staff link"] = await buttons(
    page
      .getByRole("dialog")
      .or(page.getByRole("menu"))
      .or(page.locator("main"))
      .last(),
  );
  await shot(page, "expired-manage-staff-link");

  await visit(
    page,
    workspace(`/messages?inquiry=${ids.booking}&panel=planning`),
  );
  await page
    .getByRole("button", { name: "Cancel booking", exact: true })
    .click();
  const dialog = page.getByRole("dialog").last();

  await expect(dialog).toBeVisible();
  seen["Cancel booking"] = await buttons(dialog);
  await shot(page, "expired-dialog-cancel-booking");
  await expect
    .soft(
      dialog.getByRole("button", { name: "Cancel whole booking" }),
      "confirm is off",
    )
    .toBeDisabled();
  await expect
    .soft(dialog.getByText(/(Subscribe|Renew) to continue\./).first())
    .toBeVisible();

  writeFileSync(
    join(shots, "blocked-dialogs.json"),
    JSON.stringify(seen, null, 1),
  );
  await page.waitForTimeout(500);
  expect.soft(writes, "no write request leaves").toEqual([]);
  await context.close();
});

for (const status of statuses)
  test(`case 3: customer keeps chat and quotation: ${status}`, async ({
    browser,
  }) => {
    setStatus(status);
    const { context, page } = await open(browser, "customer");

    await visit(page, `/app/messages?conversation=${ids.conversation}`);
    await say(page, `customer in ${status} ${Date.now()}`);
    await visit(
      page,
      `/app/messages?conversation=${ids.conversation}&quotation=${ids.quotation}`,
    );
    const quotation = page.getByRole("dialog").filter({
      has: page.getByRole("heading", { name: "Quotation" }),
    });

    await expect(quotation.getByText("Accepted").first()).toBeVisible();
    await expect(quotation.getByText(/Booking total/)).toBeVisible();
    await shot(page, `${status}-customer-quotation`);
    await context.close();
  });

test("case 2: grace owner message reaches the customer", async ({
  browser,
}) => {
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

test("case 4a: public pages follow the status", async ({ browser }) => {
  test.setTimeout(120_000);
  setStatus("active");
  const { context, page } = await open(browser, null);
  const unavailable = page.getByRole("heading", {
    name: "Storefront unavailable",
  });

  const listing = await listingPath(page);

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

    for (const path of [`/o/${slug}`, listing]) {
      await visit(page, path);
      await expect
        .soft(unavailable, `${status} ${path}`)
        .toHaveCount(status === "active" ? 0 : 1);
    }

    await shot(page, `${status}-listing`);
  }

  await context.close();
});

test("case 4c: a closed organizer refuses a new inquiry", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { context, page } = await open(browser, "customer");

  const saved = () =>
    sql(
      `select count(*) from booking_requests where organizer_id='${ids.organizer}'`,
    );

  const before = saved();

  // A closed storefront has no form, so fill it in while the organizer is open.
  await visit(page, await listingPath(page));
  const trigger = page.getByRole("button", { name: /^Inquire / }).first();

  await expect(
    trigger.locator("xpath=ancestor::astro-island"),
  ).not.toHaveAttribute("ssr", "");
  await trigger.click();
  const details = page.getByRole("dialog", {
    name: "Tell us about your event",
  });

  await details.getByRole("radio", { name: "Wedding" }).check();
  await details.getByLabel("Contact name").fill("QA Closed Inquiry");
  await details.getByLabel("Phone number").fill("09171234567");
  await details.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: /^Start date:/ }).click();
  await page
    .getByRole("dialog", { name: "Choose start date" })
    .getByRole("button", { name: "In a week", exact: true })
    .click();
  await page.getByLabel("Start time", { exact: true }).fill("14:00");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const next = page.getByRole("button", {
    name: /^(Continue|Next day|Review request)/,
  });

  for (let step = 0; step < 4 && (await next.isVisible()); step++)
    await next.click();

  const submit = page.getByRole("button", { name: "Submit Booking Request" });

  for (const status of ["none", "grace", "expired"] as const) {
    setStatus(status);

    const posted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        /\/v1\/organizers\/[^/]+\/inquiries$/.test(
          new URL(response.url()).pathname,
        ),
    );

    await submit.click();
    const response = await posted;

    expect(response.status(), status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: refusal,
      code: "subscription_inactive",
    });
    await expect(page.getByText(refusal).first(), status).toBeVisible();
  }

  expect(saved(), "no inquiry saved").toBe(before);
  await context.close();
});

test("case 6: separate inbox page follows the status", async ({ browser }) => {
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

test("case 6: inquiry-only member sees the notice without a button", async ({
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
        .soft(page.getByText(memberNotice[status]).first(), `${status} notice`)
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

test("case 6: setup organizer sees no notice", async ({ browser }) => {
  const { context, page } = await open(browser, "setup");

  await visit(page, `/app/organizers/${ids.setupOrganizer}/setup`);
  await shot(page, "setup-organizer");
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(page.getByText(/Subscribe to (start|open)/)).toHaveCount(0);
  await context.close();
});

test("case 7: staff link: view always, tick only while active", async ({
  browser,
}) => {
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

    await tick.click();
    await settle(page);
    await shot(page, `${status}-staff`);
    expect
      .soft(
        sql(
          `select status from event_timeline_items where event_day_id='${ids.eventDay}' and activity='QA crew task'`,
        ),
        `${status} saved task`,
      )
      .toBe(status === "active" ? "completed" : "pending");
    const message = page.getByText(viewOnly, { exact: true });

    if (status === "active") await expect.soft(message).toHaveCount(0);
    else await expect.soft(message, `${status} message`).toBeVisible();
  }

  await context.close();
});

// Sets a date a few seconds ahead and checks the open page follows it, first
// past expiry and then past the end of grace, without a reload.
async function crossBothDates(
  page: Page,
  writes: string[],
  unsaved: () => Promise<void>,
) {
  const grace = page.getByText(noticeText.grace).first();

  await expect(grace).toBeVisible({ timeout: 60_000 });
  // Saves made while the organizer was still active are allowed.
  writes.length = 0;
  await unsaved();
  setExpiry("now()-interval '7 days'+interval '20 seconds'");
  // Returning to the tab is how the page learns about the changed date.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(grace).toBeVisible();
  await expect(page.getByText(noticeText.expired).first()).toBeVisible({
    timeout: 60_000,
  });
  await unsaved();
  expect.soft(writes, "no automatic save").toEqual([]);
}

test("case 5: open message page crosses both dates", async ({ browser }) => {
  test.setTimeout(150_000);
  const { context, page, writes } = await open(browser, "owner");

  setExpiry("now()+interval '20 seconds'");
  await visit(page, workspace(`/messages?conversation=${ids.conversation}`));
  await composer(page).fill("unsaved words");
  await crossBothDates(page, writes, () =>
    expect(composer(page)).toHaveValue("unsaved words"),
  );
  await context.close();
});

test("case 5: open quotation draft crosses both dates", async ({ browser }) => {
  test.setTimeout(180_000);
  const { context, page, writes } = await open(browser, "owner");

  setExpiry("now()+interval '40 seconds'");
  await visit(
    page,
    workspace(`/messages?inquiry=${ids.draftBooking}&panel=booking`),
  );
  await page.getByRole("tab", { name: "Quotes", exact: true }).click();
  await page
    .getByRole("button", { name: "Prepare quotation", exact: true })
    .click();
  await page.getByLabel("Require down payment").check();
  const field = page.getByRole("textbox", { name: "Percentage (%)" });

  await field.fill("35");
  await crossBothDates(page, writes, () => expect(field).toHaveValue("35"));
  await shot(page, "expired-open-draft");
  await context.close();
});

// The API only shows reminders made for the current expiry, so their ids are
// built from the stored date in the same way the reminder job builds them.
function insertReminders() {
  const owner = `(select id from users where email='${users.owner}')`;

  const iso = (value: string) =>
    `to_char(${value} at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

  sql(
    `delete from notifications where type='subscription_reminder'
       and recipient_user_id=${owner} and organizer_id='${ids.organizer}';
     insert into notifications(recipient_user_id,type,source_event_id,payload,organizer_id)
     select ${owner},'subscription_reminder',
       md5(concat_ws(':',s.organizer_id,k.kind,extract(epoch from s.expires_at)))::uuid,
       jsonb_build_object('organizerId',s.organizer_id,'kind',k.kind,
         'expiresAt',${iso("s.expires_at")},
         'graceEndsAt',${iso("(s.expires_at + interval '168 hours')")}),
       s.organizer_id
     from organizer_subscriptions s,
       (values ('week'),('day'),('expired'),('grace_ending')) as k(kind)
     where s.organizer_id='${ids.organizer}'`,
  );
}

test("case 8: renewal reminders show in the bell and clear on renewal", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  // 20:00 UTC is already the next day in Manila.
  setExpiry(
    "(date_trunc('day',now() at time zone 'utc') + interval '3 days 20 hours') at time zone 'utc'",
  );
  insertReminders();
  const expiresAt = Date.parse(
    sql(
      `select to_char(expires_at at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS"Z"') from organizer_subscriptions where organizer_id='${ids.organizer}'`,
    ),
  );

  const manila = (time: number) =>
    new Date(time).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Manila",
    });

  const ends = manila(expiresAt);
  const readOnly = manila(expiresAt + 168 * 60 * 60 * 1000);
  const before = `Ends ${ends}, then messages only until ${readOnly}`;
  const after = `Messages only until ${readOnly}, then read only`;
  const reminders = [
    ["Your subscription ends soon", before],
    ["Your subscription ends within 24 hours", before],
    ["Your subscription ended", after],
    ["Your workspace becomes read only soon", after],
  ];
  const { context, page } = await open(browser, "owner");
  const panel = page.getByRole("dialog", { name: "Notifications" });

  const openBell = async () => {
    await visit(page, workspace());
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expect(panel).toBeVisible();
  };

  await openBell();

  for (const [title, details] of reminders) {
    await expect
      .soft(panel.getByText(title, { exact: true }).first(), title)
      .toBeVisible();
    await expect
      .soft(panel.getByText(details, { exact: true }).first(), details)
      .toBeVisible();
  }

  await shot(page, "reminders-bell");

  for (const [title] of reminders) {
    await openBell();
    await panel.getByText(title, { exact: true }).first().click();
    await expect(page, `${title} opens Billing`).toHaveURL(
      new RegExp(`${workspace("/billing")}$`),
    );
  }

  setExpiry("expires_at + interval '1 month'");
  await openBell();
  await settle(page);

  for (const [title] of reminders)
    await expect
      .soft(panel.getByText(title, { exact: true }), `${title} after renewal`)
      .toHaveCount(0);

  await shot(page, "reminders-after-renewal");
  await context.close();
});
