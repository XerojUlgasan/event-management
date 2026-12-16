import { randomUUID } from "node:crypto";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const organizerSlug = "dapithapon-coastal-events";
const organizerName = "Dapithapon Coastal Events";

const expect = playwrightExpect.configure({ timeout: 15_000 });

function authResponse(page: Page, action: "login" | "register") {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/v1/auth/${action}`,
  );
}

async function signIn(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const signedIn = authResponse(page, "login");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await signedIn).ok()).toBe(true);
}

async function registerCustomer(page: Page) {
  await page.goto("/login?mode=register");
  await expect(page).toHaveTitle("SALIKHA");
  await page.getByLabel("Full name").fill("Chat Test Customer");
  await page
    .getByLabel("Email address")
    .fill(`chat-${randomUUID()}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill(fixtures.password);
  const registered = authResponse(page, "register");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  expect((await registered).ok()).toBe(true);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
}

async function openNewChat(page: Page) {
  const newChat = page.getByRole("button", { name: "New chat", exact: true });
  const showConversations = page.getByRole("button", {
    name: "Show conversations",
    exact: true,
  });
  await expect(newChat.or(showConversations).first()).toBeVisible();

  if (await showConversations.isVisible()) await showConversations.click();

  await newChat.click();
}

async function openedConversation(page: Page, storefront: string | null) {
  await page.waitForURL(
    (url) =>
      url.pathname === "/app/messages" &&
      url.searchParams.has("conversation") &&
      url.searchParams.get("storefront") === storefront,
  );
  const id = new URL(page.url()).searchParams.get("conversation")!;
  const response = await page.request.get(
    `/v1/messages/conversations/${encodeURIComponent(id)}`,
  );
  expect(response.ok()).toBe(true);

  return (await response.json()).conversation;
}

test("dashboard New chat uses the organizer from storefront sign-in", async ({
  page,
}) => {
  await page.goto(`/o/${organizerSlug}`);
  const signInLink = page.getByRole("link", { name: "Sign in", exact: true });
  await expect(signInLink).toHaveAttribute(
    "href",
    `/login?storefront=${organizerSlug}`,
  );
  await page.goto((await signInLink.getAttribute("href"))!);
  await expect(page).toHaveTitle(organizerName);
  await expect(
    page
      .locator(".login-visual-content")
      .getByText(organizerName, { exact: true }),
  ).toBeVisible();
  await signIn(page, fixtures.customerEmails.at(-1)!);

  try {
    await expect(page).toHaveURL(
      new RegExp(`/app/home\\?storefront=${organizerSlug}$`),
    );
    await expect(page).toHaveTitle(organizerName);
    await expect(
      page.locator(".customer-brand-button").getByText(organizerName),
    ).toBeVisible();
    const profile = await page.request.get("/v1/me");
    expect(profile.ok()).toBe(true);
    expect((await profile.json()).role).toBe("customer");

    await page
      .getByRole("navigation", { name: "Customer workspace" })
      .getByRole("button", { name: "Messages", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/app/messages\\?storefront=${organizerSlug}$`),
    );
    await expect(page).toHaveTitle(organizerName);
    await openNewChat(page);
    const conversation = await openedConversation(page, organizerSlug);
    expect(conversation.organizerSlug).toBe(organizerSlug);
    expect(conversation.kind).toBe("storefront_direct");
    await expect(
      page.getByRole("heading", {
        name: organizerName,
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("signing in from a guest chat keeps its storefront for New chat", async ({
  page,
}) => {
  await page.goto(`/o/${organizerSlug}`);
  const chat = page.getByRole("button", { name: "Chat with us", exact: true });
  await expect(
    chat.locator("xpath=ancestor::astro-island[1]"),
  ).not.toHaveAttribute("ssr", "");

  const opened = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/guest/conversation",
  );

  await chat.click();
  const guestResponse = await opened;
  expect(guestResponse.ok()).toBe(true);
  const { conversation } = await guestResponse.json();

  const signInLink = page.getByRole("link", {
    name: "Sign in to continue your chat",
  });
  await expect(signInLink).toHaveAttribute(
    "href",
    `/login?guest=${conversation.id}&storefront=${organizerSlug}`,
  );
  await signInLink.click();
  await signIn(page, fixtures.customerEmails.at(-2)!);

  try {
    await page.waitForURL(
      (url) =>
        url.pathname === "/app/messages" &&
        url.searchParams.get("conversation") === conversation.id &&
        url.searchParams.get("storefront") === organizerSlug,
    );
    await expect(page).toHaveTitle(organizerName);
    const profile = await page.request.get("/v1/me");
    expect(profile.ok()).toBe(true);
    expect((await profile.json()).role).toBe("customer");

    await page
      .getByRole("navigation", { name: "Customer workspace" })
      .getByRole("button", { name: "Messages", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/app/messages\\?storefront=${organizerSlug}$`),
    );
    await openNewChat(page);
    const reopened = await openedConversation(page, organizerSlug);
    expect(reopened.organizerSlug).toBe(organizerSlug);
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("Start planning follows the storefront or SALIKHA dashboard", async ({
  page,
}) => {
  await registerCustomer(page);

  try {
    const profile = await page.request.get("/v1/me");
    expect(profile.ok()).toBe(true);
    expect((await profile.json()).role).toBe("customer");
    await page.goto(`/app/home?storefront=${organizerSlug}`);
    await page
      .getByRole("button", { name: "Start planning", exact: true })
      .click();
    const storefront = await openedConversation(page, organizerSlug);
    expect(storefront.organizerSlug).toBe(organizerSlug);
    expect(storefront.kind).toBe("storefront_direct");

    await page.goto("/app/home");

    await page
      .getByRole("button", { name: "Start planning", exact: true })
      .click();
    const conversation = await openedConversation(page, null);
    expect(conversation.kind).toBe("salikha");
    expect(conversation.organizerId).toBeNull();
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("the first message from general New chat stays with SALIKHA", async ({
  page,
}) => {
  await registerCustomer(page);

  try {
    await page.goto("/app/messages");
    await expect(page).toHaveTitle("SALIKHA");
    await expect(
      page.locator(".customer-brand-button").getByText("SALIKHA"),
    ).toBeVisible();
    await expect(
      page.getByText("Ask SALIKHA about dates or your event."),
    ).toBeVisible();
    await openNewChat(page);

    const created = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/messages/conversations",
    );

    const sent = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          "/v1/messages/conversation/messages",
    );

    const body = "I need help picking dates.";
    await page.getByRole("textbox", { name: "Write a message" }).fill(body);
    await page.getByRole("button", { name: "Send message" }).click();
    const response = await created;
    expect(response.ok()).toBe(true);
    const { conversation } = await response.json();
    expect(conversation.kind).toBe("salikha");
    expect(conversation.organizerId).toBeNull();
    const delivered = await sent;
    expect(delivered.ok()).toBe(true);
    expect(delivered.request().postDataJSON().conversationId).toBe(
      conversation.id,
    );
    expect((await delivered.json()).message.body).toBe(body);
    await expect(
      page.getByRole("heading", { name: "SALIKHA", exact: true }),
    ).toBeVisible();
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("login titles follow valid storefronts and default to SALIKHA", async ({
  page,
}) => {
  const next = encodeURIComponent(`/app/home?storefront=${organizerSlug}`);

  for (const [path, title] of [
    ["/login", "SALIKHA"],
    ["/login?storefront=missing-storefront", "SALIKHA"],
    ["/login?storefront=styled-by-amac", "Styled by AMAC"],
    [`/login?next=${next}`, organizerName],
  ]) {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
  }
});

test("workspace loading uses the storefront or SALIKHA brand", async ({
  page,
}) => {
  for (const [path, name] of [
    ["/app/home", "SALIKHA"],
    [`/app/home?storefront=${organizerSlug}`, organizerName],
  ]) {
    const session = Promise.withResolvers<void>();
    await page.route("**/v1/me", async (route) => {
      await session.promise;
      await route.continue();
    });

    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      const splash = page.locator(".auth-splash");
      await expect(splash.getByText("Loading your workspace…")).toBeVisible();
      await expect(splash.getByText(name, { exact: true })).toBeVisible();
    } finally {
      session.resolve();
    }

    await page.waitForURL((url) => url.pathname === "/login");
    await page.unroute("**/v1/me");
  }
});
