import { type NextRequest, NextResponse } from "next/server";

import { consumeRateLimits } from "@/modules/auth/rate-limit";
import { requireUser } from "@/modules/auth/session";
import { auditExport, exportTransactions } from "@/modules/imports/export";
import { checkWorkspaceMembership } from "@/modules/workspaces/authorization";
import { scopeBase } from "@/modules/workspaces/scope";

/*
 * GET /api/workspaces/:id/export/transactions.csv?from=YYYY-MM-DD&to=YYYY-MM-DD
 * (ADR 0008 §7). Any active member may export: they can already read the
 * workspace's ledger. Non-members get 404.
 */

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function validDate(value: string | null): value is string {
  if (!value || !DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/workspaces/[workspaceId]/export/transactions.csv">,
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

  const back = new URL(
    `${scopeBase(check.membership.workspaceType, workspaceId)}/transactions`,
    request.nextUrl.origin,
  );
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  if (!validDate(from) || !validDate(to) || from > to) {
    back.searchParams.set("export", "bad_range");
    return NextResponse.redirect(back, 303);
  }

  const result = await exportTransactions(workspaceId, from, to);
  if (!result.ok) {
    back.searchParams.set("export", result.reason);
    return NextResponse.redirect(back, 303);
  }
  await auditExport(workspaceId, user.id, { rows: result.rows, from, to });

  return new NextResponse(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="transactions-${from}-to-${to}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
