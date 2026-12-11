import { ChartColors, ChartOption } from '../../shared/ui/chart';
import { dec, formatMoney } from '../../shared/util/decimal';

/** GET /reports/sales/by/day row (reports.SalesRow). Cost and profit are absent without the permissions. */
export interface SalesDayRow {
  key: string;
  label: string;
  revenue: string;
  cost?: string | null;
  profit?: string | null;
  margin_pct?: string | null;
  share_pct: string;
}

/** GET /reports/sales/heatmap cell: ISO weekday (1 = Monday) and hour 0–23. */
export interface HeatCell {
  weekday: number;
  hour: number;
  qty: string;
  revenue: string;
  profit?: string | null;
}

export interface SalesHeatmap {
  from: string;
  to: string;
  cells: HeatCell[] | null;
  peak: HeatCell | null;
}

/** One day of the trend; days without sales are 0, so the line does not skip them. */
export interface TrendPoint {
  day: string;
  revenue: string;
  profit: string | null;
}

/** Every day from `from` to `to`, with that day's sales (0 when none). */
export function trendPoints(rows: SalesDayRow[], from: string, to: string): TrendPoint[] {
  const byDay = new Map(rows.map((r) => [r.key, r]));
  const hasProfit = rows.some((r) => r.profit !== undefined && r.profit !== null);
  const out: TrendPoint[] = [];
  const end = new Date(`${to}T00:00:00Z`);
  for (let d = new Date(`${from}T00:00:00Z`); d <= end && out.length < 400; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    const r = byDay.get(day);
    out.push({ day, revenue: r?.revenue ?? '0', profit: hasProfit ? (r?.profit ?? '0') : null });
  }
  return out;
}

/** Axis numbers: 12.5k, 1.2M. Display only. */
export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${trim(v / 1_000_000)}M`;
  if (a >= 1_000) return `${trim(v / 1_000)}k`;
  return String(Math.round(v));
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, '');
}

// ECharts draws numbers: decimal strings are converted only here, for plotting. Totals and
// tooltips use the decimal strings.
const plot = (v: string | null | undefined): number => Number(dec(v).toFixed(2));

/**
 * Daily sales line: revenue (slot 1) and, for users who may see it, profit (slot 2). One y axis:
 * both are money. Axis tooltip with both values; legend only when there are two series.
 */
export function trendOption(points: TrendPoint[], c: ChartColors, o: { rtl: boolean; revenue: string; profit: string }): ChartOption {
  const withProfit = points.some((p) => p.profit !== null);
  const line = (name: string, data: number[], color: string) => ({
    name,
    type: 'line',
    data,
    color,
    showSymbol: false,
    symbolSize: 8,
    lineStyle: { width: 2 },
    emphasis: { focus: 'series' },
  });
  return {
    textStyle: { color: c.text, fontFamily: 'inherit' },
    grid: { left: 8, right: 8, top: withProfit ? 36 : 12, bottom: 8, containLabel: true },
    legend: withProfit ? { top: 0, left: o.rtl ? 'right' : 'left', icon: 'roundRect', itemWidth: 12, itemHeight: 4, textStyle: { color: c.text } } : undefined,
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: c.muted } },
      backgroundColor: c.surface,
      borderColor: c.grid,
      textStyle: { color: c.text },
      valueFormatter: (v: unknown) => formatMoney(String(v ?? 0)),
    },
    xAxis: {
      type: 'category',
      inverse: o.rtl,
      boundaryGap: false,
      data: points.map((p) => p.day.slice(8)),
      axisLine: { lineStyle: { color: c.grid } },
      axisTick: { show: false },
      axisLabel: { color: c.muted },
    },
    yAxis: {
      type: 'value',
      position: o.rtl ? 'right' : 'left',
      splitLine: { lineStyle: { color: c.grid } },
      axisLabel: { color: c.muted, formatter: (v: number) => compact(v) },
    },
    series: [
      line(o.revenue, points.map((p) => plot(p.revenue)), c.series[0]),
      ...(withProfit ? [line(o.profit, points.map((p) => plot(p.profit)), c.series[1])] : []),
    ],
  };
}

/** Weekday × hour sales: one-hue sequential ramp, near-zero receding to the surface. */
export function heatmapOption(cells: HeatCell[], c: ChartColors, o: { rtl: boolean; weekdays: string[] }): ChartOption {
  const max = cells.reduce((m, x) => Math.max(m, plot(x.revenue)), 0);
  const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
  return {
    textStyle: { color: c.text, fontFamily: 'inherit' },
    grid: { left: 8, right: 8, top: 8, bottom: 48, containLabel: true },
    tooltip: {
      backgroundColor: c.surface,
      borderColor: c.grid,
      textStyle: { color: c.text },
      formatter: (p: { data: [number, number, number] }) => {
        const [h, d, v] = p.data;
        return `${o.weekdays[d]} ${hours[h]}:00 · ${formatMoney(String(v))}`;
      },
    },
    xAxis: {
      type: 'category',
      inverse: o.rtl,
      data: hours,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: c.muted, interval: 2 },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      position: o.rtl ? 'right' : 'left',
      data: o.weekdays,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: c.muted },
    },
    // Piecewise: one bin per ramp step, so each colour on the key is a colour on the grid.
    visualMap: {
      type: 'piecewise',
      min: 0,
      max: max || 1,
      splitNumber: c.ramp.length,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      itemWidth: 14,
      itemHeight: 10,
      itemGap: 2,
      showLabel: false,
      text: [compact(max), '0'],
      inverse: o.rtl,
      inRange: { color: c.ramp },
      textStyle: { color: c.muted },
    },
    series: [
      {
        type: 'heatmap',
        data: cells.map((x) => [x.hour, x.weekday - 1, plot(x.revenue)]),
        itemStyle: { borderColor: c.surface, borderWidth: 2, borderRadius: 2 },
        emphasis: { itemStyle: { borderColor: c.text, borderWidth: 1 } },
      },
    ],
  };
}

/** Short weekday names, Monday first, in the user's language. */
export function weekdayNames(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
}
