import { test, expect } from "@playwright/test";
test("homepage is readable with JavaScript disabled", async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:4173/");
  await expect(page.locator("#public-main h1")).toContainText(
    "Connecting Sri Lanka",
  );
  await expect(
    page.getByText("HarborX brings that journey online", { exact: false }),
  ).toBeVisible();
  await expect(page.locator(".hx-public header img")).toBeVisible();
  await expect(page).toHaveTitle("HarborX | Fish Harbor Auctions in Sri Lanka");
  await expect(page.locator("link[rel=canonical]")).toHaveAttribute(
    "href",
    "https://harborx.duckdns.org/",
  );
  await context.close();
});
test("SPA head metadata and language remain correct through auth navigation", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.locator("#public-main")).toBeVisible();
  await page.locator('.hx-public header a[href="/login"]').click();
  await expect(page).toHaveTitle("Sign in | HarborX");
  await expect(page.locator("meta[name=robots]")).toHaveAttribute(
    "content",
    "noindex",
  );
  await expect(page.locator("link[rel=canonical]")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveTitle("HarborX | Fish Harbor Auctions in Sri Lanka");
  await expect(page.locator("link[rel=canonical]")).toHaveCount(1);
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(
    1,
  );
  await page.getByLabel("Website language").selectOption("ta");
  await expect(page.locator("#public-main h1")).toContainText("இலங்கையின்");
  expect(errors).toEqual([]);
});
