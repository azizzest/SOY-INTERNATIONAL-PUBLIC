import { expect, test } from "@playwright/test";

const origin = process.env.CHAI_STAGING_ORIGIN!;
const email = process.env.CHAI_STAGING_EMAIL!;
const password = process.env.CHAI_STAGING_PASSWORD!;

test("approved synthetic account authenticates, uses same-origin routes, and keeps the session cookie HttpOnly", async ({ page, context }) => {
  const apiOrigins = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) apiOrigins.add(url.origin);
  });

  await page.goto("/login");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole("button", { name: /log in|sign in/i }).click();
  await expect(page).toHaveURL(/\/account\/profile(?:$|\?)/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /profile/i })).toBeVisible();

  const sessionCookies = await context.cookies(origin).then((cookies) => cookies
    .filter(({ name }) => name === "soyint_session")
    .map(({ name, httpOnly, secure, sameSite }) => ({ name, httpOnly, secure, sameSite })));
  expect(sessionCookies).toEqual([{ name: "soyint_session", httpOnly: true, secure: true, sameSite: "Lax" }]);
  expect(await page.evaluate(() => document.cookie.includes("soyint_session"))).toBe(false);
  const storageKeys = await page.evaluate(() => [
    ...Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? ""),
    ...Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index) ?? ""),
  ]);
  expect(storageKeys.some((key) => /session|csrf|token|password/i.test(key))).toBe(false);

  await page.goto("/learn");
  await expect(page.getByRole("heading", { name: /learning|обучение|омӯзиш/i })).toBeVisible();
  await expect(page.getByRole("combobox", { name: /hsk level|уровень hsk|сатҳи hsk/i })).toBeVisible();
  expect([...apiOrigins].every((apiOrigin) => apiOrigin === origin)).toBe(true);

  try {
    await page.goto("/account/profile");
    await page.getByRole("button", { name: /sign out|log out|выйти|баромадан/i }).click();
    await expect(page).toHaveURL(/\/(?:login)?$/);
  } finally {
    await context.close();
  }
});
