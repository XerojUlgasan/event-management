import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { conversationMessageAddedSchema } from "@event-management/contracts/realtime-events";
import {
  applicableInquiryDayChecks,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { bookingRequestSchema } from "@event-management/contracts/booking-requests";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import {
  customerEventPreparationSchema,
  eventPreparationSchema,
  staffTimelineSchema,
} from "@event-management/contracts/event-preparation";
import {
  quotationHistorySchema,
  quotationPreparationSchema,
  bookingQuotationSchema,
} from "@event-management/contracts/quotations";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

type Profile = {
  id: string;
  role: string;
  organizerMemberships: { id: string; slug: string; role: string }[];
};

async function read<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);

  return response.json() as Promise<T>;
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const signingIn = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const loginResponse = await signingIn;
  expect(loginResponse.ok()).toBe(true);
  await page.waitForURL((url) => url.pathname.startsWith("/app"));
  const api = new URL("../", loginResponse.url());

  return {
    api,
    profile: await read<Profile>(
      await page.request.get(new URL("me", api).href),
    ),
  };
}

function observeConversationSocket(page: Page, conversationId: string) {
  const topic = `realtime:conversation:${conversationId}`;
  const joins = new Set<string>();
  const state = { joined: 0, closed: 0, broadcasts: [] as unknown[] };

  const frame = (data: string | Buffer) => {
    try {
      // Supabase Realtime v2 sends database broadcasts as binary frames.
      // The header gives the byte lengths of the topic, event and metadata.
      if (Buffer.isBuffer(data) && data[0] === 4 && data[4] === 1) {
        const topicEnd = 5 + data[1]!;
        const eventEnd = topicEnd + data[2]!;

        return {
          ref: undefined,
          topic: data.toString("utf8", 5, topicEnd),
          event: "broadcast",
          payload: {
            event: data.toString("utf8", topicEnd, eventEnd),
            payload: JSON.parse(
              data.toString("utf8", eventEnd + data[3]!),
            ) as unknown,
            status: undefined,
          },
        };
      }

      const value: unknown = JSON.parse(data.toString());

      if (Array.isArray(value)) {
        const [, ref, topic, event, payload] = value;

        return { ref, topic, event, payload } as {
          ref?: string;
          topic?: string;
          event?: string;
          payload?: { status?: string; event?: string; payload?: unknown };
        };
      }

      return value as {
        ref?: string;
        topic?: string;
        event?: string;
        payload?: { status?: string; event?: string; payload?: unknown };
      };
    } catch {
      return null;
    }
  };

  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const value = frame(payload);

      if (value?.topic === topic && value.event === "phx_join" && value.ref)
        joins.add(String(value.ref));
    });
    socket.on("framereceived", ({ payload }) => {
      const value = frame(payload);

      if (value?.topic !== topic) return;

      if (
        value.event === "phx_reply" &&
        value.ref &&
        joins.has(String(value.ref)) &&
        value.payload?.status === "ok"
      ) {
        joins.delete(String(value.ref));
        state.joined++;
      }

      if (
        value.event === "broadcast" &&
        value.payload?.event === "conversation_message_added"
      )
        state.broadcasts.push(value.payload.payload);
    });
    socket.on("close", () => state.closed++);
  });

  return state;
}

function seedQuoteCatalog(
  baseURL: string,
  organizerId: string,
  suffix: string,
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
      "Quote fixtures require a ready local room serving this checkout",
    );

  const host = { id: randomUUID(), name: `Host ${suffix}` };
  const dj = { id: randomUUID(), name: `DJ ${suffix}` };
  const unpriced = { id: randomUUID(), name: `Unpriced ${suffix}` };
  const pkg = { id: randomUUID(), name: `Reception ${suffix}` };
  const contents = {
    inclusions: [{ type: "service", service_id: host.id, minutes: 120 }],
    exclusions: [],
  };

  // Global catalog writes are unavailable in the seeded multi-organizer room.
  // Seed catalog parents locally and exercise the inquiry/quote API below.
  execFileSync(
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
      "--quiet",
      `--set=organizer=${organizerId}`,
      `--set=suffix=${suffix}`,
      `--set=host_id=${host.id}`,
      `--set=host_name=${host.name}`,
      `--set=dj_id=${dj.id}`,
      `--set=dj_name=${dj.name}`,
      `--set=unpriced_id=${unpriced.id}`,
      `--set=unpriced_name=${unpriced.name}`,
      `--set=package_id=${pkg.id}`,
      `--set=package_name=${pkg.name}`,
      `--set=contents=${JSON.stringify(contents)}`,
    ],
    {
      input: `
BEGIN;
INSERT INTO services
  (id, organizer_id, name, slug, description, pricing_mode, base_price_minor, included_minutes, extra_hour_rate_minor)
VALUES
  (:'host_id', :'organizer', :'host_name', 'quote-host-' || :'suffix', 'Included host', 'base_excess', 500000, 120, 75000),
  (:'dj_id', :'organizer', :'dj_name', 'quote-dj-' || :'suffix', 'Standalone DJ', 'base_excess', 500000, 240, 50000),
  -- Requested hours exceed the included hour and no excess rate is set.
  (:'unpriced_id', :'organizer', :'unpriced_name', 'quote-unpriced-' || :'suffix', 'Missing price', 'base_excess', 500000, 60, NULL);
INSERT INTO packages (id, organizer_id, name, slug, max_guests, price, contents)
VALUES (:'package_id', :'organizer', :'package_name', 'quote-reception-' || :'suffix', 100, 15000, :'contents'::jsonb);
COMMIT;
`,
    },
  );

  return { host, dj, pkg, unpriced };
}

test("booking quotes preserve daily selections, revisions and the confirmed version", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  const admin = await login(page, fixtures.organizerAdminEmails.amac);

  const organizer = admin.profile.organizerMemberships.find(
    ({ slug }) => slug === "styled-by-amac",
  );

  expect(organizer?.role).toBe("admin");

  if (!organizer || !baseURL)
    throw new Error("AMAC and a local room are required");

  const customerContext = await browser.newContext({ baseURL });
  const customer = await customerContext.newPage();
  customer.setDefaultTimeout(15_000);
  const buyer = await login(customer, fixtures.customerEmails[0]!);
  expect(buyer.profile.role).toBe("customer");
  const headers = { "X-Organizer-Id": organizer.id };
  const catalogHeaders = { "X-Organizer-Slug": organizer.slug };

  const adminApi = (path: string) => new URL(path, admin.api).href;

  const buyerApi = (path: string) => new URL(path, buyer.api).href;

  const suffix = randomUUID().slice(0, 8);

  try {
    const image = await readFile(
      new URL("../../public/images/wedding.jpg", import.meta.url),
    );
    async function venue(name: string, price: number) {
      const media = await read<{ id: string }>(
        await page.request.post(adminApi("admin/catalog-media"), {
          headers: catalogHeaders,
          multipart: {
            file: {
              name: "wedding.jpg",
              mimeType: "image/jpeg",
              buffer: image,
            },
          },
        }),
      );

      return read<{ id: string; name: string }>(
        await page.request.post(adminApi("admin/venues"), {
          headers: catalogHeaders,
          data: {
            name: `${name} ${suffix}`,
            description: "Daily quotation fixture",
            location: "Davao",
            maxGuests: 100,
            fixedPricePesos: price,
            thumbnailMediaId: media.id,
            published: true,
          },
        }),
      );
    }
    const oldVenue = await venue("Original hall", 15000);
    const newVenue = await venue("Replacement hall", 25000);
    const { host, dj, pkg, unpriced } = seedQuoteCatalog(
      baseURL,
      organizer.id,
      suffix,
    );
    const days = [
      {
        date: "2099-07-09",
        guestCount: 35,
        venueId: oldVenue.id,
        services: [{ serviceId: dj.id, requestedHours: 3 }],
      },
      {
        date: "2099-07-08",
        guestCount: 55,
        venueId: oldVenue.id,
        packageId: pkg.id,
        services: [
          { serviceId: dj.id, requestedHours: 6 },
          { serviceId: host.id, requestedHours: 6 },
        ],
      },
    ];
    const input = {
      submissionKey: randomUUID(),
      eventType: "Anniversary",
      contactName: `Quote test ${suffix}`,
      phoneNumber: "09171234567",
      timeZone: "Asia/Manila",
      requestedDays: days,
    };

    const create = (body: object) =>
      customer.request.post(buyerApi("booking-requests"), { data: body });

    for (const requestedDays of [
      [],
      [{ ...days[0], date: "" }],
      [{ ...days[0], guestCount: 0 }],
      [{ ...days[0], services: [days[0]!.services[0], days[0]!.services[0]] }],
    ]) {
      const invalid = await create({
        ...input,
        submissionKey: randomUUID(),
        requestedDays,
      });
      expect(invalid.status()).toBe(400);
    }

    const foreign = await create({
      ...input,
      submissionKey: randomUUID(),
      requestedDays: [{ ...days[0], venueId: randomUUID() }],
    });
    expect([400, 404, 409]).toContain(foreign.status());

    const created = await read<{ bookingRequest: unknown }>(
      await create(input),
    );
    const booking = bookingRequestSchema.parse(created.bookingRequest);
    expect(booking.organizerId).toBe(organizer.id);
    expect(booking.eventDays.map(({ date }) => date)).toEqual([
      "2099-07-08",
      "2099-07-09",
    ]);
    const firstId = booking.eventDays[0]!.id;
    const secondId = booking.eventDays[1]!.id;
    expect(firstId).not.toBe(secondId);
    expect(booking.eventDays.map(({ guestCount }) => guestCount)).toEqual([
      55, 35,
    ]);
    expect(booking.eventDays[0]!.packageId).toBe(pkg.id);
    expect(booking.eventDays[1]!.packageId).toBeNull();
    expect(
      booking.eventDays.map(
        ({ services }) =>
          services.find(({ serviceId }) => serviceId === dj.id)?.requestedHours,
      ),
    ).toEqual([6, 3]);
    const retry = await read<{ bookingRequest: unknown }>(await create(input));
    expect(bookingRequestSchema.parse(retry.bookingRequest).id).toBe(
      booking.id,
    );
    const reloaded = await read<{ bookingRequest: unknown }>(
      await customer.request.get(buyerApi(`booking-requests/${booking.id}`)),
    );
    expect(
      bookingRequestSchema.parse(reloaded.bookingRequest).eventDays,
    ).toEqual(booking.eventDays);
    expect(booking.status).toBe("under_review");

    const conversations = await read<{
      conversations: { id: string; bookingRequestId: string }[];
    }>(
      await customer.request.get(
        buyerApi(`messages/conversations?bookingRequestId=${booking.id}`),
      ),
    );

    const conversation = conversations.conversations.find(
      ({ bookingRequestId }) => bookingRequestId === booking.id,
    );

    expect(conversation).toBeTruthy();
    const path = `organizer-operations/inquiries/${booking.id}`;
    let workflow = await read<InquiryWorkflow>(
      await page.request.get(adminApi(`${path}/workflow`), { headers }),
    );
    async function update(action: InquiryWorkflowAction) {
      workflow = await read<InquiryWorkflow>(
        await page.request.post(adminApi(`${path}/workflow`), {
          headers,
          data: {
            requestId: randomUUID(),
            expectedRevision: workflow.revision,
            expectedBookingRevision: workflow.bookingRevision,
            action,
          },
        }),
      );
    }

    const plan = (id: string, venueId: string) => {
      const day = booking.eventDays.find((item) => item.id === id)!;

      return {
        date: day.date,
        startsAt:
          id === firstId ? `${day.date}T14:00:00Z` : `${day.date}T02:00:00Z`,
        endsAt:
          id === firstId ? `${day.date}T18:00:00Z` : `${day.date}T13:00:00Z`,
        guestCount: day.guestCount,
        venueId,
        packageId: day.packageId,
        setup: "Indoor",
        notes: null,
        services: day.services.map(({ serviceId, requestedHours, notes }) => ({
          serviceId,
          ...(requestedHours == null ? {} : { requestedHours }),
          ...(notes == null ? {} : { notes }),
        })),
      };
    };

    await update({
      kind: "save_day",
      eventDayId: secondId,
      day: {
        ...plan(secondId, oldVenue.id),
        date: "2099-07-10",
        startsAt: "2099-07-10T02:00:00Z",
        endsAt: "2099-07-10T13:00:00Z",
      },
    });
    const movedDate = bookingRequestSchema.parse(
      (
        await read<{ bookingRequest: unknown }>(
          await customer.request.get(
            buyerApi(`booking-requests/${booking.id}`),
          ),
        )
      ).bookingRequest,
    );
    expect(movedDate.eventDays.find(({ id }) => id === secondId)?.date).toBe(
      "2099-07-10",
    );
    expect(
      movedDate.eventDays.find(({ id }) => id === secondId)?.guestCount,
    ).toBe(35);

    for (const day of booking.eventDays) {
      await update({
        kind: "save_day",
        eventDayId: day.id,
        day: plan(day.id, oldVenue.id),
      });

      for (const group of applicableInquiryDayChecks(day))
        await update({
          kind: "record_check",
          eventDayId: day.id,
          group,
          status: "works",
          note: null,
        });
    }

    const quoteUrl = (operation: string) =>
      adminApi(`${path}/quotations${operation}`);

    const prepare = async (dayId: string) =>
      quotationPreparationSchema.parse(
        (
          await read<{ preparation: unknown }>(
            await page.request.get(quoteUrl(`/prepare?eventDayId=${dayId}`), {
              headers,
            }),
          )
        ).preparation,
      );

    const history = async () =>
      quotationHistorySchema.parse(
        await read<unknown>(
          await customer.request.get(
            buyerApi(`booking-requests/${booking.id}/quotations`),
          ),
        ),
      );

    expect((await prepare(firstId)).blockers).toEqual([]);
    expect((await prepare(secondId)).blockers).toEqual([]);
    expect((await history()).quotations).toEqual([]);
    const missingBooking = bookingRequestSchema.parse(
      (
        await read<{ bookingRequest: unknown }>(
          await create({
            ...input,
            submissionKey: randomUUID(),
            requestedDays: [
              {
                date: "2099-07-11",
                guestCount: 20,
                services: [{ serviceId: unpriced.id, requestedHours: 2 }],
              },
            ],
          }),
        )
      ).bookingRequest,
    );
    const missingDay = missingBooking.eventDays[0]!.id;
    const missingPath = adminApi(
      `organizer-operations/inquiries/${missingBooking.id}/quotations`,
    );
    const missingPreparation = quotationPreparationSchema.parse(
      (
        await read<{ preparation: unknown }>(
          await page.request.get(
            `${missingPath}/prepare?eventDayId=${missingDay}`,
            { headers },
          ),
        )
      ).preparation,
    );

    const missingItem = missingPreparation.items.find(
      ({ item }) => item.serviceId === unpriced.id,
    );

    expect(missingItem?.item.fixedPriceMinor).toBeNull();
    expect(missingItem?.amountMinor).toBeNull();
    expect(missingItem?.blockers.length).toBeGreaterThan(0);
    const missingSend = await page.request.post(`${missingPath}/send`, {
      headers,
      data: {
        requestId: randomUUID(),
        days: [],
        terms: null,
        expiryDays: 7,
        downPayment: null,
      },
    });
    expect(missingSend.status()).toBe(400);
    // Chromium can keep existing sockets alive when Playwright disables HTTP.
    // Disconnect only actual Realtime sockets and let the app rejoin normally.
    await customer.addInitScript(() => {
      const Native = window.WebSocket;
      window.WebSocket = class extends Native {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);

          if (new URL(this.url).pathname.endsWith("/realtime/v1/websocket")) {
            const disconnect = () => this.close(4000, "Test network loss");

            window.addEventListener("offline", disconnect, { once: true });
            this.addEventListener(
              "close",
              () => window.removeEventListener("offline", disconnect),
              { once: true },
            );
          }
        }
      };
    });
    const socket = observeConversationSocket(customer, conversation!.id);
    await customer.goto(`/app/messages?conversation=${conversation!.id}`);
    const customerThread = customer.getByRole("region", {
      name: "Conversation",
      exact: true,
    });
    await expect(customerThread).toBeVisible();
    await expect
      .poll(() => socket.joined, {
        timeout: 30_000,
        message: "Customer must join the private conversation channel",
      })
      .toBeGreaterThan(0);

    const excludedContext = await browser.newContext({ baseURL });
    const excluded = await excludedContext.newPage();

    try {
      const excludedSession = await login(
        excluded,
        fixtures.customerEmails[1]!,
      );
      expect(excludedSession.profile.role).toBe("customer");
      expect(excludedSession.profile.id).not.toBe(buyer.profile.id);
      const denied = await excluded.request.post(
        new URL("auth/realtime-token", excludedSession.api).href,
        {
          data: { conversationId: conversation!.id },
        },
      );
      expect(denied.status()).toBe(404);
      const deniedThread = await excluded.request.get(
        new URL(
          `messages/conversations/${conversation!.id}`,
          excludedSession.api,
        ).href,
      );
      expect([403, 404]).toContain(deniedThread.status());
    } finally {
      await excluded.request.post("/v1/auth/logout");
      await excludedContext.close();
    }

    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    const editor = page.getByRole("region", {
      name: "Booking quotation editor",
    });
    await expect(editor).toBeVisible();
    await editor.getByRole("button", { name: "Add fee" }).click();
    const feeDialog = page.getByRole("dialog", { name: "Add fee" });
    await expect(feeDialog).toContainText("Day 1");
    await expect(feeDialog).toContainText(/Jul(?:y)? 8, 2099/);
    await feeDialog.getByRole("button", { name: "Add fee" }).click();
    await expect(feeDialog.getByText("Enter a fee name.")).toBeVisible();
    await expect(feeDialog.getByText("Enter an amount.")).toBeVisible();
    await feeDialog.getByRole("button", { name: "Cancel" }).click();
    await editor.getByRole("button", { name: "Add fee" }).click();
    await expect(feeDialog.getByText("Enter a fee name.")).toHaveCount(0);
    await expect(feeDialog.getByText("Enter an amount.")).toHaveCount(0);
    await feeDialog.getByLabel("Name").fill("Transport");
    await feeDialog.getByLabel("Amount (₱)").fill("500");
    await feeDialog.getByRole("button", { name: "Add fee" }).click();
    await editor.getByRole("button", { name: "Add discount" }).click();
    const discountDialog = page.getByRole("dialog", { name: "Add discount" });
    await discountDialog.getByLabel("Name").fill("Discount");
    await discountDialog.getByLabel("Amount (₱)").fill("1000");
    await discountDialog.getByRole("button", { name: "Add discount" }).click();

    await expect(editor.getByText("Unsaved changes on Day 1")).toBeVisible();
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(editor.getByText("Day 1 draft saved")).toBeVisible();
    const drawer = page.getByRole("dialog", { name: /Event details/ });
    await drawer
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    await expect(editor.getByText("Transport", { exact: true })).toBeVisible();
    await expect(editor.getByText("Discount", { exact: true })).toBeVisible();
    await expect(
      editor.getByText("Day 1 subtotal").locator(".."),
    ).toContainText("₱35,500");
    await expect(editor.getByText("Booking total").locator("..")).toContainText(
      "₱55,500",
    );
    await editor.getByRole("tab", { name: /Day 2/ }).click();
    await expect(editor.getByText("Transport", { exact: true })).toHaveCount(0);
    await expect(editor.getByText("Discount", { exact: true })).toHaveCount(0);
    await editor.getByRole("tab", { name: /Day 1/ }).click();
    await editor.getByRole("button", { name: "Add fee" }).click();
    await feeDialog.getByLabel("Name").fill("Planning test fee");
    await feeDialog.getByLabel("Amount (₱)").fill("100");
    await feeDialog.getByRole("button", { name: "Add fee" }).click();
    await page.getByRole("tab", { name: "Planning", exact: true }).click();
    await page
      .getByRole("button", { name: "Edit day details" })
      .first()
      .click();
    const dayEditor = page.locator("section.planning-day-action").filter({
      has: page.getByRole("heading", { name: "Edit event day" }),
    });
    await dayEditor.getByLabel("Note (optional)").fill("Planning save test");

    const planningSave = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/workflow"),
    );

    await dayEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await planningSave).ok()).toBe(true);
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    await expect(
      editor.getByText("Planning test fee", { exact: true }),
    ).toBeVisible();
    await editor
      .getByRole("button", { name: "Delete Planning test fee" })
      .click();
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(editor.getByText("Day 1 draft saved")).toBeVisible();
    workflow = await read<InquiryWorkflow>(
      await page.request.get(adminApi(`${path}/workflow`), { headers }),
    );

    const otherContext = await browser.newContext({ baseURL });
    const otherPage = await otherContext.newPage();

    try {
      await login(otherPage, fixtures.organizerAdminEmails.amac);
      await otherPage.goto(
        `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
      );
      await otherPage
        .getByRole("button", { name: "Event details", exact: true })
        .click();
      await otherPage.getByRole("tab", { name: "Quotes", exact: true }).click();
      const otherEditor = otherPage.getByRole("region", {
        name: "Booking quotation editor",
      });
      await expect(
        otherEditor.getByText("Transport", { exact: true }),
      ).toBeVisible();
      await editor.getByRole("button", { name: "Add fee" }).click();
      await feeDialog.getByLabel("Name").fill("Session A fee");
      await feeDialog.getByLabel("Amount (₱)").fill("100");
      await feeDialog.getByRole("button", { name: "Add fee" }).click();
      await otherEditor.getByRole("button", { name: "Add fee" }).click();
      const otherFee = otherPage.getByRole("dialog", { name: "Add fee" });
      await otherFee.getByLabel("Name").fill("Session B fee");
      await otherFee.getByLabel("Amount (₱)").fill("200");
      await otherFee.getByRole("button", { name: "Add fee" }).click();
      await otherEditor.getByRole("button", { name: "Save draft" }).click();
      await expect(otherEditor.getByText("Day 1 draft saved")).toBeVisible();
      await editor.getByRole("button", { name: "Save draft" }).click();
      await expect(
        editor.getByText(
          "This quotation has changed. Your changes have not been saved.",
        ),
      ).toBeVisible();
      await expect(
        editor.getByText("Session A fee", { exact: true }),
      ).toBeVisible();
      await editor.getByRole("button", { name: "Refresh quotation" }).click();
      const refresh = page
        .getByRole("dialog")
        .filter({ has: page.getByRole("button", { name: "Keep editing" }) });
      await refresh.getByRole("button", { name: "Refresh quotation" }).click();
      await expect(
        editor.getByText("Session B fee", { exact: true }),
      ).toBeVisible();
      await expect(
        editor.getByText("Session A fee", { exact: true }),
      ).toHaveCount(0);
      await editor
        .getByRole("button", { name: "Delete Session B fee" })
        .click();
      await editor.getByRole("button", { name: "Save draft" }).click();
      await expect(editor.getByText("Day 1 draft saved")).toBeVisible();
    } finally {
      await otherPage.request.post(adminApi("auth/logout"));
      await otherContext.close();
    }

    await editor.getByRole("button", { name: "Edit Transport" }).click();
    const editFee = page.getByRole("dialog", { name: "Edit fee" });
    await editFee.getByLabel("Amount (₱)").fill("750");
    await editFee.getByRole("button", { name: "Save changes" }).click();
    await editor.getByRole("button", { name: "Delete Discount" }).click();
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(editor.getByText("Day 1 draft saved")).toBeVisible();
    // Restore the original values for the existing sent-quotation assertions.
    await editor.getByRole("button", { name: "Edit Transport" }).click();
    await editFee.getByLabel("Amount (₱)").fill("500");
    await editFee.getByRole("button", { name: "Save changes" }).click();
    await editor.getByRole("button", { name: "Add discount" }).click();
    await discountDialog.getByLabel("Name").fill("Discount");
    await discountDialog.getByLabel("Amount (₱)").fill("1000");
    await discountDialog.getByRole("button", { name: "Add discount" }).click();

    const firstDraft = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/draft"),
    );

    await editor.getByRole("button", { name: "Confirm day 1" }).click();
    expect((await firstDraft).ok()).toBe(true);
    await expect(
      editor.getByRole("button", { name: "Confirm day 2" }),
    ).toBeVisible();

    const secondDraft = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/draft"),
    );

    await editor.getByRole("button", { name: "Confirm day 2" }).click();
    expect((await secondDraft).ok()).toBe(true);
    const review = page.getByRole("dialog", { name: "Review quotation" });
    await expect(review).toBeVisible();
    await review.getByLabel("Require down payment").check();
    await review.getByRole("textbox", { name: "Percentage (%)" }).fill("20");
    await expect(review.getByLabel("Quotation expiry")).toHaveValue("7");

    const delivery = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/quotations/send"),
    );

    await review.getByRole("button", { name: "Send quotation" }).click();
    const sent = await delivery;
    expect(sent.ok(), await sent.text()).toBe(true);
    const first = {
      quotation: bookingQuotationSchema.parse((await sent.json()).quotation),
      data: sent.request().postDataJSON(),
    };
    expect(first.quotation.days.map((day) => day.eventDayId)).toEqual([
      firstId,
      secondId,
    ]);
    expect(first.quotation.downPaymentMinor).toBeGreaterThan(0);
    expect(first.quotation.expiryDays).toBe(7);
    expect(
      first.quotation.days[0]!.items.find((item) => item.name === "Transport")
        ?.amountMinor,
    ).toBe(50000);
    expect(
      first.quotation.days[0]!.items.find((item) => item.name === "Discount")
        ?.amountMinor,
    ).toBe(100000);
    expect(
      first.quotation.days[0]!.items.find((item) => item.serviceId === dj.id)
        ?.amountMinor,
    ).toBe(600000);
    expect(
      first.quotation.days[1]!.items.find((item) => item.serviceId === dj.id)
        ?.amountMinor,
    ).toBe(500000);
    const replay = await read<{ quotation: unknown }>(
      await page.request.post(quoteUrl("/send"), { headers, data: first.data }),
    );
    expect(bookingQuotationSchema.parse(replay.quotation).id).toBe(
      first.quotation.id,
    );
    expect([403, 404]).toContain(
      (
        await customer.request.post(quoteUrl("/send"), { data: first.data })
      ).status(),
    );
    expect(
      (
        await page.request.post(quoteUrl("/send"), {
          headers,
          data: { ...first.data, requestId: randomUUID() },
        })
      ).status(),
    ).toBe(409);
    expect((await history()).quotations.map(({ id }) => id)).toEqual([
      first.quotation.id,
    ]);
    await expect
      .poll(
        () =>
          socket.broadcasts.some((value) => {
            if (!value || typeof value !== "object") return false;

            const canonical = Object.fromEntries(
              Object.entries(value).filter(([key]) => key !== "id"),
            );

            const parsed = conversationMessageAddedSchema.safeParse(canonical);

            return (
              parsed.success &&
              parsed.data.conversationId === conversation!.id &&
              parsed.data.message.quotationId === first.quotation.id
            );
          }),
        {
          timeout: 15_000,
          message: "The private broadcast must carry this booking quotation",
        },
      )
      .toBe(true);
    await expect(
      customerThread.getByRole("button", { name: "View quotation" }).first(),
    ).toBeVisible({ timeout: 10_000 });
    const joinsBeforeOffline = socket.joined;
    const closesBeforeOffline = socket.closed;
    await customerContext.setOffline(true);
    await expect
      .poll(() => socket.closed, { timeout: 15_000 })
      .toBeGreaterThan(closesBeforeOffline);
    const missedMessage = `Reconnect check ${randomUUID()}`;
    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("textbox", { name: "Reply", exact: true })
      .fill(missedMessage);

    const reply = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/messages"),
    );

    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    expect((await reply).ok()).toBe(true);
    await expect(
      page
        .getByRole("log", { name: "Conversation messages" })
        .getByText(missedMessage, { exact: true }),
    ).toBeVisible();
    await customerContext.setOffline(false);
    await expect
      .poll(() => socket.joined, {
        timeout: 45_000,
        message: "Receiver must rejoin after reconnecting",
      })
      .toBeGreaterThan(joinsBeforeOffline);
    await expect(
      customerThread.getByText(missedMessage, { exact: true }),
    ).toHaveCount(1, { timeout: 30_000 });
    await customer.reload();
    await expect(
      customerThread.getByText(missedMessage, { exact: true }),
    ).toHaveCount(1);
    // A changed venue creates a new booking-wide version. The other day remains included.
    await update({
      kind: "save_day",
      eventDayId: firstId,
      day: plan(firstId, newVenue.id),
    });

    for (const group of applicableInquiryDayChecks(
      workflow.days.find(({ id }) => id === firstId)!,
    ))
      await update({
        kind: "record_check",
        eventDayId: firstId,
        group,
        status: "works",
        note: null,
      });

    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    await page.getByRole("button", { name: "Revise quotation" }).click();
    const revisionEditor = page.getByRole("region", {
      name: "Booking quotation editor",
    });
    await revisionEditor
      .getByLabel("Reason for this day’s revision")
      .fill("Venue changed");

    const revisedDraft = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/draft"),
    );

    await revisionEditor.getByRole("button", { name: "Confirm day 1" }).click();
    expect((await revisedDraft).ok()).toBe(true);
    await revisionEditor.getByRole("button", { name: "Confirm day 2" }).click();
    const revisionReview = page.getByRole("dialog", {
      name: "Review quotation",
    });
    await expect(revisionReview).toBeVisible();

    const issued = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/send"),
    );

    await revisionReview
      .getByRole("button", { name: "Send quotation" })
      .click();
    const replacement = await issued;
    expect(replacement.ok(), await replacement.text()).toBe(true);
    const revision = {
      quotation: bookingQuotationSchema.parse(
        (await replacement.json()).quotation,
      ),
    };
    expect(revision.quotation.version).toBe(2);
    expect(revision.quotation.days.map((day) => day.eventDayId)).toEqual([
      firstId,
      secondId,
    ]);
    expect(revision.quotation.days[0]!.revisionReason).toBe("Venue changed");
    expect(
      revision.quotation.days[0]!.items.find(
        (item) => item.venueId === newVenue.id,
      )?.amountMinor,
    ).toBe(2500000);
    expect((await history()).quotations.map(({ id }) => id)).toEqual([
      revision.quotation.id,
      first.quotation.id,
    ]);

    const historical = (await history()).quotations.find(
      ({ id }) => id === first.quotation.id,
    );

    expect(
      historical?.days.map(({ items, totalAmountMinor }) => ({
        items,
        totalAmountMinor,
      })),
    ).toEqual(
      first.quotation.days.map(({ items, totalAmountMinor }) => ({
        items,
        totalAmountMinor,
      })),
    );
    expect(historical?.totalAmountMinor).toBe(first.quotation.totalAmountMinor);

    // The customer must accept the whole quotation before either day is confirmed.
    const blocked = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(
          adminApi(`${path}/confirmation?eventDayId=${firstId}`),
          { headers },
        ),
      ),
    );
    expect(blocked.canConfirm).toBe(false);
    await customer.goto(
      `/app/messages?conversation=${conversation!.id}&quotation=${revision.quotation.id}`,
    );
    const customerQuote = customer.getByRole("dialog", {
      name: "Quotation",
      exact: true,
    });
    await customerQuote
      .getByRole("button", { name: "Accept quotation" })
      .click();
    const acceptDialog = customer.getByRole("dialog", {
      name: "Accept quotation",
    });

    const accepting = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/response"),
    );

    await acceptDialog
      .getByRole("button", { name: "Accept quotation" })
      .click();
    expect((await accepting).ok()).toBe(true);
    await expect(customerQuote.getByText(/Quotation accepted/)).toBeVisible();
    expect((await history()).currentOffer?.customerResponse).toBe("accepted");

    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Booking", exact: true }).click();
    const selector = page.getByLabel("Event day");
    await selector.selectOption(firstId);
    const bookingPanel = page.getByRole("tabpanel", { name: "Booking" });

    const confirming = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/confirmation"),
    );

    await bookingPanel
      .getByRole("button", { name: /^Confirm (?:1 )?day$/i })
      .click();
    expect((await confirming).ok()).toBe(true);
    const confirmed = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(
          adminApi(`${path}/confirmation?eventDayId=${firstId}`),
          { headers },
        ),
      ),
    );
    expect(confirmed.brief?.day.id).toBe(firstId);
    expect(confirmed.brief?.quotation.id).toBe(
      revision.quotation.days.find((day) => day.eventDayId === firstId)!.id,
    );
    const untouched = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(
          adminApi(`${path}/confirmation?eventDayId=${secondId}`),
          { headers },
        ),
      ),
    );
    expect(untouched.brief).toBeNull();

    const preparationPath = adminApi(`${path}/preparation`);
    const preparation = eventPreparationSchema.parse(
      await read<unknown>(await page.request.get(preparationPath, { headers })),
    );
    expect(preparation.days.map(({ id }) => id)).toContain(firstId);
    expect(preparation.days.map(({ id }) => id)).not.toContain(secondId);
    expect(confirmed.brief?.day.endDate).toBe("2099-07-09");

    // Confirming the second day preserves the first day's brief.
    const secondQuoteId = revision.quotation.days.find(
      (day) => day.eventDayId === secondId,
    )!.id;

    const nextConfirmation = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.post(adminApi(`${path}/confirmation`), {
          headers,
          data: { eventDayId: secondId, quotationId: secondQuoteId },
        }),
      ),
    );
    expect(nextConfirmation.brief?.day.id).toBe(secondId);
    expect(nextConfirmation.brief?.quotation.id).toBe(secondQuoteId);
    const preserved = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(
          adminApi(`${path}/confirmation?eventDayId=${firstId}`),
          { headers },
        ),
      ),
    );
    expect(preserved.brief).toEqual(confirmed.brief);

    const activityName = `Overnight setup ${suffix}`;
    const privateName = `Private preparation ${suffix}`;
    const prepared = eventPreparationSchema.parse(
      await read<unknown>(
        await page.request.post(preparationPath, {
          headers,
          data: {
            kind: "add_activity",
            eventDayId: firstId,
            activity: activityName,
            description: null,
            scheduledAt: "2099-07-08T15:00:00Z",
            isCustomerVisible: true,
          },
        }),
      ),
    );
    expect(
      prepared.activities.find(({ activity }) => activity === activityName)
        ?.eventDayId,
    ).toBe(firstId);
    await read<unknown>(
      await page.request.post(preparationPath, {
        headers,
        data: {
          kind: "add_task",
          task: privateName,
          notes: null,
          dueAt: null,
          isRequired: false,
          isCustomerVisible: false,
        },
      }),
    );
    const customerPreparation = customerEventPreparationSchema.parse(
      await read<unknown>(
        await customer.request.get(
          buyerApi(`messages/conversations/${conversation!.id}/preparation`),
        ),
      ),
    );
    expect(
      customerPreparation.activities.find(
        ({ activity }) => activity === activityName,
      )?.eventDayId,
    ).toBe(firstId);
    expect(
      customerPreparation.tasks.some(({ task }) => task === privateName),
    ).toBe(false);

    const linkPath = (dayId: string) =>
      `${preparationPath}/days/${dayId}/staff-link`;

    const link = await read<{ url: string | null }>(
      await page.request.post(linkPath(firstId), {
        headers,
        data: { action: "create" },
      }),
    );
    expect(link.url).toBeTruthy();
    const linkUrl = new URL(link.url!);
    expect(linkUrl.origin).toBe(new URL(baseURL).origin);
    const token = linkUrl.hash.slice(1);
    expect(token).toBeTruthy();
    const staffContext = await browser.newContext({ baseURL });
    const staff = await staffContext.newPage();

    try {
      const timeline = staffTimelineSchema.parse(
        await read<unknown>(
          await staff.request.get(buyerApi("staff-timeline"), {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ),
      );
      expect(timeline.day).toBe("2099-07-08");
      expect(timeline.endsAt).toBe("2099-07-08T18:00:00.000Z");
      expect(
        timeline.activities.some(({ activity }) => activity === activityName),
      ).toBe(true);
      await staff.goto(link.url!);
      await expect(staff.getByLabel(activityName)).toBeVisible();
      await staff.getByLabel(activityName).click();
      await expect(staff.getByLabel(activityName)).toBeChecked();
      await staff.reload();
      await expect(staff.getByLabel(activityName)).toBeChecked();

      workflow = await read<InquiryWorkflow>(
        await page.request.get(adminApi(`${path}/workflow`), { headers }),
      );
      await update({
        kind: "move_day",
        eventDayId: firstId,
        day: {
          ...plan(firstId, newVenue.id),
          date: "2099-07-12",
          startsAt: "2099-07-12T14:00:00Z",
          endsAt: "2099-07-12T18:00:00Z",
        },
        checks: {
          date_and_crew: { status: "works", note: null },
          venue_and_setup: { status: "works", note: null },
          services: { status: "works", note: null },
        },
      });

      const oldDay = workflow.days.find(({ id }) => id === firstId);

      expect(oldDay?.status).toBe("moved");
      expect(oldDay?.replacementEventDayId).toBeTruthy();
      const replacementId = oldDay!.replacementEventDayId!;
      expect(replacementId).not.toBe(firstId);
      const oldConfirmation = confirmationStateSchema.parse(
        await read<unknown>(
          await page.request.get(
            adminApi(`${path}/confirmation?eventDayId=${firstId}`),
            { headers },
          ),
        ),
      );
      expect(oldConfirmation.brief?.quotation.id).toBe(
        revision.quotation.days.find((day) => day.eventDayId === firstId)!.id,
      );
      expect(
        (
          await staff.request.get(buyerApi("staff-timeline"), {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).status(),
      ).toBe(404);
      const replacementLink = await read<{ url: string | null }>(
        await page.request.post(linkPath(replacementId), {
          headers,
          data: { action: "create" },
        }),
      );
      expect(replacementLink.url).toBeTruthy();
      const replacementToken = new URL(replacementLink.url!).hash.slice(1);
      expect(replacementToken).not.toBe(token);
      const replacementTimeline = staffTimelineSchema.parse(
        await read<unknown>(
          await staff.request.get(buyerApi("staff-timeline"), {
            headers: { Authorization: `Bearer ${replacementToken}` },
          }),
        ),
      );
      expect(replacementTimeline.day).toBe("2099-07-12");
      expect(
        replacementTimeline.activities.some(
          ({ activity }) => activity === activityName,
        ),
      ).toBe(false);
      await update({ kind: "cancel_day", eventDayId: replacementId });
      expect(
        (
          await staff.request.get(buyerApi("staff-timeline"), {
            headers: { Authorization: `Bearer ${replacementToken}` },
          })
        ).status(),
      ).toBe(404);
    } finally {
      await staffContext.close();
    }

    await customer.goto(
      `/app/messages?conversation=${conversation!.id}&quotation=${first.quotation.id}`,
    );
    const dialog = customer.getByRole("dialog", {
      name: "Quotation",
      exact: true,
    });
    await dialog.getByText("Day 1", { exact: false }).first().click();
    await expect(
      dialog.getByText(oldVenue.name, { exact: true }).first(),
    ).toBeVisible();
    await expect(dialog.getByText(newVenue.name, { exact: true })).toHaveCount(
      0,
    );
    await customer.reload();
    await dialog.getByText("Day 1", { exact: false }).first().click();
    await expect(
      dialog.getByText(oldVenue.name, { exact: true }).first(),
    ).toBeVisible();
  } finally {
    await customerContext.setOffline(false);
    await Promise.allSettled([
      customer.request.post(buyerApi("auth/logout")),
      page.request.post(adminApi("auth/logout")),
    ]);
    await customerContext.close();
  }
});

const manilaDay = (offset: number) => {
  const day = new Date(
    `${calendarDateInTimeZone(new Date(), "Asia/Manila")}T00:00:00Z`,
  );
  day.setUTCDate(day.getUTCDate() + offset);

  return day.toISOString().slice(0, 10);
};

for (const storefront of [false, true]) {
  test(`${storefront ? "Storefront" : "Manual"} intake keeps dates and counts together after a lost response`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    page.setDefaultTimeout(12_000);
    await page.setViewportSize(
      storefront ? { width: 390, height: 844 } : { width: 1366, height: 900 },
    );
    const { api, profile } = await login(page, fixtures.customerEmails[0]!);
    expect(profile.role).toBe("customer");
    const contact = "Daily " + randomUUID().slice(0, 8);
    const wizard = page.locator("dialog.booking-wizard");

    const button = (name: string) =>
      wizard.getByRole("button", { name, exact: true });

    const endpoint = storefront
      ? /\/v1\/organizers\/[^/]+\/inquiries$/
      : /\/v1\/booking-requests$/;
    const ids: string[] = [];
    const bodies: { submissionKey: string }[] = [];

    const chooseStartDate = async (shortcut: "Tomorrow" | "In a week") => {
      await wizard
        .getByRole("dialog", { name: "Choose start date" })
        .getByRole("button", { name: shortcut, exact: true })
        .click();
    };

    const finishDay = async (guests: number) => {
      await wizard.getByLabel("Start time", { exact: true }).fill("18:00");
      await wizard.getByLabel("End time", { exact: true }).fill("23:00");
      await wizard.getByLabel("Guests (optional)").fill(String(guests));
      await button("Done").click();
    };

    const services = wizard.getByRole("group", { name: /^Services/ });

    const addService = async (index: number) => {
      const name = services.locator("strong").nth(index);
      await name.click();
      await expect(services.getByRole("checkbox").nth(index)).toBeChecked();

      return (await name.textContent())!;
    };

    try {
      if (storefront) {
        await page.goto("/o/styled-by-amac");
        const plan = page
          .getByRole("button", { name: "Plan a custom event" })
          .first();
        await expect(
          plan.locator("xpath=ancestor::astro-island"),
        ).not.toHaveAttribute("ssr", "");
        await plan.click();
      } else {
        // This dialog only books the initial organizer's packages.
        await page.goto("/app/home?book=hiraya-garden-wedding-reception");
      }

      await wizard.getByRole("radio", { name: "Birthday" }).check();
      await wizard.getByLabel("Contact name").fill(contact);
      await wizard.getByLabel("Phone number").fill("09171234567");
      await button("Continue").click();
      await wizard.getByLabel("Number of event days").fill("2");
      await button("Continue").click();

      // The later date is entered first so saving has to reorder whole days.
      await wizard.getByRole("button", { name: /^Start date:/ }).click();
      await chooseStartDate("In a week");
      await finishDay(45);
      await wizard.getByRole("button", { name: /^Start date:/ }).click();
      await chooseStartDate("In a week");
      await expect(
        wizard.getByText("Choose a different date for each day."),
      ).toBeVisible();
      await chooseStartDate("Tomorrow");
      await finishDay(28);
      await button("Continue").click();

      if (!storefront)
        await expect(
          wizard.getByRole("radio", {
            name: /Hiraya Garden Wedding Reception/,
          }),
        ).toBeChecked();

      await wizard.getByLabel("Apply to all event days").uncheck();
      const laterService = await addService(0);
      await button("Next day").click();
      const earlierService = await addService(1);
      await button("Review request").click();

      const days = wizard.getByRole("article");

      const expectReview = async () => {
        await expect(days).toHaveCount(2);
        await expect(days.nth(0)).toContainText("45 guests");
        await expect(days.nth(0)).toContainText(laterService);
        await expect(days.nth(1)).toContainText("28 guests");
        await expect(days.nth(1)).toContainText(earlierService);
      };

      await expectReview();

      const submit = button(
        storefront ? "Submit Booking Request" : "Submit booking request",
      );
      await expect(submit).toBeEnabled();
      // Let the server commit, then cut only the first response on its way back.
      await page.route(endpoint, async (route) => {
        if (route.request().method() !== "POST") return route.continue();

        bodies.push(route.request().postDataJSON());
        const result = await route.fetch();

        if (!result.ok()) return route.fulfill({ response: result });

        const body = await result.json();
        ids.push(storefront ? body.inquiryId : body.bookingRequest.id);

        if (ids.length === 1) return route.abort("connectionreset");

        return route.fulfill({ response: result });
      });
      await submit.click();
      await expect(wizard.getByRole("alert").first()).toBeVisible();
      expect(ids).toHaveLength(1);
      await expectReview();
      await submit.press("Enter");
      await expect(
        page.getByRole("heading", {
          name: storefront ? "Inquiry sent" : "Booking request submitted",
          exact: true,
        }),
      ).toBeVisible();
      expect(ids).toEqual([expect.any(String), ids[0]]);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]!.submissionKey).toEqual(expect.any(String));
      expect(bodies[1]).toEqual(bodies[0]);
      await page.reload();
      const response = await read<{ bookingRequest: unknown }>(
        await page.request.get(new URL("booking-requests/" + ids[0], api).href),
      );
      const saved = bookingRequestSchema.parse(response.bookingRequest);
      expect(saved.customerId).toBe(profile.id);
      expect(
        saved.eventDays.map(({ date, guestCount, services }) => [
          date,
          guestCount,
          services.map(({ name }) => name),
        ]),
      ).toEqual([
        [manilaDay(1), 28, [earlierService]],
        [manilaDay(7), 45, [laterService]],
      ]);

      // The dashboard link preselects its package; the storefront does not.
      for (const day of saved.eventDays)
        expect(Boolean(day.packageId)).toBe(!storefront);
    } finally {
      await page.unrouteAll({ behavior: "wait" });
      await page.request.post(new URL("auth/logout", api).href);
    }
  });
}
