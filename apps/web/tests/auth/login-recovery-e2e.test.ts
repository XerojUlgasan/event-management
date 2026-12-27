import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "dapithapon-coastal-events";

const customer = (n: number) =>
  fixtures.customerEmails[(n - 1) % fixtures.customerEmails.length]!;

const message =
  "This conversation can only be continued with a customer account.";

async function hydrated(page: Page) {
  await page.waitForLoadState("load");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
}

async function login(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await response).status()).toBe(200);
}

async function chat(page: Page) {
  await page.goto(`/o/${slug}`);
  await hydrated(page);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/guest/conversation",
  );

  await page.getByRole("button", { name: "Chat with us", exact: true }).click();
  const result = await response;
  expect(result.ok()).toBe(true);

  return (await result.json()).conversation.id as string;
}

async function conversation(page: Page, id: string) {
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/app/messages" &&
      url.searchParams.get("conversation") === id,
  );
}

async function recovery(page: Page, retry: boolean) {
  await expect(page.getByText(message)).toBeVisible();
  await page.waitForTimeout(7000);
  await expect(page.getByText(message)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue to workspace" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in with another account" }),
  ).toBeVisible();

  if (!retry)
    await expect(
      page.getByRole("button", { name: "Retry", exact: true }),
    ).toHaveCount(0);
}

async function openTab(
  context: BrowserContext,
  page: Page,
  name: string,
  gesture: "control" | "middle",
) {
  const opened = context.waitForEvent("page");
  await page
    .getByRole("link", { name, exact: true })
    .first()
    .click(
      gesture === "control" ? { modifiers: ["Control"] } : { button: "middle" },
    );
  const tab = await opened;
  await expect(tab).toHaveURL("/login");
  await hydrated(tab);

  return tab;
}

test("ineligible dialog sign-in persists and permits switching account", async ({
  page,
}) => {
  const id = await chat(page);
  await page
    .getByRole("link", { name: "Sign in to continue your chat" })
    .click();
  await login(page, fixtures.platformAdminEmail);
  await recovery(page, false);
  await page
    .getByRole("button", { name: "Sign in with another account" })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await login(page, customer(11));
  await conversation(page, id);
});

test("failed claim persists and retry opens the conversation", async ({
  page,
}) => {
  const id = await chat(page);
  let failed = false;
  await page.route("**/claim", async (route) => {
    if (!failed) {
      failed = true;
      await route.fulfill({ status: 500, body: "failure" });
    } else await route.continue();
  });
  await page
    .getByRole("link", { name: "Sign in to continue your chat" })
    .click();
  await login(page, customer(12));
  await expect(
    page.getByText(/could not attach this conversation/i),
  ).toBeVisible();
  await page.waitForTimeout(7000);
  await expect(
    page.getByText(/could not attach this conversation/i),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue to workspace" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in with another account" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await conversation(page, id);
});

for (const gesture of ["control", "middle"] as const) {
  test(`${gesture} guest chat link continues same conversation`, async ({
    context,
    page,
  }) => {
    const id = await chat(page);
    const tab = await openTab(
      context,
      page,
      "Sign in to continue your chat",
      gesture,
    );
    await expect(
      tab.getByText("Sign in to continue to your conversation."),
    ).toBeVisible();
    await login(tab, customer(gesture === "control" ? 13 : 14));
    await conversation(tab, id);
  });
  test(`${gesture} guest chat link allows switching an ineligible account`, async ({
    context,
    page,
  }) => {
    const id = await chat(page);
    const tab = await openTab(
      context,
      page,
      "Sign in to continue your chat",
      gesture,
    );
    await login(tab, fixtures.platformAdminEmail);
    await recovery(tab, false);
    await tab
      .getByRole("button", { name: "Sign in with another account" })
      .click();
    await login(tab, customer(gesture === "control" ? 15 : 16));
    await conversation(tab, id);
  });
  test(`${gesture} storefront sign-in opens its customer home`, async ({
    context,
    page,
  }) => {
    await page.goto(`/o/${slug}`);
    await hydrated(page);
    const tab = await openTab(context, page, "Sign in", gesture);
    await login(tab, customer(gesture === "control" ? 17 : 18));
    await expect(tab).toHaveURL(`/app/home?storefront=${slug}`);
  });
}

test("direct guest query cannot claim a conversation", async ({ page }) => {
  const id = await chat(page);
  let claims = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/claim")) claims++;
  });
  await page.goto(`/login?guest=${id}`);
  await hydrated(page);
  await login(page, customer(19));
  await page.waitForURL(/\/app\//);
  expect(claims).toBe(0);
});

test("protected Messages login identifies its destination", async ({
  page,
}) => {
  await page.goto("/app/messages");
  await hydrated(page);
  await expect(page).toHaveURL("/login");
  await expect(
    page.getByText("Sign in to continue to Messages."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Customer", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Organizer", exact: true }).click();
  await expect(page.getByText("Sign in to continue to Messages.")).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Customer", exact: true }).click();
  await expect(
    page.getByText("Sign in to continue to Messages."),
  ).toBeVisible();
  await login(page, customer(20));
  await expect(page).toHaveURL("/app/messages");
});

test("choosing the other workspace leaves the requested page", async ({
  page,
}) => {
  await page.goto("/app/messages");
  await hydrated(page);
  await page.getByRole("button", { name: "Organizer", exact: true }).click();
  await login(page, fixtures.organizerAdminEmails.amac);
  await expect(page).toHaveURL("/app/organizers");
});

for (const workspace of ["Customer", "Organizer"] as const) {
  test(`storefront sign-in dialog opens the ${workspace} side`, async ({
    page,
  }) => {
    await page.goto("/o/styled-by-amac");
    await hydrated(page);
    await page.getByRole("link", { name: "Sign in", exact: true }).click();

    const dialog = page.getByRole("dialog");

    await expect(
      dialog.getByRole("button", { name: "Customer", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: workspace, exact: true }).click();
    await login(page, fixtures.organizerAdminEmails.amac);
    await expect(page).toHaveURL(
      workspace === "Organizer"
        ? "/app/organizers"
        : "/app/home?storefront=styled-by-amac",
    );
  });
}

test("organizer setup header preselects Organizer", async ({ page }) => {
  await page.goto("/organizers/start");
  await hydrated(page);
  // The setup dialog opens with the page and has no workspace choice.
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator(".login-workspace-toggle")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Sign in", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Organizer", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("guest chat dialog keeps its single form", async ({ page }) => {
  await chat(page);
  await page
    .getByRole("link", { name: "Sign in to continue your chat", exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByLabel("Email address"),
  ).toBeVisible();
  await expect(page.locator(".login-workspace-toggle")).toHaveCount(0);
});

test("plain login retains its workspace switch", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  await expect(page.getByText("Sign in to continue to Messages.")).toHaveCount(
    0,
  );
  await expect(page.locator(".login-workspace-toggle")).toBeVisible();
});

for (const [path, name] of [
  ["/", "Sign in"],
  [`/o/${slug}`, "Sign in"],
  ["/pricing", "Choose Starter"],
] as const) {
  test(`early click ${path} opens one dialog after hydration`, async ({
    page,
  }) => {
    let release!: () => void;

    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });

    await page.route(/\/_astro\/.*\.js(?:\?.*)?$/, async (route) => {
      await blocked;
      await route.continue();
    });
    await page.goto(path, { waitUntil: "commit" });
    await page.getByRole("link", { name, exact: true }).first().click();
    release();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page).toHaveURL(path);
  });
  test(`early click ${path} falls back to login when scripts fail`, async ({
    page,
  }) => {
    await page.route(/\/_astro\/.*\.js(?:\?.*)?$/, (route) => route.abort());
    await page.goto(path, { waitUntil: "commit" });
    await page.getByRole("link", { name, exact: true }).first().click();
    await expect(page).toHaveURL("/login", { timeout: 10000 });
  });
}

test("leaving login with its Back button forgets the guest chat", async ({
  context,
  page,
}) => {
  await chat(page);
  const tab = await openTab(
    context,
    page,
    "Sign in to continue your chat",
    "control",
  );
  await tab.getByRole("button", { name: "Back to customer site" }).click();
  await expect(tab).toHaveURL("/");
  await tab.goBack();
  await expect(tab).toHaveURL("/login");
  await expect(tab.locator(".login-workspace-toggle")).toBeVisible();
  await expect(tab.getByText("your conversation")).toHaveCount(0);
});
