import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type APIResponse,
  type Page,
  type Response,
} from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "dapithapon-coastal-events";

async function read<T>(response: APIResponse | Response): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);
  return response.json() as Promise<T>;
}
function posted(page: Page, path: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      path.test(new URL(response.url()).pathname),
  );
}
async function login(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);
  const response = posted(page, /\/v1\/auth\/login$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const api = new URL("/v1/", (await response).url());
  const profile = await read<{
    role: string;
    organizerMemberships: { id: string; slug: string; role: string }[];
  }>(await page.request.get(new URL("me", api).href));
  return { api, profile };
}
function requireRoom(baseURL: string) {
  const checkout = fileURLToPath(
    new URL("../../../../", import.meta.url),
  ).replace(/\/$/, "");
  const inventory = JSON.parse(
    execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
      cwd: checkout,
      encoding: "utf8",
    }),
  ) as {
    rooms: { state: string; web: string; path: string; project: string }[];
  };
  expect(
    inventory.rooms.some(
      (room) =>
        room.state === "ready" &&
        room.path === checkout &&
        new URL(room.web).origin === new URL(baseURL).origin &&
        /^room-[a-z0-9-]+$/.test(room.project),
    ),
    "Use a ready disposable room serving this checkout",
  ).toBe(true);
}

test("AC-8 estimate survives sign-in and becomes the accepted quotation", async ({
  page: customer,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  if (!baseURL) throw new Error("A local test room is required");
  requireRoom(baseURL);
  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();
  try {
    await admin.goto("/login");
    const staff = await login(admin, fixtures.organizerAdminEmails.dapithapon);
    const organizer = staff.profile.organizerMemberships.find(
      (member) => member.slug === slug && member.role === "admin",
    );
    expect(organizer).toBeTruthy();
    const headers = { "X-Organizer-Slug": slug };
    const photo = await readFile(
      new URL("../../public/images/wedding.jpg", import.meta.url),
    );
    const suffix = randomUUID().slice(0, 8);
    const create = async (path: string, data: Record<string, unknown>) => {
      const media = await read<{ id: string }>(
        await admin.request.post(
          new URL("admin/catalog-media", staff.api).href,
          {
            headers,
            multipart: {
              file: {
                name: "wedding.jpg",
                mimeType: "image/jpeg",
                buffer: photo,
              },
            },
          },
        ),
      );
      return read<{
        id: string;
        name: string;
        slug: string;
        serviceVersionId?: string;
      }>(
        await admin.request.post(new URL(path, staff.api).href, {
          headers,
          data: {
            ...data,
            thumbnailMediaId: media.id,
            galleryMediaIds: [media.id],
          },
        }),
      );
    };
    const venue = await create("admin/venues", {
      name: `AC8 venue ${suffix}`,
      description: "AC-8 venue",
      location: "San Juan",
      maxGuests: 120,
      fixedPricePesos: 10000,
      includedMinutes: 360,
      published: true,
    });
    const catering = await create("admin/organizer-catalog/services", {
      name: `Catering ${suffix}`,
      description: "AC-8 catering",
      pricingMode: "base_excess",
      basePriceMinor: 0,
      includedPax: 100,
      extraPaxRateMinor: 50000,
      addons: [
        {
          id: "fountain",
          label: "Chocolate fountain",
          unit: "item",
          priceMinor: 300000,
        },
      ],
    });
    const booth = await create("admin/organizer-catalog/services", {
      name: `Photo booth ${suffix}`,
      description: "AC-8 booth",
      pricingMode: "base_excess",
      basePriceMinor: 0,
      includedMinutes: 180,
      extraHourRateMinor: 100000,
    });
    const packageService = (service: typeof catering, sortOrder: number) => ({
      serviceId: service.id,
      serviceVersionId: service.serviceVersionId,
      useStandaloneConfig: true,
      pricingMode: null,
      rateUnit: null,
      basePriceMinor: null,
      includedPax: null,
      includedMinutes: null,
      allowExtraGuests: false,
      extraPaxRateMinor: null,
      allowExtraHours: false,
      extraHourRateMinor: null,
      sortOrder,
    });
    const pkg = await create("admin/organizer-catalog/packages", {
      name: `Wedding ${suffix}`,
      description: "AC-8 wedding package",
      maxGuests: 100,
      durationMinutes: 360,
      venueIds: [venue.id],
      price: { kind: "fixed", currency: "PHP", amountMinor: 15000000 },
      contents: { inclusions: [], exclusions: [] },
      services: [packageService(catering, 0), packageService(booth, 1)],
      addons: [
        { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65000 },
      ],
    });

    await customer.goto(`/o/${slug}/packages/${pkg.slug}`);
    const aside = customer.locator(".catalog-detail-aside");
    const guests = aside.getByRole("spinbutton", {
      name: "Extra guest",
      exact: true,
    });
    await guests.fill("20");
    await guests.press("Tab");
    const apply = aside.getByRole("button", {
      name: "Inquire with this estimate",
    });
    await expect(
      apply.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    await apply.click();
    const wizard = customer.locator("dialog.booking-wizard");
    const button = (name: string) =>
      wizard.getByRole("button", { name, exact: true });
    const details = customer.getByRole("dialog", {
      name: "Tell us about your event",
    });
    await details.getByRole("radio", { name: "Wedding" }).check();
    await details.getByLabel("Contact name").fill(`AC8 Customer ${suffix}`);
    await details.getByLabel("Phone number").fill("09171234567");
    await button("Continue").click();
    await button("Continue").click();
    await wizard.getByRole("button", { name: /^Start date:/ }).click();
    await wizard.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
    await button("Done").click();
    await button("Continue").click();
    for (const [name, value] of [
      [`Additional guests for ${catering.name}`, "20"],
      [`Additional hours for ${booth.name}`, "1"],
      ["Chocolate fountain", "1"],
    ]) {
      const input = wizard.getByRole("spinbutton", { name, exact: true });
      await input.fill(value);
      await input.press("Tab");
    }
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱177,000");
    const fountain = wizard.getByRole("spinbutton", {
      name: "Chocolate fountain",
      exact: true,
    });
    await fountain.fill("0");
    await fountain.press("Tab");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱174,000");
    await fountain.fill("1");
    await fountain.press("Tab");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱177,000");
    await button("Review request").click();
    await expect(
      customer.getByRole("dialog", { name: "Review your booking request" }),
    ).toContainText("₱177,000");
    await button("Sign in to continue").click();
    const buyer = await login(customer, fixtures.customerEmails[5]!);
    expect(buyer.profile.role).toBe("customer");
    const submission = posted(customer, /\/organizers\/[^/]+\/inquiries$/);
    await button("Submit Booking Request").click();
    const receipt = await read<{ inquiryId: string }>(await submission);
    await expect(
      customer.getByRole("dialog", { name: "Inquiry sent" }),
    ).toBeVisible();
    const booking = await read<{
      bookingRequest: {
        eventDays: {
          guestCount: number;
          venueId: string;
          services: unknown[];
        }[];
      };
    }>(
      await customer.request.get(
        new URL(`booking-requests/${receipt.inquiryId}`, buyer.api).href,
      ),
    );
    expect(booking.bookingRequest.eventDays[0]).toMatchObject({
      guestCount: 120,
      venueId: venue.id,
      services: expect.arrayContaining([
        expect.objectContaining({
          serviceId: catering.id,
          requestedPax: 120,
          addonQuantities: [{ addonId: "fountain", quantity: 1 }],
        }),
      ]),
    });

    await admin.goto(
      `/app/organizers/${organizer!.id}/messages?inquiry=${receipt.inquiryId}`,
    );
    await admin
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await admin.getByRole("tab", { name: "Planning", exact: true }).click();
    const planning = admin.getByRole("tabpanel", { name: "Planning" });
    await planning
      .getByRole("button", { name: /Needs decision$/ })
      .first()
      .click();
    const decision = posted(admin, /\/workflow$/);
    await planning
      .getByRole("region", { name: "Selected event day" })
      .getByRole("button", { name: "Confirm day", exact: true })
      .click();
    await read(await decision);
    await admin.getByRole("tab", { name: "Quotes", exact: true }).click();
    await admin
      .getByRole("button", { name: "Prepare quotation", exact: true })
      .click();
    const editor = admin.getByRole("region", {
      name: "Booking quotation editor",
    });
    await expect(
      editor.getByText("₱177,000", { exact: true }).first(),
    ).toBeVisible();
    await editor.getByLabel("Require down payment").check();
    await editor.getByLabel("Percentage (%)").fill("20");
    const delivery = posted(admin, /\/quotations\/send$/);
    await editor
      .getByRole("button", { name: "Send quotation", exact: true })
      .click();
    const sent = await read<{
      quotation: {
        id: string;
        totalAmountMinor: number;
        days: {
          items: {
            name: string;
            quantity: number;
            unitPriceMinor: number;
            amountMinor: number;
          }[];
        }[];
      };
    }>(await delivery);
    expect(sent.quotation.totalAmountMinor).toBe(17700000);
    expect(sent.quotation.days.flatMap((day) => day.items)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: expect.stringContaining("Chocolate fountain"),
          quantity: 1,
          unitPriceMinor: 300000,
          amountMinor: 300000,
        }),
      ]),
    );
    const conversations = await read<{
      conversations: { id: string; bookingRequestId: string }[];
    }>(
      await customer.request.get(
        new URL(
          `messages/conversations?bookingRequestId=${receipt.inquiryId}`,
          buyer.api,
        ).href,
      ),
    );
    const conversation = conversations.conversations.find(
      (item) => item.bookingRequestId === receipt.inquiryId,
    );
    expect(conversation).toBeTruthy();
    await customer.goto(`/app/messages?conversation=${conversation!.id}`);
    await customer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await customer
      .getByRole("button", { name: "Review quotation" })
      .first()
      .click();
    const quote = customer.getByRole("dialog", {
      name: "Quotation",
      exact: true,
    });
    await expect(quote).toContainText("₱177,000");
    await expect(quote).toContainText("Chocolate fountain");
    await quote
      .getByRole("button", { name: "Accept quotation" })
      .first()
      .click();
    const confirm = customer.getByRole("dialog", { name: "Accept quotation" });
    const accepted = posted(customer, /\/quotations\/[^/]+\/response$/);
    await confirm
      .getByRole("button", { name: "Accept quotation", exact: true })
      .click();
    await read(await accepted);
    await expect(quote).toContainText("Accepted");
    await expect(
      quote.getByRole("button", { name: "Pay down payment" }),
    ).toBeVisible();
  } finally {
    await adminContext.close();
  }
});
