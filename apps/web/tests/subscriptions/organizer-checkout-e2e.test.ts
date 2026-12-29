import { expect, test } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

test("workspace checkout keeps business details and resumes a pending payment", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
  await page.getByRole("button", { name: "Organizer", exact: true }).click();
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails.dapithapon);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const login = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await login;
  expect(response.ok()).toBe(true);
  const api = new URL("../", response.url());

  try {
    await page.waitForURL((url) => url.pathname.startsWith("/app/"));
    await page.goto("/app/organizers");
    const open = page.getByRole("button", { name: "Create Another Workspace" });
    await open.click();
    await expect(
      page.getByRole("heading", { name: "Set up your workspace" }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "Starter" })).toBeChecked();
    await expect(
      page
        .getByRole("list", { name: "Starter benefits" })
        .getByRole("listitem"),
    ).toHaveCount(6);
    const summary = page.getByRole("complementary", {
      name: "Checkout summary",
    });
    await expect(summary.getByText("₱499.50")).toBeVisible();
    await page.getByRole("button", { name: /back to workspaces/i }).click();
    await expect(open).toBeFocused();
    await open.click();
    const business = page.getByRole("textbox", { name: "Business name" });
    const address = page.getByRole("textbox", { name: "Storefront address" });
    const pay = page.getByRole("button", { name: "Continue to Xendit" });
    await pay.click();
    await expect(business).toBeFocused();
    await business.fill("Lúna Events");
    await expect(address).toHaveValue("luna-events");
    await expect(summary.getByText("/o/luna-events")).toBeVisible();
    await address.fill("bad--slug");
    await pay.click();
    await expect(address).toBeFocused();
    await expect(address).toHaveAttribute("aria-invalid", "true");

    // Use the real collision response. Keep successful saves and payments
    // local to this browser so the shared organizer fixture stays unchanged.
    await address.fill("styled-by-amac");
    const save = page.getByRole("button", { name: "Save for later" });
    await save.click();
    await expect(
      page.getByText("This storefront address is already taken"),
    ).toBeVisible();
    await expect(address).toBeFocused();
    const organizer = {
      id: "75c01d56-3748-4e10-839f-9855c5734346",
      name: "Luna Events",
      slug: "luna-studio",
    };
    const checkout = {
      paymentId: "f5c93563-e86a-461a-9c74-89fb003d4f72",
      checkoutUrl: "https://checkout.example.test/session",
      expiresAt: "2030-01-01T00:00:00Z",
    };
    const plans = [
      {
        code: "starter",
        name: "Starter",
        amountMinor: 49950,
        currency: "PHP",
        termMonths: 1,
      },
    ];
    let status = "ready";
    let saved = 0;
    let attempts = 0;
    await page.route("**/v1/organizer-onboarding/draft*", async (route) => {
      const request = route.request();

      if (request.method() === "POST") {
        expect(request.postDataJSON()).toEqual({
          name: organizer.name,
          slug: organizer.slug,
        });
        saved++;

        return route.fulfill({ json: { organizer } });
      }

      const params = new URL(request.url()).searchParams;
      expect(params.get("organizerId")).toBe(organizer.id);

      if (params.has("checkPayment"))
        status =
          status === "ready"
            ? "open"
            : status === "open"
              ? "processing"
              : "active";

      return route.fulfill({
        json: {
          status,
          organizer,
          plans,
          needsDetails: false,
          checkout: status === "open" ? checkout : null,
        },
      });
    });
    await page.route("**/v1/organizer-onboarding/checkout", async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        organizerId: organizer.id,
        planCode: "starter",
      });
      attempts++;
      await route.fulfill({ status: 409, json: { error: "Check payment" } });
    });
    await address.fill(organizer.slug);
    await business.fill(organizer.name);
    await expect(address).toHaveValue(organizer.slug);
    await save.click();
    const resume = page.getByRole("button", { name: "Finish Setup" });
    await expect(resume).toBeFocused();
    expect(saved).toBe(1);
    expect(attempts).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await resume.click();
    await expect(business).toHaveValue(organizer.name);
    await expect(address).toHaveValue(organizer.slug);
    await pay.click();
    await expect(
      page.getByRole("link", { name: "Resume payment" }),
    ).toHaveAttribute("href", checkout.checkoutUrl);
    await expect(pay).toHaveCount(0);
    await page.getByRole("button", { name: "Check payment" }).click();
    await expect(
      page.getByRole("heading", { name: "Waiting for confirmation" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Resume payment" }),
    ).toHaveCount(0);
    await expect(pay).toHaveCount(0);
    expect(saved).toBe(1);
    await page.getByRole("button", { name: "Check payment" }).click();
    await expect(
      page.getByRole("heading", { name: "Your workspace is ready" }),
    ).toBeVisible();
    await expect(summary.getByText("Paid", { exact: true })).toBeVisible();
    await expect(pay).toHaveCount(0);
    await page.getByRole("button", { name: "View workspaces" }).click();
    await expect(open).toBeEnabled();
    expect(attempts).toBe(1);

    // A direct payment starts without an organizerId in the address bar.
    // Back from the provider must look up the saved workspace, even after
    // activation removes it from the account's list of drafts.
    await page.unroute("**/v1/organizer-onboarding/draft*");
    await page.unroute("**/v1/organizer-onboarding/checkout");
    await open.click();
    await business.fill(organizer.name);
    await address.fill(organizer.slug);
    await page.route("**/v1/organizer-onboarding/draft*", async (route) => {
      const request = route.request();

      if (request.method() === "POST")
        return route.fulfill({ json: { organizer } });

      const params = new URL(request.url()).searchParams;
      expect(params.get("organizerId")).toBe(organizer.id);
      expect(params.get("checkPayment")).toBe("1");
      await route.fulfill({
        json: {
          organizer,
          plans,
          status: "active",
          needsDetails: false,
          checkout: null,
        },
      });
    });
    await page.route("**/v1/organizer-onboarding/checkout", (route) =>
      route.fulfill({ json: checkout }),
    );
    await page.route(checkout.checkoutUrl, (route) =>
      route.fulfill({ contentType: "text/html", body: "Hosted checkout" }),
    );
    await pay.click();
    await page.waitForURL(checkout.checkoutUrl);
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "Your workspace is ready" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "View workspaces" }).click();
    await expect(open).toBeEnabled();
    await page.unroute("**/v1/organizer-onboarding/draft*");
    await page.request.post(new URL("auth/logout", api).href);
    await open.click();
    await expect(page.getByRole("alert")).toContainText("session expired");
    await page.getByRole("button", { name: "Sign in again" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(pay).toHaveCount(0);
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
