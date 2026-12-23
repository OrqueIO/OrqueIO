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

export function getPeriodConfig(key: PeriodKey, now: number): {
  start: Date; end: Date; prevStart: Date; prevEnd: Date;
  intervalSec: number; points: number; firstBucketMs: number;
} {
  const cfg = PERIOD_CONFIGS[key];
  const firstBucketMs = Math.floor((now - cfg.durationMs) / (cfg.intervalSec * 1000)) * (cfg.intervalSec * 1000);
  const start    = new Date(firstBucketMs);
  const end      = new Date(firstBucketMs + cfg.durationMs);
  const prevEnd  = new Date(firstBucketMs);
  const prevStart = new Date(firstBucketMs - cfg.durationMs);
  return { start, end, prevStart, prevEnd, intervalSec: cfg.intervalSec, points: cfg.points, firstBucketMs };
}

export function aggregateToPoints(intervals: MetricInterval[], firstBucketMs: number, intervalSec: number, points: number): number[] {
  // Sum values for each timestamp (handles multiple reporters)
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

function buildChartLabels(firstBucketMs: number, intervalSec: number, points: number, format: 'time' | 'date', locale: string): string[] {
  const labels: string[] = [];
  for (let i = 0; i < points; i++) {
    const ts = firstBucketMs + i * intervalSec * 1000;
    const d = new Date(ts);
    if (format === 'time') {
      labels.push(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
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

  private reload$ = new Subject<void>();

  activePeriod: PeriodKey = '24h';
  loading = false;
  error = false;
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
        this.error = false;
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
          catchError(() => {
            this.error = true;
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
      const periodLabel = this.translate.instant(`cockpit.historyCleanup.removedData.evolution.period.${this.activePeriod}`);

      const buildMetric = (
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
        points: aggregateToPoints(intervals, cfg.firstBucketMs, cfg.intervalSec, periodCfg.points),
      });

      this.metrics = [
        buildMetric('process',  result.processIntervals,  result.processSum,  result.processPrev),
        buildMetric('decision', result.decisionIntervals, result.decisionSum, result.decisionPrev),
        buildMetric('case',     result.caseIntervals,     result.caseSum,     result.casePrev),
        buildMetric('batch',    result.batchIntervals,    result.batchSum,    result.batchPrev),
      ];
      this.allZero = this.metrics.every(m => m.total === 0);
      this.loading = false;
      this.cdr.markForCheck();

      this.scheduleChartUpdate(cfg.firstBucketMs, cfg.intervalSec, periodCfg);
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

    const labels = buildChartLabels(firstBucketMs, intervalSec, periodCfg.points, periodCfg.labelFormat, this.translate.locale);
    const datasets = this.metrics.map(m => ({
      label: this.translate.instant(m.labelKey),
      data: m.points,
      borderColor: m.color,
      backgroundColor: m.key === 'process' ? 'rgba(37,99,235,0.08)' : 'transparent',
      fill: m.key === 'process' ? 'origin' as const : (false as const),
      borderWidth: m.borderWidth,
      pointRadius: 0,
      tension: 0,
      cubicInterpolationMode: 'default' as const,
    }));

    if (this.chart && this.chart.canvas !== canvas) {
      this.chart.destroy();
      this.chart = null;
    }

    if (this.chart) {
      this.chart.data.labels = labels;
      this.chart.data.datasets.forEach((ds, i) => {
        ds.data = datasets[i].data;
      });
      this.chart.update('none');
      return;
    }

    this.chart = new Chart(ctx, {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { mode: 'index', intersect: false },
        },
        scales: {
          x: {
            border: { display: false },
            grid: { display: false },
            ticks: {
              maxTicksLimit: periodCfg.maxTicksLimit,
              maxRotation: 0,
              font: { size: 11 },
            }
          },
          y: {
            border: { display: false },
            beginAtZero: true,
            grid: { color: '#eef1f5' },
            ticks: {
              count: 3,
              precision: 0,
              font: { size: 11 },
            }
          }
        }
      }
    });
  }
}
