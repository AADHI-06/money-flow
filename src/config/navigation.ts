import {
  ArrowLeftRight,
  ChartLine,
  ChartPie,
  FileUp,
  HeartHandshake,
  Landmark,
  LayoutDashboard,
  PiggyBank,
  Settings,
  TrendingUp,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * Which workspace context a route belongs to. UI must always label this
 * (docs/UI_UX_GUIDELINES.md §3).
 * - combined: separate, labelled summaries of every authorized workspace
 * - personal/duo/group: a single workspace type
 * - active: scoped to whichever workspace the user has selected
 * - account: user-level settings, not tied to a workspace
 */
export type WorkspaceContext =
  "combined" | "personal" | "duo" | "group" | "active" | "account";

export type NavSection = "dashboards" | "finance" | "system";

export interface AppRoute {
  href: `/${string}`;
  label: string;
  /** Short label for the compact mobile bottom navigation. */
  shortLabel?: string;
  description: string;
  icon: LucideIcon;
  section: NavSection;
  context: WorkspaceContext;
  /** Roadmap phase (docs/DEVELOPMENT_ROADMAP.md) that delivers this screen. */
  plannedPhase: number;
  /** Shown in the mobile bottom navigation. */
  mobilePrimary?: boolean;
}

export const NAV_SECTION_LABELS: Record<NavSection, string> = {
  dashboards: "Dashboards",
  finance: "Finance",
  system: "System",
};

export const WORKSPACE_CONTEXT_LABELS: Record<WorkspaceContext, string> = {
  combined: "All workspaces",
  personal: "Personal",
  duo: "Duo",
  group: "Group",
  active: "Active workspace",
  account: "Your account",
};

export const APP_ROUTES = [
  {
    href: "/overview",
    label: "Combined Overview",
    shortLabel: "Home",
    description:
      "Separate summaries of your Personal, Duo, and Group workspaces. Shared balances are never added to your personal cash.",
    icon: LayoutDashboard,
    section: "dashboards",
    context: "combined",
    plannedPhase: 4,
    mobilePrimary: true,
  },
  {
    href: "/personal",
    label: "Personal Dashboard",
    shortLabel: "Personal",
    description: "Your private finances. Visible only to you.",
    icon: User,
    section: "dashboards",
    context: "personal",
    plannedPhase: 3,
  },
  {
    href: "/duo",
    label: "Duo",
    description: "Shared finances between exactly two members.",
    icon: HeartHandshake,
    section: "dashboards",
    context: "duo",
    plannedPhase: 4,
  },
  {
    href: "/group",
    label: "Group",
    description: "Shared finances for a group of members.",
    icon: Users,
    section: "dashboards",
    context: "group",
    plannedPhase: 4,
  },
  {
    href: "/accounts",
    label: "Accounts",
    shortLabel: "Accounts",
    description:
      "Bank, cash, credit card, loan, and investment accounts, with UPI and debit cards linked as payment methods.",
    icon: Landmark,
    section: "finance",
    context: "active",
    plannedPhase: 2,
    mobilePrimary: true,
  },
  {
    href: "/transactions",
    label: "Transactions",
    shortLabel: "Activity",
    description:
      "Income, expenses, transfers, and contributions with search and filters.",
    icon: ArrowLeftRight,
    section: "finance",
    context: "active",
    plannedPhase: 3,
    mobilePrimary: true,
  },
  {
    href: "/budgets",
    label: "Budgets",
    description: "Personal and shared budgets by category and period.",
    icon: ChartPie,
    section: "finance",
    context: "active",
    plannedPhase: 6,
  },
  {
    href: "/savings",
    label: "Savings goals",
    description:
      "Goals with a target and date. Deposits are transfers into a savings account, never spending.",
    icon: PiggyBank,
    section: "finance",
    context: "active",
    plannedPhase: 6,
  },
  {
    href: "/imports",
    label: "Imports",
    description:
      "Import bank and card statements from CSV. Every row is reviewed before anything is recorded.",
    icon: FileUp,
    section: "finance",
    context: "active",
    plannedPhase: 7,
  },
  {
    href: "/investments",
    label: "Investments",
    description:
      "Holdings you track by hand, with purchases, sales, income and your own valuations.",
    icon: TrendingUp,
    section: "finance",
    context: "active",
    plannedPhase: 8,
  },
  {
    href: "/analytics",
    label: "Analytics",
    description:
      "Income, spending, cash flow and net worth over time, worked out from your ledger.",
    icon: ChartLine,
    section: "finance",
    context: "active",
    plannedPhase: 8,
  },
  {
    href: "/settings",
    label: "Settings",
    shortLabel: "Settings",
    description: "Profile, preferences, theme, and data export.",
    icon: Settings,
    section: "system",
    context: "account",
    plannedPhase: 1,
    mobilePrimary: true,
  },
] as const satisfies readonly AppRoute[];

export type AppHref = (typeof APP_ROUTES)[number]["href"];

export function getRoute(href: AppHref): AppRoute {
  const route = APP_ROUTES.find((r) => r.href === href);
  if (!route) {
    throw new Error(`Unknown route: ${href}`);
  }
  return route;
}

export function routesBySection(section: NavSection): AppRoute[] {
  return APP_ROUTES.filter((r) => r.section === section);
}

export const MOBILE_PRIMARY_ROUTES: AppRoute[] = APP_ROUTES.filter(
  (r: AppRoute) => r.mobilePrimary === true,
);

/** True when `pathname` is `href` or a nested path below it. */
export function isRouteActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
