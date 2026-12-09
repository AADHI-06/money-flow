"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { formatPaise } from "@/lib/money/paise";

export interface CashFlowPoint {
  label: string;
  /** Integer paise (safe integers), plotted directly: no float arithmetic. */
  income: number;
  expense: number;
}

function compactRupees(paise: number): string {
  const rupees = BigInt(Math.trunc(paise)) / 100n;
  if (rupees >= 10_000_000n) return `₹${rupees / 10_000_000n}Cr`;
  if (rupees >= 100_000n) return `₹${rupees / 100_000n}L`;
  if (rupees >= 1_000n) return `₹${rupees / 1_000n}K`;
  return `₹${rupees}`;
}

/** Visual chart; the parent always renders an equivalent data table for assistive tech. */
export function CashFlowChart({ data }: { data: CashFlowPoint[] }) {
  return (
    <div className="h-64 w-full" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          accessibilityLayer={false}
          data={data}
          margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={compactRupees}
            tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
          />
          <Tooltip
            cursor={{ fill: "var(--muted)" }}
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              color: "var(--popover-foreground)",
            }}
            formatter={(value) => formatPaise(BigInt(Math.trunc(Number(value))))}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar
            dataKey="income"
            name="Income"
            fill="var(--chart-2)"
            radius={[4, 4, 0, 0]}
          />
          <Bar
            dataKey="expense"
            name="Expenses"
            fill="var(--chart-4)"
            radius={[4, 4, 0, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
