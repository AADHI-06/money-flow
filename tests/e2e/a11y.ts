import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** ADR 0010 §8: automated WCAG 2.2 AA checks (a manual pass still follows). */
export async function expectAccessible(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const violations = results.violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    targets: v.nodes
      .slice(0, 3)
      .map((n) => `${n.target.join(" ")} :: ${n.html.slice(0, 160)}`),
  }));
  expect(violations, `${label}: accessibility violations`).toEqual([]);
}
