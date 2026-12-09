"use client";

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { formatPaise } from "@/lib/money/paise";

export interface NetWorthChartPoint {
  label: string;
  /** Integer paise (safe integers), plotted directly. */
  cost: number;
  market?: number;
}

function compactRupees(paise: number): string {
  const negative = paise < 0;
  const rupees = BigInt(Math.trunc(Math.abs(paise))) / 100n;
  const sign = negative ? "−" : "";
  if (rupees >= 10_000_000n) return `${sign}₹${rupees / 10_000_000n}Cr`;
  if (rupees >= 100_000n) return `${sign}₹${rupees / 100_000n}L`;
  if (rupees >= 1_000n) return `${sign}₹${rupees / 1_000n}K`;
  return `${sign}₹${rupees}`;
}

/** Visual chart; the page always renders an equivalent data table for assistive tech. */
export function NetWorthChart({ data }: { data: NetWorthChartPoint[] }) {
  const market = data.some((d) => d.market !== undefined);
  return (
    <div className="h-64 w-full" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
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
            width={64}
            tickFormatter={compactRupees}
            tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
          />
          <Tooltip
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              color: "var(--popover-foreground)",
            }}
            formatter={(value) => formatPaise(BigInt(Math.trunc(Number(value))))}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line
            type="monotone"
            dataKey="cost"
            name="At cost"
            stroke="var(--chart-1)"
            strokeWidth={2}
            dot={false}
          />
          {market ? (
            <Line
              type="monotone"
              dataKey="market"
              name="At market value"
              stroke="var(--chart-2)"
              strokeWidth={2}
              strokeDasharray="4 3"
              dot={false}
            />
          ) : null}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
