import { expect, test } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

test("dashboard New chat uses the organizer from storefront sign-in", async ({
  page,
}) => {
  const organizerSlug = "dapithapon-coastal-events";

  await page.goto(`/o/${organizerSlug}`);
  const signInLink = page.getByRole("link", { name: "Sign in", exact: true });
  await expect(signInLink).toHaveAttribute(
    "href",
    `/login?storefront=${organizerSlug}`,
  );
  await page.goto((await signInLink.getAttribute("href"))!);
  await page.getByLabel("Email address").fill(fixtures.customerEmails.at(-1)!);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const signedIn = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await signedIn;
  expect(login.ok()).toBe(true);
  const api = new URL("../", login.url());

  try {
    await expect(page).toHaveURL(
      new RegExp(`/app/home\\?storefront=${organizerSlug}$`),
    );
    const profile = await page.request.get(new URL("me", api).href);
    expect(profile.ok()).toBe(true);
    expect((await profile.json()).role).toBe("customer");

    await page
      .getByRole("navigation", { name: "Customer workspace" })
      .getByRole("button", { name: "Messages", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/app/messages\\?storefront=${organizerSlug}$`),
    );
    const newChat = page.getByRole("button", { name: "New chat", exact: true });
    const showConversations = page.getByRole("button", {
      name: "Show conversations",
      exact: true,
    });
    await expect(newChat.or(showConversations).first()).toBeVisible();

    if (await showConversations.isVisible()) await showConversations.click();

    const opened = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        url.pathname === "/v1/messages/conversation" &&
        url.searchParams.get("kind") === "storefront_direct"
      );
    });

    await newChat.click();
    const response = await opened;
    expect(response.ok()).toBe(true);
    const { conversation } = await response.json();
    expect(conversation.organizerSlug).toBe(organizerSlug);
    expect(conversation.kind).toBe("storefront_direct");
    await expect(
      page.getByRole("heading", {
        name: "Dapithapon Coastal Events",
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
