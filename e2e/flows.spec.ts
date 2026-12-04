import { expect, test } from "@playwright/test";

/** A seed lesson with a YouTube video (studio/scripts/seed/seed.ndjson). */
const LESSON = "nextjs-app-router-in-depth-file-system-routing";
const SHARED = "0123456789abcdef";
const UNSHARED = "fedcba9876543210";

test("⌘K on the home page focuses the plan composer and hands the goal to the plan builder", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("ControlOrMeta+k");
  const composer = page.locator("#home-plan");
  await expect(composer).toBeFocused();
  await composer.fill("I want to bake sourdough at home");
  await composer.press("Enter");
  // Signed out, the plan builder is behind sign-in, which keeps the goal in its return address.
  await page.waitForURL(/sign-in|plans\/new/);
  const url = new URL(page.url());
  const target = url.pathname.startsWith("/sign-in") ? new URL(url.searchParams.get("redirect_url")!) : url;
  expect(target.pathname).toBe("/plans/new");
  expect(target.searchParams.get("goal")).toBe("I want to bake sourdough at home");
});

test("catalog → course → lesson", async ({ page }) => {
  await page.goto("/courses");
  await page.locator('a[href="/courses/nextjs-app-router-in-depth"]').first().click();
  await expect(page).toHaveURL(/\/courses\/nextjs-app-router-in-depth$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("App Router");
  await page.locator(`a[href^="/lessons/${LESSON}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/lessons/${LESSON}`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("routing");
});

test("a lesson opened at ?t=90 embeds the video starting at that second", async ({ page }) => {
  await page.goto(`/lessons/${LESSON}?t=90`);
  const frame = page.locator('iframe[src*="youtube-nocookie.com/embed/"]');
  await expect(frame).toHaveAttribute("src", /[?&]start=90(&|$)/);
});

test("a field note renders its diagrams", async ({ page }) => {
  await page.goto("/blog/how-vortex-is-built");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("article figure svg").first()).toBeVisible();
});

test("search returns grounded keyword results with no model configured", async ({ page }) => {
  await page.goto("/search?q=routing");
  const firstResult = page.locator('main a[href^="/lessons/"]').first();
  await expect(firstResult).toBeVisible();
  await expect(page.getByText(/results?/i).first()).toBeVisible();
});

test("search refuses a cross-site request and rate-limits one client", async ({ request, baseURL }) => {
  const crossSite = await request.post("/api/search", {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: { query: "routing" },
  });
  expect(crossSite.status()).toBe(403);

  // A client address of its own, so this test's count never touches the others'.
  const headers = { origin: baseURL!, "content-type": "application/json", "x-forwarded-for": "203.0.113.77" };
  let last = 0;
  for (let i = 0; i < 121; i += 1) {
    last = (await request.post("/api/search", { headers, data: { query: "routing" } })).status();
    if (last === 429) break;
  }
  expect(last).toBe(429);
});

test("a shared plan shows its syllabus and videos but never the owner's goal", async ({ page }) => {
  await page.goto(`/shared/${SHARED}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Next.js routing, shared");
  await expect(page.getByText("PRIVATE GOAL TEXT")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /save a copy/i })).toBeVisible();
  await page.getByRole("link", { name: /Routing basics/ }).click();
  await expect(page).toHaveURL(new RegExp(`/shared/${SHARED}/0-0`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Routing basics");
});

test("a plan whose sharing is off does not resolve", async ({ page }) => {
  await page.goto(`/shared/${UNSHARED}`);
  await expect(page.getByText("A private plan")).toHaveCount(0);
  await expect(page.getByText(/could not be found|404/i).first()).toBeVisible();
});
