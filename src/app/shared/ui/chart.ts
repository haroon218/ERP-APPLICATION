import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';
import { ThemeService } from '../../core/theme/theme.service';

/** An ECharts option object. The type is erased at build time; echarts itself loads lazily. */
export type ChartOption = EChartsCoreOption;

/**
 * Chart colours (docs/18 data-viz): categorical slots 1–2 and a one-hue sequential ramp, each
 * stepped separately for the light and the dark surface. Validated with the dataviz palette
 * checks: blue/orange pass CVD and normal-vision separation in both modes; the light orange is
 * under 3:1 on white, so a chart using it also offers a table view.
 */
export interface ChartColors {
  series: [string, string];
  /** Sequential ramp, low → high (heatmaps). */
  ramp: string[];
  text: string;
  muted: string;
  grid: string;
  surface: string;
}

export const CHART_COLORS: Record<'light' | 'dark', ChartColors> = {
  light: {
    series: ['#257de0', '#f47230'],
    ramp: ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
    text: '#1a2029',
    muted: '#5a6472',
    grid: '#e1e5eb',
    surface: '#ffffff',
  },
  dark: {
    series: ['#338ced', '#e76624'],
    ramp: ['#0e3d7e', '#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'],
    text: '#e8ecf1',
    muted: '#a3adba',
    grid: '#2b323c',
    surface: '#171b21',
  },
};

type Init = (el: HTMLElement, theme?: string | object | null, opts?: { renderer?: 'canvas' | 'svg' }) => EChartsType;
let loader: Promise<Init> | null = null;

/** Loads echarts (once) from its own lazy chunk. */
export function loadCharts(): Promise<Init> {
  return (loader ??= import('./echarts-setup').then((m) => m.init as unknown as Init));
}

/**
 * Thin ECharts wrapper: `<erp-chart [option]="opt" height="280px" label="Sales by day" />`.
 * Builds the chart after the first render, applies option changes, follows the container's size
 * and disposes on destroy. The host is role="img" with the label; give the data as a table too.
 */
@Component({
  selector: 'erp-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #host class="chart" role="img" [attr.aria-label]="label() || null" [style.block-size]="height()"></div>
    @if (failed()) {
      <p class="failed">{{ failedText() }}</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .chart {
      inline-size: 100%;
    }
    .failed {
      margin: 0;
      color: var(--text-muted);
      font-size: 13px;
    }
  `,
})
export class ChartComponent {
  readonly option = input.required<ChartOption>();
  readonly height = input('280px');
  readonly label = input('');
  readonly failedText = input('The chart could not be drawn.');

  protected readonly failed = signal(false);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private readonly theme = inject(ThemeService);
  private readonly chart = signal<EChartsType | null>(null);

  constructor() {
    const destroyRef = inject(DestroyRef);
    let observer: ResizeObserver | null = null;
    let destroyed = false;
    afterNextRender(() => {
      loadCharts()
        .then((init) => {
          if (destroyed) return;
          const el = this.host().nativeElement;
          const chart = init(el, null, { renderer: 'canvas' });
          this.chart.set(chart);
          if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(() => chart.resize());
            observer.observe(el);
          }
        })
        .catch(() => this.failed.set(true));
    });
    effect(() => {
      const chart = this.chart();
      const option = this.option();
      this.theme.mode();
      chart?.setOption(option, { notMerge: true });
    });
    destroyRef.onDestroy(() => {
      destroyed = true;
      observer?.disconnect();
      this.chart()?.dispose();
    });
  }
}
