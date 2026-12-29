import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  SimpleChanges,
  ViewChild,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, forkJoin } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import Chart from 'chart.js/auto';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { HistoryCleanupService, MetricInterval, MetricSum } from '../history-cleanup.service';

export type PeriodKey = '24h' | '7d' | '30d';

export interface PeriodConfig {
  key: PeriodKey;
  intervalSec: number;
  points: number;
  durationMs: number;
  maxTicksLimit: number;
  labelFormat: 'time' | 'date';
}

export interface MetricData {
  key: 'process' | 'decision' | 'case' | 'batch';
  labelKey: string;
  color: string;
  iconBg: string;
  borderWidth: number;
  total: number;
  evolution: string;
  evolutionDir: 'up' | 'down' | 'same';
  points: number[];
}

export const PERIOD_CONFIGS: Record<PeriodKey, Omit<PeriodConfig, 'key'>> = {
  '24h': { intervalSec: 3600,  points: 24, durationMs: 86_400_000,    maxTicksLimit: 13, labelFormat: 'time' },
  '7d':  { intervalSec: 86400, points: 7,  durationMs: 604_800_000,   maxTicksLimit: 7,  labelFormat: 'date' },
  '30d': { intervalSec: 86400, points: 30, durationMs: 2_592_000_000, maxTicksLimit: 8,  labelFormat: 'date' },
};

const METRIC_NAMES: Record<'process' | 'decision' | 'case' | 'batch', string> = {
  process:  'history-cleanup-removed-process-instances',
  decision: 'history-cleanup-removed-decision-instances',
  case:     'history-cleanup-removed-case-instances',
  batch:    'history-cleanup-removed-batch-operations',
};

const COLORS: Record<'process' | 'decision' | 'case' | 'batch', string> = {
  process:  '#2563eb',
  decision: '#c2410c',
  case:     '#15803d',
  batch:    '#334155',
};

const ICON_BG: Record<'process' | 'decision' | 'case' | 'batch', string> = {
  process:  '#eaf1fe',
  decision: '#fff1e6',
  case:     '#ecfdf3',
  batch:    '#f1f5f9',
};

/**
 * Returns a Set of bar indices that should show an x-axis label.
 * Always includes 0 (first) and points-1 (last).
 * Intermediate slots use floor-step spacing so at most maxVisible labels appear.
 */
export function computeVisibleIndices(points: number, maxVisible: number): Set<number> {
  const s = new Set<number>();
  if (points === 0) { return s; }
  if (points <= maxVisible) {
    for (let i = 0; i < points; i++) { s.add(i); }
    return s;
  }
  s.add(0);
  s.add(points - 1);
  if (maxVisible <= 2) { return s; }
  const maxIntermediate = maxVisible - 2;
  for (let k = 1; k <= maxIntermediate; k++) {
    const idx = Math.round(k * (points - 1) / (maxIntermediate + 1));
    if (idx > 0 && idx < points - 1) { s.add(idx); }
  }
  return s;
}

export function getPeriodConfig(key: PeriodKey, now: number): {
  start: Date; end: Date; prevStart: Date; prevEnd: Date;
  intervalSec: number; points: number; firstBucketMs: number;
} {
  const cfg = PERIOD_CONFIGS[key];
  const intervalMs    = cfg.intervalSec * 1000;
  // Last bucket = the interval bucket that contains `now` (current hour / today)
  const lastBucketMs  = Math.floor(now / intervalMs) * intervalMs;
  const firstBucketMs = lastBucketMs - (cfg.points - 1) * intervalMs;
  const start     = new Date(firstBucketMs);
  const end       = new Date(lastBucketMs + intervalMs);   // exclusive, covers full current bucket
  const prevEnd   = new Date(firstBucketMs);
  const prevStart = new Date(firstBucketMs - cfg.points * intervalMs);
  return { start, end, prevStart, prevEnd, intervalSec: cfg.intervalSec, points: cfg.points, firstBucketMs };
}

export function aggregateToPoints(intervals: MetricInterval[], firstBucketMs: number, intervalSec: number, points: number): number[] {
  const byTs = new Map<number, number>();
  for (const item of intervals) {
    const ts = new Date(item.timestamp).getTime();
    byTs.set(ts, (byTs.get(ts) ?? 0) + item.value);
  }
  const result: number[] = [];
  for (let i = 0; i < points; i++) {
    const ts = firstBucketMs + i * intervalSec * 1000;
    result.push(byTs.get(ts) ?? 0);
  }
  return result;
}

interface RawMetricResult {
  processIntervals: MetricInterval[];
  decisionIntervals: MetricInterval[];
  caseIntervals: MetricInterval[];
  batchIntervals: MetricInterval[];
  processSum: MetricSum;
  decisionSum: MetricSum;
  caseSum: MetricSum;
  batchSum: MetricSum;
  processPrev: MetricSum;
  decisionPrev: MetricSum;
  casePrev: MetricSum;
  batchPrev: MetricSum;
}

export function computeEvolution(curr: number, prev: number, periodLabel: string, translate: (key: string, params?: Record<string, string>) => string): string {
  if (prev === 0 && curr === 0) {
    return translate('cockpit.historyCleanup.removedData.evolution.same', { period: periodLabel });
  }
  if (prev === 0 && curr > 0) {
    return translate('cockpit.historyCleanup.removedData.evolution.newPeriod');
  }
  const pct = Math.round(Math.abs((curr - prev) / prev) * 100);
  if (curr > prev) {
    return translate('cockpit.historyCleanup.removedData.evolution.up', { pct: String(pct), period: periodLabel });
  }
  if (curr < prev) {
    return translate('cockpit.historyCleanup.removedData.evolution.down', { pct: String(pct), period: periodLabel });
  }
  return translate('cockpit.historyCleanup.removedData.evolution.same', { period: periodLabel });
}

export function formatHour(d: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale || 'en-US', { hour: 'numeric' }).format(d);
}

export function buildTooltipTitle(
  index: number,
  firstBucketMs: number,
  intervalSec: number,
  format: 'time' | 'date',
  locale: string,
  nowLabel: string,
  now = Date.now()
): string {
  const intervalMs = intervalSec * 1000;
  const bucketStartMs = firstBucketMs + index * intervalMs;
  const d = new Date(bucketStartMs);
  const fmtLocale = locale || 'en-US';

  if (format === 'date') {
    return d.toLocaleDateString(fmtLocale, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  const startLabel = formatHour(d, fmtLocale);
  const currentBucketStart = Math.floor(now / intervalMs) * intervalMs;
  if (bucketStartMs === currentBucketStart) {
    return `${startLabel} – ${nowLabel}`;
  }
  const endD = new Date(bucketStartMs + intervalMs);
  return `${startLabel} – ${formatHour(endD, fmtLocale)}`;
}

function buildChartLabels(firstBucketMs: number, intervalSec: number, points: number, format: 'time' | 'date', locale: string): string[] {
  const labels: string[] = [];
  for (let i = 0; i < points; i++) {
    const ts = firstBucketMs + i * intervalSec * 1000;
    const d = new Date(ts);
    if (format === 'time') {
      labels.push(formatHour(d, locale));
    } else {
      labels.push(d.toLocaleDateString(locale || 'en-US', { month: 'short', day: 'numeric' }));
    }
  }
  return labels;
}

@Component({
  selector: 'app-removed-data-card',
  standalone: true,
  imports: [CommonModule, TranslatePipe],
  templateUrl: './removed-data-card.html',
  styleUrl: './removed-data-card.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RemovedDataCardComponent implements OnInit, OnChanges, OnDestroy {
  @ViewChild('chartCanvas') chartCanvas?: ElementRef<HTMLCanvasElement>;
  @Input() reloadToken = 0;

  private svc       = inject(HistoryCleanupService);
  private cdr       = inject(ChangeDetectorRef);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  private chart: Chart | null = null;
  private drawTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  // Shared with the ticks.callback arrow function (updated before every chart.update())
  private chartLabels: string[] = [];
  private chartVisibleIndices = new Set<number>();

  private rawResult: RawMetricResult | null = null;
  private rawCfg: { firstBucketMs: number; intervalSec: number; periodCfg: Omit<PeriodConfig, 'key'> } | null = null;

  private reload$ = new Subject<void>();

  activePeriod: PeriodKey = '24h';
  loading = false;
  metricsDisabled = false;
  loadError = false;
  metrics: MetricData[] = [];
  allZero = true;

  readonly periods: PeriodKey[] = ['24h', '7d', '30d'];

  get chartAriaLabel(): string {
    const periodAria = this.translate.instant(`cockpit.historyCleanup.removedData.chart.aria.period.${this.activePeriod}`);
    const p = this.metrics.find(m => m.key === 'process')?.total ?? 0;
    const d = this.metrics.find(m => m.key === 'decision')?.total ?? 0;
    const c = this.metrics.find(m => m.key === 'case')?.total ?? 0;
    const b = this.metrics.find(m => m.key === 'batch')?.total ?? 0;
    return this.translate.instant('cockpit.historyCleanup.removedData.chart.aria', {
      period: periodAria,
      process: String(p),
      decision: String(d),
      case: String(c),
      batch: String(b)
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['reloadToken'] && !changes['reloadToken'].firstChange) {
      this.reload$.next();
    }
  }

  ngOnInit(): void {
    this.reload$.pipe(
      switchMap(() => {
        this.loading = true;
        this.metricsDisabled = false;
        this.loadError = false;
        this.cdr.markForCheck();

        const now = Date.now();
        const cfg = getPeriodConfig(this.activePeriod, now);
        const periodCfg = PERIOD_CONFIGS[this.activePeriod];
        const keys: Array<'process' | 'decision' | 'case' | 'batch'> = ['process', 'decision', 'case', 'batch'];

        const intervalCalls: Record<string, ReturnType<typeof this.svc.getMetricIntervals>> = {};
        const sumCalls: Record<string, ReturnType<typeof this.svc.getMetricSum>> = {};
        const prevSumCalls: Record<string, ReturnType<typeof this.svc.getMetricSum>> = {};

        for (const k of keys) {
          const name = METRIC_NAMES[k];
          intervalCalls[k] = this.svc.getMetricIntervals(name, cfg.start, cfg.end, cfg.intervalSec, periodCfg.points);
          sumCalls[k] = this.svc.getMetricSum(name, cfg.start, cfg.end);
          prevSumCalls[k] = this.svc.getMetricSum(name, cfg.prevStart, cfg.prevEnd);
        }

        return forkJoin({
          processIntervals: intervalCalls['process'],
          decisionIntervals: intervalCalls['decision'],
          caseIntervals:     intervalCalls['case'],
          batchIntervals:    intervalCalls['batch'],
          processSum:  sumCalls['process'],
          decisionSum: sumCalls['decision'],
          caseSum:     sumCalls['case'],
          batchSum:    sumCalls['batch'],
          processPrev:  prevSumCalls['process'],
          decisionPrev: prevSumCalls['decision'],
          casePrev:     prevSumCalls['case'],
          batchPrev:    prevSumCalls['batch'],
        }).pipe(
          catchError((err: any) => {
            const isMetricsOff = err?.status === 500 && err?.error?.type === 'NullPointerException';
            this.metricsDisabled = isMetricsOff;
            this.loadError = !isMetricsOff;
            this.loading = false;
            this.cdr.markForCheck();
            return EMPTY;
          })
        );
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(result => {
      const now = Date.now();
      const cfg = getPeriodConfig(this.activePeriod, now);
      const periodCfg = PERIOD_CONFIGS[this.activePeriod];

      this.rawResult = result;
      this.rawCfg = { firstBucketMs: cfg.firstBucketMs, intervalSec: cfg.intervalSec, periodCfg };

      this.buildMetrics(result, cfg.firstBucketMs, cfg.intervalSec, periodCfg);
      this.allZero = this.metrics.every(m => m.total === 0);
      this.loading = false;
      this.cdr.markForCheck();

      this.scheduleChartUpdate(cfg.firstBucketMs, cfg.intervalSec, periodCfg);
    });

    this.translate.currentLang$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.rawResult || !this.rawCfg) return;
        const { firstBucketMs, intervalSec, periodCfg } = this.rawCfg;
        this.buildMetrics(this.rawResult, firstBucketMs, intervalSec, periodCfg);
        this.allZero = this.metrics.every(m => m.total === 0);
        this.chartLabels = buildChartLabels(firstBucketMs, intervalSec, periodCfg.points, periodCfg.labelFormat, this.translate.locale);
        if (this.chart) {
          this.chart.data.labels = this.chartLabels;
          this.chart.data.datasets = this.metrics
            .filter(m => m.points.some(v => v !== 0))
            .map(m => ({
              label: this.translate.instant(m.labelKey),
              data: m.points,
              backgroundColor: m.color,
              borderRadius: 4,
              borderWidth: 0,
            })) as never[];
          this.chart.update('none');
        }
        this.cdr.markForCheck();
      });

    this.reload$.next();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.drawTimer) {
      clearTimeout(this.drawTimer);
    }
    this.chart?.destroy();
    this.chart = null;
  }

  setPeriod(period: PeriodKey): void {
    if (period === this.activePeriod) { return; }
    this.activePeriod = period;
    this.reload$.next();
  }

  retry(): void {
    this.reload$.next();
  }

  private buildMetrics(result: RawMetricResult, firstBucketMs: number, intervalSec: number, periodCfg: Omit<PeriodConfig, 'key'>): void {
    const periodLabel = this.translate.instant(`cockpit.historyCleanup.removedData.evolution.period.${this.activePeriod}`);
    const build = (
      key: 'process' | 'decision' | 'case' | 'batch',
      intervals: MetricInterval[],
      sum: MetricSum,
      prev: MetricSum
    ): MetricData => ({
      key,
      labelKey: `cockpit.historyCleanup.removedData.metric.${key}`,
      color: COLORS[key],
      iconBg: ICON_BG[key],
      borderWidth: key === 'process' ? 2.5 : 2,
      total: sum.result,
      evolution: computeEvolution(sum.result, prev.result, periodLabel, (k, p) => this.translate.instant(k, p)),
      evolutionDir: sum.result > prev.result ? 'up' : sum.result < prev.result ? 'down' : 'same',
      points: aggregateToPoints(intervals, firstBucketMs, intervalSec, periodCfg.points),
    });
    this.metrics = [
      build('process',  result.processIntervals,  result.processSum,  result.processPrev),
      build('decision', result.decisionIntervals, result.decisionSum, result.decisionPrev),
      build('case',     result.caseIntervals,     result.caseSum,     result.casePrev),
      build('batch',    result.batchIntervals,    result.batchSum,    result.batchPrev),
    ];
  }

  private scheduleChartUpdate(firstBucketMs: number, intervalSec: number, periodCfg: Omit<PeriodConfig, 'key'>): void {
    if (this.drawTimer) {
      clearTimeout(this.drawTimer);
    }
    this.drawTimer = setTimeout(() => {
      this.drawTimer = null;
      this.updateChart(firstBucketMs, intervalSec, periodCfg);
    });
  }

  private updateChart(firstBucketMs: number, intervalSec: number, periodCfg: Omit<PeriodConfig, 'key'>): void {
    if (this.destroyed) { return; }
    const canvas = this.chartCanvas?.nativeElement;
    if (!canvas) { return; }
    const ctx = canvas.getContext('2d');
    if (!ctx) { return; }

    // Update shared state read by the ticks.callback arrow function
    this.chartLabels = buildChartLabels(firstBucketMs, intervalSec, periodCfg.points, periodCfg.labelFormat, this.translate.locale);
    this.chartVisibleIndices = computeVisibleIndices(periodCfg.points, periodCfg.maxTicksLimit);

    // Series entirely at zero are not drawn
    const datasets = this.metrics
      .filter(m => m.points.some(v => v !== 0))
      .map(m => ({
        label: this.translate.instant(m.labelKey),
        data: m.points,
        backgroundColor: m.color,
        borderRadius: 4,
        borderWidth: 0,
      }));

    if (this.chart && this.chart.canvas !== canvas) {
      this.chart.destroy();
      this.chart = null;
    }

    if (this.chart) {
      this.chart.data.labels = this.chartLabels;
      this.chart.data.datasets = datasets as never[];
      this.chart.update('none');
      return;
    }

    this.chart = new Chart(ctx, {
      type: 'bar',
      data: { labels: this.chartLabels, datasets: datasets as never[] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: 'index',
            intersect: false,
            filter: (item: { parsed: { y: number } }) => item.parsed.y !== 0,
            callbacks: {
              title: (items: { dataIndex: number }[]) => {
                if (!items.length || !this.rawCfg) return '';
                const { firstBucketMs, intervalSec, periodCfg } = this.rawCfg;
                return buildTooltipTitle(
                  items[0].dataIndex,
                  firstBucketMs,
                  intervalSec,
                  periodCfg.labelFormat,
                  this.translate.locale,
                  this.translate.instant('cockpit.historyCleanup.removedData.chart.tooltip.now')
                );
              }
            }
          },
        },
        scales: {
          x: {
            border: { display: false },
            grid: { display: false },
            ticks: {
              autoSkip: false,
              maxRotation: 0,
              font: { size: 11 },
              // Arrow function closes over `this` (component): reads updated member vars
              callback: (_v: string | number, index: number): string | null => {
                return this.chartVisibleIndices.has(index) ? (this.chartLabels[index] ?? null) : null;
              }
            }
          },
          y: {
            border: { display: false },
            beginAtZero: true,
            min: 0,
            grid: { color: '#eef1f5' },
            ticks: {
              count: 3,
              precision: 0,
              font: { size: 11 },
            }
          }
        }
      }
    } as never);
  }
}
