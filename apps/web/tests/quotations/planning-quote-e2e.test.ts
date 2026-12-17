import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import {
  inquiryDayCheckGroups,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import type { Quotation } from "@event-management/contracts/quotations";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

type Profile = {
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
  // Seed the three catalog parents locally and exercise the inquiry/quote API below.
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
  (:'dj_id', :'organizer', :'dj_name', 'quote-dj-' || :'suffix', 'Standalone DJ', 6500, 500, 5);
INSERT INTO packages (id, organizer_id, name, slug, max_guests, price, canvas)
VALUES (:'package_id', :'organizer', :'package_name', 'quote-reception-' || :'suffix', 100, 15000, :'canvas'::jsonb);
COMMIT;
`,
    },
  );

  return { host, dj, pkg };
}

test("an organizer quotes Planning and a customer can reopen the original issued version", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.slow();
  const viewport = { width: 1440, height: 1120 };
  await page.setViewportSize(viewport);
  page.setDefaultTimeout(15_000);

  async function capture(target: Page, name: string) {
    const path = testInfo.outputPath(`${name}.png`);
    await target.screenshot({ path, animations: "disabled" });
    await testInfo.attach(name, { path, contentType: "image/png" });
  }

  const organizerSession = await login(
    page,
    fixtures.organizerAdminEmails.amac,
  );

  const organizer = organizerSession.profile.organizerMemberships.find(
    ({ slug }) => slug === "styled-by-amac",
  );

  expect(organizer?.role).toBe("admin");

  if (!organizer) throw new Error("Expected the AMAC organizer fixture");

  const customerContext = await browser.newContext({ baseURL, viewport });
  customerContext.setDefaultTimeout(15_000);
  const customerPage = await customerContext.newPage();
  const customerSession = await login(
    customerPage,
    fixtures.customerEmails[0]!,
  );
  expect(customerSession.profile.role).toBe("customer");

  const suffix = randomUUID().slice(0, 8);
  const headers = { "X-Organizer-Id": organizer.id };
  const catalogHeaders = { "X-Organizer-Slug": organizer.slug };

  const organizerApi = (path: string) =>
    new URL(path, organizerSession.api).href;

  const buyerApi = (path: string) => new URL(path, customerSession.api).href;

  const create = async (path: string, data: object) =>
    read<{ id: string; name: string }>(
      await page.request.post(organizerApi(path), {
        headers: catalogHeaders,
        data,
      }),
    );

  try {
    const image = await readFile(
      new URL("../../public/images/wedding.jpg", import.meta.url),
    );

    async function photoSections() {
      const media = await read<object>(
        await page.request.post(organizerApi("admin/catalog-media"), {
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

      return [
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
      ];
    }

    const venue = await create("admin/venues", {
      name: `Garden Hall ${suffix}`,
      description: "Planning quotation test venue",
      location: "Davao",
      maxGuests: 100,
      fixedPricePesos: 7000,
      published: true,
      sections: await photoSections(),
    });

    if (!baseURL)
      throw new Error("Set PLAYWRIGHT_TEST_BASE_URL to the test room");

    const { host, dj, pkg } = seedQuoteCatalog(baseURL, organizer.id, suffix);

    const dates = ["2099-07-08", "2099-07-09"];
    const { inquiryId, conversationId } = await read<{
      inquiryId: string;
      conversationId: string;
    }>(
      await customerPage.request.post(
        buyerApi(`organizers/${organizer.id}/inquiries`),
        {
          data: {
            submissionKey: randomUUID(),
            eventType: "Anniversary",
            contactName: `Quote Test ${suffix}`,
            phoneNumber: "09171234567",
            timeZone: "Asia/Manila",
            requestedDays: [{ date: dates[0] }],
            guestCount: 55,
            packageId: pkg.id,
            venueMode: "catalog",
            venueId: venue.id,
          },
        },
      ),
    );
    const path = `organizer-operations/inquiries/${inquiryId}`;
    let workflow = await read<InquiryWorkflow>(
      await page.request.get(organizerApi(path + "/workflow"), { headers }),
    );

    const plan = (date: string, hours: number) => ({
      date,
      startsAt: `${date}T02:00:00Z`,
      endsAt: `${date}T13:00:00Z`,
      venueId: venue.id,
      venueName: venue.name,
      venueDetails: "Main Hall",
      setup: "Indoor",
      services: [
        { serviceId: dj.id, name: dj.name, hours, notes: null },
        { serviceId: host.id, name: host.name, hours: 9, notes: null },
      ],
    });

    async function updatePlanning(action: InquiryWorkflowAction) {
      workflow = await read<InquiryWorkflow>(
        await page.request.post(organizerApi(path + "/workflow"), {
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

    const firstDayId = workflow.days[0]!.id;
    await updatePlanning({
      kind: "save_day",
      dayId: firstDayId,
      day: plan(dates[0]!, 8),
    });

    async function openQuotes() {
      await page.goto(
        `/app/organizers/${organizer!.id}/messages?inquiry=${inquiryId}`,
      );
      await page
        .getByRole("button", { name: "Event details", exact: true })
        .click();
      await page.getByRole("tab", { name: "Quotes", exact: true }).click();

      return page.getByRole("tabpanel", { name: "Quotes" });
    }

    const quotes = await openQuotes();
    async function adjustment(
      buttonName: string | RegExp,
      direction: "add" | "deduct",
      description: string,
      pesos: string,
    ) {
      await quotes.getByRole("button", { name: buttonName }).click();
      const dialog = page.getByRole("dialog", { name: "Add fee or discount" });
      await dialog.getByLabel("Item type").selectOption(direction);
      await dialog.getByLabel("Description").fill(description);
      await dialog.getByLabel("Amount (PHP)").fill(pesos);
      await dialog
        .getByRole("button", { name: "Add item", exact: true })
        .click();
    }
    await adjustment(
      /Add fee or discount to Day 1/,
      "add",
      "Transport fee",
      "500",
    );
    await adjustment(
      "Add fee or discount to Whole booking",
      "deduct",
      "Event discount",
      "1000",
    );
    await expect(quotes.getByText("₱29,500.00", { exact: true })).toBeVisible();
    await quotes
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(
      page.getByText("Private quotation draft saved.", { exact: true }),
    ).toBeVisible();
    await openQuotes();
    await expect(quotes.getByText("₱29,500.00", { exact: true })).toBeVisible();
    await capture(page, "01-organizer-one-day");

    async function send(name: string) {
      const sending = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/quotations/send"),
      );

      await quotes.getByRole("button", { name, exact: true }).click();
      const response = await sending;
      expect(response.ok(), await response.text()).toBe(true);

      return ((await response.json()) as { quotation: Quotation }).quotation;
    }

    const first = await send("Send quote");
    expect(first.totalAmountMinor).toBe(2950000);
    expect(
      first.scope?.days[0]?.services.find(
        ({ serviceId }) => serviceId === host.id,
      )?.hours,
    ).toBe(9);
    expect(
      first.items.some(({ catalogItemId }) => catalogItemId === host.id),
    ).toBe(false);

    workflow = await read<InquiryWorkflow>(
      await page.request.get(organizerApi(path + "/workflow"), { headers }),
    );
    await updatePlanning({
      kind: "save_day",
      dayId: firstDayId,
      day: plan(dates[0]!, 3),
    });
    await updatePlanning({
      kind: "save_day",
      dayId: null,
      day: plan(dates[1]!, 5),
    });

    for (const { id } of workflow.days) {
      for (const group of inquiryDayCheckGroups)
        await updatePlanning({
          kind: "record_check",
          dayId: id,
          group,
          status: "works",
          note: null,
        });
    }

    await openQuotes();
    const days = quotes.getByRole("region", { name: "Event days" });
    const totals = quotes.getByRole("region", { name: "One-time charges" });
    const dayOne = days.getByRole("button", { name: /^Day 1\b/ });
    const dayTwo = days.getByRole("button", { name: /^Day 2\b/ });

    await expect(quotes.getByText("₱36,500.00", { exact: true })).toBeVisible();
    await expect(totals.getByText("8 hours", { exact: true })).toBeVisible();
    await expect(totals).not.toContainText("extra hours");
    await expect(quotes.getByLabel("Use current catalog price")).toHaveCount(0);
    await expect(totals).not.toContainText(venue.name);
    await expect(dayOne.getByText("Day 1", { exact: true })).toBeVisible();
    await expect(dayTwo.getByText("Day 2", { exact: true })).toBeVisible();

    for (const [day, amount] of [
      [dayOne, "₱7,500.00"],
      [dayTwo, "₱7,000.00"],
    ] as const) {
      if ((await day.getAttribute("aria-expanded")) === "true")
        await day.click();

      await expect(day).toHaveAttribute("aria-expanded", "false");
      await expect(day).toContainText(amount);
    }

    await capture(page, "02-organizer-days-collapsed");
    await dayOne.click();
    await expect(dayOne).toHaveAttribute("aria-expanded", "true");
    await expect(dayTwo).toHaveAttribute("aria-expanded", "false");
    const firstDetails = page.locator(
      `[id="${await dayOne.getAttribute("aria-controls")}"]`,
    );
    await expect(totals).toContainText(pkg.name);
    await expect(totals).toContainText("₱22,000.00");
    await expect(firstDetails).toContainText(venue.name);
    await expect(totals).toContainText(dj.name);
    await expect(firstDetails).not.toContainText(/₱15,000|₱8,000/);
    await expect(
      firstDetails.locator(
        ".quotation-summary-line strong, .quote-adjustment strong",
      ),
    ).toHaveText(["₱7,000.00", "+₱500.00"]);
    await expect(firstDetails).not.toContainText("Setup:");
    await expect(
      days.getByText("Transport fee", { exact: true }),
    ).toBeVisible();
    await capture(page, "03-organizer-day-expanded");
    await quotes
      .getByRole("button", { name: "Edit fee: Transport fee" })
      .click();
    const editor = page.getByRole("dialog", { name: "Edit fee or discount" });
    await expect(editor.getByLabel("Day 1")).toBeChecked();
    await editor.getByLabel("Day 2").check();
    await expect(editor).toContainText(
      "Applied once across the selected days.",
    );
    await expect(editor.getByRole("status")).toHaveText("₱36,500.00");
    await capture(page, "03a-edit-fee");
    await editor.getByRole("button", { name: "Whole booking" }).click();
    await expect(editor.getByLabel("Day 1")).not.toBeChecked();
    await expect(editor.getByLabel("Day 2")).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dayOne).toContainText("₱7,500.00");
    await quotes
      .getByLabel("Reason for the revision")
      .fill("Added the second agreed day");
    const second = await send("Send revised quote");
    expect(second.totalAmountMinor).toBe(3650000);

    await customerPage.goto(
      `/app/messages?conversation=${conversationId}&quotation=${first.id}`,
    );
    const quoted = customerPage.getByRole("dialog", {
      name: "Quotation",
      exact: true,
    });
    await expect(quoted.getByText("₱29,500.00", { exact: true })).toBeVisible();
    await capture(customerPage, "04-customer-original");
    const history = await read<{ quotations: Quotation[] }>(
      await customerPage.request.get(
        buyerApi(`booking-requests/${inquiryId}/quotations`),
      ),
    );
    expect(
      history.quotations.map(({ totalAmountMinor }) => totalAmountMinor),
    ).toEqual([3650000, 2950000]);
    expect(history.quotations[1]?.scope).toEqual(first.scope);

    await customerPage.goto(
      `/app/messages?conversation=${conversationId}&quotation=${second.id}`,
    );
    await expect(quoted.getByText("₱36,500.00", { exact: true })).toBeVisible();
    await expect(quoted).not.toContainText("Added the second agreed day");
    await expect(quoted).not.toContainText(/Day [12] · Jul/);
    const sentDays = quoted.getByRole("region", { name: "Event days" });
    const sentFirstDay = sentDays.getByRole("button", { name: /^Day 1\b/ });
    const sentSecondDay = sentDays.getByRole("button", { name: /^Day 2\b/ });
    await expect(sentFirstDay).toHaveAttribute("aria-expanded", "false");
    await expect(sentFirstDay).toContainText("₱7,500.00");
    await expect(sentSecondDay).toHaveAttribute("aria-expanded", "false");
    await expect(sentSecondDay).toContainText("₱7,000.00");
    await capture(customerPage, "05-sent-quote-days-collapsed");
    await sentSecondDay.click();
    await expect(sentFirstDay).toHaveAttribute("aria-expanded", "false");
    await expect(sentSecondDay).toHaveAttribute("aria-expanded", "true");
    await expect(
      sentDays.getByText("Jul 9, 2099", { exact: true }),
    ).toBeVisible();
    const secondDetails = customerPage.locator(
      `[id="${await sentSecondDay.getAttribute("aria-controls")}"]`,
    );
    await expect(quoted.locator(".quote-booking")).toContainText(pkg.name);
    await expect(quoted.locator(".quote-booking")).toContainText("₱22,000.00");
    await expect(
      secondDetails.locator(".quotation-summary-line strong"),
    ).toHaveText(["₱7,000.00"]);
    await expect(secondDetails).not.toContainText(/₱15,000|₱8,000/);
    await expect(secondDetails).toContainText(venue.name);
    await expect(secondDetails).toContainText(dj.name);
    await expect(secondDetails).not.toContainText("Transport fee");
    await capture(customerPage, "06-sent-quote-day-expanded");

    await page.getByRole("tab", { name: "Booking", exact: true }).click();
    const booking = page.getByRole("tabpanel", { name: "Booking" });
    const budget = booking.getByRole("checkbox", { name: "Budget reviewed" });
    await budget.click();
    await expect(budget).toBeChecked();

    const confirming = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/confirmation"),
    );

    await booking
      .getByRole("button", { name: "Confirm 2 days", exact: true })
      .click();
    expect((await confirming).ok()).toBe(true);
    await expect(
      booking.getByText("₱36,500.00", { exact: true }).first(),
    ).toBeVisible();
    const confirmed = await read<{ brief: { quotation: { id: string } } }>(
      await page.request.get(organizerApi(path + "/confirmation"), { headers }),
    );
    expect(confirmed.brief.quotation.id).toBe(second.id);
    await capture(page, "07-organizer-confirmed");
  } finally {
    await Promise.allSettled([
      customerPage.request.post(buyerApi("auth/logout")),
      page.request.post(organizerApi("auth/logout")),
    ]);
    await customerContext.close();
  }
});
