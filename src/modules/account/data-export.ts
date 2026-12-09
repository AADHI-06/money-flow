import "server-only";

import { type CsvCell, paiseToCsvNumber, toCsv } from "@/lib/csv/export";
import { paiseFromDb } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";
import { type ZipFile } from "@/lib/zip";
import { exportTransactions } from "@/modules/imports/export";

/**
 * "Download my data" (ADR 0010 §7). Runs as the signed-in user, so RLS
 * limits every query to what they can already see; shared-space files are
 * further filtered to the user's own contributions, shares and settlements.
 */

type Db = Awaited<ReturnType<typeof createClient>>;
type Row = Record<string, unknown>;

const money = (v: unknown): CsvCell =>
  v === null || v === undefined
    ? null
    : { number: paiseToCsvNumber(paiseFromDb(v as string)) };
const text = (v: unknown): CsvCell => (v === null || v === undefined ? null : String(v));

async function all(
  query: PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw new Error("data export query failed");
  return data ?? [];
}

function csv(header: string[], rows: Row[], cells: (r: Row) => CsvCell[]): string {
  return toCsv([header, ...rows.map(cells)]);
}

export type PersonalExport = { files: ZipFile[]; personalWorkspaceId: string | null };

export async function buildPersonalDataExport(user: {
  id: string;
  email?: string;
}): Promise<PersonalExport> {
  const supabase: Db = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const [profile] = await all(
    supabase
      .from("profiles")
      .select("display_name, timezone, created_at")
      .eq("id", user.id),
  );
  const memberships = await all(
    supabase
      .from("workspace_members")
      .select(
        "role, status, joined_at, removed_at, workspace_id, workspaces!inner(name, type, status)",
      )
      .eq("user_id", user.id)
      .order("joined_at"),
  );
  const personal = memberships.find(
    (m) => (m.workspaces as Row).type === "personal" && m.status === "active",
  );
  const personalId = (personal?.workspace_id as string | undefined) ?? null;
  const sharedIds = memberships
    .filter((m) => (m.workspaces as Row).type !== "personal")
    .map((m) => m.workspace_id as string);
  const spaceName = new Map(
    memberships.map((m) => [m.workspace_id as string, (m.workspaces as Row).name]),
  );

  const files: ZipFile[] = [
    {
      name: "README.txt",
      data: [
        "Money Flow: your data",
        `Exported ${today}. Amounts are in rupees (INR).`,
        "personal/ holds your Personal workspace; shared/ holds only your own",
        "contributions, shares and settlements in shared spaces.",
        "",
      ].join("\r\n"),
    },
    {
      name: "profile.csv",
      data: toCsv([
        ["Email", "Display name", "Timezone", "Joined"],
        [
          text(user.email),
          text(profile?.display_name),
          text(profile?.timezone),
          text(profile?.created_at),
        ],
      ]),
    },
    {
      name: "memberships.csv",
      data: csv(
        ["Space", "Type", "Space status", "Role", "Membership", "Joined", "Left"],
        memberships,
        (m) => [
          text((m.workspaces as Row).name),
          text((m.workspaces as Row).type),
          text((m.workspaces as Row).status),
          text(m.role),
          text(m.status),
          text(m.joined_at),
          text(m.removed_at),
        ],
      ),
    },
  ];

  if (personalId) {
    const accounts = await all(
      supabase
        .from("accounts")
        .select(
          "id, name, type, institution_label, credit_limit_paise, status, created_at",
        )
        .eq("workspace_id", personalId)
        .order("created_at"),
    );
    const accountName = new Map(accounts.map((a) => [a.id as string, a.name]));
    const balances = await all(
      supabase
        .from("account_balances")
        .select("account_id, balance_paise")
        .eq("workspace_id", personalId),
    );
    const balance = new Map(
      balances.map((b) => [b.account_id as string, b.balance_paise]),
    );
    files.push({
      name: "personal/accounts.csv",
      data: csv(
        ["Name", "Type", "Institution", "Balance", "Credit limit", "Status", "Created"],
        accounts,
        (a) => [
          text(a.name),
          text(a.type),
          text(a.institution_label),
          money(balance.get(a.id as string) ?? "0"),
          money(a.credit_limit_paise),
          text(a.status),
          text(a.created_at),
        ],
      ),
    });

    const tx = await exportTransactions(personalId, "1900-01-01", "2999-12-31");
    files.push({
      name: "personal/transactions.csv",
      data: tx.ok
        ? tx.csv
        : "Too many transactions for one file. Export them by date range from Transactions.\r\n",
    });

    const budgets = await all(
      supabase
        .from("budgets")
        .select(
          "name, period, starts_on, ends_on, overall_limit_paise, warn_at_percent, status",
        )
        .eq("workspace_id", personalId)
        .order("starts_on"),
    );
    files.push({
      name: "personal/budgets.csv",
      data: csv(
        ["Name", "Period", "Starts", "Ends", "Limit", "Warn at %", "Status"],
        budgets,
        (b) => [
          text(b.name),
          text(b.period),
          text(b.starts_on),
          text(b.ends_on),
          money(b.overall_limit_paise),
          text(b.warn_at_percent),
          text(b.status),
        ],
      ),
    });

    const goals = await all(
      supabase
        .from("savings_goals")
        .select("name, target_paise, target_date, account_id, status, created_at")
        .eq("workspace_id", personalId)
        .order("created_at"),
    );
    files.push({
      name: "personal/goals.csv",
      data: csv(
        ["Name", "Target", "Target date", "Account", "Status", "Created"],
        goals,
        (g) => [
          text(g.name),
          money(g.target_paise),
          text(g.target_date),
          text(accountName.get(g.account_id as string)),
          text(g.status),
          text(g.created_at),
        ],
      ),
    });

    const holdings = await all(
      supabase
        .from("investment_holdings")
        .select("id, name, asset_class, account_id, status, created_at")
        .eq("workspace_id", personalId)
        .order("created_at"),
    );
    const holdingName = new Map(holdings.map((h) => [h.id as string, h.name]));
    files.push({
      name: "personal/holdings.csv",
      data: csv(
        ["Name", "Asset class", "Account", "Status", "Created"],
        holdings,
        (h) => [
          text(h.name),
          text(h.asset_class),
          text(accountName.get(h.account_id as string)),
          text(h.status),
          text(h.created_at),
        ],
      ),
    });

    const valuations = await all(
      supabase
        .from("investment_valuations")
        .select("holding_id, valued_on, value_paise")
        .eq("workspace_id", personalId)
        .order("valued_on"),
    );
    files.push({
      name: "personal/valuations.csv",
      data: csv(["Holding", "Valued on", "Value"], valuations, (v) => [
        text(holdingName.get(v.holding_id as string)),
        text(v.valued_on),
        money(v.value_paise),
      ]),
    });
  }

  if (sharedIds.length > 0) {
    const contributions = await all(
      supabase
        .from("ledger_entries")
        .select(
          "workspace_id, amount_paise, journal_entries!inner(effective_date, status, event_type)",
        )
        .in("workspace_id", sharedIds)
        .eq("member_id", user.id)
        .eq("nominal", "member_contribution")
        .eq("side", "credit"),
    );
    files.push({
      name: "shared/contributions.csv",
      data: csv(["Space", "Date", "Amount", "Status"], contributions, (c) => [
        text(spaceName.get(c.workspace_id as string)),
        text((c.journal_entries as Row).effective_date),
        money(c.amount_paise),
        text((c.journal_entries as Row).status),
      ]),
    });

    const shares = await all(
      supabase
        .from("split_participants")
        .select(
          "workspace_id, share_paise, expense_splits!inner(total_paise, status, payer_id, method, created_at)",
        )
        .in("workspace_id", sharedIds)
        .eq("member_id", user.id),
    );
    files.push({
      name: "shared/split-shares.csv",
      data: csv(
        ["Space", "Recorded", "Total", "Your share", "You paid", "Method", "Status"],
        shares,
        (s) => {
          const split = s.expense_splits as Row;
          return [
            text(spaceName.get(s.workspace_id as string)),
            text(split.created_at),
            money(split.total_paise),
            money(s.share_paise),
            split.payer_id === user.id ? "Yes" : "No",
            text(split.method),
            text(split.status),
          ];
        },
      ),
    });

    const settlements = await all(
      supabase
        .from("settlements")
        .select("workspace_id, effective_date, from_id, to_id, amount_paise, status")
        .in("workspace_id", sharedIds)
        .or(`from_id.eq.${user.id},to_id.eq.${user.id}`)
        .order("effective_date"),
    );
    files.push({
      name: "shared/settlements.csv",
      data: csv(["Space", "Date", "Direction", "Amount", "Status"], settlements, (s) => [
        text(spaceName.get(s.workspace_id as string)),
        text(s.effective_date),
        s.from_id === user.id ? "You paid" : "You received",
        money(s.amount_paise),
        text(s.status),
      ]),
    });
  }

  return { files, personalWorkspaceId: personalId };
}
