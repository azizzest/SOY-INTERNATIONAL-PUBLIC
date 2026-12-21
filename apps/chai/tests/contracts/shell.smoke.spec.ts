import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { browseFixtureFacets, browseFixtureRecords } from "../fixtures/universities/public-catalog";

test("integrated shell routes with local synthetic data", async ({ page }) => {
  await page.route("**/api/v1/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "UNAUTHENTICATED" }) }));
  const approved = JSON.parse(readFileSync(new URL("../../public/curriculum/v1/hsk-1.json", import.meta.url), "utf8")) as { records: unknown[] };
  await page.route("**/api/v1/curriculum/words*", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ records: approved.records.slice(0, 50), next_cursor: null }),
  }));
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Welcome to SOY INTERNATIONAL" })).toBeVisible();
  await page.getByRole("link", { name: "Lessons", exact: true }).click();
  await expect(page).toHaveURL(/\/learn\?level=1$/);
  await expect(page.getByRole("heading", { name: "Learning", exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Lesson vocabulary" }).getByRole("listitem").first()).toBeVisible();
  await page.goto("/learn/levels");
  await expect(page.getByRole("heading", { name: "Choose your HSK level" })).toBeVisible();
  await page.getByRole("link", { name: "View HSK 1 lessons" }).click();
  await expect(page).toHaveURL(/\/learn\/1$/);
  await expect(page.getByRole("heading", { name: "Lessons", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open learning workspace" }).click();
  await expect(page).toHaveURL(/\/learn\?level=1$/);
  await expect(page.getByRole("list", { name: "Lesson vocabulary" }).getByRole("listitem").first()).toBeVisible();
});

test("keeps the shared shell usable at desktop, tablet, and phone widths", async ({ page }) => {
  await page.route("**/api/v1/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "UNAUTHENTICATED" }) }));
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const focusOutline = await page.getByRole("link", { name: "Skip to content" }).evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(focusOutline).not.toBe("none");

  const viewportHeights = new Map([[320, 640], [360, 780], [390, 844], [430, 932], [768, 1024], [820, 1180], [1024, 768], [1280, 800], [1440, 900], [1920, 1080]]);
  for (const width of [320, 360, 390, 430, 768, 820, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: viewportHeights.get(width)! });
    await expect(page.locator(width <= 720 ? ".app-mobile-brand" : ".app-rail > .app-brand")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Language" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Theme" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    const pageHeadingSize = await page.locator(".feature-page h1").evaluate((element) => getComputedStyle(element).fontSize);
    expect(pageHeadingSize, `page heading size at ${width}px`).toBe(width <= 720 ? "28px" : "36px");
    const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHorizontalOverflow, `horizontal overflow at ${width}px`).toBe(true);
    const navigationPosition = await page.locator(".app-navigation").evaluate((element) => getComputedStyle(element).position);
    const isBottomNavigation = navigationPosition === "fixed";
    expect(isBottomNavigation).toBe(width <= 720);
    if (width <= 720) {
      const headerHeight = await page.locator(".app-header").evaluate((element) => element.getBoundingClientRect().height);
      expect(headerHeight, `mobile header height at ${width}px`).toBeGreaterThanOrEqual(54);
      const brandBox = await page.locator(".app-mobile-brand").boundingBox();
      const controlsBox = await page.locator(".app-controls").boundingBox();
      expect(brandBox && controlsBox && (brandBox.x + brandBox.width <= controlsBox.x || brandBox.y + brandBox.height <= controlsBox.y || controlsBox.x + controlsBox.width <= brandBox.x || controlsBox.y + controlsBox.height <= brandBox.y), `brand and controls overlap at ${width}px`).toBe(true);
      const controlHeights = await page.locator(".app-controls select").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
      expect(controlHeights.every((height) => height >= 44), `header controls at ${width}px`).toBe(true);
      const navigationHeight = await page.locator(".app-navigation").evaluate((element) => element.getBoundingClientRect().height);
      expect(navigationHeight, `mobile bottom navigation height at ${width}px`).toBeGreaterThanOrEqual(62);
    }
    if (isBottomNavigation) {
      await expect(page.locator(".app-mobile-brand .app-brand-text strong")).toHaveText("soy");
      const links = await page.locator(".app-navigation a").all();
      expect(links).toHaveLength(4);
      const labelsVisible = await page.locator(".app-navigation .app-nav-label-compact").evaluateAll((elements) => elements.every((element) => getComputedStyle(element).display !== "none"));
      expect(labelsVisible).toBe(true);
      const mobileLabelSizes = await page.locator(".app-navigation .app-nav-label-compact").evaluateAll((elements) => elements.map((element) => Number.parseFloat(getComputedStyle(element).fontSize)));
      expect(mobileLabelSizes.every((size) => size >= 12), `navigation label size at ${width}px`).toBe(true);
      await expect(page.getByRole("link", { name: "Lessons", exact: true })).toBeVisible();
      for (const link of links) {
        const box = await link.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
    } else if (width <= 1050) {
      await expect(page.locator(".app-current-view > span:first-child")).toHaveText("soy");
    } else {
      await expect(page.locator(".app-rail .app-brand-text strong")).toHaveText("soy");
    }
  }

  await page.setViewportSize({ width: 320, height: 900 });
  const language = page.locator(".app-controls select").nth(0);
  await language.selectOption("ru");
  await expect(page.getByRole("navigation", { name: "Основная навигация" }).getByRole("link", { name: "Уроки" })).toBeVisible();
  await expect(page.getByRole("navigation").getByText("ВУЗы")).toBeVisible();
  await expect(page.locator(".app-controls select").nth(1).locator("option:checked")).toHaveText("Система");
  const labelsFitRussian = await page.locator(".app-navigation .app-nav-label-compact").evaluateAll((elements) => elements.every((element) => element.scrollWidth <= element.clientWidth));
  expect(labelsFitRussian).toBe(true);
  await language.selectOption("tg");
  await expect(page.getByRole("navigation", { name: "Паймоиши асосӣ" }).getByRole("link", { name: "Дарсҳо" })).toBeVisible();
  await expect(page.locator(".app-nav-label-compact").filter({ hasText: "Донишгоҳҳо" })).toBeVisible();
  await expect(page.locator(".app-controls select").nth(1).locator("option:checked")).toHaveText("Авто");
  const labelsFitTajik = await page.locator(".app-navigation .app-nav-label-compact").evaluateAll((elements) => elements.every((element) => element.scrollWidth <= element.clientWidth));
  expect(labelsFitTajik).toBe(true);
  await language.selectOption("en");
  const labelsFitEnglish = await page.locator(".app-navigation .app-nav-label-compact").evaluateAll((elements) => elements.every((element) => element.scrollWidth <= element.clientWidth));
  expect(labelsFitEnglish).toBe(true);

  await page.emulateMedia({ colorScheme: "dark" });
  const theme = page.locator(".app-controls select").nth(1);
  await theme.selectOption("system");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(32, 35, 31)");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--chai-primary-action").trim())).toBe("#a2b783");
  await theme.selectOption("light");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(250, 247, 239)");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--chai-primary-action").trim())).toBe("#596f41");
  await theme.selectOption("dark");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(32, 35, 31)");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedMotionDuration = await page.locator(".app-nav-link").first().evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration));
  expect(reducedMotionDuration).toBeLessThanOrEqual(0.001);
  expect(await page.locator('meta[name="viewport"]').getAttribute("content")).toContain("viewport-fit=cover");

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    const enlargedTextNoOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const enlargedOverflow = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].flatMap((element) => {
      const rect = element.getBoundingClientRect();
      return rect.left < -1 || rect.right > window.innerWidth + 1 ? [{ className: element.className, tag: element.tagName, left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width), scrollWidth: element.scrollWidth }] : [];
    }).slice(0, 8));
    expect(enlargedTextNoOverflow, `200% text enlargement at ${width}px: ${JSON.stringify(enlargedOverflow)}`).toBe(true);
    const enlargedLabelFits = await page.locator(".app-navigation .app-nav-label-compact").evaluateAll((elements) => elements.every((element) => element.scrollWidth <= element.clientWidth));
    expect(enlargedLabelFits, `navigation labels at 200% / ${width}px`).toBe(true);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
});

test("keeps the final mobile page controls clear of the fixed navigation", async ({ page }) => {
  await page.route("**/api/v1/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "UNAUTHENTICATED" }) }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>("#main-content");
    if (!main) throw new Error("Main content landmark is missing");
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = "Final page control";
    control.style.marginTop = "1600px";
    control.dataset.testFinalControl = "true";
    main.append(control);
  });
  await page.locator("[data-test-final-control]").scrollIntoViewIfNeeded();
  const clearOfNavigation = await page.evaluate(() => {
    const control = document.querySelector("[data-test-final-control]")?.getBoundingClientRect();
    const navigation = document.querySelector(".app-navigation")?.getBoundingClientRect();
    return Boolean(control && navigation && control.bottom <= navigation.top - 8);
  });
  expect(clearOfNavigation).toBe(true);
});

test("serves the offline PWA shell and renders hostile profile text inertly", async ({ browser, baseURL }) => {
  const hostileName = '<img src=x onerror="window.__xss=1">';
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("**/api/v1/me", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      user: { id: "synthetic-user", email: "learner@example.test", display_name: hostileName, language: "en", hsk_level: "1", verified: true },
      onboarding: { status: "complete", required: false }, csrf_token: "synthetic-csrf", renewal_due: false,
    }),
  }));
  await page.goto(baseURL!);
  await expect(page.locator(".session-status")).toContainText(hostileName);
  await expect(page.locator('#main-content img[src="x"]')).toHaveCount(0);
  await expect(page.locator("#main-content [onerror]")).toHaveCount(0);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  const shellCache = await page.evaluate(async () => {
    const cacheName = (await caches.keys()).find((key) => /^chai-shell-[a-f0-9]{12}$/.test(key));
    if (!cacheName) return { cacheName: null, keys: [], index: false };
    const cache = await caches.open(cacheName);
    return { cacheName, keys: await cache.keys().then((keys) => keys.map((request) => new URL(request.url).pathname)), index: Boolean(await cache.match("/index.html")) };
  });
  expect(shellCache).toMatchObject({ index: true });
  const manifest = await page.request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBeTruthy();
  const manifestData = await manifest.json();
  expect(manifestData.name).toBe("soy — YOUR GATEWAY TO CHINA");
  expect(manifestData.theme_color).toBe("#FAF7EF");
  expect(manifestData.background_color).toBe("#FAF7EF");
  const workerResponse = await page.request.get("/sw.js");
  expect(workerResponse.ok()).toBeTruthy();
  const workerSource = await workerResponse.text();
  const shellDeclaration = /const SHELL = (\[[^;]*\]);/.exec(workerSource)?.[1];
  const configuredCache = /const CACHE = ("chai-shell-[a-f0-9]{12}");/.exec(workerSource)?.[1];
  expect(shellDeclaration).toBeTruthy();
  expect(configuredCache).toBe(JSON.stringify(shellCache.cacheName));
  const shellAssets = JSON.parse(shellDeclaration!) as string[];
  expect(shellAssets).toContain("/manifest.webmanifest");
  expect(shellCache.keys).toEqual(expect.arrayContaining(shellAssets));
  const brandBackground = await page.locator(".app-rail .app-brand-mark").evaluate((element) => getComputedStyle(element).backgroundImage);
  const brandAsset = /url\(["']?(.*?)["']?\)/.exec(brandBackground)?.[1];
  expect(brandAsset).toBeTruthy();
  expect(shellAssets).toContain(new URL(brandAsset!, baseURL!).pathname);
  expect(shellCache.keys.some((path) => /^\/(?:api|auth|media)\//.test(path))).toBe(false);
  const manifestContent = await manifest.text();
  const catalogue = await page.request.get("/catalogue/universities-v1.json");
  expect(catalogue.ok()).toBeTruthy();
  const catalogueHash = createHash("sha256").update(await catalogue.body()).digest("hex");
  const brandDigest = createHash("sha256");
  for (const path of shellAssets.filter(path => path.startsWith("/brand/")).sort()) {
    const response = await page.request.get(path);
    expect(response.ok()).toBeTruthy();
    brandDigest.update(path).update(await response.body());
  }
  const brandHash = brandDigest.digest("hex");
  const cacheIdentity = JSON.stringify({ assets: shellAssets, manifest: manifestContent, catalogueHash, brandHash });
  const cacheHash = createHash("sha256").update(cacheIdentity).digest("hex").slice(0, 12);
  expect(shellCache.cacheName).toBe(`chai-shell-${cacheHash}`);
  await page.reload();
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible({ timeout: 10_000 });
  await context.close();
});

test("scrubs reset tokens before follow-up requests and never sends them as Referer", async ({ page, baseURL }) => {
  const token = "synthetic-one-time-token";
  const observedApiRequests: Array<{ url: string; referer?: string }> = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    observedApiRequests.push({ url: request.url(), referer: request.headers().referer });
    if (new URL(request.url()).pathname === "/api/v1/me") {
      await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "UNAUTHENTICATED" }) });
    } else if (new URL(request.url()).pathname === "/api/v1/auth/reset") {
      expect(request.postDataJSON()).toMatchObject({ token, password: "A safe password 123", confirmation: "A safe password 123" });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    } else {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "NOT_FOUND" }) });
    }
  });

  const response = await page.goto(`${baseURL}/reset-password?token=${encodeURIComponent(token)}`);
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect.poll(() => page.url()).toBe(`${baseURL}/reset-password`);
  await expect(page.getByRole("heading", { name: "Reset password" })).toBeVisible();
  expect(observedApiRequests.every((request) => !request.url.includes(token) && !request.referer?.includes(token))).toBe(true);
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });

  await page.getByLabel("New password", { exact: true }).fill("A safe password 123");
  await page.getByLabel("Confirm new password", { exact: true }).fill("A safe password 123");
  await page.getByRole("button", { name: "Password recovery", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(observedApiRequests.some((request) => request.url.endsWith("/api/v1/auth/reset"))).toBe(true);
  expect(observedApiRequests.every((request) => !request.referer?.includes(token))).toBe(true);
});


test("compacts Browse by on desktop and preserves the mobile filter drawer", async ({ page }, testInfo) => {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const responses: Record<string, unknown> = {
      "/api/v1/me": { user: { id: "layout-preview", email: "layout@example.test", display_name: "Preview learner", language: "en", hsk_level: "1", verified: true }, onboarding: { status: "complete", required: false }, csrf_token: "layout-preview-csrf", renewal_due: false },
      "/api/v1/universities": { records: browseFixtureRecords, total: browseFixtureRecords.length, facets: browseFixtureFacets, cursor: 0, limit: 12, next_cursor: null, recommendation_notice: null },
      "/api/v1/university-favorites": { favorites: [] },
      "/api/v1/university-applications": { applications: [] },
      "/api/v1/me/academic-profile": { profile: null, revision: 0, updated_at: null },
    };
    if (method === "GET" && path in responses) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(responses[path]) });
    } else {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "UNMOCKED_TEST_ROUTE" }) });
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/universities");
  const browse = page.getByRole("complementary", { name: "Browse by" });
  await expect(browse).toBeVisible();
  await browse.getByLabel("Program type").selectOption("bachelor");
  await expect(browse.getByRole("group", { name: "Major" })).toBeVisible();
  await expect(browse.getByRole("group", { name: "Teaching language" })).toBeVisible();
  await expect(browse.getByRole("group", { name: "Available intake" })).toBeVisible();
  await expect(page.locator(".university-program-name").filter({ hasText: "Synthetic Biology Program" })).toBeVisible();
  const browseGeometry = await browse.evaluate((panel) => {
    const options = panel.querySelector<HTMLElement>(".university-filter-options")!;
    const budget = panel.querySelector<HTMLElement>(".university-budget-filter")!;
    const columns = getComputedStyle(options).gridTemplateColumns.split(" ").filter(Boolean);
    const panelRect = panel.getBoundingClientRect();
    const optionsRect = options.getBoundingClientRect();
    const budgetRect = budget.getBoundingClientRect();
    const checkLists = Array.from(panel.querySelectorAll<HTMLElement>(".university-check-list"));
    const facetPositions = Array.from(panel.querySelectorAll<HTMLElement>(".university-filter-group, .university-select-label")).map((facet) => ({
      name: facet.querySelector("legend")?.textContent?.trim() ?? facet.childNodes[0]?.textContent?.trim(),
      left: facet.getBoundingClientRect().left,
      top: facet.getBoundingClientRect().top,
    }));
    return {
      panelHeight: panelRect.height,
      columns: columns.length,
      optionsWidth: optionsRect.width,
      budgetWidth: budgetRect.width,
      budgetLeft: budgetRect.left,
      optionsLeft: optionsRect.left,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      nestedScroll: checkLists.some((list) => list.scrollHeight > list.clientHeight + 1),
      facetPositions,
    };
  });
  expect(browseGeometry.columns).toBe(3);
  const position = (name: string) => browseGeometry.facetPositions.find((facet) => facet.name === name)!;
  expect(position("Province").top).toBeCloseTo(position("City").top, 0);
  expect(position("City").top).toBeCloseTo(position("Program type").top, 0);
  expect(position("Province").left).toBeLessThan(position("City").left);
  expect(position("City").left).toBeLessThan(position("Program type").left);
  expect(position("Major").top).toBeGreaterThan(position("Province").top);
  expect(position("Major").left).toBeCloseTo(position("Province").left, 0);
  expect(position("Teaching language").left).toBeCloseTo(position("City").left, 0);
  expect(position("Available intake").left).toBeCloseTo(position("Program type").left, 0);
  expect(browseGeometry.panelHeight).toBeLessThanOrEqual(440);
  expect(Math.abs(browseGeometry.budgetWidth - browseGeometry.optionsWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(browseGeometry.budgetLeft - browseGeometry.optionsLeft)).toBeLessThanOrEqual(1);
  expect(browseGeometry.scrollWidth).toBeLessThanOrEqual(browseGeometry.clientWidth);
  expect(browseGeometry.nestedScroll).toBe(false);
  await browse.screenshot({ path: testInfo.outputPath("universities-browse-desktop.png") });

  await page.setViewportSize({ width: 1050, height: 900 });
  const breakpointGeometry = await browse.evaluate((panel) => ({
    columns: getComputedStyle(panel.querySelector<HTMLElement>(".university-filter-options")!).gridTemplateColumns.split(" ").filter(Boolean).length,
    panelWidth: panel.clientWidth,
    panelScrollWidth: panel.scrollWidth,
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
  }));
  expect(breakpointGeometry.columns).toBe(3);
  expect(breakpointGeometry.panelScrollWidth).toBeLessThanOrEqual(breakpointGeometry.panelWidth + 1);
  expect(breakpointGeometry.documentWidth).toBeLessThanOrEqual(breakpointGeometry.viewportWidth);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(browse).toBeHidden();
  const trigger = page.locator(".university-mobile-filter-trigger");
  await expect(trigger).toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Browse by" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Program type")).toHaveValue("bachelor");
  await expect(dialog.getByRole("group", { name: "Province" })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Major" })).toBeVisible();
  const provinceOption = dialog.getByLabel("Zhejiang");
  await provinceOption.check();
  await expect(provinceOption).toBeChecked();
  const mobileColumns = await dialog.locator(".university-filter-options").evaluate((options) => getComputedStyle(options).gridTemplateColumns.split(" ").filter(Boolean).length);
  expect(mobileColumns).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Show results" }).click();
  await expect(dialog).toBeHidden();
  await trigger.click();
  await expect(dialog.getByLabel("Zhejiang")).toBeChecked();
  await dialog.getByRole("button", { name: "Show results" }).click();
  await expect(dialog).toBeHidden();
});
