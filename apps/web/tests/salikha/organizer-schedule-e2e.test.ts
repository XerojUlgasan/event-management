import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

async function signIn(page: Page) {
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

  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);

  const organizer = (await me.json()).organizerMemberships.find(
    ({ slug }: { slug: string }) => slug === "styled-by-amac",
  );

  expect(organizer?.role).toBe("admin");

  return { api, organizer };
}

test("organizer can follow a busy date across hours and return from event details", async ({
  page,
}) => {
  const { api, organizer } = await signIn(page);

  try {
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

    const details = page.getByRole("complementary", {
      name: "Schedule details",
    });
    const jump = page.getByRole("button", { name: /Jump to date/ });
    const month = page.getByRole("button", { name: "Month", exact: true });
    const week = page.getByRole("button", { name: "Week", exact: true });
    const morning = grid.getByRole("button", { name: /^Morning event,/ });
    const evening = grid.getByRole("button", { name: /^Evening event,/ });
    const fullDay = grid.getByRole("switch", { name: "Show 24 hours" });

    const openPicker = async () => {
      await jump.click();
      const picker = page.getByRole("region", { name: "Jump to date" });
      await expect(picker).toBeVisible();

      return picker;
    };

    for (const width of [1440, 1280, 768, 390, 320]) {
      const phone = width < 650;
      await page.setViewportSize({ width, height: 800 });
      await expect(grid).toBeVisible();
      await expect
        .poll(() => grid.evaluate((el) => el.clientWidth))
        .toBeGreaterThan(width > 1000 ? 520 : width > 650 ? 300 : width - 60);
      await openPicker();
      await page.keyboard.press("Escape");
      await expect(jump).toBeFocused();
      const picker = await openPicker();
      await picker
        .getByRole("button", { name: /10, \d{4}, 2 scheduled events/ })
        .click();
      await expect(picker).toHaveCount(0);
      await expect(morning).toBeVisible();
      await expect(evening).toBeVisible();

      if (phone) {
        await expect(details).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(details).toHaveCount(0);
      }

      await morning.click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        details.getByRole("heading", { name: "Morning event" }),
      ).toBeVisible();
      await expect(
        details.getByRole("link", { name: "Open timeline" }),
      ).toHaveAttribute("href", /tab=timeline&day=morning$/);
      await expect(details.getByText("3 hr", { exact: true })).toBeVisible();
      await expect(morning).toHaveAttribute("aria-pressed", "true");

      if (phone) {
        await expect(grid.getByRole("complementary")).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(morning).toBeFocused();
        await expect(details).toHaveCount(0);
      } else {
        await expect
          .poll(async () => {
            const g = await grid.boundingBox(),
              d = await details.boundingBox();

            return d!.x - g!.x - g!.width;
          })
          .toBeGreaterThan(0);
      }

      await evening.focus();
      await page.keyboard.press("Enter");
      await expect(
        details.getByRole("heading", { name: "Evening event" }),
      ).toBeVisible();
      await expect(
        details.getByRole("link", { name: "Open timeline" }),
      ).toHaveCount(0);
      await expect(
        details.getByRole("link", { name: "Open inquiry" }),
      ).toHaveAttribute("href", /panel=booking&eventDayId=evening$/);
      await details.getByRole("button", { name: "Previous event" }).click();
      await expect(morning).toHaveAttribute("aria-pressed", "true");
      await details.getByRole("button", { name: /Evening event/ }).click();
      await expect(evening).toHaveAttribute("aria-pressed", "true");

      if (phone) {
        await details.getByRole("button", { name: "Collapse details" }).click();
        await expect(evening).toBeFocused();
      }

      await fullDay.click();
      await expect(fullDay).toBeChecked();

      // The desktop bar itself, or its slim indicator on narrow screens,
      // must start 9/24 of the way across the track and last exactly 3 hours.
      const alignment = () =>
        morning.evaluate((el) => {
          const track = el.closest(".tracks")!.getBoundingClientRect();
          const bar = el.getBoundingClientRect();
          const ink = getComputedStyle(el, "::after");
          const slim = ink.content !== "none";
          const x = slim
            ? bar.x +
              parseFloat(getComputedStyle(el).paddingLeft) +
              parseFloat(ink.left)
            : bar.x;
          const length = slim ? parseFloat(ink.width) : bar.width;

          return Math.max(
            Math.abs(x - track.x - (track.width * 9) / 24),
            Math.abs(length - (track.width * 3) / 24),
          );
        });

      await expect.poll(alignment).toBeLessThan(2);
      await fullDay.click();
      await expect(fullDay).not.toBeChecked();
      await month.click();
      const calendar = page.getByRole("region", { name: /^Calendar for/ });
      await expect(calendar).toBeVisible();
      await calendar
        .getByRole("button", { name: /10, \d{4}, 2 events$/ })
        .click();
      await expect(
        details.getByRole("button", { name: /View week of/ }),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        )
        .toBeLessThanOrEqual(0);
      await details.getByRole("button", { name: /View week of/ }).click();
      await expect(week).toHaveAttribute("aria-pressed", "true");
      await expect(
        grid.getByRole("button", {
          pressed: true,
          name: /^(Morning|Evening) event,/,
        }),
      ).toBeFocused();
    }
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("an overnight booking occupies both dates and keeps its details on the selected row", async ({
  page,
}) => {
  const { api, organizer } = await signIn(page);

  try {
    const day = "2026-12-31";
    await page.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
    await page.route("**/organizer-operations/schedule?*", (route) => {
      const month = new URL(route.request().url()).searchParams.get("month");

      return route.fulfill({
        json: {
          eventDays:
            month === "2026-12-01"
              ? [
                  {
                    id: "party",
                    inquiryId: "new-year",
                    day,
                    timeZone: "Asia/Manila",
                    status: "scheduled",
                    canPrepare: true,
                    startsAt: day + "T19:00:00+08:00",
                    endsAt: "2027-01-01T01:00:00+08:00",
                    eventType: "Countdown party",
                    contactName: "Test contact",
                  },
                ]
              : [],
        },
      });
    });
    await page.goto("/app/organizers/" + organizer.id + "/calendar");
    const first = page.getByRole("button", {
      name: /^Countdown party, Thursday, December 31/,
    });
    const tail = page.getByRole("button", {
      name: /^Countdown party, Friday, January 1/,
    });
    const details = page.getByRole("complementary", {
      name: "Schedule details",
    });

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        page.getByText("1 event this week", { exact: true }),
      ).toBeVisible();
      await expect(first).toContainText("7 PM – 12 AM");
      await expect(tail).toContainText("12 AM – 1 AM");

      for (const bar of [first, tail]) {
        const label = bar.locator(".bar-time");
        await expect
          .poll(() =>
            label.evaluate(
              (el) =>
                el.getBoundingClientRect().height /
                parseFloat(getComputedStyle(el).lineHeight),
            ),
          )
          .toBeLessThan(1.2);
      }

      await first.click();
      await expect(details).toContainText("Ends Jan 1");
      const inquiry = details.getByRole("link", { name: "Open inquiry" });
      const href = await inquiry.getAttribute("href");
      await tail.click();
      await expect(inquiry).toHaveAttribute("href", href!);
      await expect(
        details.getByRole("link", { name: "Open timeline" }),
      ).toHaveAttribute("href", /day=party$/);
      await expect(details.getByText("6 hr")).toBeVisible();
      await expect(first).toHaveAttribute("aria-pressed", "true");
      await expect(tail).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Next event", exact: true }),
      ).toHaveCount(0);

      if (width === 390) {
        await expect(
          page.locator('[data-date="2027-01-01"] + #schedule-details'),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(tail).toBeFocused();
      }
    }
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("overview keeps all event rows and panels in place when focusing busy and empty dates", async ({
  page,
}) => {
  const { api, organizer } = await signIn(page);

  try {
    const eventDays = ["Morning event", "Evening event", "New Year lunch"].map(
      (eventType, i) => {
        const day = i === 2 ? "2027-01-01" : "2026-12-30";

        return {
          id: "day-" + i,
          inquiryId: "booking-" + i,
          eventType,
          contactName: "Test contact",
          day,
          startsAt: day + (i === 1 ? "T18:00:00" : "T09:00:00") + "+08:00",
          endsAt: day + (i === 1 ? "T21:00:00" : "T12:00:00") + "+08:00",
          timeZone: "Asia/Manila",
          status: "scheduled",
          canPrepare: true,
        };
      },
    );

    await page.route("**/organizer-operations/overview/week", (route) =>
      route.fulfill({
        json: {
          today: "2026-12-29",
          eventDays,
          nextDayId: eventDays[0].id,
          hasBookings: true,
          month: { requests: 3, scheduled: 2 },
          checklist: { done: 2, total: 3 },
        },
      }),
    );
    await page.goto("/app/organizers/" + organizer.id);
    const group = page.getByRole("group", { name: "Focus on a scheduled day" });
    const rows = page
      .getByRole("list", { name: "Events this week" })
      .getByRole("button");
    await expect(rows).toHaveCount(3);
    await expect(page.getByText("Checking for pending work…")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready.then(() => true));

    const layout = () =>
      page
        .locator(".home-card, .home-event, .home-week li")
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();

            return [x + scrollX, y + scrollY, width, height].map(Math.round);
          }),
        );

    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const before = await layout();
      const busy = group.getByRole("button", { name: /Dec 30, 2 scheduled/ });
      await busy.click();
      await expect(busy).toHaveAttribute("aria-pressed", "true");
      await expect(rows.nth(0)).toHaveAttribute("data-highlight", "true");
      await expect(rows.nth(1)).toHaveAttribute("data-highlight", "true");
      await expect(rows.nth(2)).toHaveAttribute("data-highlight", "false");
      expect(await layout()).toEqual(before);
      await group.getByRole("button", { name: /Dec 31, 0 scheduled/ }).click();
      await expect(page.getByText("No events on Dec 31")).toBeVisible();
      expect(await layout()).toEqual(before);
      await page.getByRole("button", { name: "Clear date" }).click();
      await expect(page.getByText(/Dec 29.*Jan 4.*3 scheduled/)).toBeVisible();
      expect(await layout()).toEqual(before);
    }
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
