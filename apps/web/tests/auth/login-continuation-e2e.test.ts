import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

// Each email stays well under the API limit of 10 logins per 15 minutes.
const customer = (number: number) => fixtures.customerEmails[number - 1]!;

const superAdmin = fixtures.platformAdminEmail;
const { amac, dapithapon, luntian } = fixtures.organizerAdminEmails;

async function hydrated(page: Page) {
  await page.waitForLoadState("load");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
}

async function atLogin(page: Page) {
  await page.waitForURL((url) => url.pathname === "/login");
  await hydrated(page);
  await expect(page.getByLabel("Email address")).toBeVisible();
}

function workspaceSwitch(page: Page) {
  return page.locator(".login-workspace-toggle");
}

// Signs in with whichever form is showing: the login page or the dialog.
async function submitLogin(page: Page, email: string) {
  await hydrated(page);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await response;
  expect(login.status()).toBe(200);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));

  return new URL("/v1/", login.url());
}

async function signInFresh(page: Page, email: string) {
  await page.goto("/login");
  await atLogin(page);

  return submitLogin(page, email);
}

async function signOut(page: Page, fromAccountMenu = false) {
  await hydrated(page);

  if (fromAccountMenu) {
    await page
      .getByRole("button", { name: /^Account menu for/ })
      .first()
      .click();
  }

  await page
    .getByRole("menuitem", { name: "Sign out" })
    .or(page.getByRole("button", { name: "Sign out" }))
    .first()
    .click();
  await atLogin(page);
}

async function openInNewTab(
  context: BrowserContext,
  page: Page,
  name: string,
  gesture: "Ctrl+click" | "middle-click",
) {
  await hydrated(page);
  const opened = context.waitForEvent("page");
  await page
    .getByRole("link", { name })
    .click(
      gesture === "Ctrl+click"
        ? { modifiers: ["ControlOrMeta"] }
        : { button: "middle" },
    );
  const tab = await opened;
  await atLogin(tab);
  await expect(tab).toHaveURL("/login");

  return tab;
}

test("an abandoned sign-in is not reused by a later visit", async ({
  page,
}) => {
  await page.goto("/app/messages");
  await atLogin(page);
  await page.goto("/");
  await hydrated(page);
  await page.goto("/login");
  await atLogin(page);
  await expect.soft(workspaceSwitch(page)).toBeVisible();
  await submitLogin(page, customer(1));
  await expect(page).toHaveURL("/app/events");
});

test("control: a protected link survives reloading the login page", async ({
  page,
}) => {
  await page.goto("/app/catalogs?catalog=venues");
  await atLogin(page);
  await page.reload();
  await atLogin(page);
  await submitLogin(page, customer(2));
  await expect(page).toHaveURL("/app/catalogs?catalog=venues");
});

test("signing out does not send the next account to the previous page", async ({
  page,
}) => {
  await signInFresh(page, customer(3));
  await page.goto("/app/messages");
  await signOut(page, true);
  await expect(page).toHaveURL("/login");
  await expect.soft(workspaceSwitch(page)).toBeVisible();
  await submitLogin(page, customer(4));
  await expect(page).toHaveURL("/app/events");
});

test("signing out in one tab signs out customer and storefront tabs", async ({
  context,
  page,
}) => {
  await signInFresh(page, customer(3));
  await page.goto("/app/messages");
  const customerTab = await context.newPage();
  await customerTab.goto("/app/catalogs?catalog=venues");
  await hydrated(customerTab);
  const pickerTab = await context.newPage();
  await pickerTab.goto("/app/organizers");
  await hydrated(pickerTab);
  const storefrontTab = await context.newPage();
  await storefrontTab.goto("/o/luntian-studio-events");
  await hydrated(storefrontTab);
  const signIn = storefrontTab.getByRole("link", { name: "Sign in" }).first();
  await expect(signIn).toBeHidden();

  await signOut(page, true);
  await atLogin(customerTab);
  await expect(customerTab).toHaveURL("/login");
  await expect.soft(workspaceSwitch(customerTab)).toBeVisible();
  await atLogin(pickerTab);
  await expect(pickerTab).toHaveURL("/login");
  await expect(signIn).toBeVisible();
  await expect(storefrontTab).toHaveURL("/o/luntian-studio-events");

  await submitLogin(customerTab, customer(4));
  await expect(customerTab).toHaveURL("/app/events");
});

const workspaces = [
  {
    name: "platform workspace",
    email: superAdmin,
    next: customer(5),
    path: async () => "/app/platform/organizers",
  },
  {
    name: "organizer workspace",
    email: dapithapon,
    next: customer(6),
    path: async (page: Page, api: URL) => {
      const me = await page.request.get(new URL("me", api).href);
      expect(me.ok()).toBe(true);
      const { organizerMemberships } = await me.json();

      return `/app/organizers/${organizerMemberships[0].id}`;
    },
  },
  {
    name: "organizer inbox",
    email: luntian,
    next: customer(7),
    path: async () => "/app/organizers/inbox",
  },
];

for (const workspace of workspaces) {
  test(`signing out of the ${workspace.name} signs out its other tab and leaves no destination`, async ({
    context,
    page,
  }) => {
    const api = await signInFresh(page, workspace.email);
    const path = await workspace.path(page, api);
    await page.goto(path);
    await expect(page).toHaveURL(path);
    const otherTab = await context.newPage();
    await otherTab.goto(path);
    await hydrated(otherTab);
    await signOut(page);

    for (const tab of [page, otherTab]) {
      await expect(tab).toHaveURL("/login");
      await atLogin(tab);
      await expect.soft(workspaceSwitch(tab)).toBeVisible();
    }

    await submitLogin(otherTab, workspace.next);
    await expect(otherTab).toHaveURL("/app/events");
  });
}

test("control: an expired session returns to the page in use", async ({
  context,
  page,
}) => {
  await signInFresh(page, customer(8));
  await page.goto("/app/messages");
  await hydrated(page);
  await expect(page).toHaveURL("/app/messages");
  await context.clearCookies();
  await page.reload();
  await atLogin(page);
  await submitLogin(page, customer(8));
  await expect(page).toHaveURL("/app/messages");
});

test("a section link on a server-protected page keeps its section", async ({
  page,
}) => {
  await page.goto("/app/platform/organizers#platform-content");
  await atLogin(page);
  await expect.soft(page).toHaveURL("/login");
  await page.reload();
  await atLogin(page);
  await submitLogin(page, superAdmin);
  await expect(page).toHaveURL("/app/platform/organizers#platform-content");
});

for (const gesture of ["Ctrl+click", "middle-click"] as const) {
  test(`${gesture} on Choose Starter opens setup after sign-in`, async ({
    context,
    page,
  }) => {
    await page.goto("/pricing");
    const tab = await openInNewTab(context, page, "Choose Starter", gesture);
    await submitLogin(tab, customer(9));
    await expect(tab).toHaveURL("/app/organizers?setup=1&plan=starter");
  });

  test(`${gesture} on Choose Starter takes an organizer to billing`, async ({
    browser,
    context,
    page,
  }) => {
    // The normal-click dialog defines the expected destination.
    const dialogContext = await browser.newContext();
    const dialogPage = await dialogContext.newPage();
    await dialogPage.goto("/pricing");
    await hydrated(dialogPage);
    await dialogPage.getByRole("link", { name: "Choose Starter" }).click();
    await expect(dialogPage.getByRole("dialog")).toBeVisible();
    await submitLogin(dialogPage, amac);
    const billing = dialogPage.url();
    await dialogContext.close();
    expect(billing).toContain("billing");

    await page.goto("/pricing");
    const tab = await openInNewTab(context, page, "Choose Starter", gesture);
    await submitLogin(tab, amac);
    await expect(tab).toHaveURL(billing);
  });
}

test("middle-click on Open my workspace opens it after sign-in", async ({
  context,
  page,
}) => {
  await page.goto("/for-organizers");
  const tab = await openInNewTab(
    context,
    page,
    "Open my workspace",
    "middle-click",
  );
  await submitLogin(tab, customer(10));
  await expect(tab).toHaveURL("/app/organizers");
});

test("control: dismissing a right-click leaves no destination", async ({
  context,
  page,
}) => {
  for (const [path, name] of [
    ["/pricing", "Choose Starter"],
    ["/for-organizers", "Open my workspace"],
  ] as const) {
    await page.goto(path);
    await hydrated(page);
    await page.getByRole("link", { name }).click({ button: "right" });
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(path);
    const cookies = await context.cookies();
    expect(cookies.map((cookie) => cookie.name)).not.toContain(
      "clemora-login-continuation",
    );
  }
});

test("control: a customer opening a platform link gets their own page", async ({
  page,
}) => {
  await page.goto("/app/platform/organizers");
  await atLogin(page);
  await submitLogin(page, customer(4));
  await expect(page).toHaveURL(/\/app\/(home|events)$/);
});
