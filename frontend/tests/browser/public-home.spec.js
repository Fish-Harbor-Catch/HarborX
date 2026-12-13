import { test, expect } from "@playwright/test";
import { DEMO_PASSWORD } from "../../../backend/src/seed.js";
import { startDevServer } from "./dev-server.js";

async function home(page) {
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#public-main h1")).toContainText(
    "Connecting Sri Lanka’s",
  );
}
async function headerLink(page, label) {
  const menu = page.getByRole("button", { name: "Open menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".hx-public header")
    .getByRole("link", { name: label, exact: true })
    .click();
}

test("homepage, existing auth pages and Back/Forward use the same router and styles stay scoped", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await home(page);
  await page.evaluate(() => {
    window.homeDocument = "same-document";
  });
  await headerLink(page, "Login");
  await expect(page).toHaveURL("/login");
  await expect(
    page.getByRole("heading", { name: "Sign in to HarborX", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.locator(".hx-public")).toHaveCount(0);
  const authStyle = await page.locator("form .btn.primary").evaluate((el) => ({
    color: getComputedStyle(el).backgroundColor,
    height: getComputedStyle(el).minHeight,
  }));
  await page.goBack();
  await home(page);
  await page.goForward();
  await expect(page).toHaveURL("/login");
  expect(
    await page.locator("form .btn.primary").evaluate((el) => ({
      color: getComputedStyle(el).backgroundColor,
      height: getComputedStyle(el).minHeight,
    })),
  ).toEqual(authStyle);
  await page.goBack();
  await home(page);
  await headerLink(page, "Register");
  await expect(page).toHaveURL("/register");
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Seller/ })).toBeVisible();
  await page.getByRole("radio", { name: /Seller/ }).click();
  await expect(page.getByLabel("Boat name / registration")).toBeVisible();
  expect(await page.evaluate(() => window.homeDocument)).toBe("same-document");
  expect(errors).toEqual([]);
});

for (const [role, heading] of [
  ["seller", "Catch overview"],
  ["buyer", "Auction overview"],
  ["admin", "Harbor operations"],
]) {
  test(`${role} authenticates through the original form, can visit Home and reaches the existing auctions`, async ({
    page,
  }) => {
    await page.goto("/");
    await home(page);
    await headerLink(page, "Login");
    await page.getByLabel("Email address").fill(`${role}@harborx.demo`);
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(`/${role}/dashboard`);
    await expect(page.locator("#main-content h1")).toHaveText(heading);
    await page.goBack();
    await home(page);
    await page.reload();
    await home(page);
    await page
      .getByRole("link", { name: "Go to marketplace", exact: false })
      .click();
    await expect(page).toHaveURL(`/${role}/auctions`);
    await expect(page.locator("#main-content h1")).toHaveText("Auctions");
    await page.goBack();
    await home(page);
  });
}

test("public navigation opens distinct pages, including on mobile", async ({
  page,
}) => {
  await page.goto("/");
  await home(page);
  await expect(page.locator(".site-footer")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open marketplace" }),
  ).toHaveAttribute("href", "/login");
  await page.getByText("How are bids priced?", { exact: true }).click();
  await expect(page.getByText(/Bids are priced per kilogram/)).toBeVisible();
  for (const img of await page.locator(".hx-public img").all())
    await img.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      page
        .locator(".hx-public img")
        .evaluateAll((images) =>
          images.every((image) => image.complete && image.naturalWidth > 0),
        ),
    )
    .toBe(true);
  for (const [label, path, content] of [
    ["Services", "/services", ".services-grid"],
    ["Gallery", "/gallery", ".gallery-grid"],
    ["About Us", "/about", ".about-copy"],
    ["How It Works", "/how-it-works", ".workflow"],
    ["Contact Us", "/contact", ".contact-grid"],
  ]) {
    await headerLink(page, label);
    await expect(page).toHaveURL(path);
    await expect(page.locator("#public-main h1")).toHaveText(label);
    await expect(page.locator("#public-main h1")).toBeFocused();
    await expect(page.locator(content)).toBeVisible();
    await expect(page.locator(".site-footer")).toHaveCount(
      path === "/about" ? 1 : 0,
    );
    await expect(page.locator(".hx-public .hero")).toHaveCount(0);
    await expect(
      page.locator('.navigation nav [aria-current="page"]'),
    ).toHaveText(label);
    if (page.viewportSize().width <= 1100)
      await expect(page.locator(".navigation")).not.toHaveClass(/is-open/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.getByText("How do I get verified to bid?").click();
  await expect(page.getByText(/A harbor manager must verify/)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/how-it-works");
  await page.goForward();
  await expect(page).toHaveURL("/contact");
  await page.reload();
  await expect(page.locator("#public-main h1")).toHaveText("Contact Us");
  await page.goto("/#gallery");
  await expect(page).toHaveURL("/gallery");
  await expect(page.locator(".gallery-grid img")).toHaveCount(4);
  await headerLink(page, "Home");
  await home(page);
  await page.getByLabel("Website language").selectOption("ta");
  const viewport = page.viewportSize();
  await page.setViewportSize({ ...viewport, width: 1101 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(1101);
  await page.setViewportSize(viewport);
  await expect(page.locator("#public-main h1")).toContainText("இலங்கையின்");
  await page.locator(".hx-public header").scrollIntoViewIfNeeded();
  const menu = page.getByRole("button", { name: "Open menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".hx-public header")
    .getByRole("link", { name: "உள்நுழைக", exact: true })
    .click();
  await expect(page).toHaveURL("/login");
  expect(await page.evaluate(() => localStorage.getItem("harborx_lang"))).toBe(
    "ta",
  );
  await expect(page.getByLabel("Email address")).toHaveCount(0); // Existing form uses its existing Tamil labels.
  await expect(page.locator(".auth-form")).toBeVisible();
});

test("public dark mode follows the device and remembers a manual choice", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/services");
  const site = page.locator(".hx-public");
  const toggle = page.getByRole("button", { name: "Dark mode" });
  const card = page.locator(".service-card").first();
  const heading = site.locator("main h1");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const lightBackground = await card.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  const lightHeading = await heading.evaluate(
    (element) => getComputedStyle(element).color,
  );

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(site).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(card).not.toHaveCSS("background-color", lightBackground);
  await expect(heading).not.toHaveCSS("color", lightHeading);

  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(card).toHaveCSS("background-color", lightBackground);
  await headerLink(page, "Gallery");
  await expect(site).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await toggle.click();
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/contact");
  await expect(site).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

test("public slideshow retains four-second timing, two-second fade and reduced motion", async ({
  page,
}) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  await page.goto("/");
  await home(page);
  await expect(
    page.locator(".hx-public .hero-slide.is-active"),
  ).toHaveAttribute("data-slide", "0");
  expect(
    await page
      .locator(".hx-public .hero-slide")
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
  ).toBe("2s");
  await page.clock.runFor(3999);
  await expect(
    page.locator(".hx-public .hero-slide.is-active"),
  ).toHaveAttribute("data-slide", "0");
  await page.clock.runFor(1);
  await expect(
    page.locator(".hx-public .hero-slide.is-active"),
  ).toHaveAttribute("data-slide", "1");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(
    page.getByRole("button", { name: "Slideshow paused for reduced motion" }),
  ).toBeDisabled();
  await page.clock.runFor(8000);
  await expect(
    page.locator(".hx-public .hero-slide.is-active"),
  ).toHaveAttribute("data-slide", "1");
});

test("Vite development serves the homepage and routes to the existing authentication form", async ({
  page,
}) => {
  const vite = await startDevServer();
  try {
    await page.goto(vite.url);
    await home(page);
    await headerLink(page, "Login");
    await expect(page).toHaveURL(`${vite.url}/login`);
    await expect(page.getByLabel("Email address")).toBeVisible();
  } finally {
    await vite.close();
  }
});
