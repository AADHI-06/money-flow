#!/usr/bin/env node
/**
 * Read-only security inspection of the target database (--target dev,
 * staging or prod; see scripts/db-target.mjs): RLS flags, API-role table grants, function EXECUTE
 * privileges, SECURITY DEFINER search_path, and leftover test data.
 *
 *   node scripts/inspect-db-security.mjs --target dev
 */
import pg from "pg";

import { selectTarget } from "./db-target.mjs";

selectTarget(process.argv.slice(2));

const raw = process.env.SUPABASE_DB_URL;
if (!raw) {
  console.error("SUPABASE_DB_URL is not set (expected in .env.local).");
  process.exit(1);
}
const m = raw.match(/^(postgres(?:ql)?:\/\/[^:/@]+:)(.*)(@[^@/]+\/.*)$/s);
const url =
  m && !/%[0-9A-Fa-f]{2}/.test(m[2]) ? `${m[1]}${encodeURIComponent(m[2])}${m[3]}` : raw;

const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});
await client.connect();
await client.query("begin read only");

const q = async (title, sql) => {
  const { rows } = await client.query(sql);
  console.log(`\n## ${title}`);
  console.table(rows);
  return rows;
};

const problems = [];

const rls = await q(
  "RLS on public + private tables",
  `select n.nspname as schema, c.relname as table, c.relrowsecurity as rls_enabled
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('public', 'private')
    order by 1, 2`,
);
for (const r of rls)
  if (!r.rls_enabled) problems.push(`RLS disabled on ${r.schema}.${r.table}`);

const views = await q(
  "Public views must run with the caller's permissions (security_invoker)",
  `select c.relname as view,
          coalesce('security_invoker=true' = any (c.reloptions)
                   or 'security_invoker=on' = any (c.reloptions), false) as security_invoker
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'v' and n.nspname = 'public'
    order by 1`,
);
for (const v of views) {
  if (!v.security_invoker)
    problems.push(`view public.${v.view} bypasses RLS (no security_invoker)`);
}

const grants = await q(
  "Table privileges held by anon / authenticated",
  `select table_schema as schema, table_name as table, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privileges
     from information_schema.role_table_grants
    where grantee in ('anon', 'authenticated') and table_schema in ('public', 'private')
    group by 1, 2, 3 order by 1, 2, 3`,
);
for (const g of grants) {
  if (g.grantee === "anon")
    problems.push(`anon has ${g.privileges} on ${g.schema}.${g.table}`);
  if (g.grantee === "authenticated" && g.privileges !== "SELECT")
    problems.push(`authenticated has ${g.privileges} on ${g.schema}.${g.table}`);
}

await q(
  "Column-level UPDATE grants for authenticated",
  `select table_name as table, string_agg(column_name, ', ' order by column_name) as columns
     from information_schema.column_privileges
    where grantee = 'authenticated' and privilege_type = 'UPDATE' and table_schema = 'public'
    group by 1`,
);

const fns = await q(
  "Functions: EXECUTE for API roles, SECURITY DEFINER, search_path",
  `select n.nspname as schema, p.proname as function,
          p.prosecdef as security_definer,
          coalesce(array_to_string(p.proconfig, ','), '') as config,
          has_function_privilege('anon', p.oid, 'execute') as anon_exec,
          has_function_privilege('authenticated', p.oid, 'execute') as auth_exec,
          has_function_privilege('service_role', p.oid, 'execute') as service_exec
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
    order by 1, 2`,
);
const expectedAuthExec = new Set([
  "public.ensure_personal_workspace",
  "private.is_active_member",
  "private.has_workspace_role",
  // Phase 2 posting and account RPCs (each checks workspace role itself).
  "public.create_account",
  "public.archive_account",
  "public.create_payment_instrument",
  "public.archive_payment_instrument",
  "public.record_income",
  "public.record_expense",
  "public.record_transfer",
  "public.pay_credit_card",
  "public.record_loan_disbursement",
  "public.record_loan_repayment",
  "public.record_investment_purchase",
  "public.record_investment_sale",
  "public.reconcile_account",
  "public.reverse_journal",
  // Phase 3: refunds, categories, and SECURITY INVOKER report functions.
  "public.record_refund",
  "public.create_category",
  "public.archive_category",
  "public.cash_flow_by_month",
  "public.totals_by_category",
  // Phase 4: shared workspaces, invitations, contributions (ADR 0005).
  "public.create_shared_workspace",
  "public.update_workspace",
  "public.transfer_ownership",
  "public.close_workspace",
  "public.leave_workspace",
  "public.change_member_role",
  "public.remove_member",
  "public.workspace_member_directory",
  "public.create_invitation",
  "public.revoke_invitation",
  "public.resend_invitation",
  "public.preview_invitation",
  "public.accept_invitation",
  "public.decline_invitation",
  "public.record_contribution",
  "public.reverse_contribution",
  "public.contributions_by_member",
  "private.workspace_topic_allowed",
  // Phase 5: splits, balances and settlements (ADR 0006).
  "public.record_split_expense",
  "public.reverse_split_expense",
  "public.member_balances",
  "public.pairwise_balances",
  "public.record_settlement",
  "public.link_settlement_account",
  "public.reverse_settlement",
  // Phase 6: budgets and savings goals (ADR 0007).
  "public.create_budget",
  "public.update_budget",
  "public.archive_budget",
  "public.budget_progress",
  "public.create_goal",
  "public.update_goal",
  "public.set_goal_status",
  "public.deposit_to_goal",
  "public.withdraw_from_goal",
  "public.savings_goal_progress",
  // Phase 7: CSV import (ADR 0008).
  "public.create_import",
  "public.update_import_rows",
  "public.commit_import",
  "public.cancel_import",
  "public.purge_stale_imports",
  "public.reverse_import",
  // Phase 8: investments and analytics (ADR 0009).
  "public.create_holding",
  "public.update_holding",
  "public.archive_holding",
  "public.buy_holding",
  "public.sell_holding",
  "public.record_holding_income",
  "public.adjust_holding",
  "public.add_valuation",
  // Phase 10 (ADR 0010 §7)
  "public.delete_my_account",
  "public.holding_positions",
  "public.analytics_flows",
  "public.analytics_by_category",
  "public.analytics_by_account",
  "public.net_worth_series",
  "private.check_range",
  "private.purge_allowed",
]);
for (const f of fns) {
  const name = `${f.schema}.${f.function}`;
  if (f.anon_exec) problems.push(`anon can execute ${name}`);
  if (f.auth_exec && !expectedAuthExec.has(name))
    problems.push(`authenticated can execute ${name}`);
  if (f.security_definer && !String(f.config).includes("search_path="))
    problems.push(`SECURITY DEFINER ${name} has no fixed search_path`);
}

await q(
  "Policies",
  `select schemaname as schema, tablename as table, policyname as policy, cmd, roles::text
     from pg_policies where schemaname in ('public', 'private') order by 1, 2, 3`,
);

const realtimePolicies = await q(
  "Realtime broadcast policies (receive only; nobody may send)",
  `select policyname as policy, cmd, roles::text
     from pg_policies where schemaname = 'realtime' and tablename = 'messages' order by 1`,
);
if (!realtimePolicies.some((p) => p.cmd === "SELECT"))
  problems.push("realtime.messages has no receive policy for shared workspaces");
for (const p of realtimePolicies)
  if (p.cmd !== "SELECT")
    problems.push(`realtime.messages policy "${p.policy}" allows ${p.cmd}`);

const leftovers = await q(
  "Leftover data from rolled-back DB tests (expect zero)",
  `select (select count(*) from auth.users where email like '%@example.test'
             and email not like 'rls-api-%') as test_users,
          -- Spaces owned by synthetic test users. E2E runs keep their "E2E …"
          -- spaces (owned by the dev E2E user) as history on purpose.
          (select count(*) from public.workspaces w
             join auth.users u on u.id = w.owner_id
            where w.type <> 'personal' and u.email like '%@example.test') as shared_workspaces,
          (select count(*) from private.rate_limit_buckets where key like 'login:test-%') as test_buckets`,
);
const l = leftovers[0];
if (Number(l.test_users) || Number(l.shared_workspaces) || Number(l.test_buckets))
  problems.push("rolled-back test data found in the database");

await client.query("rollback");
await client.end();

console.log(
  problems.length ? `\nPROBLEMS:\n- ${problems.join("\n- ")}` : "\nNo problems found.",
);
process.exit(problems.length ? 1 : 0);
