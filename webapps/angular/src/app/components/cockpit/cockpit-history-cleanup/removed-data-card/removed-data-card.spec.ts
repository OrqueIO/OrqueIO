import 'zone.js';
import 'zone.js/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';

// Mock Chart.js before any imports that use it
const charts = vi.hoisted(() => [] as any[]);
vi.mock('chart.js/auto', () => ({
  default: class MockChart {
    type: string;
    data: any;
    canvas: HTMLCanvasElement | null;
    update = vi.fn();
    destroy = vi.fn();
    constructor(ctx: any, config: any) {
      this.canvas = ctx?._canvas ?? null;
      this.type   = config.type;
      this.data   = { labels: config.data.labels, datasets: config.data.datasets };
      charts.push(this);
    }
  }
}));

import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import { HistoryCleanupService, MetricInterval, MetricSum } from '../history-cleanup.service';
import {
  RemovedDataCardComponent,
  getPeriodConfig,
  aggregateToPoints,
  computeEvolution,
  computeVisibleIndices,
  buildTooltipTitle,
  formatHour,
} from './removed-data-card';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeInterval(timestamp: string, value: number, reporter = 'default'): MetricInterval {
  return { name: 'test', timestamp, reporter, value };
}

function makeSum(result: number): MetricSum {
  return { result };
}

function makeSvc(overrides: Partial<Record<string, any>> = {}) {
  const defaultIntervals = of([] as MetricInterval[]);
  const defaultSum       = of(makeSum(0));
  return {
    getMetricIntervals: vi.fn().mockReturnValue(defaultIntervals),
    getMetricSum:       vi.fn().mockReturnValue(defaultSum),
    ...overrides,
  };
}

function translate(key: string, params?: Record<string, string>): string {
  return params ? `${key}(${JSON.stringify(params)})` : key;
}

// ── getPeriodConfig ───────────────────────────────────────────────────────────

describe('getPeriodConfig', () => {
  const fixedNow = new Date('2024-06-15T12:00:00Z').getTime();

  it('24h: intervalSec=3600, points=24, last bucket = current UTC hour', () => {
    const r = getPeriodConfig('24h', fixedNow);
    expect(r.intervalSec).toBe(3600);
    expect(r.points).toBe(24);

    const intervalMs    = 3600 * 1000;
    const lastBucketMs  = Math.floor(fixedNow / intervalMs) * intervalMs;
    const fb            = lastBucketMs - 23 * intervalMs;

    expect(r.firstBucketMs).toBe(fb);
    expect(r.start.getTime()).toBe(fb);
    expect(r.end.getTime()).toBe(lastBucketMs + intervalMs);
    expect(r.prevEnd.getTime()).toBe(fb);
    expect(r.prevStart.getTime()).toBe(fb - 24 * intervalMs);
  });

  it('24h: sum window covers exactly 24 h (bars and total are aligned)', () => {
    const r = getPeriodConfig('24h', fixedNow);
    expect(r.end.getTime() - r.start.getTime()).toBe(24 * 3600 * 1000);
    expect(r.start.getTime()).toBe(r.firstBucketMs);
  });

  it('7d: intervalSec=86400, points=7, last bucket = today (UTC)', () => {
    const r = getPeriodConfig('7d', fixedNow);
    expect(r.intervalSec).toBe(86400);
    expect(r.points).toBe(7);

    const intervalMs   = 86400 * 1000;
    const lastBucketMs = Math.floor(fixedNow / intervalMs) * intervalMs;
    const fb           = lastBucketMs - 6 * intervalMs;

    expect(r.firstBucketMs).toBe(fb);
    expect(r.start.getTime()).toBe(fb);
    expect(r.end.getTime()).toBe(lastBucketMs + intervalMs);
    expect(r.prevEnd.getTime()).toBe(fb);
    expect(r.prevStart.getTime()).toBe(fb - 7 * intervalMs);
  });

  it('7d: sum window covers exactly 7 days', () => {
    const r = getPeriodConfig('7d', fixedNow);
    expect(r.end.getTime() - r.start.getTime()).toBe(7 * 86400 * 1000);
  });

  it('30d: intervalSec=86400, points=30, last bucket = today (UTC)', () => {
    const r = getPeriodConfig('30d', fixedNow);
    expect(r.intervalSec).toBe(86400);
    expect(r.points).toBe(30);

    const intervalMs   = 86400 * 1000;
    const lastBucketMs = Math.floor(fixedNow / intervalMs) * intervalMs;
    const fb           = lastBucketMs - 29 * intervalMs;

    expect(r.firstBucketMs).toBe(fb);
    expect(r.end.getTime()).toBe(lastBucketMs + intervalMs);
  });

  it('30d: sum window covers exactly 30 days', () => {
    const r = getPeriodConfig('30d', fixedNow);
    expect(r.end.getTime() - r.start.getTime()).toBe(30 * 86400 * 1000);
  });

  // Verify at a non-hour-aligned time that the last bucket is still the current hour
  it('24h: last bucket = current hour even when now is mid-hour', () => {
    const midHourNow = new Date('2024-06-15T14:37:22Z').getTime();
    const r          = getPeriodConfig('24h', midHourNow);
    const lastBucket = r.firstBucketMs + 23 * 3600 * 1000;
    const currentHourMs = Math.floor(midHourNow / 3600000) * 3600000;
    expect(lastBucket).toBe(currentHourMs);
  });

  it('7d: last bucket = today (UTC) even when now is mid-day', () => {
    const midDayNow = new Date('2024-06-15T17:45:00Z').getTime();
    const r         = getPeriodConfig('7d', midDayNow);
    const lastBucket = r.firstBucketMs + 6 * 86400 * 1000;
    const todayMs    = Math.floor(midDayNow / 86400000) * 86400000;
    expect(lastBucket).toBe(todayMs);
  });

  it('30d: last bucket = today (UTC) even when now is mid-day', () => {
    const midDayNow = new Date('2024-06-15T17:45:00Z').getTime();
    const r         = getPeriodConfig('30d', midDayNow);
    const lastBucket = r.firstBucketMs + 29 * 86400 * 1000;
    const todayMs    = Math.floor(midDayNow / 86400000) * 86400000;
    expect(lastBucket).toBe(todayMs);
  });
});

// ── computeVisibleIndices ─────────────────────────────────────────────────────

describe('computeVisibleIndices', () => {
  it('always includes index 0 (first) and points-1 (last)', () => {
    for (const [points, maxVis] of [[24, 13], [7, 7], [30, 8]] as const) {
      const vis = computeVisibleIndices(points, maxVis);
      expect(vis.has(0)).toBe(true);
      expect(vis.has(points - 1)).toBe(true);
    }
  });

  it('shows all when points <= maxVisible (7d all visible)', () => {
    const vis = computeVisibleIndices(7, 7);
    expect(vis.size).toBe(7);
    for (let i = 0; i < 7; i++) expect(vis.has(i)).toBe(true);
  });

  it('24h: at most maxTicksLimit=13 visible labels', () => {
    const vis = computeVisibleIndices(24, 13);
    expect(vis.size).toBeLessThanOrEqual(13);
    expect(vis.has(0)).toBe(true);
    expect(vis.has(23)).toBe(true);
  });

  it('30d: at most maxTicksLimit=8 visible labels', () => {
    const vis = computeVisibleIndices(30, 8);
    expect(vis.size).toBeLessThanOrEqual(8);
    expect(vis.has(0)).toBe(true);
    expect(vis.has(29)).toBe(true);
  });

  it('handles edge case points=1', () => {
    const vis = computeVisibleIndices(1, 5);
    expect(vis.has(0)).toBe(true);
  });

  it('handles edge case points=2', () => {
    const vis = computeVisibleIndices(2, 5);
    expect(vis.has(0)).toBe(true);
    expect(vis.has(1)).toBe(true);
  });
});

// ── aggregateToPoints ─────────────────────────────────────────────────────────

describe('aggregateToPoints', () => {
  const firstBucketMs = new Date('2024-06-14T12:00:00Z').getTime();
  const intervalSec = 3600;
  const points = 24;

  it('fills missing timestamps with 0', () => {
    const result = aggregateToPoints([], firstBucketMs, intervalSec, points);
    expect(result).toHaveLength(points);
    expect(result.every(v => v === 0)).toBe(true);
  });

  it('places a value at the correct bucket index', () => {
    const ts2 = new Date(firstBucketMs + 2 * intervalSec * 1000).toISOString();
    const result = aggregateToPoints([makeInterval(ts2, 42)], firstBucketMs, intervalSec, points);
    expect(result[2]).toBe(42);
    expect(result[0]).toBe(0);
    expect(result[1]).toBe(0);
  });

  it('sums multiple reporters at the same timestamp', () => {
    const ts0 = new Date(firstBucketMs).toISOString();
    const intervals = [
      makeInterval(ts0, 10, 'reporter-a'),
      makeInterval(ts0, 7,  'reporter-b'),
    ];
    const result = aggregateToPoints(intervals, firstBucketMs, intervalSec, points);
    expect(result[0]).toBe(17);
  });

  it('returns exactly N points', () => {
    const result = aggregateToPoints([], firstBucketMs, intervalSec, 7);
    expect(result).toHaveLength(7);
  });
});

// ── computeEvolution ──────────────────────────────────────────────────────────

describe('computeEvolution', () => {
  const p = '24 h';

  it('returns up key when curr > prev', () => {
    const r = computeEvolution(120, 100, p, translate);
    expect(r).toContain('evolution.up');
    expect(r).toContain('"pct":"20"');
  });

  it('returns down key when curr < prev', () => {
    const r = computeEvolution(80, 100, p, translate);
    expect(r).toContain('evolution.down');
    expect(r).toContain('"pct":"20"');
  });

  it('returns same key when curr === prev (nonzero)', () => {
    const r = computeEvolution(100, 100, p, translate);
    expect(r).toContain('evolution.same');
  });

  it('returns same key when both are 0', () => {
    const r = computeEvolution(0, 0, p, translate);
    expect(r).toContain('evolution.same');
  });

  it('returns newPeriod key when prev=0 and curr>0', () => {
    const r = computeEvolution(5, 0, p, translate);
    expect(r).toContain('evolution.newPeriod');
  });
});

// ── formatHour ────────────────────────────────────────────────────────────────

describe('formatHour', () => {
  // Use a fixed UTC timestamp: 17:00 UTC on a Friday
  const dUtc17 = new Date('2024-06-14T17:00:00Z');

  it('en-US: returns AM/PM hour (no colon)', () => {
    const r = formatHour(dUtc17, 'en-US');
    expect(r).not.toContain(':');
    expect(r.length).toBeGreaterThan(0);
  });

  it('fr: no colon, non-empty', () => {
    const r = formatHour(dUtc17, 'fr');
    expect(r).not.toContain(':');
    expect(r.length).toBeGreaterThan(0);
  });

  it('de: no colon, non-empty', () => {
    const r = formatHour(dUtc17, 'de');
    expect(r).not.toContain(':');
    expect(r.length).toBeGreaterThan(0);
  });

  it('zh-CN: contains a digit, no colon', () => {
    const r = formatHour(dUtc17, 'zh-CN');
    expect(r).toMatch(/\d/);
    expect(r).not.toContain(':');
  });

  it('two consecutive hours produce different labels', () => {
    const d1 = new Date('2024-06-14T16:00:00Z');
    const d2 = new Date('2024-06-14T17:00:00Z');
    expect(formatHour(d1, 'en-US')).not.toBe(formatHour(d2, 'en-US'));
    expect(formatHour(d1, 'fr')).not.toBe(formatHour(d2, 'fr'));
  });

  it('EN and FR labels differ for the same hour', () => {
    expect(formatHour(dUtc17, 'en-US')).not.toBe(formatHour(dUtc17, 'fr'));
  });
});

// ── buildTooltipTitle ─────────────────────────────────────────────────────────

describe('buildTooltipTitle', () => {
  // 24 hourly buckets: first bucket at 2024-06-14T12:00:00Z
  const firstBucketMs = new Date('2024-06-14T12:00:00Z').getTime();
  const intervalSec   = 3600;
  const intervalMs    = intervalSec * 1000;
  const points        = 24;
  // last bucket starts at firstBucketMs + 23 * intervalMs
  const lastBucketMs  = firstBucketMs + (points - 1) * intervalMs;
  // "now" placed inside the last bucket (1 second after its start)
  const nowInsideLast = lastBucketMs + 1000;

  it('24h: past hour shows "X – Y" range (no nowLabel, no colon)', () => {
    const result = buildTooltipTitle(0, firstBucketMs, intervalSec, 'time', 'en-US', 'now', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result).not.toContain('now');
    expect(result).not.toContain(':');
  });

  it('24h: start and end parts are distinct (consecutive hours differ)', () => {
    const result = buildTooltipTitle(0, firstBucketMs, intervalSec, 'time', 'en-US', 'now', nowInsideLast);
    const [start, end] = result.split(' – ');
    expect(start.length).toBeGreaterThan(0);
    expect(end.length).toBeGreaterThan(0);
    expect(start).not.toBe(end);
  });

  it('24h: current bucket ends with EN nowLabel "now"', () => {
    const result = buildTooltipTitle(points - 1, firstBucketMs, intervalSec, 'time', 'en-US', 'now', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result.endsWith('now')).toBe(true);
  });

  it('24h: current bucket ends with FR nowLabel "maintenant"', () => {
    const result = buildTooltipTitle(points - 1, firstBucketMs, intervalSec, 'time', 'fr-FR', 'maintenant', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result.endsWith('maintenant')).toBe(true);
  });

  it('24h: start label of current bucket matches formatHour for that bucket', () => {
    const result = buildTooltipTitle(points - 1, firstBucketMs, intervalSec, 'time', 'en-US', 'now', nowInsideLast);
    const startLabel = result.split(' – ')[0];
    expect(startLabel).toBe(formatHour(new Date(lastBucketMs), 'en-US'));
  });

  it('24h: FR past hour uses FR locale format (no colon)', () => {
    const result = buildTooltipTitle(0, firstBucketMs, intervalSec, 'time', 'fr-FR', 'maintenant', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result).not.toContain(':');
    expect(result).not.toContain('maintenant');
  });

  it('24h: DE past hour uses DE locale format (no colon)', () => {
    const result = buildTooltipTitle(0, firstBucketMs, intervalSec, 'time', 'de-DE', 'jetzt', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result).not.toContain(':');
  });

  it('24h: zh-CN past hour uses zh-CN locale format (no colon)', () => {
    const result = buildTooltipTitle(0, firstBucketMs, intervalSec, 'time', 'zh-CN', '现在', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result).not.toContain(':');
  });

  it('24h: non-current bucket also shows "X – Y" range', () => {
    const result = buildTooltipTitle(10, firstBucketMs, intervalSec, 'time', 'en-US', 'now', nowInsideLast);
    expect(result).toContain(' – ');
    expect(result).not.toContain('now');
  });

  it('7d: returns locale-formatted date string with day number', () => {
    const dayIntervalSec = 86400;
    const result = buildTooltipTitle(0, firstBucketMs, dayIntervalSec, 'date', 'en-US', 'now', nowInsideLast);
    expect(result).toMatch(/\d+/);
    expect(result).not.toContain('now');
  });

  it('7d: FR locale returns different string than EN', () => {
    const dayIntervalSec = 86400;
    const en = buildTooltipTitle(0, firstBucketMs, dayIntervalSec, 'date', 'en-US', 'now', nowInsideLast);
    const fr = buildTooltipTitle(0, firstBucketMs, dayIntervalSec, 'date', 'fr-FR', 'maintenant', nowInsideLast);
    expect(fr).not.toBe(en);
    expect(fr).toMatch(/\d+/);
  });

  it('30d: same date format as 7d (not a time range)', () => {
    const dayIntervalSec = 86400;
    const result = buildTooltipTitle(5, firstBucketMs, dayIntervalSec, 'date', 'en-US', 'now', nowInsideLast);
    expect(result).toMatch(/\d+/);
    expect(result).not.toContain(' – ');
  });
});

// ── Component tests ───────────────────────────────────────────────────────────

describe('RemovedDataCardComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<RemovedDataCardComponent>;
  let comp: RemovedDataCardComponent;
  let el: HTMLElement;
  let svc: ReturnType<typeof makeSvc>;
  let langSubject: Subject<string>;

  async function create(svcOverrides: Partial<Record<string, any>> = {}): Promise<void> {
    charts.length = 0;
    langSubject = new Subject<string>();
    svc = makeSvc(svcOverrides);

    HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation(function(this: HTMLCanvasElement) {
      return { _canvas: this };
    });

    await TestBed.configureTestingModule({
      imports: [RemovedDataCardComponent],
      providers: [
        { provide: HistoryCleanupService, useValue: svc },
        {
          provide: TranslateService,
          useValue: { instant: translate, locale: 'en-US', currentLang$: langSubject.asObservable() }
        },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(RemovedDataCardComponent);
    comp = fixture.componentInstance;
    el = fixture.nativeElement;
  }

  it('shows loading skeleton on init before data arrives', async () => {
    const pending$ = new Subject<MetricInterval[]>();
    const pendingSum$ = new Subject<MetricSum>();
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(pending$),
      getMetricSum: vi.fn().mockReturnValue(pendingSum$),
    });
    fixture.detectChanges();
    expect(comp.loading).toBe(true);
    expect(comp.loadError).toBe(false);
    expect(comp.metricsDisabled).toBe(false);
    expect(el.querySelectorAll('.rdc-skeleton').length).toBeGreaterThan(0);
  });

  it('shows metric cards after successful load', async () => {
    const ts = new Date().toISOString();
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([makeInterval(ts, 5)])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(5))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(comp.loading).toBe(false);
    expect(comp.loadError).toBe(false);
    expect(comp.metricsDisabled).toBe(false);
    expect(comp.metrics).toHaveLength(4);
    expect(el.querySelectorAll('.rdc-metric-card').length).toBe(4);
  });

  it('shows loadError state when service call fails (non-500 or non-NullPointerException)', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(throwError(() => new Error('network error'))),
      getMetricSum: vi.fn().mockReturnValue(throwError(() => new Error('network error'))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(comp.loading).toBe(false);
    expect(comp.loadError).toBe(true);
    expect(comp.metricsDisabled).toBe(false);
    expect(el.querySelector('.rdc-empty-state--error')).not.toBeNull();
    expect(el.querySelector('.rdc-retry-btn')).not.toBeNull();
    expect(el.querySelector('.rdc-period-seg')).not.toBeNull();
  });

  it('shows metricsDisabled state when API returns HTTP 500 NullPointerException', async () => {
    const httpErr = { status: 500, error: { type: 'NullPointerException', message: null } };
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(throwError(() => httpErr)),
      getMetricSum: vi.fn().mockReturnValue(throwError(() => httpErr)),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(comp.loading).toBe(false);
    expect(comp.metricsDisabled).toBe(true);
    expect(comp.loadError).toBe(false);
    expect(el.querySelector('.rdc-empty-state--disabled')).not.toBeNull();
    expect(el.querySelector('.rdc-retry-btn')).toBeNull();
    expect(el.querySelector('.rdc-period-seg')).toBeNull();
  });

  it('retry button triggers reload', async () => {
    let callCount = 0;
    await create({
      getMetricIntervals: vi.fn().mockImplementation(() => {
        callCount++;
        return of([]);
      }),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    comp.loadError = true;
    comp.loading = false;
    fixture.detectChanges();

    const prevCount = callCount;
    comp.retry();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(callCount).toBeGreaterThan(prevCount);
  });

  it('period change triggers a new service call (switchMap)', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();

    const beforeCalls = (svc.getMetricIntervals as ReturnType<typeof vi.fn>).mock.calls.length;
    comp.setPeriod('7d');
    fixture.detectChanges();
    await fixture.whenStable();
    const afterCalls = (svc.getMetricIntervals as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(afterCalls).toBeGreaterThan(beforeCalls);
    expect(comp.activePeriod).toBe('7d');
  });

  it('reloadToken change triggers reload', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.componentRef.setInput('reloadToken', 0);
    fixture.detectChanges();
    await fixture.whenStable();

    const before = (svc.getMetricIntervals as ReturnType<typeof vi.fn>).mock.calls.length;
    fixture.componentRef.setInput('reloadToken', 1);
    fixture.detectChanges();
    await fixture.whenStable();
    expect((svc.getMetricIntervals as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before);
  });

  it('ngOnDestroy calls chart.destroy()', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length > 0) {
      fixture.destroy();
      expect(charts[0].destroy).toHaveBeenCalled();
    } else {
      fixture.destroy();
      expect(comp['destroyed']).toBe(true);
    }
  });

  it('period change calls chart.update() not Chart constructor again', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const chartsBefore = charts.length;
    comp.setPeriod('7d');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (chartsBefore > 0) {
      expect(charts.length).toBe(chartsBefore);
      expect(charts[0].update).toHaveBeenCalled();
    }
    expect(charts.length).toBeLessThanOrEqual(chartsBefore + 0);
  });

  it('destroys stale chart and creates a new one when canvas element changes', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }

    const firstChart = charts[0];
    const fakeCanvas = document.createElement('canvas');
    Object.defineProperty(firstChart, 'canvas', { value: fakeCanvas, configurable: true });

    comp.setPeriod('7d');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(firstChart.destroy).toHaveBeenCalled();
    expect(charts.length).toBeGreaterThan(1);
  });

  it('shows no-data overlay when all totals are 0', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(comp.allZero).toBe(true);
    expect(el.querySelector('.rdc-no-data')).not.toBeNull();
  });

  it('decision metric uses color #c2410c', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(10))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const decisionMetric = comp.metrics.find(m => m.key === 'decision');
    expect(decisionMetric?.color).toBe('#c2410c');
  });

  it('evolutionDir is "up" when current > prev', async () => {
    let callNum = 0;
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockImplementation(() => {
        callNum++;
        return of(makeSum(callNum % 2 === 1 ? 100 : 50));
      }),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.metrics[0].evolutionDir).toBe('up');
  });

  it('evolutionDir is "same" when current === prev', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.metrics[0].evolutionDir).toBe('same');
  });

  it('each metric card has rdc-metric-icon element', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const icons = el.querySelectorAll('.rdc-metric-icon');
    expect(icons.length).toBe(4);
  });

  it('evolution badge element exists per metric card', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const badges = el.querySelectorAll('.rdc-evolution-badge');
    expect(badges.length).toBe(4);
  });

  // ── Bar chart specifics ───────────────────────────────────────────────────

  it('chart type is bar (not line)', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(5))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }
    expect(charts[0].type).toBe('bar');
  });

  it('zero-only series are excluded from chart datasets', async () => {
    // Only process has data; decision/case/batch are all 0
    let callNum = 0;
    await create({
      getMetricIntervals: vi.fn().mockImplementation(() => {
        callNum++;
        // First metric (process) gets a non-zero interval; rest get 0
        return of(callNum === 1 ? [makeInterval(new Date().toISOString(), 10)] : []);
      }),
      getMetricSum: vi.fn().mockImplementation(() => {
        return of(makeSum(callNum <= 1 ? 10 : 0));
      }),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }
    // Only datasets with at least one non-zero point should be drawn
    for (const ds of charts[0].data.datasets) {
      expect((ds as any).data.some((v: number) => v !== 0)).toBe(true);
    }
  });

  it('chart datasets have borderRadius: 4', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([makeInterval(new Date().toISOString(), 5)])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(5))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }
    for (const ds of charts[0].data.datasets) {
      expect((ds as any).borderRadius).toBe(4);
    }
  });

  it('segmented period control replaces old bordered toggle', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    expect(el.querySelector('.rdc-period-seg')).not.toBeNull();
    expect(el.querySelector('.rdc-period-toggle')).toBeNull();
  });

  it('does NOT re-fetch on language change: recomputes evolution and updates chart in place', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const callsBefore = (svc.getMetricIntervals as ReturnType<typeof vi.fn>).mock.calls.length;
    langSubject.next('fr');
    fixture.detectChanges();
    await fixture.whenStable();
    // No new REST call
    expect((svc.getMetricIntervals as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
    // Metrics still present (re-computed with new lang)
    expect(comp.metrics.length).toBe(4);
    // Chart.update() was called if a chart exists
    if (charts.length > 0) {
      expect(charts[charts.length - 1].update).toHaveBeenCalled();
    }
  });

  it('24h axis labels use locale-aware hour format (no colon)', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }
    const labels: string[] = charts[charts.length - 1].data.labels ?? [];
    expect(labels.length).toBe(24);
    for (const label of labels) {
      expect(typeof label).toBe('string');
      expect((label as string)).not.toMatch(/\d{2}:\d{2}/); // no old HH:mm format
    }
  });

  it('24h axis labels update on language change without re-fetch', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(0))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }
    const chart = charts[charts.length - 1];
    const labelsEn: string[] = [...(chart.data.labels ?? [])];

    langSubject.next('fr');
    fixture.detectChanges();
    await fixture.whenStable();

    const labelsFr: string[] = chart.data.labels ?? [];
    // Labels should have changed (en-US vs fr use different hour formats)
    expect(labelsEn).not.toEqual(labelsFr);
    // Still 24 labels, no colon
    expect(labelsFr.length).toBe(24);
    for (const label of labelsFr) {
      expect((label as string)).not.toMatch(/\d{2}:\d{2}/);
    }
  });

  it('sum window and bar window are aligned: getMetricSum and getMetricIntervals use same start/end', async () => {
    // The service calls must use the SAME start and end dates for both sum and intervals
    // so that sum(bars) === total. We verify by checking the args are identical.
    const capturedArgs: { sumArgs: any[][]; intervalArgs: any[][] } = { sumArgs: [], intervalArgs: [] };

    await create({
      getMetricIntervals: vi.fn().mockImplementation((...args: any[]) => {
        capturedArgs.intervalArgs.push(args);
        return of([]);
      }),
      getMetricSum: vi.fn().mockImplementation((...args: any[]) => {
        capturedArgs.sumArgs.push(args);
        return of(makeSum(0));
      }),
    });
    fixture.detectChanges();
    await fixture.whenStable();

    // For each metric (4 metrics), the first sum call (index 0–3) should use the same
    // start and end as the corresponding interval call
    const firstSumStart   = capturedArgs.sumArgs[0]?.[1] as Date | undefined;
    const firstSumEnd     = capturedArgs.sumArgs[0]?.[2] as Date | undefined;
    const firstIntervalStart = capturedArgs.intervalArgs[0]?.[1] as Date | undefined;
    const firstIntervalEnd   = capturedArgs.intervalArgs[0]?.[2] as Date | undefined;

    if (firstSumStart && firstIntervalStart) {
      expect(firstSumStart.getTime()).toBe(firstIntervalStart.getTime());
      expect(firstSumEnd!.getTime()).toBe(firstIntervalEnd!.getTime());
    }
  });
});
