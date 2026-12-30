import { expect, test, type Page } from "@playwright/test";

async function visit(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
}

async function checkCatalog(page: Page, base: string) {
  const catalog = page.getByRole("region", {
    name: base ? "Our catalog" : "Event catalog",
  });
  const categories = base
    ? ["Packages", "Services", "Venues"]
    : ["Packages", "Services", "Venues", "Showcases"];

  for (const category of categories) {
    const tab = catalog.getByRole("tab", { name: category });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    const links = catalog.getByRole("tabpanel").getByRole("link");
    await expect(links).toHaveCount(category === "Showcases" ? 3 : 5);
    await expect(
      catalog.getByRole("link", { name: "All " + category.toLowerCase() }),
    ).toHaveAttribute(
      "href",
      (base || "/browse") + "/" + category.toLowerCase(),
    );

    for (const link of await links.all()) {
      await expect(link).toHaveAttribute(
        "href",
        new RegExp(
          "^" + (base || "/o/[^/]+") + "/" + category.toLowerCase() + "/[^/]+$",
        ),
      );
    }

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
  }
}

test("visitors can find an organizer, explore their work and resume a private draft", async ({
  page,
}) => {
  await visit(page, "/");
  await page
    .getByRole("main")
    .getByRole("link", { name: "Find an organizer" })
    .click();
  const field = page.getByRole("searchbox", { name: "Search organizers" });
  await expect(field).toBeInViewport();
  await field.fill("no matching organizer");
  await expect(
    page.getByText("No organizers match your search."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(field).toBeFocused();
  await field.fill("Quezon City");
  const organizer = page
    .getByRole("region", { name: "Meet the organizers" })
    .getByRole("link", { name: /Styled by AMAC/ });
  await expect(organizer).toBeVisible();
  await field.fill("amac");
  await organizer.click();
  const base = "/o/styled-by-amac";
  await expect(page).toHaveURL(new RegExp(base + "$"));
  await expect(
    page.getByRole("heading", { name: "Explore our packages" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Our work" }).getByRole("article"),
  ).toHaveCount(3);
  await expect(
    page
      .getByRole("navigation", { name: "Storefront footer" })
      .getByRole("link"),
  ).toHaveAttribute("href", "/organizers");
  await page.getByRole("link", { name: "View packages" }).click();
  await expect(page.getByRole("tab", { name: "Packages" })).toBeInViewport();
  await checkCatalog(page, base);
  await page.getByRole("tab", { name: "Packages" }).click();
  const item = page
    .getByRole("tabpanel", { name: "Packages" })
    .getByRole("link")
    .first();
  const title = await item.getByRole("heading").innerText();
  await item.click();
  await expect(
    page.getByRole("heading", { name: title, exact: true }).first(),
  ).toBeVisible();
  await visit(page, base);
  await page.getByRole("button", { name: "Plan a custom event" }).click();
  const name = page.getByRole("textbox", { name: "Contact name" });
  await expect(name).toBeVisible();
  await name.fill("Local Preview");
  await page.getByRole("button", { name: "Close booking request" }).click();
  await expect(name).toBeHidden();
  await visit(page, base + "?inquiry=resume");
  await expect(name).toHaveValue("Local Preview");
});

test("keyboard navigation, category deep links and browse return links work", async ({
  page,
}) => {
  await visit(page, "/");
  await checkCatalog(page, "");
  await page.getByRole("tab", { name: "Showcases" }).press("Home");
  await expect(page.getByRole("tab", { name: "Packages" })).toBeFocused();

  for (const category of ["packages", "services", "venues", "showcases"]) {
    await visit(page, "/#" + category);
    await expect(
      page.getByRole("tab", {
        name: new RegExp(category, "i"),
        selected: true,
      }),
    ).toBeInViewport();
  }

  await page.getByRole("link", { name: "All showcases" }).click();
  await expect(
    page.getByRole("heading", { name: "Showcases", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(
    page.getByRole("tab", { name: "Showcases", selected: true }),
  ).toBeInViewport();
  await page.getByRole("tab", { name: "Quotation" }).click();
  await expect(page.getByText("For review", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Quotation" }).press("ArrowRight");
  await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Explore organizer tools" }).click();
  await expect(
    page.getByRole("heading", { name: /From first inquiry/ }),
  ).toBeVisible();
  await expect(page.getByText("Open my workspace")).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("link", { name: "View plans" })
    .click();
  await page.getByRole("link", { name: "Choose Starter" }).click();
  await expect(page.getByRole("dialog")).toContainText("Continue with Starter");
});

test("mobile menus, scoped sign in and unavailable storefront recovery", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, "/");
  await expect(
    page.getByRole("link", { name: "See business tools" }),
  ).toBeInViewport();
  await page.getByLabel("Open navigation", { exact: true }).click();
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByText("Event catalog")
    .click();
  await expect(page.getByRole("tab", { name: "Packages" })).toBeInViewport();
  await checkCatalog(page, "");
  await visit(page, "/o/styled-by-amac");
  await page.getByLabel("Open storefront navigation").click();
  await page
    .getByRole("navigation", { name: "Mobile storefront navigation" })
    .getByText(/About/)
    .click();
  await expect(
    page.getByRole("navigation", { name: "Storefront footer" }),
  ).toBeInViewport();
  await checkCatalog(page, "/o/styled-by-amac");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await visit(page, "/o/non-existent-landing-check");
  await expect(
    page.getByRole("heading", { name: "Storefront unavailable" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Find an organizer" }).click();
  await expect(page).toHaveURL(/\/organizers$/);
});

test("the business route, organizer showcases and category pages have working destinations", async ({
  page,
}) => {
  await visit(page, "/");
  await page.getByRole("link", { name: "See business tools" }).click();
  await expect(page).toHaveURL(/\/for-organizers$/);
  await expect(
    page.getByRole("heading", { name: /From first inquiry/ }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Event catalog" })
    .click();
  await expect(page.getByRole("tab", { name: "Packages" })).toBeInViewport();
  await page.getByRole("link", { name: "All organizers" }).click();
  await expect(
    page.getByRole("heading", { name: "Find an organizer" }),
  ).toBeVisible();
  const base = "/o/dapithapon-coastal-events";
  await visit(page, base);
  const gallery = page.getByRole("region", { name: "Our work" });
  const cover = gallery.getByRole("article").first().getByRole("link");
  const name = await cover.getByRole("heading").innerText();
  await cover.click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "All showcases" }).click();
  await expect(page).toHaveURL(new RegExp(base + "/showcases$"));
  await expect(
    page.getByRole("heading", { level: 1, name: "Showcases" }),
  ).toBeVisible();
  await visit(page, base + "/venues/unknown-listing");
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Return to Dapithapon Coastal Events" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Our catalog" }),
  ).toBeVisible();
});

for (const width of [1280, 390]) {
  test(`visitors can tour the workspace and review Starter at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await visit(page, "/for-organizers");
    const tour = page.getByRole("region", { name: "Inside your workspace" });
    const sample = tour.getByRole("tabpanel");
    await expect(sample).toContainText("Amihan Events");
    const storefront = tour.getByRole("tab", { name: "Your storefront" });

    const style = await storefront.evaluate((tab) => {
      const { backgroundColor, color, fontSize } = getComputedStyle(tab);

      return { backgroundColor, color, fontSize: parseFloat(fontSize) };
    });

    expect(style.fontSize).toBeGreaterThanOrEqual(width < 700 ? 13 : 17);
    expect(style.color).not.toBe(style.backgroundColor);
    await storefront.press("ArrowDown");
    await expect(
      tour.getByRole("tab", { name: "Client inquiries" }),
    ).toBeFocused();
    await expect(sample).toContainText("Is June 14 still available?");
    await tour.getByRole("tab", { name: "Quotations" }).click();
    await expect(sample).toContainText("₱87,000");
    await tour.getByRole("tab", { name: "Quotations" }).press("ArrowRight");
    await expect(sample).toContainText("4 – 9 pm");
    await tour.getByRole("tab", { name: "Event schedule" }).press("Home");
    await expect(storefront).toBeFocused();
    await expect(sample).toContainText("Amihan Events");
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);

    await page.getByRole("link", { name: "See Starter" }).click();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
    const plan = page.getByRole("region", { name: "Starter subscription" });
    await expect(plan).toContainText("₱499.50");
    await expect(plan.getByRole("listitem")).toHaveCount(4);
    const starter = plan.getByRole("link", { name: "Choose Starter" });
    await starter.click();
    const dialog = page.getByRole("dialog", { name: "Continue with Starter" });
    await expect(dialog.getByLabel("Email address")).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(starter).toBeFocused();

    const faq = page.getByRole("region", { name: "Before you start" });
    const renew = faq.getByText("Does Starter renew automatically?");
    const answer = faq.getByText(/renew manually/);
    await expect(answer).toBeHidden();
    await renew.press("Enter");
    await expect(answer).toBeVisible();
    await renew.press("Space");
    await expect(answer).toBeHidden();
    await faq.getByText("When can clients see my storefront?").click();
    await expect(faq.getByText(/Complete business verification/)).toBeVisible();
    await faq.getByText("What if I already have a workspace?").click();
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await faq.getByRole("link", { name: "Open my workspace" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel("Email address")).toBeVisible();
  });
}
