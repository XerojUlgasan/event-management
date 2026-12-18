import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import {
  quotationHistorySchema,
  quotationSchema,
} from "@event-management/contracts/quotations";
import type { DirectoryOrganizer } from "../../src/lib/data/catalog/public-discovery";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const organizerSlug = "dapithapon-coastal-events";
const organizerName = "Dapithapon Coastal Events";

const expect = playwrightExpect.configure({ timeout: 15_000 });

function markTestGuestCustomerOnly(
  baseURL: string,
  conversationId: string,
  organizerId: string,
) {
  const checkout = resolve(
    fileURLToPath(new URL("../../../../", import.meta.url)),
  );
  const { rooms } = JSON.parse(
    execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
      cwd: checkout,
      encoding: "utf8",
    }),
  ) as {
    rooms: { state: string; web: string; path: string; project: string }[];
  };

  const room = rooms.find(
    ({ state, web, path, project }) =>
      state === "ready" &&
      new URL(web).origin === new URL(baseURL).origin &&
      path === checkout &&
      /^room-[a-z0-9-]+$/.test(project),
  );

  if (!room)
    throw new Error(
      "Guest visibility fixture requires a ready local room serving this checkout",
    );

  const count = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      `supabase_db_${room.project}`,
      "psql",
      "--no-psqlrc",
      "--username=postgres",
      "--dbname=postgres",
      "--set=ON_ERROR_STOP=1",
      "--tuples-only",
      "--no-align",
      `--set=conversation=${conversationId}`,
      `--set=organizer=${organizerId}`,
    ],
    {
      encoding: "utf8",
      input: `WITH changed AS (
        UPDATE conversations SET ai_handoff = '{"visibility":"customer_only"}'::jsonb
        WHERE id = :'conversation'::uuid AND organizer_id = :'organizer'::uuid
          AND guest_identity_id IS NOT NULL AND booking_request_id IS NULL
        RETURNING id
      ) SELECT count(*) FROM changed;`,
    },
  ).trim();
  expect(count).toBe("1");
}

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
    name: /^(Show conversations|Keep conversations open)$/,
  });
  await expect(newChat.or(showConversations).first()).toBeVisible();

  if (await showConversations.isVisible()) await showConversations.click();

  await expect(newChat).toBeVisible();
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

async function sendStorefrontDraft(
  page: Page,
  body: string,
  name = organizerName,
  choice = `Chat with ${name}`,
) {
  const thread = page.getByRole("region", {
    name: "Conversation",
    exact: true,
  });
  await thread.getByRole("button", { name: choice, exact: true }).click();
  await expect(
    thread.getByText(`Ask ${name} about dates or your event.`),
  ).toBeVisible();
  const composer = thread.getByRole("textbox", { name: "Write a message" });
  await expect(composer).toBeEnabled();
  await expect(composer).toHaveValue("");

  const delivered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/messages/conversation/messages",
  );

  await composer.fill(body);
  await thread.getByRole("button", { name: "Send message" }).click();
  expect((await delivered).ok()).toBe(true);
  await expect(thread.getByText(body, { exact: true })).toBeVisible();

  return openedConversation(page, organizerSlug);
}

test("dashboard New chat keeps the storefront after switching catalog categories", async ({
  page,
}) => {
  await page.goto(`/o/${organizerSlug}`);
  const signInLink = page.getByRole("link", { name: "Sign in", exact: true });
  await expect(signInLink).toHaveAttribute(
    "href",
    `/login?storefront=${organizerSlug}`,
  );
  await page.goto((await signInLink.getAttribute("href"))!);
  await expect(page).toHaveTitle("SALIKHA");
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
    await expect(page).toHaveTitle("SALIKHA");
    await expect(
      page.locator(".customer-brand-button").getByText("SALIKHA"),
    ).toBeVisible();
    const profile = await page.request.get("/v1/me");
    expect(profile.ok()).toBe(true);
    expect((await profile.json()).role).toBe("customer");

    const workspace = page.getByRole("navigation", {
      name: "Customer workspace",
    });

    await workspace
      .getByRole("button", { name: "My events", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/app/events\\?storefront=${organizerSlug}$`),
    );
    await expect(
      page.locator(".customer-brand-button").getByText("SALIKHA"),
    ).toBeVisible();
    await expect(page).toHaveTitle("SALIKHA");

    await workspace
      .getByRole("button", { name: "Catalogs", exact: true })
      .click();
    const categories = page.getByRole("tablist", {
      name: "Catalog categories",
    });

    for (const name of ["Services", "Venues", "Organizers", "Packages"]) {
      const category = categories.getByRole("tab", { name, exact: true });

      await category.click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/app/catalogs" &&
          url.searchParams.get("catalog") === name.toLowerCase() &&
          url.searchParams.get("storefront") === organizerSlug,
      );
      await expect(category).toHaveAttribute("aria-selected", "true");
      await expect(page).toHaveTitle("SALIKHA");
      await expect(
        page.locator(".customer-brand-button").getByText("SALIKHA"),
      ).toBeVisible();
    }

    await page.goBack();
    await page.reload();
    await expect(page).toHaveTitle("SALIKHA");
    await expect(
      categories.getByRole("tab", { name: "Organizers", exact: true }),
    ).toHaveAttribute("aria-selected", "true");

    await workspace
      .getByRole("button", { name: "Messages", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/app/messages\\?storefront=${organizerSlug}$`),
    );
    await expect(page).toHaveTitle("SALIKHA");
    await openNewChat(page);
    const picker = page.getByRole("region", { name: "Choose an organizer" });
    const directoryResponse = await page.request.get("/v1/organizer-directory");
    expect(directoryResponse.ok()).toBe(true);
    const { organizers }: { organizers: DirectoryOrganizer[] } =
      await directoryResponse.json();

    const otherOrganizers = organizers
      .filter(({ slug }) => slug !== organizerSlug)
      .slice(0, 2);

    expect(otherOrganizers.length).toBeGreaterThan(0);
    await expect(picker.getByRole("heading", { level: 3 })).toHaveText([
      organizerName,
      ...otherOrganizers.map(({ name }) => name),
      "Not decided yet",
    ]);
    await expect(
      page.getByRole("heading", { name: "What are you planning?" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Write a message" }),
    ).toBeDisabled();
    const firstMessage = `First storefront message ${randomUUID()}`;
    const first = await sendStorefrontDraft(page, firstMessage);
    expect(first.organizerSlug).toBe(organizerSlug);

    await openNewChat(page);
    const thread = page.getByRole("region", { name: "Conversation" });
    await expect(thread.getByText(firstMessage, { exact: true })).toHaveCount(
      0,
    );
    const conversation = await sendStorefrontDraft(
      page,
      `Fresh storefront message ${randomUUID()}`,
    );
    expect(conversation.id).not.toBe(first.id);
    expect(conversation.organizerSlug).toBe(organizerSlug);
    expect(conversation.organizerId).toBeTruthy();
    await expect(
      page.getByRole("heading", {
        name: organizerName,
        exact: true,
      }),
    ).toBeVisible();

    await openNewChat(page);
    const [alternate] = otherOrganizers;
    const alternateChat = await sendStorefrontDraft(
      page,
      `Message for another organizer ${randomUUID()}`,
      alternate.name,
    );
    expect(alternateChat.organizerId).toBe(alternate.id);
    expect(alternateChat.organizerSlug).toBe(alternate.slug);

    await openNewChat(page);
    const planningChat = await sendStorefrontDraft(
      page,
      `Still deciding on an organizer ${randomUUID()}`,
      "SALIKHA",
      "Not decided yet, chat with SALIKHA",
    );
    expect(planningChat.organizerId).toBeNull();
    expect(planningChat.organizerSlug).toBeNull();
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("storefront Messages prefers saved history beyond the first inbox page", async ({
  page,
}) => {
  await registerCustomer(page);

  async function startThread() {
    const response = await page.request.post("/v1/messages/conversations", {
      data: { organizerSlug },
    });
    expect(response.ok()).toBe(true);

    return (await response.json()).conversation.id as string;
  }

  try {
    const savedId = await startThread();
    const body = `Saved storefront history ${randomUUID()}`;
    const message = await page.request.post(
      "/v1/messages/conversation/messages",
      {
        data: { conversationId: savedId, requestId: randomUUID(), body },
      },
    );
    expect(message.ok()).toBe(true);
    const emptyId = await startThread();

    await page.route("**/v1/messages/conversations", async (route) => {
      const url = new URL(route.request().url());
      url.searchParams.set("limit", "1");
      await route.continue({ url: url.href });
    });

    let lookupAttempts = 0;
    await page.route(
      "**/v1/messages/storefront-default-conversation?*",
      async (route) => {
        lookupAttempts++;

        if (lookupAttempts === 1) {
          await route.fulfill({ status: 503, json: { error: "Try again" } });

          return;
        }

        await page.evaluate(() => {
          window.location.hash = "messages";
        });
        await route.continue();
      },
    );

    const firstPage = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        url.pathname === "/v1/messages/conversations" &&
        url.searchParams.get("limit") === "1"
      );
    });

    await page.goto(`/app/messages?storefront=${organizerSlug}`);
    const { conversations, nextCursor } = await (await firstPage).json();
    expect(conversations.map(({ id }: { id: string }) => id)).toEqual([
      emptyId,
    ]);
    expect(nextCursor).toBeTruthy();
    const thread = page.getByRole("region", {
      name: "Conversation",
      exact: true,
    });
    await expect(thread.getByText(body, { exact: true })).toBeVisible();
    expect(lookupAttempts).toBe(2);

    await page.goto(
      `/app/messages?storefront=${organizerSlug}&conversation=${emptyId}`,
    );
    await expect(thread.getByText("Say hello", { exact: true })).toBeVisible();
    await expect(thread.getByText(body, { exact: true })).toHaveCount(0);
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("a mobile booking conversation keeps the organizer name above the controls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await signIn(page, fixtures.customerEmails[0]!);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));

  try {
    const response = await page.request.get("/v1/messages/conversations");
    expect(response.ok()).toBe(true);
    const { conversations } = await response.json();

    const booking = conversations.find(
      (chat: {
        bookingRequestId: string | null;
        organizerName: string | null;
      }) => chat.bookingRequestId && chat.organizerName,
    );

    expect(booking).toBeTruthy();
    await page.goto(`/app/messages?conversation=${booking.id}`);

    const thread = page.getByRole("region", {
      name: "Conversation",
      exact: true,
    });
    const organizer = thread.getByRole("heading", {
      name: booking.organizerName,
      exact: true,
    });
    const eventDetails = thread.getByRole("button", {
      name: "Event details",
      exact: true,
    });

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(eventDetails).toBeVisible();
      await expect(organizer).toBeVisible();
      expect((await organizer.boundingBox())!.y).toBeLessThan(
        (await eventDetails.boundingBox())!.y,
      );
    }

    await eventDetails.click();
    await expect(
      thread.getByRole("button", { name: "Event details" }),
    ).toHaveAttribute("aria-expanded", "true");
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("a customer reopens the exact daily quotation and another customer is denied", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/login");
  await signIn(page, fixtures.customerEmails[0]!);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));

  const strangerContext = await browser.newContext({ baseURL });
  const stranger = await strangerContext.newPage();

  try {
    const me = await page.request.get("/v1/me");
    expect(me.ok()).toBe(true);
    const customerProfile = await me.json();
    expect(customerProfile.role).toBe("customer");
    expect(customerProfile.email).toBe(fixtures.customerEmails[0]);

    const inbox = await page.request.get("/v1/messages/conversations");
    expect(inbox.ok()).toBe(true);
    const { conversations } = (await inbox.json()) as {
      conversations: { id: string; bookingRequestId: string | null }[];
    };
    let bookingConversation: (typeof conversations)[number] | undefined;
    let selected: ReturnType<typeof quotationSchema.parse> | undefined;

    for (const chat of conversations) {
      if (!chat.bookingRequestId) continue;

      const bookingResponse = await page.request.get(
        `/v1/booking-requests/${chat.bookingRequestId}`,
      );
      expect(bookingResponse.ok()).toBe(true);
      const { bookingRequest } = (await bookingResponse.json()) as {
        bookingRequest: { eventDays: { id: string }[] };
      };

      for (const day of bookingRequest.eventDays) {
        const response = await page.request.get(
          `/v1/booking-requests/${chat.bookingRequestId}/quotations?eventDayId=${day.id}`,
        );
        expect(response.ok()).toBe(true);
        const history = quotationHistorySchema.parse(await response.json());
        expect(history.eventDayId).toBe(day.id);
        selected = history.quotations[0];

        if (selected) break;
      }

      if (selected) bookingConversation = chat;

      if (selected) break;
    }

    expect(
      selected,
      "Seed a sent daily quotation for this booking",
    ).toBeTruthy();
    const quotation = selected!;
    const bookingId = bookingConversation!.bookingRequestId!;
    const detail = await page.request.get(`/v1/quotations/${quotation.id}`);
    expect(detail.ok()).toBe(true);
    expect(quotationSchema.parse((await detail.json()).quotation)).toEqual(
      quotation,
    );

    const url = `/app/messages?conversation=${bookingConversation!.id}&quotation=${quotation.id}&eventDayId=${quotation.eventDayId}`;
    await page.goto(url);
    const dialog = page.getByRole("dialog", { name: "Quotation", exact: true });
    const total = new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
    }).format(quotation.totalAmountMinor / 100);
    await expect(
      dialog.getByText(total, { exact: true }).first(),
    ).toBeVisible();

    for (const item of quotation.items)
      await expect(
        dialog.getByText(item.name, { exact: true }).first(),
      ).toBeVisible();

    await page.reload();
    await expect(
      dialog.getByText(total, { exact: true }).first(),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.get("quotation")).toBe(
      quotation.id,
    );
    expect(new URL(page.url()).searchParams.get("eventDayId")).toBe(
      quotation.eventDayId,
    );

    await stranger.goto("/login");
    await signIn(stranger, fixtures.customerEmails[1]!);
    await stranger.waitForURL((url) => url.pathname.startsWith("/app/"));
    const strangerMe = await stranger.request.get("/v1/me");
    expect(strangerMe.ok()).toBe(true);
    const strangerProfile = await strangerMe.json();
    expect(strangerProfile.role).toBe("customer");
    expect(strangerProfile.email).toBe(fixtures.customerEmails[1]);
    expect(strangerProfile.id).not.toBe(customerProfile.id);

    for (const path of [
      `/v1/quotations/${quotation.id}`,
      `/v1/booking-requests/${bookingId}/quotations?eventDayId=${quotation.eventDayId}`,
    ]) {
      const denied = await stranger.request.get(path);
      expect([403, 404]).toContain(denied.status());
      expect(await denied.text()).not.toContain(quotation.id);
    }
  } finally {
    await Promise.allSettled([
      page.request.post("/v1/auth/logout"),
      stranger.request.post("/v1/auth/logout"),
    ]);
    await strangerContext.close();
  }
});

test("an admin receives guest messages through polling", async ({
  page,
  browser,
  baseURL,
}) => {
  test.slow();

  if (!baseURL)
    throw new Error("Set PLAYWRIGHT_TEST_BASE_URL to the test room");

  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();
  const tokenConversationIds: string[] = [];
  admin.on("request", (request) => {
    if (new URL(request.url()).pathname !== "/v1/auth/realtime-token") return;

    try {
      const body = request.postDataJSON() as { conversationId?: string };

      if (body.conversationId) tokenConversationIds.push(body.conversationId);
    } catch {
      // The request need not be conversation-scoped.
    }
  });

  try {
    await page.goto("/o/styled-by-amac");
    const me = await page.request.get("/v1/me");
    expect(me.status()).toBe(401);
    const chat = page.getByRole("button", {
      name: "Chat with us",
      exact: true,
    });
    await expect(
      chat.locator("xpath=ancestor::astro-island[1]"),
    ).not.toHaveAttribute("ssr", "");

    const opened = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/guest/conversation",
    );

    await chat.click();
    const bootstrap = await opened;
    expect(bootstrap.ok()).toBe(true);
    const { conversation } = (await bootstrap.json()) as {
      conversation: { id: string };
    };
    const first = `Guest first ${randomUUID()}`;
    await page.getByRole("textbox", { name: "Your message" }).fill(first);

    const firstSent = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/v1/guest/conversations/${conversation.id}/messages`,
    );

    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    expect((await firstSent).ok()).toBe(true);

    await admin.goto("/login");
    await signIn(admin, fixtures.organizerAdminEmails.amac);
    await admin.waitForURL((url) => url.pathname.startsWith("/app/"));
    const adminMe = await admin.request.get("/v1/me");
    expect(adminMe.ok()).toBe(true);
    const profile = await adminMe.json();
    expect(profile.role).toBe("admin");

    const membership = profile.organizerMemberships.find(
      ({ slug, role }: { slug: string; role: string }) =>
        slug === "styled-by-amac" && role === "admin",
    );

    expect(membership).toBeTruthy();
    await admin.goto(
      `/app/organizers/${membership.id}/messages?conversation=${conversation.id}`,
    );
    const thread = admin.getByRole("log", {
      name: "Conversation messages",
      exact: true,
    });
    await expect(thread.getByText(first, { exact: true })).toBeVisible();

    const next = `Guest polling ${randomUUID()}`;

    const polled = admin.waitForResponse(
      async (response) => {
        if (
          response.request().method() !== "GET" ||
          new URL(response.url()).pathname !==
            `/v1/organizer-operations/conversations/${conversation.id}` ||
          !response.ok()
        )
          return false;

        const body = (await response.json()) as {
          messages: { body: string }[];
        };

        return body.messages.some((message) => message.body === next);
      },
      { timeout: 20_000 },
    );

    const posted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/v1/guest/conversations/${conversation.id}/messages`,
    );

    await page.getByRole("textbox", { name: "Your message" }).fill(next);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    expect((await posted).ok()).toBe(true);
    expect((await polled).ok()).toBe(true);
    await expect(thread.getByText(next, { exact: true })).toHaveCount(1);
    expect(tokenConversationIds).not.toContain(conversation.id);
    await admin.reload();
    await expect(thread.getByText(next, { exact: true })).toHaveCount(1);

    markTestGuestCustomerOnly(baseURL, conversation.id, membership.id);
    const guestStillReads = await page.request.get(
      `/v1/guest/conversations/${conversation.id}`,
    );
    expect(guestStillReads.ok()).toBe(true);
    expect(
      (await guestStillReads.json()).messages.some(
        ({ body }: { body: string }) => body === next,
      ),
    ).toBe(true);
    const excluded = await admin.request.get(
      `/v1/admin/conversations/${conversation.id}`,
    );
    expect(excluded.status()).toBe(403);
    const excludedToken = await admin.request.post("/v1/auth/realtime-token", {
      data: { conversationId: conversation.id },
    });
    expect(excludedToken.status()).toBe(404);
    const organizerThread = await admin.request.get(
      `/v1/organizer-operations/conversations/${conversation.id}`,
      { headers: { "X-Organizer-Id": membership.id } },
    );
    expect(organizerThread.status()).toBe(404);
  } finally {
    await admin.request.post("/v1/auth/logout");
    await adminContext.close();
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
    await expect(page).toHaveTitle("SALIKHA");
    const profile = await page.request.get("/v1/me");
    expect(profile.ok()).toBe(true);
    expect((await profile.json()).role).toBe("customer");

    const defaultConversation = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        "/v1/messages/storefront-default-conversation",
    );

    await page
      .getByRole("navigation", { name: "Customer workspace" })
      .getByRole("button", { name: "Messages", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/app/messages\\?storefront=${organizerSlug}$`),
    );
    expect((await defaultConversation).ok()).toBe(true);
    await expect(
      page.getByRole("heading", { name: organizerName, exact: true }),
    ).toBeVisible();
    await openNewChat(page);
    const fresh = await sendStorefrontDraft(
      page,
      `New chat after guest sign-in ${randomUUID()}`,
    );
    expect(fresh.organizerSlug).toBe(organizerSlug);
    expect(fresh.id).not.toBe(conversation.id);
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
    expect(storefront.organizerId).toBeTruthy();

    await page.goto("/app/home");

    await page
      .getByRole("button", { name: "Start planning", exact: true })
      .click();
    const conversation = await openedConversation(page, null);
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
    await expect(
      page.getByRole("heading", { name: "Choose an organizer" }),
    ).toHaveCount(0);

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

    await openNewChat(page);
    const thread = page.getByRole("region", {
      name: "Conversation",
      exact: true,
    });

    await expect(
      thread.getByText("Ask SALIKHA about dates or your event."),
    ).toBeVisible();
    await expect(
      thread.getByRole("textbox", { name: "Write a message" }),
    ).toHaveValue("");
    await expect(thread.getByText(body, { exact: true })).toHaveCount(0);
  } finally {
    await page.request.post("/v1/auth/logout");
  }
});

test("sign-in tabs use SALIKHA with or without a storefront", async ({
  page,
}) => {
  const next = encodeURIComponent(`/app/home?storefront=${organizerSlug}`);

  for (const path of [
    "/login",
    "/login?storefront=missing-storefront",
    "/login?storefront=styled-by-amac",
    `/login?next=${next}`,
  ]) {
    await page.goto(path);
    await expect(page).toHaveTitle("SALIKHA");
  }
});

test("workspace loading uses the SALIKHA brand with or without a storefront", async ({
  page,
}) => {
  for (const path of ["/app/home", `/app/home?storefront=${organizerSlug}`]) {
    const session = Promise.withResolvers<void>();
    await page.route("**/v1/me", async (route) => {
      await session.promise;
      await route.continue();
    });

    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      const splash = page.locator(".auth-splash");
      await expect(splash.getByText("Loading your workspace…")).toBeVisible();
      await expect(splash.getByText("SALIKHA", { exact: true })).toBeVisible();
      await expect(page).toHaveTitle("SALIKHA");
    } finally {
      session.resolve();
    }

    await page.waitForURL((url) => url.pathname === "/login");
    await page.unroute("**/v1/me");
  }
});
