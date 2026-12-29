import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "dapithapon-coastal-events";

const customer = (n: number) =>
  fixtures.customerEmails[(n - 1) % fixtures.customerEmails.length]!;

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

    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "script") {
        await route.continue();

        return;
      }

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
    await page.route("**/*", (route) =>
      route.request().resourceType() === "script"
        ? route.abort()
        : route.continue(),
    );
    await page.goto(path, { waitUntil: "commit" });
    await page.getByRole("link", { name, exact: true }).first().click();
    await expect(page).toHaveURL("/login", { timeout: 10000 });
  });
}
