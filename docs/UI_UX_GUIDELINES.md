# UI/UX Guidelines

## 1. Visual direction

Minimalist premium financial product. Calm, precise, trustworthy, and
data-focused. Avoid clutter, excessive gradients, decorative charts, and
unnecessary animation.

## 2. Responsive behavior

-   Desktop: persistent sidebar and spacious dashboard.
-   Tablet: collapsible navigation and adaptive cards.
-   Mobile: compact bottom navigation, quick-add action, responsive
    lists/cards.
-   Tables should transform into readable cards or horizontally scroll
    only when appropriate.

## 3. Workspace context

-   Workspace selector must be visible and clear.
-   Always label Personal, Duo, or Group context.
-   Distinguish available balance, net worth, pooled shared balance, and
    amounts owed.
-   Combined overview must visually separate each workspace.
-   Never show a shared account balance as the user's personal cash.

## 4. Navigation

Suggested desktop navigation: - Overview - Personal - Shared Spaces -
Transactions - Accounts - Budgets - Savings - Investments - Analytics -
Bills (later phase) - Settings

Suggested mobile navigation: - Home - Transactions - Add - Spaces -
Profile

## 5. Interaction

-   Quick transaction entry.
-   Clear account and payment-method selection.
-   CSV import wizard with upload, mapping, preview, validation,
    duplicate review, and commit.
-   Confirm reversal, removal, ownership transfer, and other high-impact
    operations.
-   Clear loading, empty, error, offline, reconnect, and success states.
-   Do not use color alone to communicate financial status.

## 6. Accessibility

-   Semantic HTML.
-   Keyboard-accessible controls.
-   Visible focus states.
-   Labels and descriptions for inputs.
-   Accessible chart summaries.
-   Adequate contrast and touch target sizes.
-   Respect reduced-motion preferences.

## 7. Themes

Support light and dark themes. Keep design tokens centralized. Avoid
hardcoded colors in feature components.
