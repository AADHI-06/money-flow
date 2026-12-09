import { NextResponse } from "next/server";

import { logEvent } from "@/lib/log";
import { createZip } from "@/lib/zip";
import { buildPersonalDataExport } from "@/modules/account/data-export";
import { consumeRateLimits } from "@/modules/auth/rate-limit";
import { requireUser } from "@/modules/auth/session";
import { auditExport } from "@/modules/imports/export";

/*
 * GET /api/account/export.zip: the signed-in user's own data as a ZIP of CSV
 * files (ADR 0010 §7). Rate-limited and audited.
 */
export async function GET() {
  const user = await requireUser();
  const limit = await consumeRateLimits([
    { rule: "data_export:user", identifier: user.id },
  ]);
  if (limit !== "allowed")
    return new NextResponse("Too many exports. Please try again later.", {
      status: limit === "limited" ? 429 : 503,
      headers: { "Retry-After": "3600" },
    });

  let zip: Uint8Array;
  try {
    const result = await buildPersonalDataExport(user);
    zip = createZip(result.files);
    if (result.personalWorkspaceId)
      await auditExport(
        result.personalWorkspaceId,
        user.id,
        { files: result.files.length },
        "export.personal_data",
      );
  } catch {
    logEvent("error", "export.personal_data_failed");
    return new NextResponse("The export failed. Please try again.", { status: 500 });
  }

  const today = new Date().toISOString().slice(0, 10);
  return new NextResponse(Buffer.from(zip), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="money-flow-data-${today}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
