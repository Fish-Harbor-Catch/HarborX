import { test, expect } from "@playwright/test";
import { DEMO_PASSWORD } from "../../../backend/src/seed.js";

async function openPayments(page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("admin@harborx.demo");
  await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("#main-content h1")).toBeVisible();
  const more = page.getByRole("button", { name: "More navigation options" });
  if (await more.isVisible()) await more.click();
  await page.getByRole("complementary", { name: "Harbor navigation" }).getByRole("button", { name: "Payments", exact: true }).click();
}

test("disabled monitoring remains hidden and does not request monitoring data", async ({ page }) => {
  let requests = 0;
  page.on("request", (request) => { if (request.url().includes("/api/admin/payment-monitoring")) requests++; });
  await openPayments(page);
  await expect(page.getByRole("heading", { name: "Payment monitoring preview" })).toHaveCount(0);
  expect(requests).toBe(0);
});

test("payment search and filters preserve financial totals and reset", async ({ page }) => {
  await openPayments(page);
  const invoices = await page.evaluate(async () => (await (await fetch("/api/payments")).json()).invoices);
  expect(invoices.length).toBeGreaterThan(0);
  const invoice = invoices[0];
  const totals = page.getByLabel("Financial overview");
  const original = await totals.innerText();
  const search = page.getByRole("searchbox", { name: "Search payments" });
  await search.fill(invoice.code.toLowerCase());
  await expect(page.getByRole("row").filter({ hasText: invoice.code })).toBeVisible();
  for (const value of [invoice.species, invoice.winner_name, invoice.seller_name].filter(Boolean)) {
    await search.fill(value.toUpperCase());
    await expect(page.getByRole("row").filter({ hasText: invoice.code })).toBeVisible();
  }
  await search.fill("no-such-invoice-xyz");
  await expect(page.getByRole("heading", { name: "No invoices found" })).toBeVisible();
  expect(await totals.innerText()).toBe(original);
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("row").filter({ hasText: invoice.code })).toBeVisible();
  for (const status of ["Pending", "Partially Paid", "Paid", "Overdue"]) {
    await page.getByLabel("Filter invoices").selectOption(status);
    for (const item of invoices) await expect(page.getByRole("row").filter({ hasText: item.code })).toHaveCount(item.payment_status === status ? 1 : 0);
  }
  await search.fill(invoice.code.toLowerCase());
  await page.getByLabel("Filter invoices").selectOption(invoice.payment_status);
  await expect(page.getByRole("row").filter({ hasText: invoice.code })).toBeVisible();
  expect(await totals.innerText()).toBe(original);
});
