import { type NextRequest, NextResponse } from "next/server";

import { todayInTimeZone } from "@/lib/dates/today";
import { toCsv } from "@/lib/csv/export";
import { resolveRange } from "@/modules/analytics/model";
import {
  ANALYTICS_REPORTS,
  type AnalyticsReportKind,
  loadAnalytics,
  reportRows,
} from "@/modules/analytics/report";
import { getMyProfile } from "@/modules/auth/profile-queries";
import { consumeRateLimits } from "@/modules/auth/rate-limit";
import { requireUser } from "@/modules/auth/session";
import { auditExport } from "@/modules/imports/export";
import { checkWorkspaceMembership } from "@/modules/workspaces/authorization";
import { scopeBase } from "@/modules/workspaces/scope";

/*
 * GET /api/workspaces/:id/export/analytics.csv?report=flows&range=…&from=…&to=…&group=…
 * (ADR 0009 §2). Exports the report shown on the Analytics page with the same
 * range. Any active member may export; non-members get 404.
 */

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/workspaces/[workspaceId]/export/analytics.csv">,
) {
  const { workspaceId } = await ctx.params;
  const user = await requireUser();
  const check = await checkWorkspaceMembership(workspaceId, "workspace.view");
  if (!check.ok) return new NextResponse("Not found", { status: 404 });
  const limit = await consumeRateLimits([{ rule: "export:user", identifier: user.id }]);
  if (limit !== "allowed")
    return new NextResponse("Too many exports. Please try again later.", {
      status: limit === "limited" ? 429 : 503,
      headers: { "Retry-After": "600" },
    });

  const q = request.nextUrl.searchParams;
  const kind = q.get("report");
  if (!kind || !(ANALYTICS_REPORTS as readonly string[]).includes(kind)) {
    return NextResponse.redirect(
      new URL(
        `${scopeBase(check.membership.workspaceType, workspaceId)}/analytics`,
        request.nextUrl.origin,
      ),
      303,
    );
  }
  const profile = await getMyProfile();
  const today = todayInTimeZone(profile.timezone);
  const range = resolveRange(
    {
      range: q.get("range") ?? undefined,
      from: q.get("from") ?? undefined,
      to: q.get("to") ?? undefined,
      group: q.get("group") ?? undefined,
    },
    today,
  );
  const report = await loadAnalytics(workspaceId, range, today);
  const rows = reportRows(report, kind as AnalyticsReportKind);
  const from = kind === "net_worth" ? report.netWorthPeriod.from : range.from;
  await auditExport(
    workspaceId,
    user.id,
    { rows: rows.length - 1, from, to: range.to, report: kind },
    "export.analytics",
  );

  return new NextResponse(toCsv(rows), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${kind.replace("_", "-")}-${from}-to-${range.to}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
