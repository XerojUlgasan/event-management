import { expect, test } from "@playwright/test";
import type { Profile } from "@event-management/contracts/profile";

const customer: Profile = {
  id: "cedbbac6-ea28-460c-8861-3fed01d84f6e",
  firebaseUid: null,
  hasPassword: true,
  email: "customer@example.test",
  displayName: "Test Customer",
  role: "customer",
  organizerMemberships: [],
  organizerInquiryMemberships: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const business = {
  id: "8d62b8e2-bfe6-4d7b-97b9-02b3788ee516",
  slug: "sample-events",
  name: "Sample Events",
  isPublic: true,
  setupRequired: false,
  status: "active",
} as const;

const profiles: Record<string, Profile> = {
  "no memberships": customer,
  "inquiry-only access": {
    ...customer,
    organizerInquiryMemberships: [{ ...business, role: "customer" }],
  },
  "business management access": {
    ...customer,
    role: "admin",
    organizerMemberships: [
      { ...business, role: "admin", expiresAt: null, graceEndsAt: null },
    ],
  },
};

for (const [access, profile] of Object.entries(profiles)) {
  test(`customer account menu offers business setup with ${access}`, async ({
    page,
  }) => {
    // Serve synthetic sessions so the inquiry case and sign-out need no seeded data.
    let signedIn = false;
    await page.route("**/v1/**", (route) => {
      const path = new URL(route.request().url()).pathname;

      switch (path) {
        case "/v1/auth/login":
          signedIn = true;

          return route.fulfill({ json: profile });
        case "/v1/auth/logout":
          signedIn = false;

          return route.fulfill({ status: 204 });
        case "/v1/me":
          return signedIn
            ? route.fulfill({ json: profile })
            : route.fulfill({ status: 401 });
        case "/v1/notifications":
          return route.fulfill({
            json: { notifications: [], unreadCount: 0, nextCursor: null },
          });
        case "/v1/booking-requests/mine":
          return route.fulfill({
            json: { bookingRequests: [], nextCursor: null },
          });
        default:
          return route.fulfill({ status: 404 });
      }
    });

    await page.goto("/app/home");
    await expect(page).toHaveURL("/login");
    await page.getByLabel("Email address").fill(profile.email);
    await page.getByLabel("Password", { exact: true }).fill("test-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL("/app/home");

    const trigger = page.getByRole("button", {
      name: "Account menu for Test Customer",
    });
    const menu = page.locator("#customer-account-menu");
    await trigger.click();
    await expect(menu.locator(":scope > *")).toHaveText([
      "Set up an event business",
      "Account settings",
      "Sign out",
    ]);
    const setup = menu.getByRole("link", { name: "Set up an event business" });
    await expect(setup).toHaveAttribute("href", "/app/organizers?setup=1");
    await expect(setup).toBeEnabled();

    await setup.focus();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await menu.getByRole("button", { name: "Account settings" }).click();
    await expect(page).toHaveURL("/app/settings");
    await expect(
      page.getByRole("heading", { name: "Account settings" }),
    ).toBeVisible();
    await expect(menu).toHaveCount(0);

    await trigger.click();
    await menu.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/login");
    expect(signedIn).toBe(false);
  });
}
