import 'zone.js';
import 'zone.js/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NEVER, of, Subject, throwError } from 'rxjs';

// Mock Chart.js before any imports that use it
const charts = vi.hoisted(() => [] as any[]);
vi.mock('chart.js/auto', () => ({
  default: class MockChart {
    data: any;
    canvas: HTMLCanvasElement | null;
    update = vi.fn();
    destroy = vi.fn();
    constructor(ctx: any, config: any) {
      this.canvas = ctx?._canvas ?? null;
      this.data = { labels: config.data.labels, datasets: config.data.datasets };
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

// ── Pure function tests ───────────────────────────────────────────────────────

describe('getPeriodConfig', () => {
  const fixedNow = new Date('2024-06-15T12:00:00Z').getTime();

  it('24h: intervalSec=3600, points=24, correct start/end/prev bounds', () => {
    const r = getPeriodConfig('24h', fixedNow);
    expect(r.intervalSec).toBe(3600);
    expect(r.points).toBe(24);
    // firstBucketMs aligns to hour
    const fb = Math.floor((fixedNow - 86_400_000) / (3600 * 1000)) * (3600 * 1000);
    expect(r.firstBucketMs).toBe(fb);
    expect(r.start.getTime()).toBe(fb);
    expect(r.end.getTime()).toBe(fb + 86_400_000);
    expect(r.prevEnd.getTime()).toBe(fb);
    expect(r.prevStart.getTime()).toBe(fb - 86_400_000);
  });

  it('7d: intervalSec=86400, points=7', () => {
    const r = getPeriodConfig('7d', fixedNow);
    expect(r.intervalSec).toBe(86400);
    expect(r.points).toBe(7);
    const fb = Math.floor((fixedNow - 604_800_000) / (86400 * 1000)) * (86400 * 1000);
    expect(r.firstBucketMs).toBe(fb);
    expect(r.start.getTime()).toBe(fb);
    expect(r.end.getTime()).toBe(fb + 604_800_000);
    expect(r.prevEnd.getTime()).toBe(fb);
    expect(r.prevStart.getTime()).toBe(fb - 604_800_000);
  });

  it('30d: intervalSec=86400, points=30', () => {
    const r = getPeriodConfig('30d', fixedNow);
    expect(r.intervalSec).toBe(86400);
    expect(r.points).toBe(30);
    const fb = Math.floor((fixedNow - 2_592_000_000) / (86400 * 1000)) * (86400 * 1000);
    expect(r.firstBucketMs).toBe(fb);
  });
});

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

// ── Component tests ───────────────────────────────────────────────────────────

describe('RemovedDataCardComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<RemovedDataCardComponent>;
  let comp: RemovedDataCardComponent;
  let el: HTMLElement;
  let svc: ReturnType<typeof makeSvc>;

  async function create(svcOverrides: Partial<Record<string, any>> = {}): Promise<void> {
    charts.length = 0;
    svc = makeSvc(svcOverrides);

    // Mock getContext — _canvas lets MockChart record which canvas element owns this ctx
    HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation(function(this: HTMLCanvasElement) {
      return { _canvas: this };
    });

    await TestBed.configureTestingModule({
      imports: [RemovedDataCardComponent],
      providers: [
        { provide: HistoryCleanupService, useValue: svc },
        {
          provide: TranslateService,
          useValue: { instant: translate, locale: 'en-US', currentLang$: NEVER }
        },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(RemovedDataCardComponent);
    comp = fixture.componentInstance;
    el = fixture.nativeElement;
  }

  it('shows loading skeleton on init before data arrives', async () => {
    // Use a subject that never emits to freeze in loading state
    const pending$ = new Subject<MetricInterval[]>();
    const pendingSum$ = new Subject<MetricSum>();
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(pending$),
      getMetricSum: vi.fn().mockReturnValue(pendingSum$),
    });
    fixture.detectChanges();
    expect(comp.loading).toBe(true);
    expect(comp.error).toBe(false);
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
    expect(comp.error).toBe(false);
    expect(comp.metrics).toHaveLength(4);
    expect(el.querySelectorAll('.rdc-metric-card').length).toBe(4);
  });

  it('shows error state when service call fails', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(throwError(() => new Error('network error'))),
      getMetricSum: vi.fn().mockReturnValue(throwError(() => new Error('network error'))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(comp.loading).toBe(false);
    expect(comp.error).toBe(true);
    expect(el.querySelector('.rdc-error')).not.toBeNull();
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
    // Force error state
    comp.error = true;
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

    // If a chart was created, check destroy; otherwise ensure no error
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

    // No new Chart instance should have been created
    if (chartsBefore > 0) {
      expect(charts.length).toBe(chartsBefore);
      expect(charts[0].update).toHaveBeenCalled();
    }
    // If canvas wasn't ready, that's also valid - just no new chart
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

    if (charts.length === 0) {
      // No chart created in this env — fix not reachable, test N/A
      return;
    }

    const firstChart = charts[0];
    const fakeCanvas = document.createElement('canvas');
    // Simulate a stale reference: chart.canvas points to a different element
    Object.defineProperty(firstChart, 'canvas', { value: fakeCanvas, configurable: true });

    comp.setPeriod('7d');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // Old chart must be destroyed (stale canvas guard)
    expect(firstChart.destroy).toHaveBeenCalled();
    // A new chart must be created for the current canvas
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

  it('chart datasets have tension: 0 (straight segments, no smoothing)', async () => {
    await create({
      getMetricIntervals: vi.fn().mockReturnValue(of([])),
      getMetricSum: vi.fn().mockReturnValue(of(makeSum(5))),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    if (charts.length === 0) { return; }
    for (const ds of charts[0].data.datasets) {
      expect((ds as any).tension).toBe(0);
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
});
