import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { conversationMessageAddedSchema } from "@event-management/contracts/realtime-events";
import {
  applicableInquiryDayChecks,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  calendarDateInTimeZone,
  shiftCalendarDate,
} from "@event-management/contracts/calendar-date";
import { bookingRequestSchema } from "@event-management/contracts/booking-requests";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import {
  customerEventPreparationSchema,
  eventPreparationSchema,
  staffTimelineSchema,
} from "@event-management/contracts/event-preparation";
import {
  organizerQuotationComparisonSchema,
  quotationHistorySchema,
  quotationPreparationSchema,
  quotationSchema,
  type QuotationItemInput,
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
  const canvas = [
    {
      id: randomUUID(),
      title: "Included services",
      widgets: [
        {
          id: randomUUID(),
          type: "service",
          serviceId: host.id,
          x: 0,
          y: 0,
          w: 6,
          h: 4,
          markdown: "",
          mediaId: null,
          alt: "",
          caption: "",
          autoplay: false,
          serviceTerms: { includedHours: 2, hourlyRatePesos: 750 },
        },
      ],
    },
  ];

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
      `--set=canvas=${JSON.stringify(canvas)}`,
    ],
    {
      input: `
BEGIN;
INSERT INTO services
  (id, organizer_id, name, slug, description, fixed_price_pesos, hourly_rate_pesos, included_hours)
VALUES
  (:'host_id', :'organizer', :'host_name', 'quote-host-' || :'suffix', 'Included host', 5000, 750, 2),
  (:'dj_id', :'organizer', :'dj_name', 'quote-dj-' || :'suffix', 'Standalone DJ', 5000, 500, 4),
  (:'unpriced_id', :'organizer', :'unpriced_name', 'quote-unpriced-' || :'suffix', 'Missing price', NULL, NULL, NULL);
INSERT INTO packages (id, organizer_id, name, slug, max_guests, price, canvas)
VALUES (:'package_id', :'organizer', :'package_name', 'quote-reception-' || :'suffix', 100, 15000, :'canvas'::jsonb);
COMMIT;
`,
    },
  );

  return { host, dj, pkg, unpriced };
}

test("daily quotes preserve selections, prices, revisions and the confirmed version", async ({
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
            sections: [
              {
                id: randomUUID(),
                title: "",
                widgets: [
                  {
                    id: randomUUID(),
                    type: "photo",
                    x: 0,
                    y: 0,
                    w: 12,
                    h: 6,
                    markdown: "",
                    media,
                    alt: "Wedding fixture photo",
                    caption: "",
                  },
                ],
              },
            ],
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

    const history = async (dayId: string) =>
      quotationHistorySchema.parse(
        await read<unknown>(
          await customer.request.get(
            buyerApi(
              `booking-requests/${booking.id}/quotations?eventDayId=${dayId}`,
            ),
          ),
        ),
      );

    const comparison = async (dayId: string) => {
      const value = await read<unknown>(
        await page.request.get(quoteUrl(`/comparison?eventDayId=${dayId}`), {
          headers,
        }),
      );

      return value === null
        ? null
        : organizerQuotationComparisonSchema.parse(value);
    };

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
    const missingId = missingBooking.eventDays[0]!.id;
    const missingPath = adminApi(
      `organizer-operations/inquiries/${missingBooking.id}/quotations`,
    );
    const missingPreparation = quotationPreparationSchema.parse(
      (
        await read<{ preparation: unknown }>(
          await page.request.get(
            `${missingPath}/prepare?eventDayId=${missingId}`,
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
        eventDayId: missingId,
        expectedScopeRevision: missingPreparation.expectedScopeRevision,
        expectedPricingRevision: missingPreparation.expectedPricingRevision,
        expectedDayUpdatedAt: missingPreparation.expectedDayUpdatedAt,
        currentOffer: missingPreparation.currentOffer,
        expectedDraftRevision: null,
        terms: null,
        revisionReason: null,
        items: missingPreparation.items.map(({ item }) => item),
        requestId: randomUUID(),
        expectedPendingReviewIds: [],
      },
    });

    expect(missingSend.status()).toBe(400);
    const missingHistory = quotationHistorySchema.parse(
      await read<unknown>(
        await customer.request.get(
          buyerApi(
            `booking-requests/${missingBooking.id}/quotations?eventDayId=${missingId}`,
          ),
        ),
      ),
    );
    expect(missingHistory.quotations).toEqual([]);

    const fee = (
      type: "fee" | "discount",
      name: string,
      amount: number,
      sortOrder: number,
    ): QuotationItemInput => ({
      id: randomUUID(),
      type,
      name,
      description: null,
      fixedPriceMinor: amount,
      includedHours: null,
      hourlyRateMinor: null,
      totalHours: null,
      sortOrder,
      packageId: null,
      venueId: null,
      serviceId: null,
    });

    function draftInput(prepared: Awaited<ReturnType<typeof prepare>>) {
      expect(prepared.blockers).toEqual([]);

      return {
        eventDayId: prepared.eventDayId,
        expectedScopeRevision: prepared.expectedScopeRevision,
        expectedPricingRevision: prepared.expectedPricingRevision,
        expectedDayUpdatedAt: prepared.expectedDayUpdatedAt,
        currentOffer: prepared.currentOffer,
        expectedDraftRevision: prepared.draft?.revision ?? null,
        terms: null,
        revisionReason: null,
        items: prepared.items.map(({ item }) => item),
      };
    }
    const firstPreparation = await prepare(firstId);

    const draftItems = [
      ...firstPreparation.items.map(({ item }) => item),
      fee("fee", "Transport", 50000, 90),
      fee("discount", "Discount", 100000, 91),
    ];

    const savedDraft = await read<{
      draft: { revision: string; items: QuotationItemInput[] };
    }>(
      await page.request.post(quoteUrl("/draft"), {
        headers,
        data: {
          eventDayId: firstId,
          expectedScopeRevision: firstPreparation.expectedScopeRevision,
          expectedPricingRevision: firstPreparation.expectedPricingRevision,
          expectedDayUpdatedAt: firstPreparation.expectedDayUpdatedAt,
          currentOffer: firstPreparation.currentOffer,
          expectedDraftRevision: null,
          terms: null,
          revisionReason: null,
          items: draftItems,
        },
      }),
    );
    expect((await prepare(firstId)).draft?.revision).toBe(
      savedDraft.draft.revision,
    );
    expect((await prepare(firstId)).draft?.items).toEqual(
      savedDraft.draft.items,
    );
    expect(await comparison(firstId)).toBeNull();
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
    await page.getByLabel("Event day").selectOption(firstId);

    const delivery = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/quotations/send"),
    );

    await page.getByRole("button", { name: "Send", exact: true }).click();
    const sent = await delivery;
    expect(sent.ok()).toBe(true);
    const first = {
      quotation: quotationSchema.parse((await sent.json()).quotation),
      data: sent.request().postDataJSON(),
    };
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
              parsed.data.message.quotationId === first.quotation.id &&
              parsed.data.message.eventDayId === firstId
            );
          }),
        {
          timeout: 15_000,
          message: "The private broadcast must carry this quotation and day",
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
    const preparedSecond = draftInput(await prepare(secondId));
    const terms = "Keep the same load-in time";
    await read<unknown>(
      await page.request.post(quoteUrl("/draft"), {
        headers,
        data: {
          ...draftInput(await prepare(firstId)),
          terms,
          revisionReason: "Venue changed",
          items: draftItems,
        },
      }),
    );
    await update({
      kind: "save_day",
      eventDayId: firstId,
      day: plan(firstId, newVenue.id),
    });
    // A different day's edit cannot invalidate an already prepared quote.
    const second = {
      quotation: quotationSchema.parse(
        (
          await read<{ quotation: unknown }>(
            await page.request.post(quoteUrl("/send"), {
              headers,
              data: {
                ...preparedSecond,
                requestId: randomUUID(),
                expectedPendingReviewIds: [],
              },
            }),
          )
        ).quotation,
      ),
    };

    for (const [quotation, dayId, amount] of [
      [first.quotation, firstId, 600000],
      [second.quotation, secondId, 500000],
    ] as const) {
      expect(quotation.eventDayId).toBe(dayId);
      expect(quotation.version).toBe(1);
      expect(
        quotation.items.find((item) => item.serviceId === dj.id)?.amountMinor,
      ).toBe(amount);
    }

    expect(
      first.quotation.items.some((item) => item.serviceId === host.id),
    ).toBe(false);
    expect(
      first.quotation.items.find((item) => item.name === "Transport")
        ?.amountMinor,
    ).toBe(50000);
    expect(
      first.quotation.items.find((item) => item.name === "Discount")
        ?.amountMinor,
    ).toBe(100000);
    const replay = await read<{ quotation: unknown }>(
      await page.request.post(quoteUrl("/send"), { headers, data: first.data }),
    );
    expect(quotationSchema.parse(replay.quotation).id).toBe(first.quotation.id);
    const customerSend = await customer.request.post(quoteUrl("/send"), {
      data: first.data,
    });
    expect([403, 404]).toContain(customerSend.status());
    const stale = await page.request.post(quoteUrl("/send"), {
      headers,
      data: { ...first.data, requestId: randomUUID() },
    });
    expect(stale.status()).toBe(409);
    expect((await history(firstId)).quotations.map(({ id }) => id)).toEqual([
      first.quotation.id,
    ]);
    expect((await history(secondId)).quotations.map(({ id }) => id)).toEqual([
      second.quotation.id,
    ]);

    const changed = await comparison(firstId);
    expect(changed?.quotation.id).toBe(first.quotation.id);

    const pending = changed!.reviews.filter(
      ({ status }) => status === "pending",
    );

    expect(pending).toHaveLength(1);
    expect(pending[0]!.changeType).toBe("venue");
    expect(JSON.stringify(pending[0]!.previousSnapshot)).toContain(
      oldVenue.name,
    );
    expect(JSON.stringify(pending[0]!.currentSnapshot)).toContain(
      newVenue.name,
    );
    await update({
      kind: "save_day",
      eventDayId: firstId,
      day: plan(firstId, newVenue.id),
    });
    expect((await comparison(firstId))?.reviews).toEqual(changed!.reviews);
    expect((await comparison(secondId))?.reviews ?? []).toEqual([]);
    await update({
      kind: "save_day",
      eventDayId: secondId,
      day: { ...plan(secondId, oldVenue.id), setup: "Outdoor" },
    });
    const secondChange = await comparison(secondId);

    const secondPending = secondChange!.reviews.filter(
      ({ status }) => status === "pending",
    );

    expect(secondPending).toHaveLength(1);

    const kept = organizerQuotationComparisonSchema.parse(
      await read<unknown>(
        await page.request.post(quoteUrl("/keep"), {
          headers,
          data: {
            eventDayId: secondId,
            quotationId: second.quotation.id,
            expectedQuotationUpdatedAt: second.quotation.updatedAt,
            expectedPendingReviewIds: secondPending.map(({ id }) => id),
          },
        }),
      ),
    );

    expect(kept.quotation.id).toBe(second.quotation.id);
    expect(
      kept.reviews.find(({ id }) => id === secondPending[0]!.id)?.status,
    ).toBe("no_revision_needed");
    const pendingConfirmation = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(
          adminApi(`${path}/confirmation?eventDayId=${firstId}`),
          { headers },
        ),
      ),
    );
    expect(pendingConfirmation.canConfirm).toBe(false);
    expect(
      pendingConfirmation.blockers.some(({ kind }) => kind === "review"),
    ).toBe(true);
    const blocked = await page.request.post(adminApi(`${path}/confirmation`), {
      headers,
      data: { eventDayId: firstId, quotationId: first.quotation.id },
    });
    expect([400, 409]).toContain(blocked.status());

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
    await page.getByLabel("Event day").selectOption(firstId);
    const editor = page.getByRole("region", { name: "Quotation composer" });
    const sendButton = editor.getByRole("button", {
      name: "Send",
      exact: true,
    });
    await expect(editor.getByText(/Planning selections changed/)).toBeVisible();
    await expect(sendButton).toBeDisabled();
    await editor
      .getByRole("button", { name: "Update draft items" })
      .press("Enter");
    await expect(editor.getByLabel("Terms")).toHaveValue(terms);
    await expect(editor.getByLabel("Reason for revision")).toHaveValue(
      "Venue changed",
    );

    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/draft"),
    );

    await editor.getByRole("button", { name: "Save draft" }).click();
    expect((await saved).ok()).toBe(true);
    expect(
      (await comparison(firstId))!.reviews.filter(
        (r) => r.status === "pending",
      ),
    ).toEqual(pending);

    const issued = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/send"),
    );

    await sendButton.click();
    const replacement = await issued;
    expect(replacement.ok()).toBe(true);
    const revision = {
      quotation: quotationSchema.parse((await replacement.json()).quotation),
    };
    expect(revision.quotation.terms).toBe(terms);
    expect(
      revision.quotation.items.find((item) => item.name === "Transport")
        ?.amountMinor,
    ).toBe(50000);
    expect(
      revision.quotation.items.find((item) => item.name === "Discount")
        ?.amountMinor,
    ).toBe(100000);
    expect(revision.quotation.version).toBe(2);
    expect(revision.quotation.previousQuotationId).toBe(first.quotation.id);
    expect(
      revision.quotation.items.find((item) => item.venueId === newVenue.id)
        ?.amountMinor,
    ).toBe(2500000);
    expect(
      revision.quotation.items.find((item) => item.venueId === newVenue.id)!
        .amountMinor -
        first.quotation.items.find((item) => item.venueId === oldVenue.id)!
          .amountMinor,
    ).toBe(1000000);
    const listing = await read<{
      name: string;
      description: string;
      location: string | null;
      maxGuests: number | null;
      sections: unknown[];
      updatedAt: string;
    }>(
      await page.request.get(adminApi(`admin/venues/${oldVenue.id}`), {
        headers: catalogHeaders,
      }),
    );
    await read<unknown>(
      await page.request.put(adminApi(`admin/venues/${oldVenue.id}`), {
        headers: catalogHeaders,
        data: {
          name: `${listing.name} renamed`,
          description: listing.description,
          location: listing.location,
          maxGuests: listing.maxGuests,
          sections: listing.sections,
          fixedPricePesos: 30000,
          published: true,
          expectedUpdatedAt: listing.updatedAt,
        },
      }),
    );
    const previous = await read<{ quotation: unknown }>(
      await customer.request.get(buyerApi(`quotations/${first.quotation.id}`)),
    );
    expect(quotationSchema.parse(previous.quotation).items).toEqual(
      first.quotation.items,
    );
    expect((await history(firstId)).quotations.map(({ id }) => id)).toEqual([
      revision.quotation.id,
      first.quotation.id,
    ]);
    expect((await history(secondId)).quotations.map(({ id }) => id)).toEqual([
      second.quotation.id,
    ]);
    const outdated = await page.request.post(adminApi(`${path}/confirmation`), {
      headers,
      data: { eventDayId: firstId, quotationId: first.quotation.id },
    });
    expect([400, 409]).toContain(outdated.status());

    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    const selector = page.getByLabel("Event day");
    await selector.selectOption(firstId);
    await expect(selector).toHaveValue(firstId);
    const versions = page.getByRole("dialog", { name: "Sent quotes" });
    await page.getByRole("button", { name: "View sent versions" }).click();
    await expect(
      versions.getByText(newVenue.name, { exact: true }),
    ).toBeVisible();
    await versions.getByLabel("Version").selectOption(first.quotation.id);
    await expect(
      versions.getByText(oldVenue.name, { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(versions).toBeHidden();
    await selector.selectOption(secondId);
    await expect(selector).toHaveValue(secondId);
    await page
      .getByRole("button", { name: "View sent quote", exact: true })
      .click();
    await expect(
      versions.getByText(oldVenue.name, { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(versions).toBeHidden();
    await page.getByRole("tab", { name: "Booking", exact: true }).click();
    const bookingPanel = page.getByRole("tabpanel", { name: "Booking" });
    await selector.selectOption(firstId);
    await expect(
      bookingPanel.getByText(/Current quote: version 2/),
    ).toBeVisible();

    const confirming = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/confirmation"),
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
    expect(confirmed.brief?.quotation.id).toBe(revision.quotation.id);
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
    // A second plan can change and be confirmed without replacing the first brief.
    workflow = await read<InquiryWorkflow>(
      await page.request.get(adminApi(`${path}/workflow`), { headers }),
    );
    await update({
      kind: "save_day",
      eventDayId: secondId,
      day: { ...plan(secondId, oldVenue.id), setup: "Outdoor", guestCount: 36 },
    });

    const later = workflow.days.find(({ id }) => id === secondId)!;

    expect(later.guestCount).toBe(36);
    const laterChange = await comparison(secondId);

    const laterPending = laterChange!.reviews.filter(
      ({ status }) => status === "pending",
    );

    expect(laterPending).toHaveLength(1);
    await read<unknown>(
      await page.request.post(quoteUrl("/keep"), {
        headers,
        data: {
          eventDayId: secondId,
          quotationId: second.quotation.id,
          expectedQuotationUpdatedAt: laterChange!.quotation.updatedAt,
          expectedPendingReviewIds: laterPending.map(({ id }) => id),
        },
      }),
    );
    workflow = await read<InquiryWorkflow>(
      await page.request.get(adminApi(`${path}/workflow`), { headers }),
    );

    for (const group of applicableInquiryDayChecks(later)) {
      await update({
        kind: "record_check",
        eventDayId: secondId,
        group,
        status: "works",
        note: null,
      });
    }

    const nextConfirmation = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.post(adminApi(`${path}/confirmation`), {
          headers,
          data: { eventDayId: secondId, quotationId: second.quotation.id },
        }),
      ),
    );
    expect(nextConfirmation.brief?.day.id).toBe(secondId);
    expect(nextConfirmation.brief?.quotation.id).toBe(second.quotation.id);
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
      expect(oldConfirmation.brief?.quotation.id).toBe(revision.quotation.id);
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
      `/app/messages?conversation=${conversation!.id}&quotation=${first.quotation.id}&eventDayId=${firstId}`,
    );
    const dialog = customer.getByRole("dialog", {
      name: "Quotation",
      exact: true,
    });
    await expect(
      dialog.getByText(oldVenue.name, { exact: true }).first(),
    ).toBeVisible();
    await expect(dialog.getByText(newVenue.name, { exact: true })).toHaveCount(
      0,
    );
    await customer.reload();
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
    const dialog = page.getByRole("dialog");

    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });

    const dates = dialog.getByRole("button", { name: /^Event date(?: \d+)?,/ });

    const chooseDate = async (index: number, shortcut: string) => {
      const trigger = dates.nth(index);
      await trigger.click();
      await trigger
        .locator("..")
        .getByRole("button", { name: shortcut, exact: true })
        .click();
    };

    const bookingToday = calendarDateInTimeZone(new Date(), "Asia/Manila");
    const counts = dialog.getByLabel(/^Guest count/);
    const endpoint = storefront
      ? /\/v1\/organizers\/[^/]+\/inquiries$/
      : /\/v1\/booking-requests$/;
    const ids: string[] = [];
    const keys: string[] = [];

    try {
      if (storefront) {
        const session = page.waitForResponse(
          (response) => new URL(response.url()).pathname === "/v1/me",
        );

        await page.goto("/o/styled-by-amac");
        expect((await session).ok()).toBe(true);
        await page
          .getByRole("button", { name: "Plan a custom event" })
          .first()
          .click();
        await dialog.getByLabel("Event type").fill("Birthday");
        await dialog.getByLabel("Contact name").fill(contact);
        await dialog.getByLabel("Phone number").fill("09171234567");
      } else {
        const { packages } = await read<{ packages: { slug: string }[] }>(
          await page.request.get(new URL("packages", api).href),
        );
        expect(packages.length).toBeGreaterThan(0);
        await page.goto(
          "/app/home?book=" + encodeURIComponent(packages[0]!.slug),
        );
        await dialog.getByLabel("Event type").selectOption("Birthday");
      }

      await chooseDate(0, "In a week");
      await counts.first().fill("45");
      await button(storefront ? "Add event day" : "Add another day").press(
        "Enter",
      );
      await chooseDate(1, "In a week");
      await counts.nth(1).fill("28");
      const review = button(storefront ? "Review booking request" : "Continue");
      await review.click();
      await expect(
        dialog.getByText(/Choose a different date for each day/).first(),
      ).toBeVisible();
      await chooseDate(1, "Tomorrow");
      await review.click();

      if (!storefront) {
        await dialog.getByLabel("Contact person").fill(contact);
        await dialog.getByLabel("Mobile number").fill("9171234567");
        await button("Continue").click();
      }

      const submit = button(
        storefront ? "Submit Booking Request" : "Submit request",
      );
      await expect(submit).toBeEnabled();
      // Let the server commit, then cut only the first response on its way back.
      await page.route(endpoint, async (route) => {
        if (route.request().method() !== "POST") return route.continue();

        keys.push(route.request().postDataJSON().submissionKey);
        const result = await route.fetch();

        if (!result.ok()) return route.fulfill({ response: result });

        const body = await result.json();
        ids.push(storefront ? body.inquiryId : body.bookingRequest.id);

        if (ids.length === 1) return route.abort("connectionreset");

        return route.fulfill({ response: result });
      });
      await submit.click();
      await expect(dialog.getByRole("alert").first()).toBeVisible();
      expect(ids).toHaveLength(1);
      await submit.press("Enter");
      await expect(
        page.getByRole("heading", {
          name: storefront
            ? "Inquiry sent"
            : "Your booking request has been submitted",
        }),
      ).toBeVisible();
      expect(ids).toEqual([expect.any(String), ids[0]]);
      expect(keys).toEqual([expect.any(String), keys[0]]);
      await page.reload();
      const response = await read<{ bookingRequest: unknown }>(
        await page.request.get(new URL("booking-requests/" + ids[0], api).href),
      );
      const saved = bookingRequestSchema.parse(response.bookingRequest);
      expect(saved.customerId).toBe(profile.id);
      expect(
        saved.eventDays.map(({ date, guestCount }) => [date, guestCount]),
      ).toEqual([
        [shiftCalendarDate(bookingToday, 1), 28],
        [shiftCalendarDate(bookingToday, 7), 45],
      ]);

      if (!storefront) {
        expect(saved.eventDays[0]!.packageId).toBeNull();
        expect(saved.eventDays[1]!.packageId).toBeTruthy();
      }
    } finally {
      await page.unrouteAll({ behavior: "wait" });
      await page.request.post(new URL("auth/logout", api).href);
    }
  });
}
