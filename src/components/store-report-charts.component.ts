import {
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  afterNextRender,
  effect,
  inject,
  input,
  signal,
  untracked
} from '@angular/core';
import { CommonModule } from '@angular/common';
import * as d3 from 'd3';
import { MonthlyChartItem, UtilityType } from '../models';

@Component({
  selector: 'app-store-report-charts',
  standalone: true,
  imports: [CommonModule],
  template: `
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        <!-- Consumption Chart Card -->
        <div class="bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-md border border-slate-100 dark:border-slate-800 flex flex-col transition-colors">
          <div class="flex justify-between items-center mb-6">
            <div>
              <h3 class="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
                <span class="w-2.5 h-6 rounded bg-slate-400" [class]="utilityColorBg()"></span>
                Histórico de Consumo ({{ unit() }})
              </h3>
              <p class="text-xs text-slate-400 dark:text-slate-500 mt-0.5">Pontos com anel colorido indicam desvios da média</p>
            </div>
            <div class="flex items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span class="inline-block w-3 h-0.5 border-t-2 border-dashed border-slate-400"></span>
              <span>Linha de Média</span>
            </div>
          </div>

          <div class="relative w-full h-80 bg-slate-50/50 dark:bg-slate-950/60 rounded-2xl border border-slate-100/40 dark:border-slate-800/60 flex items-center justify-center overflow-hidden">
            @if (chartData().length === 0) {
              <div class="text-slate-400 dark:text-slate-500 text-sm italic py-12 flex flex-col items-center gap-2">
                <span>📭</span>
                <span>Nenhum consumo registrado neste período</span>
              </div>
            }
            <div #consumptionChartContainer class="w-full h-full"></div>
          </div>
        </div>

        <!-- Cost Chart Card -->
        <div class="bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-md border border-slate-100 dark:border-slate-800 flex flex-col transition-colors">
          <div class="flex justify-between items-center mb-6">
            <div>
              <h3 class="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
                <span class="w-2.5 h-6 rounded bg-emerald-500"></span>
                Histórico de Custo (R$)
              </h3>
              <p class="text-xs text-slate-400 dark:text-slate-500 mt-0.5">Valor faturado proporcional ao consumo</p>
            </div>
            <span class="text-xs font-medium text-slate-400 dark:text-slate-500">valor proporcional</span>
          </div>

          <div class="relative w-full h-80 bg-slate-50/50 dark:bg-slate-950/60 rounded-2xl border border-slate-100/40 dark:border-slate-800/60 flex items-center justify-center overflow-hidden">
            @if (chartData().length === 0) {
              <div class="text-slate-400 dark:text-slate-500 text-sm italic py-12 flex flex-col items-center gap-2">
                <span>📭</span>
                <span>Nenhum gasto registrado neste período</span>
              </div>
            }
            <div #costChartContainer class="w-full h-full"></div>
          </div>
        </div>

      </div>
  `
})
export class StoreReportChartsComponent {
  private destroyRef = inject(DestroyRef);

  chartData = input.required<MonthlyChartItem[]>();
  unit = input.required<string>();
  utility = input.required<UtilityType>();
  avgConsumption = input.required<number>();
  utilityColorBg = input.required<string>();
  isDarkMode = input.required<boolean>();

  @ViewChild('consumptionChartContainer') consumptionChartRef?: ElementRef<HTMLDivElement>;
  @ViewChild('costChartContainer') costChartRef?: ElementRef<HTMLDivElement>;

  private viewReady = signal(false);
  private renderTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    afterNextRender(() => {
      this.viewReady.set(true);
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', this.onResize);
        this.destroyRef.onDestroy(() => window.removeEventListener('resize', this.onResize));
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.renderTimer) {
        clearTimeout(this.renderTimer);
        this.renderTimer = null;
      }
    });

    effect((onCleanup) => {
      const ready = this.viewReady();
      if (!ready) return;

      this.chartData();
      this.utility();
      this.avgConsumption();
      this.isDarkMode();

      untracked(() => {
        if (this.renderTimer) {
          clearTimeout(this.renderTimer);
        }
        this.renderTimer = setTimeout(() => {
          this.renderTimer = null;
          this.renderConsumptionChart();
          this.renderCostChart();
        }, 50);
      });

      onCleanup(() => {
        if (this.renderTimer) {
          clearTimeout(this.renderTimer);
          this.renderTimer = null;
        }
      });
    });
  }

  onResize = () => {
    if (this.viewReady()) {
      this.renderConsumptionChart();
      this.renderCostChart();
    }
  };

  getConsumptionSvg(): SVGElement | undefined {
    return this.consumptionChartRef?.nativeElement?.querySelector('svg') ?? undefined;
  }

  getCostSvg(): SVGElement | undefined {
    return this.costChartRef?.nativeElement?.querySelector('svg') ?? undefined;
  }

  renderConsumptionChart(): void {
    if (!this.consumptionChartRef) return;
    const element = this.consumptionChartRef.nativeElement;
    d3.select(element).selectAll('*').remove();

    const data = this.chartData();
    if (data.length === 0) return;

    const isDark = this.isDarkMode();
    const margin = { top: 30, right: 30, bottom: 40, left: 55 };
    const width = element.clientWidth - margin.left - margin.right;
    const height = element.clientHeight - margin.top - margin.bottom;

    if (width <= 0 || height <= 0) return;

    const svg = d3.select(element)
      .append('svg')
      .attr('width', width + margin.left + margin.right)
      .attr('height', height + margin.top + margin.bottom)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scalePoint()
      .range([0, width])
      .domain(data.map(d => d.monthLabel))
      .padding(0.4);

    const xAxisG = svg.append('g')
      .attr('transform', `translate(0,${height})`)
      .call(d3.axisBottom(x));

    xAxisG.selectAll('text')
      .style('opacity', isDark ? 0.9 : 0.7)
      .style('font-size', '10px')
      .style('font-weight', '500')
      .style('fill', isDark ? '#94a3b8' : '#64748b');

    xAxisG.selectAll('.domain, .tick line')
      .style('stroke', isDark ? '#334155' : '#cbd5e1');

    const maxVal = (d3.max(data, (d: MonthlyChartItem) => d.consumption) as number) || 100;
    const y = d3.scaleLinear()
      .domain([0, maxVal * 1.2])
      .range([height, 0]);

    const yAxisG = svg.append('g')
      .call(d3.axisLeft(y).ticks(5).tickFormat((d: d3.NumberValue) => `${d}`));

    yAxisG.selectAll('text')
      .style('opacity', isDark ? 0.9 : 0.7)
      .style('font-size', '10px')
      .style('fill', isDark ? '#94a3b8' : '#64748b');

    yAxisG.selectAll('.domain, .tick line')
      .style('stroke', isDark ? '#334155' : '#cbd5e1');

    const gridG = svg.append('g')
      .attr('class', 'grid')
      .attr('opacity', isDark ? 0.15 : 0.08)
      .call(d3.axisLeft(y).tickSize(-width).tickFormat(() => ''));

    gridG.selectAll('line')
      .style('stroke', isDark ? '#475569' : '#cbd5e1');
    gridG.select('.domain').remove();

    const avg = this.avgConsumption();
    const unitLabel = this.unit();
    if (avg > 0 && avg < maxVal * 1.2) {
      const avgY = y(avg);
      svg.append('line')
        .attr('x1', 0)
        .attr('x2', width)
        .attr('y1', avgY)
        .attr('y2', avgY)
        .attr('stroke', isDark ? '#94a3b8' : '#64748b')
        .attr('stroke-dasharray', '5,4')
        .attr('stroke-width', 1.5)
        .attr('opacity', 0.8);

      svg.append('text')
        .attr('x', width)
        .attr('y', avgY - 6)
        .attr('text-anchor', 'end')
        .text(`Média: ${avg.toFixed(1)} ${unitLabel}`)
        .style('font-size', '10px')
        .style('font-weight', 'bold')
        .style('fill', isDark ? '#cbd5e1' : '#64748b');
    }

    const area = d3.area<MonthlyChartItem>()
      .x((d: MonthlyChartItem) => x(d.monthLabel)!)
      .y0(height)
      .y1((d: MonthlyChartItem) => y(d.consumption))
      .curve(d3.curveMonotoneX);

    let gradientStart = '#f59e0b';
    const gradientStop = isDark ? '#020617' : '#ffffff';

    if (this.utility() === 'agua') {
      gradientStart = '#3b82f6';
    } else if (this.utility() === 'gas') {
      gradientStart = '#ef4444';
    }

    const defs = svg.append('defs');
    const linearGradient = defs.append('linearGradient')
      .attr('id', 'consumption-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');

    linearGradient.append('stop')
      .attr('offset', '0%')
      .attr('stop-color', gradientStart)
      .attr('stop-opacity', isDark ? 0.4 : 0.45);

    linearGradient.append('stop')
      .attr('offset', '100%')
      .attr('stop-color', gradientStop)
      .attr('stop-opacity', 0.0);

    svg.append('path')
      .datum(data)
      .attr('fill', 'url(#consumption-grad)')
      .attr('d', area);

    const line = d3.line<MonthlyChartItem>()
      .x((d: MonthlyChartItem) => x(d.monthLabel)!)
      .y((d: MonthlyChartItem) => y(d.consumption))
      .curve(d3.curveMonotoneX);

    svg.append('path')
      .datum(data)
      .attr('fill', 'none')
      .attr('stroke', gradientStart)
      .attr('stroke-width', 2.5)
      .attr('d', line);

    svg.selectAll('.alertRing')
      .data(data.filter(d => d.alertLevel === 'critical' || d.alertLevel === 'warning'))
      .enter()
      .append('circle')
      .attr('cx', (d: MonthlyChartItem) => x(d.monthLabel)!)
      .attr('cy', (d: MonthlyChartItem) => y(d.consumption)!)
      .attr('r', 9)
      .attr('fill', 'none')
      .attr('stroke', (d: MonthlyChartItem) => d.alertLevel === 'critical' ? '#e11d48' : '#f59e0b')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '3,2')
      .attr('opacity', 0.85);

    svg.selectAll('.dataPoint')
      .data(data)
      .enter()
      .append('circle')
      .attr('cx', (d: MonthlyChartItem) => x(d.monthLabel)!)
      .attr('cy', (d: MonthlyChartItem) => y(d.consumption)!)
      .attr('r', (d: MonthlyChartItem) => d.alertLevel === 'critical' ? 6 : 4.5)
      .attr('fill', (d: MonthlyChartItem) => d.alertLevel === 'critical' ? '#e11d48' : d.alertLevel === 'warning' ? '#f59e0b' : (isDark ? '#0f172a' : '#ffffff'))
      .attr('stroke', (d: MonthlyChartItem) => d.alertLevel === 'critical' ? '#9f1239' : gradientStart)
      .attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('mouseover', function (this: SVGCircleElement, _e: MouseEvent, d: MonthlyChartItem) {
        d3.select(this).attr('r', 7.5);

        const tipText = `${d.consumption.toFixed(1)} ${unitLabel} (${d.diffFromAvgPct >= 0 ? '+' : ''}${d.diffFromAvgPct.toFixed(0)}% vs média)`;
        svg.select(`#ctooltip-${d.key}`).remove();
        svg.append('text')
          .attr('id', `ctooltip-${d.key}`)
          .attr('x', x(d.monthLabel)!)
          .attr('y', y(d.consumption) - 14)
          .attr('text-anchor', 'middle')
          .text(tipText)
          .style('font-size', '11px')
          .style('font-weight', 'bold')
          .style('fill', d.alertLevel === 'critical' ? '#e11d48' : (isDark ? '#f1f5f9' : '#334155'));
      })
      .on('mouseout', function (this: SVGCircleElement, _e: MouseEvent, d: MonthlyChartItem) {
        d3.select(this).attr('r', d.alertLevel === 'critical' ? 6 : 4.5);
        d3.select(`#ctooltip-${d.key}`).remove();
      });

    if (data.length <= 12) {
      svg.selectAll('.text-value')
        .data(data)
        .enter()
        .append('text')
        .attr('x', (d: MonthlyChartItem) => x(d.monthLabel)!)
        .attr('y', (d: MonthlyChartItem) => y(d.consumption) - 9)
        .attr('text-anchor', 'middle')
        .text((d: MonthlyChartItem) => `${Math.round(d.consumption)}`)
        .style('font-size', '9px')
        .style('font-weight', 'bold')
        .style('fill', (d: MonthlyChartItem) => d.alertLevel === 'critical' ? '#e11d48' : (isDark ? '#94a3b8' : '#64748b'));
    }
  }

  renderCostChart(): void {
    if (!this.costChartRef) return;
    const element = this.costChartRef.nativeElement;
    d3.select(element).selectAll('*').remove();

    const data = this.chartData();
    if (data.length === 0) return;

    const isDark = this.isDarkMode();
    const margin = { top: 30, right: 30, bottom: 40, left: 60 };
    const width = element.clientWidth - margin.left - margin.right;
    const height = element.clientHeight - margin.top - margin.bottom;

    if (width <= 0 || height <= 0) return;

    const svg = d3.select(element)
      .append('svg')
      .attr('width', width + margin.left + margin.right)
      .attr('height', height + margin.top + margin.bottom)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleBand()
      .range([0, width])
      .domain(data.map(d => d.monthLabel))
      .padding(0.35);

    const xAxisG = svg.append('g')
      .attr('transform', `translate(0,${height})`)
      .call(d3.axisBottom(x));

    xAxisG.selectAll('text')
      .style('opacity', isDark ? 0.9 : 0.7)
      .style('font-size', '10px')
      .style('fill', isDark ? '#94a3b8' : '#64748b');

    xAxisG.selectAll('.domain, .tick line')
      .style('stroke', isDark ? '#334155' : '#cbd5e1');

    const maxVal = (d3.max(data, (d: MonthlyChartItem) => d.cost) as number) || 1000;
    const y = d3.scaleLinear()
      .domain([0, maxVal * 1.15])
      .range([height, 0]);

    const yAxisG = svg.append('g')
      .call(d3.axisLeft(y).ticks(5).tickFormat((d: d3.NumberValue) => `R$${d}`));

    yAxisG.selectAll('text')
      .style('opacity', isDark ? 0.9 : 0.7)
      .style('font-size', '10px')
      .style('fill', isDark ? '#94a3b8' : '#64748b');

    yAxisG.selectAll('.domain, .tick line')
      .style('stroke', isDark ? '#334155' : '#cbd5e1');

    const gridG = svg.append('g')
      .attr('class', 'grid')
      .attr('opacity', isDark ? 0.15 : 0.08)
      .call(d3.axisLeft(y).tickSize(-width).tickFormat(() => ''));

    gridG.selectAll('line')
      .style('stroke', isDark ? '#475569' : '#cbd5e1');
    gridG.select('.domain').remove();

    svg.selectAll('mybar')
      .data(data)
      .enter()
      .append('rect')
      .attr('x', (d: MonthlyChartItem) => x(d.monthLabel)!)
      .attr('y', (d: MonthlyChartItem) => y(d.cost))
      .attr('width', x.bandwidth())
      .attr('height', (d: MonthlyChartItem) => height - y(d.cost))
      .attr('fill', '#10b981')
      .attr('rx', 4)
      .attr('opacity', isDark ? 0.9 : 0.8)
      .on('mouseover', function (this: SVGRectElement) {
        d3.select(this)
          .transition()
          .duration(150)
          .attr('opacity', 1.0);
      })
      .on('mouseout', function (this: SVGRectElement) {
        d3.select(this)
          .transition()
          .duration(150)
          .attr('opacity', isDark ? 0.9 : 0.8);
      });

    svg.selectAll('.text-cost-val')
      .data(data)
      .enter()
      .append('text')
      .attr('x', (d: MonthlyChartItem) => x(d.monthLabel)! + x.bandwidth() / 2)
      .attr('y', (d: MonthlyChartItem) => y(d.cost) - 8)
      .attr('text-anchor', 'middle')
      .text((d: MonthlyChartItem) => `R$${Math.round(d.cost)}`)
      .style('font-size', '9px')
      .style('font-weight', 'bold')
      .style('fill', isDark ? '#cbd5e1' : '#475569');
  }
}
