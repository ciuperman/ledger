import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BalancePoint } from "@/lib/ledger/analytics";
import { formatAxis } from "@/lib/ledger/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ClientOnly } from "./client-only";
import { ChartPan } from "./chart-pan";
import { ChartTooltip } from "./chart-tooltip";
import { Skeleton } from "@/components/ui/skeleton";

export function BalanceChart({
  data,
  focused,
  span,
  shift,
  onShift,
  caption,
}: {
  data: BalancePoint[];
  focused: boolean;
  span: number;
  shift: number;
  onShift: (days: number) => void;
  caption?: string;
}) {
  return (
    <Card className="stagger-in min-w-0" style={{ animationDelay: "160ms" }}>
      <CardHeader>
        <CardTitle>{focused ? "Focused cumulative" : "Balance trend"}</CardTitle>
        {caption ? <p className="text-xs text-muted-foreground">{caption}</p> : null}
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-[#c5ccd6]" />Balance</span>
          <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-[#e2b15a]" />MA20</span>
          <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-[#6cb6e0]" />MA50</span>
          <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-[#e07a72]" />MA200</span>
          <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-[#b7a5d4]" />RSI</span>
        </p>
      </CardHeader>
      <CardContent>
        <ChartPan span={span} shift={shift} onShift={onShift}>
        {data.every((d) => d.balance === 0) ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {focused ? "No activity in this focus." : "No balance yet. Log a transaction to start the trend."}
          </p>
        ) : (
        <>
        <div className="h-64 w-full">
          <ClientOnly fallback={<Skeleton className="h-full w-full" />}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="balFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-chart-line)" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="var(--color-chart-line)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="var(--color-chart-grid)"
                  vertical={false}
                  strokeDasharray="3 6"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--color-muted-foreground)", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                />
                <YAxis
                  tick={{ fill: "var(--color-muted-foreground)", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={36}
                  tickFormatter={(v: number) => formatAxis(v)}
                  domain={[
                    (min: number) => min - Math.max(Math.abs(min) * 0.05, 50),
                    (max: number) => max + Math.max(Math.abs(max) * 0.05, 50),
                  ]}
                />
                <Tooltip
                  cursor={{ stroke: "var(--color-border)" }}
                  content={ChartTooltip}
                />
                <Area
                  type="monotone"
                  dataKey="balance"
                  name="Balance"
                  stroke="var(--color-chart-line)"
                  fill="url(#balFill)"
                  strokeWidth={1.75}
                  dot={false}
                  activeDot={{ r: 3, strokeWidth: 0, fill: "var(--color-primary)" }}
                />
                <Line type="monotone" dataKey="ma20" name="MA20" stroke="#e2b15a" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="ma50" name="MA50" stroke="#6cb6e0" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="ma200" name="MA200" stroke="#e07a72" strokeWidth={2} dot={false} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          </ClientOnly>
        </div>
        <div className="mt-2 h-16 w-full">
          <ClientOnly fallback={<Skeleton className="h-full w-full" />}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--color-chart-grid)" vertical={false} strokeDasharray="3 6" />
                <XAxis dataKey="label" hide />
                <YAxis
                  domain={[0, 100]}
                  ticks={[30, 70]}
                  width={36}
                  tick={{ fill: "var(--color-muted-foreground)", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                />
                <ReferenceLine y={70} stroke="#c08984" strokeDasharray="3 3" />
                <ReferenceLine y={30} stroke="#8fa89a" strokeDasharray="3 3" />
                <Tooltip
                  cursor={{ stroke: "var(--color-border)" }}
                  content={<ChartTooltip valueFormatter={(n) => n.toFixed(1)} />}
                />
                <Line type="monotone" dataKey="rsi" name="RSI" stroke="#b7a5d4" strokeWidth={1.25} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </ClientOnly>
        </div>
        </>
        )}
        </ChartPan>
      </CardContent>
    </Card>
  );
}
