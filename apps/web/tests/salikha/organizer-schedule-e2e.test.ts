import { expect, test } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

test("organizer can follow a busy date across hours and return from event details", async ({
  page,
}) => {
  await page.goto("/login");
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails.amac);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await response;
  expect(login.ok()).toBe(true);
  const api = new URL("../", login.url());

  try {
    await page.waitForURL((url) => url.pathname.startsWith("/app/"));
    const me = await page.request.get(new URL("me", api).href);
    expect(me.ok()).toBe(true);

    const organizer = (await me.json()).organizerMemberships.find(
      ({ slug }: { slug: string }) => slug === "styled-by-amac",
    );

    expect(organizer?.role).toBe("admin");

    // Keep the same busy day available regardless of the seed clock.
    await page.route("**/organizer-operations/schedule?*", async (route) => {
      const month = new URL(route.request().url()).searchParams
        .get("month")!
        .slice(0, 7);
      const day = month + "-10";
      const base = {
        day,
        inquiryId: "inquiry",
        timeZone: "Asia/Manila",
        contactName: "Test contact",
        status: "scheduled",
      };
      await route.fulfill({
        json: {
          eventDays: [
            {
              ...base,
              id: "morning",
              eventType: "Morning event",
              startsAt: day + "T09:00:00+08:00",
              endsAt: day + "T12:00:00+08:00",
              canPrepare: true,
            },
            {
              ...base,
              id: "evening",
              eventType: "Evening event",
              startsAt: day + "T20:00:00+08:00",
              endsAt: day + "T23:00:00+08:00",
              canPrepare: false,
            },
          ],
        },
      });
    });

    await page.goto(`/app/organizers/${organizer.id}/calendar`);
    const grid = page.getByRole("region", {
      name: "Event schedule by date and hour",
    });

    const offsets = () =>
      grid.evaluate((node) => [node.scrollLeft, node.scrollTop]);

    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(grid).toBeVisible();
      await page.getByRole("button", { name: /Jump to date/ }).click();
      await page
        .getByRole("button", { name: /10, \d{4}, 2 scheduled event days/ })
        .click();
      const morning = grid.getByRole("button", { name: /^Morning event,/ });
      const tick = grid.getByText("9 AM", { exact: true });

      const position = async () => {
        const hour = await tick.boundingBox();
        const bar = await morning.boundingBox();

        return Math.abs(bar!.x - hour!.x - hour!.width / 2);
      };

      await expect.poll(position).toBeLessThan(2);
      const before = await offsets();
      await morning.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toHaveAccessibleName("Morning event");
      await expect(
        dialog.getByRole("link", { name: "Open timeline" }),
      ).toHaveAttribute("href", /tab=timeline&day=morning$/);
      await page.keyboard.press("Escape");
      await expect(morning).toBeFocused();
      await expect.poll(offsets).toEqual(before);

      if (width === 320) {
        await grid
          .getByRole("button", { name: /^Reveal Evening event/ })
          .click();
        const evening = grid.getByRole("button", { name: /^Evening event,/ });
        await expect(evening).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(dialog).toHaveAccessibleName("Evening event");
        await expect(
          dialog.getByRole("link", { name: "Open timeline" }),
        ).toHaveCount(0);
        await expect(
          dialog.getByRole("link", { name: "Open inquiry" }),
        ).toHaveAttribute("href", /panel=booking&eventDayId=evening$/);
        await dialog.getByRole("button", { name: "Close dialog" }).click();
        await expect(evening).toBeFocused();
      }
    }
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
