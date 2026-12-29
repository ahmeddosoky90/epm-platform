"use client";
import { useT } from "@/components/i18n";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell, LineChart, Line, AreaChart, Area, Legend, ComposedChart } from "recharts";

const compact = (v: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const PALETTE = ["#0a84ff", "#34c759", "#ff9f0a", "#af52de", "#ff375f", "#5ac8fa", "#ffd60a", "#64d2ff", "#bf5af2", "#30d158"];
const axis = { fontSize: 11, fill: "var(--ink-3)" };
const tip = { contentStyle: { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, fontSize: 12, color: "var(--ink-1)" } };
type Row = Record<string, string | number | null>;

function NoData() { return <div className="text-sm muted py-10 text-center">{useT()("No data yet")}</div>; }
/** Long names wrap onto two lines, so the axis never cuts them off. */
function NameTick({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  const lines: string[] = [""];
  for (const w of String(payload?.value ?? "").split(" ")) { const l = lines.length - 1; if (lines[l] && (lines[l] + " " + w).length > 20 && lines.length < 2) lines.push(w); else lines[l] = lines[l] ? `${lines[l]} ${w}` : w; }
  return <text x={x} y={y} textAnchor="end" fontSize={11} fill="var(--ink-3)" direction="ltr">{lines.map((l, i) => <tspan key={i} x={x} dy={i ? 12 : lines.length > 1 ? -2 : 4}>{l.length > 24 ? `${l.slice(0, 23)}…` : l}</tspan>)}</text>;
}

/** Slanted names for charts with several long names, which would overlap side by side. */
function SlantTick({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  const v = String(payload?.value ?? "");
  return <g transform={`translate(${x},${y})`}><title>{v}</title><text transform="rotate(-32)" textAnchor="end" dy={8} fontSize={11} fill="var(--ink-3)" direction="ltr">{v.length > 18 ? `${v.slice(0, 17)}…` : v}</text></g>;
}

export function Bars({ data, x = "name", bars, height = 220, stacked, horizontal, colors }: { data: Row[]; x?: string; bars: { key: string; label?: string; color?: string }[]; height?: number; stacked?: boolean; horizontal?: boolean; colors?: string[] }) {
  const tr = useT();
  if (!data.length) return <NoData />;
  const slant = !horizontal && data.length > 3 && data.some((r) => String(r[x] ?? "").length > 11);
  return (
    <div dir="ltr"><ResponsiveContainer width="100%" height={height + (slant ? 40 : 0)}>
      <BarChart data={data.map((r) => (typeof r[x] === "string" ? { ...r, [x]: tr(r[x] as string) } : r))} layout={horizontal ? "vertical" : "horizontal"} margin={{ left: horizontal ? 0 : -10, right: 10, top: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={!horizontal} horizontal={!!horizontal || true} />
        {horizontal ? <><XAxis type="number" tick={axis} axisLine={false} tickLine={false} tickFormatter={compact} /><YAxis type="category" dataKey={x} tick={<NameTick />} width={135} interval={0} axisLine={false} tickLine={false} /></>
          : <><XAxis dataKey={x} tick={slant ? <SlantTick /> : axis} height={slant ? 70 : 30} axisLine={false} tickLine={false} interval={0} /><YAxis tick={axis} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={compact} width={48} /></>}
        <Tooltip {...tip} cursor={{ fill: "rgba(127,127,127,.08)" }} />
        {bars.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
        {bars.map((b, i) => (
          <Bar key={b.key} dataKey={b.key} name={tr(b.label ?? b.key)} stackId={stacked ? "a" : undefined} fill={b.color ?? PALETTE[i]} radius={stacked ? 0 : horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0]} maxBarSize={36}>
            {colors && bars.length === 1 && data.map((_, j) => <Cell key={j} fill={colors[j % colors.length]} />)}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer></div>
  );
}

export function Donut({ data, height = 200, colors }: { data: { name: string; value: number; color?: string }[]; height?: number; colors?: string[] }) {
  const tr = useT();
  const total = data.reduce((a, d) => a + d.value, 0);
  if (!total) return <NoData />;
  return (
    <div className="flex items-center gap-4 max-sm:flex-col">
      <div style={{ width: height, height }} className="relative shrink-0">
        <ResponsiveContainer><PieChart><Pie data={data.map((d) => ({ ...d, name: tr(d.name) }))} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={2} stroke="none" isAnimationActive={false}>
          {data.map((d, i) => <Cell key={i} fill={d.color ?? colors?.[i] ?? PALETTE[i % PALETTE.length]} />)}
        </Pie><Tooltip {...tip} /></PieChart></ResponsiveContainer>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none"><span className="text-2xl font-semibold">{compact(total)}</span><span className="text-[11px] muted">{tr("total")}</span></div>
      </div>
      <ul className="text-xs space-y-1.5 min-w-0 flex-1">{data.map((d, i) => d.value > 0 && <li key={d.name} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full shrink-0" style={{ background: d.color ?? colors?.[i] ?? PALETTE[i % PALETTE.length] }} /><span className="break-words min-w-0">{tr(d.name)}</span><span className="muted ms-auto ps-2">{compact(d.value)}</span></li>)}</ul>
    </div>
  );
}

export function Lines({ data, x = "date", lines, height = 240, area }: { data: Row[]; x?: string; lines: { key: string; label?: string; color?: string; dashed?: boolean }[]; height?: number; area?: boolean }) {
  const tr = useT();
  if (!data.length) return <NoData />;
  const Chart = area ? AreaChart : LineChart;
  return (
    <div dir="ltr"><ResponsiveContainer width="100%" height={height}>
      <Chart data={data} margin={{ left: -10, right: 10, top: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
        <XAxis dataKey={x} tick={axis} axisLine={false} tickLine={false} minTickGap={20} /><YAxis tick={axis} axisLine={false} tickLine={false} tickFormatter={compact} width={48} />
        <Tooltip {...tip} /><Legend wrapperStyle={{ fontSize: 11 }} />
        {lines.map((l, i) => area
          ? <Area key={l.key} type="monotone" dataKey={l.key} name={tr(l.label ?? l.key)} stackId="1" stroke={l.color ?? PALETTE[i]} fill={l.color ?? PALETTE[i]} fillOpacity={0.35} />
          : <Line key={l.key} type="monotone" dataKey={l.key} name={tr(l.label ?? l.key)} stroke={l.color ?? PALETTE[i]} strokeWidth={2} dot={false} strokeDasharray={l.dashed ? "5 4" : undefined} connectNulls={false} />)}
      </Chart>
    </ResponsiveContainer></div>
  );
}

export function Combo({ data, x = "name", bars, lines, height = 240 }: { data: Row[]; x?: string; bars: { key: string; label?: string; color?: string }[]; lines: { key: string; label?: string; color?: string }[]; height?: number }) {
  const tr = useT();
  if (!data.length) return <NoData />;
  return (
    <div dir="ltr"><ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ left: -10, right: 10, top: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
        <XAxis dataKey={x} tick={axis} axisLine={false} tickLine={false} /><YAxis tick={axis} axisLine={false} tickLine={false} tickFormatter={compact} width={48} />
        <Tooltip {...tip} /><Legend wrapperStyle={{ fontSize: 11 }} />
        {bars.map((b, i) => <Bar key={b.key} dataKey={b.key} name={tr(b.label ?? b.key)} fill={b.color ?? PALETTE[i]} radius={[6, 6, 0, 0]} maxBarSize={28} />)}
        {lines.map((l, i) => <Line key={l.key} type="monotone" dataKey={l.key} name={tr(l.label ?? l.key)} stroke={l.color ?? PALETTE[i + 3]} strokeWidth={2} />)}
      </ComposedChart>
    </ResponsiveContainer></div>
  );
}
