import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/** The public pages a learner reaches first. Serious and critical WCAG 2.x A/AA issues fail the run. */
const PAGES = [
  "/",
  "/courses",
  "/courses/nextjs-app-router-in-depth",
  "/lessons/nextjs-app-router-in-depth-file-system-routing",
  "/search?q=routing",
  "/blog",
  "/blog/how-vortex-is-built",
  "/shared/0123456789abcdef",
];

for (const path of PAGES) {
  test(`no serious accessibility violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
    const report = blocking.map(
      (violation) =>
        `${violation.id}: ${violation.help}\n` +
        violation.nodes
          .slice(0, 5)
          .map((node) => `  ${node.target.join(" ")}\n    ${(node.failureSummary ?? "").replace(/\s+/g, " ")}`)
          .join("\n"),
    );
    expect(report, report.join("\n")).toEqual([]);
  });
}
