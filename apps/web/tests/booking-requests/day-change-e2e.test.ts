import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };
import { prepareChangeBooking } from "./day-change-fixture";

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
  const response = await signingIn;
  expect(response.ok()).toBe(true);
  await page.waitForURL((url) => url.pathname.startsWith("/app"));

  return new URL("../", response.url());
}

test("organizer decisions affect only the requested event day", async ({
  page: organizer,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  organizer.setDefaultTimeout(15000);
  const context = await browser.newContext({ baseURL });

  try {
    const customer = await context.newPage();
    customer.setDefaultTimeout(15000);
    const api = await login(organizer, fixtures.organizerAdminEmails.amac);
    await login(customer, fixtures.customerEmails[0]!);
    const booking = await prepareChangeBooking(customer, organizer);
    const queue = `/app/organizers/${booking.organizerId}/change-requests`;
    const itinerary = customer
      .locator(".customer-itinerary")
      .filter({ hasText: booking.eventName })
      .first();
    const days = itinerary.locator(".customer-day");
    const modal = customer.getByRole("dialog");
    const decision = organizer.getByRole("dialog");
    const requests = organizer
      .getByRole("row")
      .filter({ hasText: booking.eventName });

    const pencil = (index: number) =>
      days.nth(index).getByRole("button", { name: /Request a change/ });

    await customer.goto("/app/events");
    await expect(days).toHaveCount(2);
    await expect(itinerary.getByText("Confirmed", { exact: true })).toHaveCount(
      2,
    );
    await expect(modal).toHaveCount(0);

    for (const [i, day] of booking.eventDays.entries()) {
      await days
        .nth(i)
        .getByRole("button", { name: /View details/ })
        .click();
      await expect(modal.getByLabel("Event day", { exact: true })).toHaveValue(
        day.id,
      );
      await customer.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
    }

    await days.last().locator("summary").click();
    await expect(days.last().getByText("View quotation")).toBeVisible();
    await customer.keyboard.press("Escape");
    async function send(index: number, move = false) {
      await pencil(index).click();
      await expect(modal).toContainText("stays booked");

      if (move) {
        await modal.getByLabel("Proposed date").fill("2032-07-11");
      } else {
        await modal.getByLabel("Cancel this day").check();
      }

      const sent = customer.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          r.url().endsWith("/change-requests"),
      );

      await modal.getByRole("button", { name: "Send request" }).click();
      const response = await sent;
      expect(response.ok(), String(response.status())).toBeTruthy();
      await expect(days.nth(index)).toContainText("Change pending");
      await expect(pencil(index)).toHaveCount(0);

      return (await response.json()).request.id as string;
    }
    async function decide(action: "Approve" | "Decline", move = false) {
      await organizer.goto(queue);
      await requests
        .first()
        .getByRole("button", { name: new RegExp(action) })
        .click();
      const button = decision.getByRole("button", {
        name: action,
        exact: true,
      });

      if (move) {
        await expect(button).toBeDisabled();
        await decision.getByRole("checkbox").check();
      }

      await button.click();
      await expect(decision).toHaveCount(0);
      await expect(requests).toHaveCount(0);
      await customer.reload();
    }
    await send(1);
    await customer.reload();
    await expect(days.last()).toContainText("Change pending");
    await expect(days.first()).toContainText("Confirmed");
    const duplicate = await customer.request.post(
      new URL(
        `booking-requests/${booking.bookingId}/days/${booking.eventDays[1]!.id}/change-requests`,
        api,
      ).href,
      { data: { kind: "cancel", proposedDate: null } },
    );
    expect(duplicate.status()).toBe(409);
    await decide("Decline");
    await expect(pencil(1)).toBeVisible();
    await customer.setViewportSize({ width: 390, height: 844 });
    await organizer.setViewportSize({ width: 390, height: 844 });
    const moveId = await send(1, true);
    await decide("Approve", true);
    await expect(days).toHaveCount(3);
    await expect(days.last()).toContainText("Moved");
    await expect(days.last()).toContainText("View replacement");
    await expect(days.nth(1)).toContainText("Confirmed");
    const repeat = await organizer.request.post(
      new URL(
        `organizers/${booking.organizerSlug}/change-requests/${moveId}/decision`,
        api,
      ).href,
      { data: { decision: "approve", availabilityConfirmed: true } },
    );
    expect([200, 409]).toContain(repeat.status());
    await send(1);
    await decide("Approve");
    await expect(days).toHaveCount(3);
    await expect(days.first()).toContainText("Confirmed");
    await expect(
      itinerary.getByText("Cancelled", { exact: true }),
    ).toBeVisible();
    await organizer.getByRole("tab", { name: "History" }).click();
    await expect(requests).toHaveCount(3);
  } finally {
    await context.close();
  }
});
