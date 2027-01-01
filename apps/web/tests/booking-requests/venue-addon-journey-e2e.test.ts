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
import { bookingRequestSchema } from "@event-management/contracts/booking-requests";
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
  const loginResponse = await response;
  expect(
    loginResponse.ok(),
    `Login failed with HTTP ${loginResponse.status()}`,
  ).toBe(true);
  const api = new URL("/v1/", loginResponse.url());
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
  customer.setDefaultTimeout(12000);
  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();
  admin.setDefaultTimeout(12000);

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
    const smaller = await create("admin/venues", {
      name: `Small venue ${suffix}`,
      description: "Exactly the included attendance",
      location: "San Juan",
      maxGuests: 100,
      fixedPricePesos: 5000,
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
      includedMinutes: 240,
      extraHourRateMinor: 100000,
    });

    const duo = await create("admin/organizer-catalog/services", {
      name: `Duo ${suffix}`,
      description: "Optional live music",
      pricingMode: "base_excess",
      basePriceMinor: 900000,
      includedMinutes: 180,
      extraHourRateMinor: 175000,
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
      venueIds: [smaller.id, venue.id],
      price: { kind: "fixed", currency: "PHP", amountMinor: 15000000 },
      contents: { inclusions: [], exclusions: [] },
      services: [
        packageService(catering, 0),
        packageService(booth, 1),
        { ...packageService(duo, 2), addPriceMinor: 300000 },
      ],
      addons: [
        { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65000 },
        { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 200000 },
      ],
    });

    await customer.goto(`/o/${slug}/packages/${pkg.slug}`);
    const aside = customer.locator(".catalog-detail-aside");
    const guests = aside.getByRole("spinbutton", {
      name: "Extra guest",
      exact: true,
    });

    const apply = aside.getByRole("button", {
      name: "Inquire with this estimate",
    });
    await expect(
      aside.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "", { timeout: 15_000 });
    const option = customer
      .locator(".catalog-service-option")
      .filter({ hasText: duo.name });
    const viewport = customer.viewportSize()!;

    for (const width of [390, 1440]) {
      await customer.setViewportSize({ width, height: 850 });
      await expect(option).toBeVisible();
      const image = option.locator(".ui-listing-card-media");
      await expect(image).toHaveCSS("width", width === 390 ? "56px" : "64px");
      expect(
        await option.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
    }

    await customer.setViewportSize(viewport);
    await aside.getByRole("radio", { name: new RegExp(smaller.name) }).check();
    const attendance = aside.getByRole("spinbutton", {
      name: "Expected guests",
    });
    await attendance.fill("110");
    await expect(
      aside.getByRole("radio", { name: new RegExp(smaller.name) }),
    ).toBeDisabled();
    const larger = aside.getByRole("radio", { name: new RegExp(venue.name) });
    await expect(larger).not.toBeChecked();
    await larger.check();
    await attendance.fill("121");
    await expect(attendance).toHaveValue("121");
    await expect(aside.getByRole("radio", { name: /No venue/ })).toBeChecked();
    await attendance.fill("90");
    await expect(aside).toContainText("₱150,000");
    await larger.check();
    await guests.fill("20");
    await guests.press("Tab");
    await expect(
      aside.getByRole("button", { name: "Increase Extra guest", exact: true }),
    ).toBeDisabled();
    const fountainLabel = `${catering.name}: Chocolate fountain`;

    for (const [name, value] of [
      [`${catering.name}: Additional guests`, "20"],
      [`${booth.name}: Additional hours`, "1"],
      [fountainLabel, "1"],
    ]) {
      const input = aside.getByRole("spinbutton", { name, exact: true });
      await input.fill(value);
      await input.press("Tab");
    }

    await expect(aside).toContainText("₱177,000");
    const addOption = customer.getByRole("button", {
      name: "Add " + duo.name,
      exact: true,
    });
    const moreMusic = aside.getByRole("spinbutton", {
      name: duo.name + ": Additional hours",
      exact: true,
    });
    const moreBooth = aside.getByRole("spinbutton", {
      name: `${booth.name}: Additional hours`,
      exact: true,
    });
    const packageExtraHour = aside.getByRole("spinbutton", {
      name: "Extra hour",
      exact: true,
    });
    await expect(moreBooth).toHaveAttribute("aria-valuemax", "2");
    await expect(moreMusic).toHaveCount(0);
    await addOption.click();
    await expect(moreMusic).toHaveAttribute("aria-valuemax", "3");
    await expect(aside).toContainText("₱180,000");
    await packageExtraHour.fill("1");
    await packageExtraHour.press("Tab");
    await expect(moreBooth).toHaveAttribute("aria-valuemax", "3");
    await expect(moreBooth).toHaveValue("1");
    await expect(moreMusic).toHaveValue("0");
    await moreBooth.fill("3");
    await moreBooth.press("Tab");
    await packageExtraHour.fill("0");
    await packageExtraHour.press("Tab");
    await expect(aside.getByRole("alert")).toContainText(booth.name);
    await expect(apply).toHaveCount(0);
    await moreBooth.fill("1");
    await moreBooth.press("Tab");
    await expect(aside.getByRole("alert")).toHaveCount(0);
    await moreMusic.fill("1");
    await moreMusic.press("Tab");
    await expect(aside).toContainText("₱181,750");
    await customer
      .getByRole("button", { name: "Remove " + duo.name, exact: true })
      .click();
    await expect(aside).toContainText("₱177,000");
    await addOption.click();
    await expect(aside).toContainText("₱180,000");
    await moreMusic.fill("1");
    await moreMusic.press("Tab");
    await expect(aside).toContainText("₱181,750");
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
      [`Additional hours for ${duo.name}`, "1"],
      [fountainLabel, "1"],
    ]) {
      const input = wizard.getByRole("spinbutton", { name, exact: true });
      await expect(input).toHaveValue(value);
    }

    await expect(wizard.locator(".wizard-estimate")).toContainText("₱181,750");
    const boothHours = wizard.getByRole("spinbutton", {
      name: `Additional hours for ${booth.name}`,
      exact: true,
    });
    const packageHours = wizard.getByRole("spinbutton", {
      name: "Additional hours",
      exact: true,
    });
    await expect(boothHours).toHaveAttribute("max", "2");
    await boothHours.fill("3");
    await expect(
      wizard
        .getByText(/Service time exceeds the package limit of 6 hours/)
        .first(),
    ).toBeVisible();
    await packageHours.fill("1");
    await packageHours.press("Tab");
    await expect(boothHours).toHaveAttribute("max", "3");
    await expect(boothHours).toHaveValue("3");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱185,750");
    await boothHours.fill("1");
    await packageHours.fill("0");
    await packageHours.press("Tab");
    const fountain = wizard.getByRole("spinbutton", {
      name: fountainLabel,
      exact: true,
    });
    await fountain.fill("0");
    await fountain.press("Tab");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱178,750");
    await fountain.fill("2");
    await fountain.press("Tab");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱184,750");
    await button("Review request").click();
    await expect(
      customer.getByRole("dialog", { name: "Review your booking request" }),
    ).toContainText("₱184,750");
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
          serviceId: duo.id,
          addPriceMinor: 300000,
          requestedHours: 4,
        }),
        expect.objectContaining({
          serviceId: catering.id,
          requestedPax: 120,
          addonQuantities: [{ addonId: "fountain", quantity: 2 }],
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

    const reply = admin
      .locator(".planning-chat")
      .getByRole("textbox", { name: "Reply" });
    await reply.fill("Draft for this customer");

    for (const item of [pkg, venue, catering]) {
      const card = planning
        .locator(".planning-preview-card")
        .filter({ hasText: item.name });

      if (item === pkg) await card.press("Enter");
      else await card.click();

      await expect(reply).toBeHidden();
      const preview = admin.locator(".planning-preview");
      await expect(preview).toBeVisible();
      await expect(preview).toContainText(item.name);

      if (item === pkg) await admin.locator(".ui-workspace-toggle").click();
      else
        await preview
          .getByRole("button", { name: "Chat", exact: true })
          .click();

      await expect(preview).toHaveCount(0);
      await expect(reply).toHaveValue("Draft for this customer");
    }

    await admin.setViewportSize({ width: 390, height: 844 });
    await planning.locator(".planning-preview-card").first().click();
    await expect(admin.locator(".planning-preview")).toBeVisible();
    await admin
      .locator(".planning-preview")
      .getByRole("button", { name: "Chat", exact: true })
      .click();
    await expect(admin.locator(".planning-preview")).toHaveCount(0);
    await expect(reply).toHaveValue("Draft for this customer");
    await reply.clear();
    await admin.locator(".ui-workspace-toggle").click();
    await expect(planning).toBeVisible();
    await admin.setViewportSize({ width: 1440, height: 900 });
    await planning.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(planning.getByLabel("Expected guests")).toHaveValue("120");
    await expect(planning.getByLabel(/Chocolate fountain/)).toHaveValue("2");
    await expect(planning.getByLabel("End time")).toHaveJSProperty(
      "readOnly",
      true,
    );
    await planning
      .locator(".planning-venue-card .planning-selection-change")
      .click();
    const venuePicker = admin.getByRole("dialog", { name: "Choose a venue" });
    const smallVenue = venuePicker.getByRole("button", {
      name: new RegExp(smaller.name),
    });
    await expect(smallVenue).toBeDisabled();
    await expect(smallVenue).toContainText(/capacity .*requires 120/i);
    await venuePicker.getByRole("button", { name: "Close dialog" }).click();
    await planning.getByRole("button", { name: "Cancel", exact: true }).click();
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
      editor.getByText("₱184,750", { exact: true }).first(),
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
    expect(sent.quotation.totalAmountMinor).toBe(18475000);
    expect(
      sent.quotation.days
        .flatMap((day) => day.items)
        .filter((item) => item.name === duo.name),
    ).toEqual([expect.objectContaining({ quantity: 1, amountMinor: 300000 })]);
    expect(sent.quotation.days.flatMap((day) => day.items)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: expect.stringContaining("Chocolate fountain"),
          quantity: 2,
          unitPriceMinor: 300000,
          amountMinor: 600000,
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
      name: "My event",
      exact: true,
    });
    await expect(quote).toContainText("₱184,750");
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
    await admin.getByRole("tab", { name: "Planning", exact: true }).click();
    const addDay = planning.getByRole("button", {
      name: "Add day",
      exact: true,
    });
    await addDay.click();
    await planning
      .getByRole("button", { name: "In a week", exact: true })
      .click();
    await planning.getByLabel("Start time").fill("19:00");
    await planning.getByLabel("Expected guests").fill("120");
    await planning
      .getByRole("button", { name: "Add package", exact: true })
      .click();
    await admin.getByPlaceholder("Search packages").fill(pkg.name);
    await admin
      .locator(".inquiry-planning-picker-result")
      .filter({ hasText: pkg.name })
      .click();
    const end = planning.getByLabel("End time", { exact: true });
    await expect(end).toHaveValue("01:00");
    await expect(end).toHaveJSProperty("readOnly", true);
    await expect(
      planning.getByRole("group", { name: "Set end time by duration" }),
    ).toHaveCount(0);
    await planning.locator('[name="addon-hour"]').fill("1");
    await expect(end).toHaveValue("02:00");
    await planning
      .getByRole("button", { name: `Replace venue ${venue.name}` })
      .click();
    await expect(
      venuePicker.getByRole("button", { name: venue.name, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await venuePicker.getByRole("button", { name: "Close dialog" }).click();
    const addDuo = planning.getByRole("button", {
      name: new RegExp("Add " + duo.name),
    });
    const music = planning
      .locator(".planning-service-row")
      .filter({ hasText: duo.name });
    await expect(music).toHaveCount(0);
    await addDuo.click();
    await expect(music).toHaveCount(1);
    await expect(music.getByLabel("Total guests")).toBeDisabled();
    const musicHours = music.getByLabel("Total hours");
    await expect(musicHours).toHaveAttribute("max", "7");
    await musicHours.fill("7");
    await planning.locator('[name="addon-hour"]').fill("0");
    await expect(end).toHaveValue("01:00");
    await expect(music).toContainText(
      "Service time exceeds the package limit of 6 hours",
    );
    await expect(musicHours).toHaveValue("7");
    await musicHours.fill("6");
    await expect(music).not.toContainText("Service time exceeds");
    await planning.locator('[name="addon-hour"]').fill("1");
    await music.getByRole("button", { name: "Remove " + duo.name }).click();
    await expect(music).toHaveCount(0);
    const meal = planning
      .locator(".planning-service-row")
      .filter({ hasText: catering.name });
    await meal.getByLabel("Total guests").fill("150");
    await meal.getByLabel(/Chocolate fountain/).fill("1");
    await expect(planning.getByLabel("Expected guests")).toHaveValue("120");
    await planning
      .locator(".planning-venue-card .planning-selection-change")
      .click();
    await admin
      .getByRole("dialog", { name: "Choose a venue" })
      .getByRole("button", { name: "No venue", exact: true })
      .click();
    const created = posted(admin, /\/workflow$/);
    await addDay.last().click();
    await read(await created);
    await expect(planning).toContainText("No venue");
    const updatedResponse = await read<{ bookingRequest: unknown }>(
      await customer.request.get(
        new URL(`booking-requests/${receipt.inquiryId}`, buyer.api).href,
      ),
    );
    const updated = bookingRequestSchema.parse(updatedResponse.bookingRequest);
    expect(updated.eventDays).toHaveLength(2);
    expect(
      updated.eventDays.find((day) => !day.venueId)?.services,
    ).not.toContainEqual(expect.objectContaining({ serviceId: duo.id }));
    expect(updated.eventDays).toContainEqual(
      expect.objectContaining({
        guestCount: 120,
        venueId: null,
        packageId: pkg.id,
        services: expect.arrayContaining([
          expect.objectContaining({
            serviceId: catering.id,
            requestedPax: 150,
            addonQuantities: [{ addonId: "fountain", quantity: 1 }],
          }),
        ]),
      }),
    );

    const target = updated.eventDays.find(
      (day) => day.venueId === venue.id && day.packageId === pkg.id,
    );

    const sibling = updated.eventDays.find((day) => day.id !== target?.id);

    expect(sibling).toBeTruthy();
    expect(target).toBeTruthy();
    expect(target!.status).toBe("requested");
    expect(target!.guestCount).toBe(120);
    expect(
      target!.services.find((service) => service.serviceId === catering.id)
        ?.addonQuantities,
    ).toContainEqual({ addonId: "fountain", quantity: 2 });
    await customer.setViewportSize({ width: 390, height: 844 });
    await customer.goto(`/app/events?bookingRequest=${receipt.inquiryId}`);
    const event = customer.getByRole("dialog");
    const rail = event.getByRole("complementary", { name: "Event days" });
    await rail.locator(`button:has(time[datetime="${target!.date}"])`).click();
    await event.getByRole("button", { name: "Edit", exact: true }).click();
    await event.getByLabel("Expected guests", { exact: true }).fill("119");
    await event
      .getByRole("button", { name: "Increase Extra hour", exact: true })
      .click();
    await expect(
      event.getByRole("spinbutton", { name: "Extra hour", exact: true }),
    ).toHaveValue("1");
    await event
      .getByRole("button", {
        name: `Increase ${catering.name}: Chocolate fountain`,
        exact: true,
      })
      .click();
    await expect(
      event.getByRole("spinbutton", {
        name: `${catering.name}: Chocolate fountain`,
        exact: true,
      }),
    ).toHaveValue("3");
    expect(
      await customer.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await event.getByRole("button", { name: "Review changes" }).click();
    const comparison = event.getByRole("region", {
      name: "Event day comparison",
    });
    await expect(comparison).toContainText("Current");
    await expect(comparison).toContainText("Requested");
    await expect(comparison).toContainText("Chocolate fountain");
    await expect(comparison).toContainText("Extra hour");
    await expect(comparison).toContainText("119");
    const response = posted(customer, /\/requested-change$/);
    await event
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await read(await response);
    const savedResponse = await read<{ bookingRequest: unknown }>(
      await customer.request.get(
        new URL(`booking-requests/${receipt.inquiryId}`, buyer.api).href,
      ),
    );
    const saved = bookingRequestSchema.parse(savedResponse.bookingRequest);

    const savedDay = saved.eventDays.find((day) => day.id === target!.id);

    expect(savedDay?.packageAddons).toContainEqual(
      expect.objectContaining({ id: "hour", quantity: 1 }),
    );
    expect(Date.parse(savedDay!.endsAt!)).toBe(
      Date.parse(target!.endsAt!) + 60 * 60 * 1000,
    );
    expect(saved.eventDays.find((day) => day.id === sibling!.id)).toEqual(
      sibling,
    );
    expect(savedDay?.guestCount).toBe(119);
    expect(
      savedDay?.services.find((service) => service.serviceId === catering.id)
        ?.addonQuantities,
    ).toContainEqual({ addonId: "fountain", quantity: 3 });
  } finally {
    await adminContext.close();
  }
});
