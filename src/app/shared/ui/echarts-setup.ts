/**
 * The parts of ECharts the app uses, registered once. Only this module imports echarts, and only
 * through `import('./echarts-setup')` in ChartComponent, so echarts lands in a lazy chunk that is
 * loaded the first time a chart is shown (never in the initial bundle). Named imports keep it
 * tree-shaken: add a chart type or component here when a screen needs it.
 */
import { HeatmapChart, LineChart } from 'echarts/charts';
// The plain legend and the piecewise visual map are the small variants (no scrolling legend, no slider).
import { GridComponent, LegendPlainComponent, TooltipComponent, VisualMapPiecewiseComponent } from 'echarts/components';
import { init, use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';

use([LineChart, HeatmapChart, GridComponent, LegendPlainComponent, TooltipComponent, VisualMapPiecewiseComponent, CanvasRenderer]);

export { init };
