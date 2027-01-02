import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type APIResponse,
  type Page,
  type Locator,
  type TestInfo,
  type Response,
  type Request,
} from "@playwright/test";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { conversationMessageAddedSchema } from "@event-management/contracts/realtime-events";
import {
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { notificationPageSchema } from "@event-management/contracts/notifications";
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

async function read<T>(response: APIResponse | Response): Promise<T> {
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
  expect(
    loginResponse.ok(),
    `Login failed with HTTP ${loginResponse.status()}`,
  ).toBe(true);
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

function quoteRoomProject(baseURL: string) {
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

  return room.project;
}

function seedQuoteCatalog(
  baseURL: string,
  organizerId: string,
  suffix: string,
) {
  const project = quoteRoomProject(baseURL);
  const host = { id: randomUUID(), name: `Host ${suffix}` };
  const dj = { id: randomUUID(), name: `DJ ${suffix}` };
  const unpriced = { id: randomUUID(), name: `Unpriced ${suffix}` };
  const pkg = { id: randomUUID(), name: `Reception ${suffix}` };
  const versions = {
    host: randomUUID(),
    dj: randomUUID(),
    unpriced: randomUUID(),
    pkg: randomUUID(),
  };
  const contents = {
    inclusions: [],
    exclusions: [],
  };

  // Global catalog writes are unavailable in the seeded multi-organizer room.
  // Seed catalog parents locally and exercise the inquiry/quote API below.
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      `supabase_db_${project}`,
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
      ...Object.entries(versions).map(
        ([key, value]) => `--set=${key}_version=${value}`,
      ),
    ],
    {
      input: `
BEGIN;
INSERT INTO services (id, organizer_id, slug, current_version_id)
VALUES
  (:'host_id', :'organizer', 'quote-host-' || :'suffix', :'host_version'),
  (:'dj_id', :'organizer', 'quote-dj-' || :'suffix', :'dj_version'),
  (:'unpriced_id', :'organizer', 'quote-unpriced-' || :'suffix', :'unpriced_version');
INSERT INTO service_versions (id, organizer_id, service_id, version_no, name, description, pricing_mode, base_price_minor, included_minutes, extra_hour_rate_minor, published_at)
VALUES
  (:'host_version', :'organizer', :'host_id', 1, :'host_name', 'Included host', 'base_excess', 500000, 120, 75000, now()),
  (:'dj_version', :'organizer', :'dj_id', 1, :'dj_name', 'Standalone DJ', 'base_excess', 500000, 240, 50000, now()),
  -- Requested hours exceed the included hour and no excess rate is set.
  (:'unpriced_version', :'organizer', :'unpriced_id', 1, :'unpriced_name', 'Missing price', 'base_excess', 500000, 60, NULL, now());
INSERT INTO packages (id, organizer_id, slug, current_version_id)
VALUES (:'package_id', :'organizer', 'quote-reception-' || :'suffix', :'pkg_version');
INSERT INTO package_versions (id, organizer_id, package_id, version_no, name, max_guests, price, duration_minutes, contents, published_at)
VALUES (:'pkg_version', :'organizer', :'package_id', 1, :'package_name', 55, 15000, 360, :'contents'::jsonb, now());
INSERT INTO package_version_services (organizer_id, package_id, package_version_id, service_id, service_version_id, included_minutes, allow_extra_hours, extra_hour_rate_minor, use_standalone_config, pricing_mode, base_price_minor, sort_order)
VALUES (:'organizer', :'package_id', :'pkg_version', :'host_id', :'host_version', 120, true, 75000, false, 'base_excess', 0, 0);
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
            locationPin: { latitude: 7.0707, longitude: 125.6087 },
            locationConfirmed: true,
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
      ({ item }) => item.serviceId === unpriced.id && item.part === "hours",
    );

    expect(missingItem?.item.fixedPriceMinor).toBeNull();
    expect(missingItem?.amountMinor).toBeNull();
    expect(missingItem?.blockers.length).toBeGreaterThan(0);
    const missingSend = await page.request.post(`${missingPath}/send`, {
      headers,
      data: {
        requestId: randomUUID(),
        days: [],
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
    await page
      .getByRole("button", { name: "Prepare quotation", exact: true })
      .click();
    const editor = page.getByRole("region", {
      name: "Booking quotation editor",
    });
    await expect(editor).toBeVisible();
    await expect(
      editor
        .getByRole("list", { name: "Day decisions needed" })
        .getByRole("listitem"),
    ).toHaveCount(2);
    await expect(
      editor.getByRole("button", { name: "Send quotation" }),
    ).toBeDisabled();
    await editor.getByRole("button", { name: "Open Planning" }).first().click();
    const planning = page.getByRole("tabpanel", { name: "Planning" });

    for (let index = 0; index < 2; index++) {
      await planning
        .getByRole("button", { name: /Needs decision$/ })
        .first()
        .click();

      const decision = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/workflow"),
      );

      await planning
        .getByRole("button", { name: "Confirm day", exact: true })
        .click();
      workflow = await read<InquiryWorkflow>(await decision);
      await expect(
        planning.getByRole("button", { name: /· Confirmed$/ }),
      ).toHaveCount(index + 1);
    }

    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    const prepareButton = page.getByRole("button", {
      name: "Prepare quotation",
      exact: true,
    });
    await prepareButton.click();
    await editor.getByRole("button", { name: "Add fee" }).click();
    const feeDialog = page.getByRole("dialog", { name: "Add fee" });
    await feeDialog.getByLabel("Name").fill("Transport");
    await feeDialog.getByLabel("Amount (₱)").fill("500");
    await feeDialog.getByRole("button", { name: "Save" }).click();
    await editor.getByRole("button", { name: "Add discount" }).click();
    const discountDialog = page.getByRole("dialog", { name: "Add discount" });
    await discountDialog.getByLabel("Name").fill("Discount");
    await discountDialog.getByLabel("Amount (₱)").fill("1000");
    await discountDialog.getByRole("button", { name: "Save" }).click();

    await editor.getByLabel("Require down payment").check();
    await editor.getByRole("textbox", { name: "Percentage (%)" }).fill("20");
    await expect(editor.getByLabel("Valid for")).toHaveValue("7");

    const delivery = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/quotations/send"),
    );

    await editor.getByRole("button", { name: "Send quotation" }).click();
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
    expect(
      first.quotation.days.map(({ totalAmountMinor }) => totalAmountMinor),
    ).toEqual([3850000, 2000000]);
    expect(first.quotation.totalAmountMinor).toBe(5850000);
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
      first.quotation.days[0]!.items.filter(
        (item) => item.serviceId === dj.id,
      ).reduce((total, item) => total + item.amountMinor, 0),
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
    // The six-hour package determines the end time, despite the submitted 18:00.
    expect(workflow.days.find(({ id }) => id === firstId)?.endsAt).toBe(
      "2099-07-08T20:00:00.000Z",
    );

    expect(
      workflow.dayDecisions.find(({ eventDayId }) => eventDayId === firstId)
        ?.confirmedAt,
    ).toBeNull();
    expect(
      (await history()).quotations.find(({ id }) => id === first.quotation.id)
        ?.status,
    ).toBe("outdated");
    const outdatedResponse = await customer.request.post(
      buyerApi(`quotations/${first.quotation.id}/response`),
      { data: { action: "accepted", message: null } },
    );
    expect(outdatedResponse.status()).toBe(409);

    await update({ kind: "confirm_day", eventDayId: firstId });

    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    await expect(page.getByText("Outdated", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Prepare new version" }).click();
    const revisionEditor = page.getByRole("region", {
      name: "Booking quotation editor",
    });
    await revisionEditor
      .getByLabel("Reason for this day’s revision")
      .fill("Venue changed");
    // This scenario checks organizer confirmation without collecting payment.
    await revisionEditor.getByLabel("Require down payment").uncheck();

    const issued = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/quotations/send"),
    );

    await revisionEditor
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

    // The customer must accept the whole quotation before either day is confirmed.
    const blocked = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(adminApi(`${path}/confirmation`), { headers }),
      ),
    );
    expect(blocked.canConfirm).toBe(false);
    await customer.goto(
      `/app/messages?conversation=${conversation!.id}&quotation=${revision.quotation.id}`,
    );
    const customerQuote = customer.getByRole("tabpanel", {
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
    await expect(customerQuote.getByRole("status")).toHaveText("Accepted");
    expect((await history()).currentOffer?.customerResponse).toBe("accepted");
    const acceptedBooking = bookingRequestSchema.parse(
      (
        await read<{ bookingRequest: unknown }>(
          await customer.request.get(
            buyerApi(`booking-requests/${booking.id}`),
          ),
        )
      ).bookingRequest,
    );
    expect(acceptedBooking.eventDays.map(({ status }) => status)).toEqual([
      "requested",
      "requested",
    ]);

    await page.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Booking", exact: true }).click();
    const bookingPanel = page.getByRole("tabpanel", { name: "Booking" });

    const confirming = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/confirmation"),
    );

    await bookingPanel.getByRole("button", { name: "Confirm booking" }).click();
    expect((await confirming).ok()).toBe(true);
    const confirmed = confirmationStateSchema.parse(
      await read<unknown>(
        await page.request.get(adminApi(`${path}/confirmation`), { headers }),
      ),
    );
    expect(confirmed.confirmed?.quotation.id).toBe(revision.quotation.id);
    expect(
      confirmed.confirmed?.quotation.days.map(({ eventDayId }) => eventDayId),
    ).toEqual([firstId, secondId]);
    await page.getByRole("tab", { name: "Planning", exact: true }).click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Planning" })
        .getByRole("button", { name: /· Scheduled$/ }),
    ).toHaveCount(2);

    await expect(
      page.getByRole("progressbar", { name: "Booking progress" }),
    ).toHaveAttribute("aria-valuetext", "Booking confirmed");
    const schedule = await read<{
      eventDays: { id: string; inquiryId: string; status: string }[];
    }>(
      await page.request.get(
        adminApi("organizer-operations/schedule?month=2099-07-01"),
        { headers },
      ),
    );
    expect(
      schedule.eventDays
        .filter(({ inquiryId }) => inquiryId === booking.id)
        .map(({ id, status }) => ({ id, status })),
    ).toEqual([
      { id: firstId, status: "scheduled" },
      { id: secondId, status: "scheduled" },
    ]);

    const preparationPath = adminApi(`${path}/preparation`);
    const preparation = eventPreparationSchema.parse(
      await read<unknown>(await page.request.get(preparationPath, { headers })),
    );
    expect(preparation.days.map(({ id }) => id)).toEqual(
      expect.arrayContaining([firstId, secondId]),
    );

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
      expect(timeline.endsAt).toBe("2099-07-08T20:00:00.000Z");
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
      });

      const oldDay = workflow.days.find(({ id }) => id === firstId);

      expect(oldDay?.status).toBe("moved");
      expect(oldDay?.replacementEventDayId).toBeTruthy();
      const replacementId = oldDay!.replacementEventDayId!;
      expect(replacementId).not.toBe(firstId);
      const oldConfirmation = confirmationStateSchema.parse(
        await read<unknown>(
          await page.request.get(adminApi(`${path}/confirmation`), { headers }),
        ),
      );
      expect(oldConfirmation.confirmed?.quotation.id).toBe(
        revision.quotation.id,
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
    const dialog = customer.getByRole("tabpanel", {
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

test("a scheduled day keeps its agreed price until the new whole-booking quote is confirmed", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const organizer = await login(page, fixtures.organizerAdminEmails.amac);

  const membership = organizer.profile.organizerMemberships.find(
    ({ slug }) => slug === "styled-by-amac",
  );

  if (!baseURL || !membership) throw new Error("AMAC room is required");

  expect(membership.role).toBe("admin");

  const context = await browser.newContext({ baseURL });

  try {
    const customer = await context.newPage();
    customer.setDefaultTimeout(15_000);
    const buyer = await login(customer, fixtures.customerEmails[0]!);
    expect(buyer.profile.role).toBe("customer");
    const suffix = randomUUID().slice(0, 8);
    const { dj } = seedQuoteCatalog(baseURL, membership.id, suffix);

    const day = (date: string) => ({
      date,
      startsAt: `${date}T02:00:00Z`,
      endsAt: `${date}T06:00:00Z`,
      guestCount: 30,
      services: [{ serviceId: dj.id, requestedHours: 4 }],
    });

    const firstDate = manilaDay(3);
    const secondDate = manilaDay(7);
    const booking = bookingRequestSchema.parse(
      (
        await read<{ bookingRequest: unknown }>(
          await customer.request.post(
            new URL("booking-requests", buyer.api).href,
            {
              data: {
                submissionKey: randomUUID(),
                eventType: "Anniversary",
                contactName: `Scheduled quote ${suffix}`,
                phoneNumber: "09171234567",
                timeZone: "Asia/Manila",
                requestedDays: [day(firstDate)],
              },
            },
          ),
        )
      ).bookingRequest,
    );
    const firstId = booking.eventDays[0]!.id;
    const inquiry = `organizer-operations/inquiries/${booking.id}`;

    const api = (path: string) =>
      new URL(`${inquiry}/${path}`, organizer.api).href;

    const headers = { "X-Organizer-Id": membership.id };
    const organizerPage = `/app/organizers/${membership.id}/messages?inquiry=${booking.id}`;
    const details = page.getByRole("dialog", { name: "Event details" });
    const editor = page.getByRole("region", {
      name: "Booking quotation editor",
    });

    const tabs = (name: string) =>
      details.getByRole("tab", { name, exact: true });

    const conversations = await read<{ conversations: { id: string }[] }>(
      await customer.request.get(
        new URL(
          `messages/conversations?bookingRequestId=${booking.id}`,
          buyer.api,
        ).href,
      ),
    );
    const conversationId = conversations.conversations[0]!.id;

    const workflow = () =>
      page.request
        .get(api("workflow"), { headers })
        .then(read<InquiryWorkflow>);

    async function saveDay(eventDayId: string, date: string, guestCount = 30) {
      const current = await workflow();

      return read<InquiryWorkflow>(
        await page.request.post(api("workflow"), {
          headers,
          data: {
            requestId: randomUUID(),
            expectedRevision: current.revision,
            expectedBookingRevision: current.bookingRevision,
            action: {
              kind: "save_day",
              eventDayId,
              day: {
                ...day(date),
                guestCount,
                venueId: null,
                packageId: null,
                setup: null,
                notes: null,
              },
            },
          },
        }),
      );
    }

    async function confirmDay() {
      await tabs("Planning").click();
      await details.getByRole("button", { name: /Needs decision$/ }).click();
      await details
        .getByRole("button", { name: "Confirm day", exact: true })
        .click();
      await expect(
        details.getByRole("button", { name: /· Confirmed$/ }),
      ).toHaveCount(1);
    }

    async function send() {
      await editor.getByLabel("Require down payment").uncheck();

      const sending = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/quotations/send"),
      );

      await editor.getByRole("button", { name: "Send quotation" }).click();
      const response = await sending;

      return bookingQuotationSchema.parse(
        (await read<{ quotation: unknown }>(response)).quotation,
      );
    }

    async function accept(quotationId: string, revised = false) {
      await customer.goto(
        `/app/messages?conversation=${conversationId}&quotation=${quotationId}`,
      );
      const quote = customer.getByRole("tabpanel", {
        name: "Quotation",
        exact: true,
      });

      if (revised) {
        const scheduledDay = quote.locator("summary").first();

        await expect(scheduledDay).toContainText("Agreed ₱5,000");
        await expect(scheduledDay).toContainText("₱5,500");
      }

      await quote.getByRole("button", { name: "Accept quotation" }).click();
      await customer
        .getByRole("dialog", { name: "Accept quotation" })
        .getByRole("button", { name: "Accept quotation" })
        .click();
      await expect(quote.getByRole("status")).toHaveText("Accepted");
    }

    async function confirmBooking() {
      await tabs("Booking").click();

      const confirming = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/confirmation"),
      );

      await details.getByRole("button", { name: "Confirm booking" }).click();
      expect((await confirming).ok()).toBe(true);
    }

    const agreed = async () =>
      quotationPreparationSchema.parse(
        (
          await read<{ preparation: unknown }>(
            await page.request.get(
              api(`quotations/prepare?eventDayId=${firstId}`),
              { headers },
            ),
          )
        ).preparation,
      ).agreedAmountMinor;

    async function openDetails() {
      await page.goto(organizerPage);
      await page
        .getByRole("button", { name: "Event details", exact: true })
        .click();
    }

    async function saveDayNotes(notes: string) {
      const decisions = (await workflow()).dayDecisions;

      await openDetails();
      await tabs("Planning").click();
      const requestedDay = details.getByRole("tabpanel", { name: "Planning" });

      await requestedDay.getByRole("button", { name: "Edit", exact: true }).click();
      await requestedDay
        .getByRole("textbox", { name: "Note (optional)", exact: true })
        .fill(notes);

      const savingNote = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/workflow"),
      );

      await requestedDay
        .getByRole("button", { name: "Save changes", exact: true })
        .click();

      const noteSaved = await read<InquiryWorkflow>(await savingNote);

      expect(noteSaved.days.find(({ id }) => id === firstId)?.notes).toBe(notes);
      expect(noteSaved.dayDecisions).toEqual(decisions);
    }

    await saveDay(firstId, firstDate);
    await openDetails();
    await confirmDay();

    const preparation = quotationPreparationSchema.parse(
      (
        await read<{ preparation: unknown }>(
          await page.request.get(api(`quotations/prepare?eventDayId=${firstId}`), { headers }),
        )
      ).preparation,
    );

    const { draft } = await read<{ draft: { revision: string; reviewedAt: string | null } }>(
      await page.request.post(api("quotations/draft"), {
        headers,
        data: {
          eventDayId: firstId,
          expectedScopeRevision: preparation.expectedScopeRevision,
          expectedPricingRevision: preparation.expectedPricingRevision,
          expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
          currentOffer: preparation.currentOffer,
          expectedDraftRevision: null,
          revisionReason: null,
          items: preparation.items.map(({ item }) => item),
          reviewed: true,
        },
      }),
    );

    expect(draft.reviewedAt).toBeTruthy();

    await saveDayNotes("Call before arrival");
    await tabs("Quotes").click();
    await details.getByRole("button", { name: "Prepare quotation" }).click();

    const draftWrites: string[] = [];

    const collectDraftWrites = (request: Request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/quotations/draft"))
        draftWrites.push(request.url());
    };

    page.on("request", collectDraftWrites);
    const first = await send();

    page.off("request", collectDraftWrites);
    expect(draftWrites).toEqual([]);
    expect(first.days.map(({ eventDayId }) => eventDayId)).toEqual([firstId]);

    await saveDayNotes("Call on arrival");
    await accept(first.id);
    await confirmBooking();

    const oldPrice = first.days[0]!.totalAmountMinor;
    await expect(
      details.getByRole("heading", { name: "Booking confirmed" }),
    ).toBeVisible();
    await openDetails();
    await tabs("Planning").click();
    await details.getByRole("button", { name: "Add day", exact: true }).click();
    const planning = details.getByRole("tabpanel", { name: "Planning" });
    await planning
      .getByRole("button", { name: "In a week", exact: true })
      .click();
    await planning.getByLabel("Start time", { exact: true }).fill("10:00");
    await planning.getByLabel("End time", { exact: true }).fill("14:00");
    await planning.getByLabel("Expected guests", { exact: true }).fill("30");
    await planning
      .getByRole("button", { name: "Add services", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Choose services",
      exact: true,
    });
    await picker.getByRole("searchbox").fill(dj.name);
    await picker.getByRole("button", { name: new RegExp(dj.name) }).click();
    await picker
      .getByRole("button", { name: "Add services", exact: true })
      .click();

    const adding = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/workflow"),
    );

    await planning
      .getByRole("button", { name: "Add day", exact: true })
      .click();
    const mixed = await read<InquiryWorkflow>(await adding);

    const secondId = mixed.days.find(({ date }) => date === secondDate)!.id;

    expect(mixed.days.map(({ status }) => status)).toEqual([
      "scheduled",
      "requested",
    ]);
    expect(await agreed()).toBe(oldPrice);

    await openDetails();
    await tabs("Planning").click();
    await planning.getByRole("button", { name: /· Needs decision$/ }).click();
    await planning.getByRole("button", { name: "Edit", exact: true }).click();
    await planning
      .locator(".planning-editor-timing")
      .getByLabel("Note (optional)", { exact: true })
      .fill("Meet the coordinator at the garden entrance.");

    const editing = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/workflow"),
    );

    await planning
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    expect(
      (await read<InquiryWorkflow>(await editing)).days.find(
        ({ id }) => id === secondId,
      )?.notes,
    ).toBe("Meet the coordinator at the garden entrance.");
    await confirmDay();
    await tabs("Quotes").click();
    await details.getByRole("button", { name: "Prepare new version" }).click();
    await editor.getByRole("button", { name: /^Day 1/ }).click();
    await expect(editor.getByText(/Scheduled · agreed/)).toBeVisible();
    await editor.getByRole("button", { name: "Add fee" }).click();
    const fee = page.getByRole("dialog", { name: "Add fee" });
    await fee.getByLabel("Name").fill("Transport");
    await fee.getByLabel("Amount (₱)").fill("500");
    await fee.getByRole("button", { name: "Save" }).click();
    await editor
      .getByLabel("Reason for this day’s revision")
      .fill("Added transport");

    await editor.getByRole("button", { name: /^Day 2/ }).click();
    await editor.getByRole("button", { name: "Add fee" }).click();
    await fee.getByLabel("Name").fill("Second-day transport");
    await fee.getByLabel("Amount (₱)").fill("250");
    await fee.getByRole("button", { name: "Save" }).click();

    const revisedDay = await saveDay(secondId, secondDate, 31);
    await read<InquiryWorkflow>(
      await page.request.post(api("workflow"), {
        headers,
        data: {
          requestId: randomUUID(),
          expectedRevision: revisedDay.revision,
          expectedBookingRevision: revisedDay.bookingRevision,
          action: { kind: "confirm_day", eventDayId: secondId },
        },
      }),
    );

    await editor.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(editor.getByText("Day 2 changed. Review it before sending.")).toBeVisible();
    await editor.getByRole("button", { name: "Review latest day" }).click();
    await expect(editor.getByText("Latest plan loaded. Review this day before sending.")).toBeVisible();
    await expect(editor.getByText("Second-day transport", { exact: true })).toBeVisible();

    const replacement = await send();
    expect(replacement.days[1]?.items.find(({ name }) => name === "Second-day transport")?.amountMinor).toBe(25000);
    expect(replacement.days.map(({ eventDayId }) => eventDayId)).toEqual([
      firstId,
      secondId,
    ]);
    expect(replacement.days[0]!.totalAmountMinor).toBe(oldPrice + 50000);
    expect(replacement.days[0]!.agreedAmountMinor).toBe(oldPrice);
    const scheduledQuoteDay = details
      .getByRole("region", { name: "Booking quotation", exact: true })
      .locator("summary")
      .first();

    await expect(scheduledQuoteDay).toContainText("Agreed ₱5,000");
    await expect(scheduledQuoteDay).toContainText("₱5,500");
    expect(await agreed()).toBe(oldPrice);
    await accept(replacement.id, true);
    expect(await agreed()).toBe(oldPrice);
    expect((await workflow()).days.map(({ status }) => status)).toEqual([
      "scheduled",
      "requested",
    ]);
    await confirmBooking();
    expect(await agreed()).toBe(oldPrice + 50000);
    expect((await workflow()).days.map(({ status }) => status)).toEqual([
      "scheduled",
      "scheduled",
    ]);

    await tabs("Planning").click();
    await planning
      .getByRole("button", { name: /· Scheduled$/ })
      .last()
      .click();
    const actions = planning.getByLabel("More day actions");
    await actions.press("Enter");
    await planning.getByRole("button", { name: "Postpone day" }).press("Enter");
    const postpone = page.getByRole("dialog", { name: /^Postpone / });
    await expect(postpone).toBeVisible();
    await postpone.getByRole("button", { name: "Postpone day" }).press("Enter");
    await expect(postpone).toHaveCount(0);
    await expect(details.locator(".booking-progress")).toHaveText(
      "Reschedule the postponed day",
    );
    await expect(actions).toBeFocused();
  } finally {
    await Promise.allSettled([
      context.request.post("/v1/auth/logout"),
      page.request.post("/v1/auth/logout"),
    ]);
    await context.close();
  }
});

test("declining requested days keeps the reason and closes the booking only after the last day", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const organizer = await login(page, fixtures.organizerAdminEmails.amac);

  const membership = organizer.profile.organizerMemberships.find(
    ({ slug }) => slug === "styled-by-amac",
  );

  if (!baseURL || !membership) throw new Error("AMAC room is required");

  const viewport = { width: 390, height: 844 };
  await page.setViewportSize(viewport);
  const context = await browser.newContext({ baseURL, viewport });

  try {
    const customer = await context.newPage();
    customer.setDefaultTimeout(15_000);
    const buyer = await login(customer, fixtures.customerEmails[0]!);
    expect(buyer.profile.role).toBe("customer");
    const suffix = randomUUID().slice(0, 8);
    const { dj } = seedQuoteCatalog(baseURL, membership.id, suffix);
    const bookingUrl = new URL("booking-requests", buyer.api);

    const booking = bookingRequestSchema.parse(
      (
        await read<{ bookingRequest: unknown }>(
          await customer.request.post(bookingUrl.href, {
            data: {
              submissionKey: randomUUID(),
              eventType: "Anniversary",
              contactName: `Decline test ${suffix}`,
              phoneNumber: "09171234567",
              timeZone: "Asia/Manila",
              requestedDays: ["2099-09-21", "2099-09-22"].map((date) => ({
                date,
                startsAt: `${date}T02:00:00Z`,
                endsAt: `${date}T06:00:00Z`,
                guestCount: 30,
                services: [{ serviceId: dj.id, requestedHours: 4 }],
              })),
            },
          }),
        )
      ).bookingRequest,
    );

    await page.goto(
      `/app/organizers/${membership.id}/messages?inquiry=${booking.id}`,
    );
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    const details = page.getByRole("dialog", {
      name: "Event details",
      exact: true,
    });
    const planning = details.getByRole("tabpanel", { name: "Planning" });
    const requested = planning.getByRole("button", { name: /Needs decision$/ });
    const declined = planning.getByRole("button", { name: /· Declined$/ });
    await details.getByRole("tab", { name: "Planning", exact: true }).click();

    async function decline(reason: string, last = false) {
      await requested.first().click();
      const declineButton = planning.getByRole("button", {
        name: "Decline",
        exact: true,
      });
      expect(
        await declineButton.evaluate((button) => {
          const range = document.createRange();
          range.selectNodeContents(button);

          return range.getClientRects().length;
        }),
      ).toBe(1);
      await declineButton.click();
      const dialog = page.getByRole("dialog", { name: /^Decline/ });
      const button = dialog.getByRole("button", {
        name: "Decline day",
        exact: true,
      });
      await expect(button).toBeEnabled();
      await button.press("Enter");
      await expect(dialog.getByRole("alert")).toHaveText("Enter a reason.");

      const field = dialog.getByLabel("Reason", { exact: true });

      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("maxlength", "500");
      await field.fill(reason);

      if (last)
        await expect(
          dialog.getByText(/whole booking will be declined/),
        ).toBeVisible();

      const saving = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/workflow"),
      );

      await button.click();
      expect((await saving).ok()).toBe(true);
      await expect(dialog).toHaveCount(0);

      if (last)
        await expect(
          planning.getByRole("heading", { name: "Event days" }),
        ).toBeFocused();
    }

    const reason = `The crew is unavailable. ${"X".repeat(475)}`;
    expect(reason).toHaveLength(500);
    await decline(reason);
    await expect(declined).toHaveCount(1);
    const firstId = booking.eventDays[0]!.id;
    const notifications = new URL(
      "notifications?includeBookingDetails=1",
      buyer.api,
    );
    const result = notificationPageSchema.parse(
      await read<unknown>(await customer.request.get(notifications.href)),
    );
    expect(result.notifications).toContainEqual(
      expect.objectContaining({
        type: "event_day_declined",
        payload: expect.objectContaining({
          bookingRequestId: booking.id,
          eventDayId: firstId,
          reason,
        }),
      }),
    );

    const readBooking = async () =>
      bookingRequestSchema.parse(
        (
          await read<{ bookingRequest: unknown }>(
            await customer.request.get(`${bookingUrl.href}/${booking.id}`),
          )
        ).bookingRequest,
      );

    expect((await readBooking()).eventDays[0]?.declineReason).toBe(reason);
    await details.getByRole("tab", { name: "Quotes", exact: true }).click();
    await details.getByRole("button", { name: "Prepare quotation" }).click();
    const editor = details.getByRole("region", {
      name: "Booking quotation editor",
    });
    await expect(
      editor.getByRole("group", { name: "Event days" }).getByRole("button"),
    ).toHaveCount(1);
    await details.getByRole("tab", { name: "Planning", exact: true }).click();
    await decline("The venue is unavailable.", true);
    await expect(declined).toHaveCount(2);
    await expect(details.locator(".booking-progress")).toHaveText(
      "Booking declined",
    );
    await expect(
      details.getByRole("progressbar", { name: "Booking progress" }),
    ).toHaveCount(0);
    expect((await readBooking()).status).toBe("declined");
  } finally {
    await Promise.allSettled([
      context.request.post("/v1/auth/logout"),
      page.request.post("/v1/auth/logout"),
    ]);
    await context.close();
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
    const { api, profile } = await login(page, fixtures.customerEmails[6]!);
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

    const finishDay = async (start: string) => {
      await wizard.getByLabel("Start time", { exact: true }).fill(start);
      await expect(wizard.getByLabel("End time", { exact: true })).toHaveCount(
        0,
      );
      await button("Done").click();
    };

    // The seeded package includes 50 guests.
    const includedGuests = storefront ? 0 : 50;
    const includedServices = storefront
      ? []
      : ["Hiraya Photo Booth", "Hiraya Catering"];

    const setGuests = async (guests: number) => {
      const input = wizard.getByRole("spinbutton", {
        name: storefront ? "Expected guests" : "Additional guests",
        exact: true,
      });
      await input.fill(String(guests));
      await input.press("Tab");
    };

    const chooseNoVenue = async () => {
      const venue = wizard.getByRole("group", { name: /^Venue/ });
      await venue
        .getByRole("button", { name: /^(Choose a venue|Change venue)$/ })
        .click();
      await venue.getByRole("radio", { name: /^No venue/ }).click();
      await expect(venue.getByRole("status")).toHaveText("No venue selected.");
    };

    const services = wizard.getByRole("group", { name: /^Services/ });

    const addService = async (index: number) => {
      await services
        .getByRole("button", { name: "Add service", exact: true })
        .click();
      const choice = services.getByRole("checkbox").nth(index);
      const label = choice.locator("xpath=ancestor::label[1]");
      const name = await label.locator("strong").textContent();
      await label.click();
      await expect(choice).toBeChecked();
      await services
        .getByRole("button", { name: "Done", exact: true })
        .click();

      return name!;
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
      await finishDay("18:00");
      await wizard.getByRole("button", { name: /^Start date:/ }).click();
      await chooseStartDate("In a week");
      await expect(
        wizard.getByText("Choose a different date for each day."),
      ).toBeVisible();
      await chooseStartDate("Tomorrow");
      await finishDay("17:00");
      await button("Continue").click();

      if (!storefront)
        await expect(
          wizard.getByRole("heading", {
            name: "Hiraya Garden Wedding Reception",
            exact: true,
          }),
        ).toBeVisible();

      await wizard.getByLabel("Apply to all event days").uncheck();
      await setGuests(45);

      if (!storefront) await chooseNoVenue();

      const laterService = await addService(0);

      await button("Next day").click();
      await expect(
        wizard.getByRole("button", { name: /^Day 2/ }),
      ).toHaveAttribute("aria-pressed", "true");
      await setGuests(28);

      if (!storefront) await chooseNoVenue();

      const earlierService = await addService(1);

      await button("Review request").click();

      const days = wizard
        .getByRole("region", { name: "Booking estimate" })
        .getByRole("article");

      const expectReview = async () => {
        await expect(days).toHaveCount(2);
        await expect(days.nth(0)).toContainText(
          `${includedGuests + 45} guests`,
        );
        await expect(days.nth(0)).toContainText(laterService);
        await expect(days.nth(1)).toContainText(
          `${includedGuests + 28} guests`,
        );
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
        saved.eventDays.map(({ date, startsAt, guestCount, services }) => [
          date,
          startsAt,
          guestCount,
          services.map(({ name }) => name).sort(),
        ]),
      ).toEqual([
        [
          manilaDay(1),
          `${manilaDay(1)}T09:00:00.000Z`,
          includedGuests + 28,
          [...includedServices, earlierService].sort(),
        ],
        [
          manilaDay(7),
          `${manilaDay(7)}T10:00:00.000Z`,
          includedGuests + 45,
          [...includedServices, laterService].sort(),
        ],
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

function seedItemizedQuoteCatalog(baseURL: string, organizerId: string) {
  const project = quoteRoomProject(baseURL);
  const suffix = randomUUID().slice(0, 8);
  const packageId = randomUUID();
  const ownVenueId = randomUUID();
  const venueId = randomUUID();
  const serviceId = randomUUID();
  const hourId = randomUUID();
  const addons = [
    {
      id: randomUUID(),
      unit: "guest",
      label: "Additional guests",
      priceMinor: 65_000,
    },
    {
      id: hourId,
      unit: "hour",
      label: "Extra hour",
      priceMinor: 300_000,
    },
  ];
  const values = {
    organizer: organizerId,
    suffix,
    packageId,
    ownVenueId,
    venueId,
    serviceId,
    ownVenueVersion: randomUUID(),
    venueVersion: randomUUID(),
    serviceVersion: randomUUID(),
    packageVersion: randomUUID(),
    addons: JSON.stringify(addons),
    contents: JSON.stringify({
      inclusions: [],
      exclusions: [],
    }),
  };
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      `supabase_db_${project}`,
      "psql",
      "--no-psqlrc",
      "--username=postgres",
      "--dbname=postgres",
      "--set=ON_ERROR_STOP=1",
      "--quiet",
      ...Object.entries(values).map(([key, value]) => `--set=${key}=${value}`),
    ],
    {
      input: `
BEGIN;
INSERT INTO venues (id, organizer_id, slug, current_version_id)
VALUES
  (:'ownVenueId', :'organizer', 'garden-' || :'suffix', :'ownVenueVersion'),
  (:'venueId', :'organizer', 'rooftop-' || :'suffix', :'venueVersion');
INSERT INTO venue_versions (id, organizer_id, venue_id, version_no, name, max_guests, fixed_price_pesos, included_minutes, overtime_rate_minor, published_at)
VALUES
  (:'ownVenueVersion', :'organizer', :'ownVenueId', 1, 'Garden Hall ' || :'suffix', 200, 30000, 300, 150000, now()),
  (:'venueVersion', :'organizer', :'venueId', 1, 'Rooftop Hall ' || :'suffix', 200, 40000, 300, 200000, now());
INSERT INTO services (id, organizer_id, slug, current_version_id)
VALUES (:'serviceId', :'organizer', 'photo-booth-' || :'suffix', :'serviceVersion');
INSERT INTO service_versions (id, organizer_id, service_id, version_no, name, description, pricing_mode, base_price_minor, included_pax, extra_pax_rate_minor, published_at)
VALUES (:'serviceVersion', :'organizer', :'serviceId', 1, 'Photo booth ' || :'suffix', 'Photo booth', 'base_excess', 1500000, 50, 10000, now());
INSERT INTO packages (id, organizer_id, slug, current_version_id)
VALUES (:'packageId', :'organizer', 'garden-wedding-' || :'suffix', :'packageVersion');
INSERT INTO package_versions (id, organizer_id, package_id, version_no, name, max_guests, price, duration_minutes, venue_id, venue_version_id, contents, addons, published_at)
VALUES (:'packageVersion', :'organizer', :'packageId', 1, 'Garden wedding ' || :'suffix', 50, 148000, 300, :'ownVenueId', :'ownVenueVersion', :'contents'::jsonb, :'addons'::jsonb, now());
INSERT INTO package_version_venues (organizer_id, package_version_id, venue_id, venue_version_id, sort_order)
VALUES (:'organizer', :'packageVersion', :'ownVenueId', :'ownVenueVersion', 0);
INSERT INTO package_version_services (organizer_id, package_id, package_version_id, service_id, service_version_id, included_pax, allow_extra_guests, extra_pax_rate_minor, use_standalone_config, pricing_mode, base_price_minor, sort_order)
VALUES (:'organizer', :'packageId', :'packageVersion', :'serviceId', :'serviceVersion', 50, true, 10000, false, 'base_excess', 0, 0);
COMMIT;
`,
    },
  );

  return { packageId, ownVenueId, venueId, serviceId, hourId, suffix };
}

async function captureQuotationWidths(
  page: Page,
  info: TestInfo,
  screen: string,
  anchor?: Locator,
) {
  const previous = page.viewportSize();

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await (
      anchor ??
      page
        .locator(
          screen === "composer"
            ? ".quotation-composer .bq-line"
            : ".quotation-day-lines .bq-line",
        )
        .first()
    ).scrollIntoViewIfNeeded();

    if (screen === "composer" && width === 390) {
      const dayTabs = page.getByRole("group", { name: "Event days" });
      const [strip, thirdTab] = await Promise.all([
        dayTabs.boundingBox(),
        dayTabs.getByRole("button", { name: /^Day 3/ }).boundingBox(),
      ]);
      expect(strip).toBeTruthy();
      expect(thirdTab).toBeTruthy();
      expect(thirdTab!.x + thirdTab!.width).toBeLessThanOrEqual(
        strip!.x + strip!.width + 1,
      );
    }

    await page.screenshot({
      path: info.outputPath(`${screen}-${width}.png`),
      animations: "disabled",
    });
  }

  if (previous) await page.setViewportSize(previous);
}

test("itemizes both ticket examples and keeps Day 2 edits on Day 2", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(12_000);
  page.setDefaultNavigationTimeout(12_000);

  if (!baseURL) throw new Error("A local quote room is required");

  const admin = await login(page, fixtures.organizerAdminEmails.amac);

  const organizer = admin.profile.organizerMemberships.find(
    ({ slug }) => slug === "styled-by-amac",
  );

  if (!organizer) throw new Error("AMAC membership is required");

  expect(organizer.role).toBe("admin");
  const venueFixture = seedItemizedQuoteCatalog(baseURL, organizer.id);
  const customerContext = await browser.newContext({ baseURL });
  const customer = await customerContext.newPage();
  customer.setDefaultTimeout(12_000);
  customer.setDefaultNavigationTimeout(12_000);

  try {
    const buyer = await login(customer, fixtures.customerEmails[0]!);
    expect(buyer.profile.role).toBe("customer");

    const adminApi = (path: string) => new URL(path, admin.api).href;

    const customerApi = (path: string) => new URL(path, buyer.api).href;

    const headers = { "X-Organizer-Id": organizer.id };
    const f = venueFixture;
    const quoteEventType = `Wedding ${f.suffix}`;
    const startOnlyEventType = `Anniversary ${f.suffix}`;
    const choices = [{ addonId: f.hourId, quantity: 2 }];

    async function openComposer(venue: "own" | "separate", count: number) {
      const created = await read<{ bookingRequest: unknown }>(
        await customer.request.post(customerApi("booking-requests"), {
          data: {
            submissionKey: randomUUID(),
            eventType: quoteEventType,
            contactName: `Itemized quote ${f.suffix}`,
            phoneNumber: "09171234567",
            timeZone: "Asia/Manila",
            requestedDays: Array.from({ length: count }, (_, index) => {
              const date = `2099-10-${(count > 1 ? 24 : 21) + index}`;

              return {
                date,
                startsAt: `${date}T02:00:00Z`,
                guestCount: 65,
                packageId: f.packageId,
                packageAddons: choices,
                venueId: venue === "own" ? f.ownVenueId : f.venueId,
                ...(venue === "separate" && { venueMinutes: 420 }),
                services: [
                  {
                    serviceId: f.serviceId,
                    requestedPax: venue === "own" ? 60 : 50,
                  },
                ],
              };
            }),
          },
        }),
      );

      const booking = bookingRequestSchema.parse(created.bookingRequest);
      const workflowUrl = adminApi(
        `organizer-operations/inquiries/${booking.id}/workflow`,
      );
      let workflow = await read<InquiryWorkflow>(
        await page.request.get(workflowUrl, { headers }),
      );

      for (const day of booking.eventDays)
        workflow = await read<InquiryWorkflow>(
          await page.request.post(workflowUrl, {
            headers,
            data: {
              requestId: randomUUID(),
              expectedRevision: workflow.revision,
              expectedBookingRevision: workflow.bookingRevision,
              action: { kind: "confirm_day", eventDayId: day.id },
            },
          }),
        );

      await page.goto(
        `/app/organizers/${organizer!.id}/messages?inquiry=${booking.id}`,
      );
      await page
        .getByRole("button", { name: "Event details", exact: true })
        .click();

      if (count > 1) {
        await page.getByRole("tab", { name: "Planning", exact: true }).click();
        const planning = page.getByRole("tabpanel", { name: "Planning" });
        await expect(
          planning.getByText(/50 included \+ 15 additional/),
        ).toBeVisible();
        await captureQuotationWidths(
          page,
          info,
          "joined-planning-view",
          planning.getByRole("heading", { name: "Event days" }),
        );
        await planning
          .getByRole("button", { name: "Edit", exact: true })
          .click();
        await expect(
          planning.getByLabel("Additional guests", { exact: true }),
        ).toHaveValue("15");
        await captureQuotationWidths(
          page,
          info,
          "joined-planning-edit",
          planning.getByLabel("Additional guests", { exact: true }),
        );
        await planning
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
      }

      await page.getByRole("tab", { name: "Quotes", exact: true }).click();
      await page
        .getByRole("button", { name: "Prepare quotation", exact: true })
        .click();

      const editor = page.getByRole("region", {
        name: "Booking quotation editor",
      });

      return { booking, editor };
    }

    const own = await openComposer("own", 1);
    await expect(
      own.editor.getByText("₱164,750", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      own.editor.getByText(/Photo booth.*additional guests/),
    ).toBeVisible();
    await expect(
      own.editor.getByText("Venue overtime", { exact: true }),
    ).toHaveCount(0);

    const separate = await openComposer("separate", 1);
    await expect(
      separate.editor.getByText("₱207,750", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      separate.editor.getByText("2 hr × ₱3,000", { exact: true }),
    ).toBeVisible();
    await expect(
      separate.editor.getByText("2 hr × ₱2,000", { exact: true }),
    ).toBeVisible();

    const { booking, editor } = await openComposer("separate", 3);
    await editor.getByRole("button", { name: /^Day 2/ }).click();
    await editor
      .getByRole("button", { name: "Edit Additional guests", exact: true })
      .click();
    const edit = page.getByRole("dialog", { name: "Edit Additional guests" });
    await edit.getByLabel("Quantity").fill("12");
    await edit.getByLabel("Rate (₱)").fill("600");
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor.getByText("12 × ₱600", { exact: true })).toBeVisible();
    await editor
      .getByRole("button", { name: "Remove Venue overtime", exact: true })
      .click();
    await expect(
      editor.getByRole("button", { name: "Undo", exact: true }),
    ).toBeFocused();
    await editor.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(
      editor.getByText("2 hr × ₱2,000", { exact: true }),
    ).toBeVisible();
    await editor
      .getByRole("button", { name: "Remove Venue overtime", exact: true })
      .click();
    await expect(
      editor.getByRole("button", {
        name: "Add back Venue overtime",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      editor.getByText("2 hr × ₱2,000", { exact: true }),
    ).toHaveCount(0);
    await expect(editor.getByText("₱201,200", { exact: true })).toBeVisible();
    await captureQuotationWidths(page, info, "composer");

    const delivery = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/quotations/send"),
    );

    await editor.getByRole("button", { name: "Send quotation" }).click();
    const sent = bookingQuotationSchema.parse(
      (await read<{ quotation: unknown }>(await delivery)).quotation,
    );
    expect(sent.days.map(({ totalAmountMinor }) => totalAmountMinor)).toEqual([
      20_775_000, 20_120_000, 20_775_000,
    ]);

    const organizerQuote = page.getByRole("region", {
      name: "Booking quotation",
      exact: true,
    });
    await expect(
      organizerQuote.getByText("₱616,700", { exact: true }),
    ).toBeVisible();
    await captureQuotationWidths(page, info, "sent-quote");

    const { conversations } = await read<{
      conversations: { id: string; bookingRequestId: string }[];
    }>(
      await customer.request.get(
        customerApi(`messages/conversations?bookingRequestId=${booking.id}`),
      ),
    );

    const conversation = conversations.find(
      ({ bookingRequestId }) => bookingRequestId === booking.id,
    );

    expect(conversation).toBeTruthy();
    await customer.goto(
      `/app/messages?conversation=${conversation!.id}&quotation=${sent.id}`,
    );
    const customerQuote = customer.getByRole("tabpanel", {
      name: "Quotation",
      exact: true,
    });
    await expect(
      customerQuote.getByRole("region", { name: "Booking total · 3 days" })
        .getByText("₱616,700", { exact: true }),
    ).toBeVisible();
    await expect(
      customerQuote.getByText("2 hr × ₱2,000", { exact: true }).first(),
    ).toBeVisible();
    expect(
      await customerQuote.locator(".quotation-day-lines").allTextContents(),
    ).toEqual(
      await organizerQuote.locator(".quotation-day-lines").allTextContents(),
    );
    await captureQuotationWidths(customer, info, "customer-quote");

    await customer.goto("/app/events");
    await customer
      .getByRole("button", {
        name: `View details for ${quoteEventType}, Oct 24, 2099`,
      })
      .click();
    const bookingDetails = customer.getByRole("dialog");
    await expect(
      bookingDetails.getByText("65 (50 included + 15 additional)", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      bookingDetails.getByText("Extra hour × 2", { exact: true }),
    ).toBeVisible();
    await expect(bookingDetails.getByText(/2 hr overtime/)).toBeVisible();
    await captureQuotationWidths(
      customer,
      info,
      "joined-customer-details",
      bookingDetails.getByText("65 (50 included + 15 additional)", {
        exact: true,
      }),
    );
    await bookingDetails
      .getByRole("button", { name: "Close request details" })
      .click();

    const date = "2099-11-09";
    await read(
      await customer.request.post(customerApi("booking-requests"), {
        data: {
          submissionKey: randomUUID(),
          eventType: startOnlyEventType,
          contactName: `Start-only quote ${f.suffix}`,
          phoneNumber: "09171234567",
          timeZone: "Asia/Manila",
          requestedDays: [
            {
              date,
              startsAt: `${date}T02:00:00Z`,
              guestCount: 40,
              services: [{ serviceId: f.serviceId }],
            },
          ],
        },
      }),
    );
    await customer.reload();
    await customer
      .getByRole("button", {
        name: `View details for ${startOnlyEventType}, Nov 9, 2099`,
      })
      .click();
    const pendingEnd = bookingDetails.getByText(/End time to be arranged/);
    await expect(pendingEnd).toBeVisible();
    await captureQuotationWidths(
      customer,
      info,
      "joined-customer-start-only",
      pendingEnd,
    );

    await organizerQuote
      .getByRole("button", { name: "Revise quotation" })
      .click();
    await editor.getByRole("button", { name: "Add fee" }).click();
    const fee = page.getByRole("dialog", { name: "Add fee" });
    await fee.getByLabel("Name").fill("Day one staffing");
    await fee.getByLabel("Amount (₱)").fill("500");
    await fee.getByRole("button", { name: "Save", exact: true }).click();
    await editor
      .getByLabel("Reason for this day’s revision")
      .fill("Day one staffing changed");
    await editor.getByRole("button", { name: /^Day 2/ }).click();
    await expect(editor.getByText("12 × ₱600", { exact: true })).toBeVisible();
    await expect(
      editor.getByRole("button", { name: "Add back Venue overtime" }),
    ).toBeVisible();

    const revisedDelivery = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/quotations/send"),
    );

    await editor.getByRole("button", { name: "Send quotation" }).click();
    const revised = bookingQuotationSchema.parse(
      (await read<{ quotation: unknown }>(await revisedDelivery)).quotation,
    );
    expect(
      revised.days.map(({ totalAmountMinor }) => totalAmountMinor),
    ).toEqual([20_825_000, 20_120_000, 20_775_000]);
    expect(revised.days[1]?.items.map(({ id: _id, ...line }) => line)).toEqual(
      sent.days[1]?.items.map(({ id: _id, ...line }) => line),
    );

    const workflowUrl = adminApi(
      `organizer-operations/inquiries/${booking.id}/workflow`,
    );
    const workflow = await read<InquiryWorkflow>(
      await page.request.get(workflowUrl, { headers }),
    );

    const day = workflow.days.find(
      ({ id }) => id === booking.eventDays[1]?.id,
    )!;

    await read(
      await page.request.post(workflowUrl, {
        headers,
        data: {
          requestId: randomUUID(),
          expectedRevision: workflow.revision,
          expectedBookingRevision: workflow.bookingRevision,
          action: {
            kind: "save_day",
            eventDayId: day.id,
            day: {
              date: day.date,
              startsAt: day.startsAt,
              endsAt: day.endsAt,
              guestCount: 66,
              setup: day.setup,
              notes: day.notes,
              packageId: day.packageId,
              venueId: day.venueId,
            },
          },
        },
      }),
    );
    await page.reload();
    await page
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await page.getByRole("tab", { name: "Quotes", exact: true }).click();
    await page.getByRole("button", { name: "Prepare new version" }).click();
    await editor.getByRole("button", { name: /^Day 2/ }).click();
    await expect(editor.getByText("16 × ₱650", { exact: true })).toBeVisible();
    await expect(
      editor.getByRole("button", { name: "Add back Venue overtime" }),
    ).toBeVisible();
  } finally {
    await customerContext.close();
  }
});
