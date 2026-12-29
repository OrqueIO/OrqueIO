import 'zone.js';
import 'zone.js/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';

import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import {
  CleanupJob,
  HistoryCleanupConfiguration,
  HistoryCleanupService
} from '../history-cleanup.service';
import {
  CleanupStatusCardComponent,
  computeCleanupState,
  extractHHmm,
  formatWindowTime,
  isTimeInWindow
} from './cleanup-status-card';


const CFG_ENABLED: HistoryCleanupConfiguration = {
  enabled: true,
  batchWindowStartTime: '23:00',
  batchWindowEndTime: '03:00'
};

const CFG_DISABLED: HistoryCleanupConfiguration = {
  enabled: false,
  batchWindowStartTime: null,
  batchWindowEndTime: null
};

const CFG_NO_WINDOW: HistoryCleanupConfiguration = {
  enabled: true,
  batchWindowStartTime: null,
  batchWindowEndTime: null
};

const NOW_OUTSIDE_WINDOW = new Date('2024-01-15T10:00:00Z');
const NOW_INSIDE_WINDOW  = new Date('2024-01-15T23:30:00Z');
const FUTURE_DUE_FIXED   = new Date(NOW_OUTSIDE_WINDOW.getTime() + 60 * 60 * 1000).toISOString();
const PAST_DUE_FIXED     = new Date(NOW_OUTSIDE_WINDOW.getTime() - 60 * 1000).toISOString();

const FUTURE_DUE = new Date(Date.now() + 10 * 60 * 60 * 1000).toISOString();

function makeJob(overrides: Partial<CleanupJob> = {}): CleanupJob {
  return {
    id: 'job1',
    dueDate: null,
    suspended: false,
    retries: 3,
    exceptionMessage: null,
    failedActivityId: null,
    createTime: null,
    ...overrides
  };
}


describe('computeCleanupState', () => {
  it('returns disabled when config.enabled=false', () => {
    const r = computeCleanupState(CFG_DISABLED, [], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('disabled');
  });

  it('returns failed when non-suspended job has retries=0 and exceptionMessage', () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'OOM' });
    const r = computeCleanupState(CFG_ENABLED, [job], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('failed');
    if (r.kind === 'failed') expect(r.jobs[0].id).toBe('job1');
  });

  it('ignores suspended jobs when checking for failed', () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'OOM', suspended: true });
    const r = computeCleanupState(CFG_ENABLED, [job], NOW_OUTSIDE_WINDOW);
    expect(r.kind).not.toBe('failed');
  });

  it('disabled is higher priority than failed', () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'err' });
    const r = computeCleanupState(CFG_DISABLED, [job], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('disabled');
  });

  it('returns running when job has no due date', () => {
    const r = computeCleanupState(CFG_ENABLED, [makeJob({ dueDate: null })], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('running');
  });

  it('returns running when due date has passed', () => {
    const r = computeCleanupState(CFG_ENABLED, [makeJob({ dueDate: PAST_DUE_FIXED })], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('running');
  });

  it('returns noSchedule with nextJobDueDate when no window and non-suspended job has future dueDate', () => {
    const r = computeCleanupState(CFG_NO_WINDOW, [makeJob({ dueDate: FUTURE_DUE_FIXED })], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('noSchedule');
    if (r.kind === 'noSchedule') {
      expect(r.nextJobDueDate).toBe(FUTURE_DUE_FIXED);
    }
  });

  it('returns running when now is inside the window', () => {
    const r = computeCleanupState(CFG_ENABLED, [makeJob({ dueDate: FUTURE_DUE_FIXED })], NOW_INSIDE_WINDOW);
    expect(r.kind).toBe('running');
  });

  it('failed has higher priority than running', () => {
    const failed = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err' });
    const active = makeJob({ id: 'j2', dueDate: null });
    const r = computeCleanupState(CFG_ENABLED, [failed, active], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('failed');
  });

  it('returns scheduled when window configured and job has future dueDate', () => {
    const r = computeCleanupState(CFG_ENABLED, [makeJob({ dueDate: FUTURE_DUE_FIXED })], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('scheduled');
    if (r.kind === 'scheduled') {
      expect(r.targetMs).toBe(new Date(FUTURE_DUE_FIXED).getTime());
      expect(r.windowStart).toBe('23:00');
      expect(r.windowEnd).toBe('03:00');
    }
  });

  it('Monday-only ISO window: not running on Tuesday 18:03 (exact bug scenario)', () => {
    const cfgMon: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2027-01-04T16:00:00.000Z',
      batchWindowEndTime:   '2027-01-04T19:00:00.000Z'
    };
    const job = makeJob({ id: 'j1', dueDate: '2027-01-04T16:00:00.000Z' });
    const tue1803 = new Date('2026-12-29T17:03:00.000Z');
    const result = computeCleanupState(cfgMon, [job], tue1803);
    expect(result.kind).toBe('scheduled');
    if (result.kind === 'scheduled') {
      expect(result.targetMs).toBe(new Date('2027-01-04T16:00:00.000Z').getTime());
    }
  });

  it('Monday-only ISO window: running during the actual Monday window', () => {
    const cfgMon: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2027-01-04T16:00:00.000Z',
      batchWindowEndTime:   '2027-01-04T19:00:00.000Z'
    };
    const job = makeJob({ id: 'j1', dueDate: '2027-01-04T16:00:00.000Z' });
    const mon1830 = new Date('2027-01-04T17:30:00.000Z');
    const result = computeCleanupState(cfgMon, [job], mon1830);
    // dueDate <= now → isJobRunning = true
    expect(result.kind).toBe('running');
  });

  it('midnight-spanning ISO window (Mon 17:00 – Tue 12:00): open Tue 10:00', () => {
    const cfgSpan: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2027-01-04T16:00:00.000Z',
      batchWindowEndTime:   '2027-01-05T11:00:00.000Z'
    };
    const jobRunning = makeJob({ id: 'j1', dueDate: null });
    const tue10 = new Date('2027-01-05T09:00:00.000Z');
    const result = computeCleanupState(cfgSpan, [jobRunning], tue10);
    expect(result.kind).toBe('running');
  });

  it('midnight-spanning ISO window (Mon 17:00 – Tue 12:00): not open Tue 18:00', () => {
    const cfgNextWeek: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2027-01-11T16:00:00.000Z',
      batchWindowEndTime:   '2027-01-12T11:00:00.000Z'
    };
    const job = makeJob({ id: 'j1', dueDate: '2027-01-11T16:00:00.000Z' });
    const tue18 = new Date('2027-01-05T17:00:00.000Z');
    const result = computeCleanupState(cfgNextWeek, [job], tue18);
    expect(result.kind).toBe('scheduled');
  });

  it('converts ISO date times to UTC in windowStart/windowEnd', () => {
    const cfgIso: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2026-12-23T22:00:00.000+0100',
      batchWindowEndTime: '2026-12-24T06:00:00.000+0100'
    };
    const r = computeCleanupState(cfgIso, [makeJob({ dueDate: FUTURE_DUE_FIXED })], NOW_OUTSIDE_WINDOW, undefined, 'UTC');
    expect(r.kind).toBe('scheduled');
    if (r.kind === 'scheduled') {
      expect(r.windowStart).toBe('21:00'); // 22:00+0100 → 21:00 UTC
      expect(r.windowEnd).toBe('05:00');   // 06:00+0100 → 05:00 UTC
    }
  });

  it('converts ISO date times to Europe/Paris timezone in windowStart/windowEnd', () => {
    const cfgIso: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2026-12-23T22:00:00.000+0100',
      batchWindowEndTime: '2026-12-24T06:00:00.000+0100'
    };
    const r = computeCleanupState(cfgIso, [makeJob({ dueDate: FUTURE_DUE_FIXED })], NOW_OUTSIDE_WINDOW, undefined, 'Europe/Paris');
    expect(r.kind).toBe('scheduled');
    if (r.kind === 'scheduled') {
      expect(r.windowStart).toBe('22:00'); // 22:00+0100 in Paris (UTC+1 winter) = 22:00
      expect(r.windowEnd).toBe('06:00');
    }
  });

  it('returns scheduled with time-until-window when no jobs', () => {
    const r = computeCleanupState(CFG_ENABLED, [], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('scheduled');
    if (r.kind === 'scheduled') {
      expect(r.targetMs).toBeGreaterThan(NOW_OUTSIDE_WINDOW.getTime());
    }
  });

  it('returns noSchedule when no window and no jobs', () => {
    const r = computeCleanupState(CFG_NO_WINDOW, [], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('noSchedule');
  });

  it('returns noSchedule when no window and only suspended jobs', () => {
    const job = makeJob({ suspended: true });
    const r = computeCleanupState(CFG_NO_WINDOW, [job], NOW_OUTSIDE_WINDOW);
    expect(r.kind).toBe('noSchedule');
  });
});

describe('isTimeInWindow', () => {
  it('returns true when time is inside a non-wrapping window', () => {
    const now = new Date('2024-01-15T14:00:00');
    expect(isTimeInWindow('09:00', '17:00', now)).toBe(true);
  });

  it('returns false when time is outside a non-wrapping window', () => {
    const now = new Date('2024-01-15T08:00:00');
    expect(isTimeInWindow('09:00', '17:00', now)).toBe(false);
  });

  it('returns true when inside midnight-wrapping window (before midnight)', () => {
    const now = new Date('2024-01-15T23:30:00');
    expect(isTimeInWindow('23:00', '03:00', now)).toBe(true);
  });

  it('returns true when inside midnight-wrapping window (after midnight)', () => {
    const now = new Date('2024-01-15T01:00:00');
    expect(isTimeInWindow('23:00', '03:00', now)).toBe(true);
  });

  it('returns false when outside midnight-wrapping window', () => {
    const now = new Date('2024-01-15T10:00:00');
    expect(isTimeInWindow('23:00', '03:00', now)).toBe(false);
  });
});

describe('extractHHmm', () => {
  it('converts full ISO date to UTC time', () => {
    expect(extractHHmm('2026-12-23T22:00:00.000+0100', 'en-US', 'UTC')).toBe('21:00');
  });

  it('converts full ISO date to Europe/Paris time', () => {
    expect(extractHHmm('2026-12-23T22:00:00.000+0100', 'en-US', 'Europe/Paris')).toBe('22:00');
  });

  it('converts time+offset to UTC', () => {
    expect(extractHHmm('23:00:00+0200', 'en-US', 'UTC')).toBe('21:00');
  });

  it('falls back to substring for time-only without offset (treats as local)', () => {
    expect(extractHHmm('23:00')).toBe('23:00');
  });

  it('falls back to full string when shorter than 5', () => {
    expect(extractHHmm('9:00')).toBe('9:00');
  });
});

describe('formatWindowTime', () => {
  it('converts ISO date to UTC time', () => {
    expect(formatWindowTime('2026-12-23T22:00:00.000+0100', undefined, 'UTC')).toBe('21:00');
  });

  it('converts ISO date to Europe/Paris time', () => {
    expect(formatWindowTime('2026-12-23T22:00:00.000+0100', undefined, 'Europe/Paris')).toBe('22:00');
  });

  it('falls back to substring for time-only without offset', () => {
    expect(formatWindowTime('23:00')).toBe('23:00');
  });

  it('returns empty string for empty input', () => {
    expect(formatWindowTime('')).toBe('');
  });
});

describe('isTimeInWindow with ISO dates (full timestamp comparison)', () => {
  // Mon 04/01/2027 17:00–20:00 CET (the scenario from the bug report)
  const MON_START = '2027-01-04T16:00:00.000Z'; // 17:00 CET
  const MON_END   = '2027-01-04T19:00:00.000Z'; // 20:00 CET

  it('inside window: now between start and end', () => {
    const now = new Date('2027-01-04T17:30:00.000Z'); // Mon 18:30 CET
    expect(isTimeInWindow(MON_START, MON_END, now)).toBe(true);
  });

  it('outside window: now before start (tue 18:03 — the exact bug scenario)', () => {
    const now = new Date('2026-12-29T17:03:00.000Z'); // Tue 29/12 18:03 CET
    expect(isTimeInWindow(MON_START, MON_END, now)).toBe(false);
  });

  it('outside window: now after end', () => {
    const now = new Date('2027-01-04T20:00:00.000Z'); // Mon 21:00 CET (past end)
    expect(isTimeInWindow(MON_START, MON_END, now)).toBe(false);
  });

  // Midnight-spanning: Mon 17:00 – Tue 12:00 CET
  const SPAN_START = '2027-01-04T16:00:00.000Z'; // Mon 17:00 CET
  const SPAN_END   = '2027-01-05T11:00:00.000Z'; // Tue 12:00 CET

  it('midnight-spanning ISO window: Tue 10:00 is inside (Mon 17:00 – Tue 12:00)', () => {
    const now = new Date('2027-01-05T09:00:00.000Z'); // Tue 10:00 CET
    expect(isTimeInWindow(SPAN_START, SPAN_END, now)).toBe(true);
  });

  it('midnight-spanning ISO window: Tue 18:00 is outside (Mon 17:00 – Tue 12:00)', () => {
    const now = new Date('2027-01-05T17:00:00.000Z'); // Tue 18:00 CET
    expect(isTimeInWindow(SPAN_START, SPAN_END, now)).toBe(false);
  });

  it('timezone parameter is ignored for ISO dates (uses full timestamp)', () => {
    const now = new Date('2027-01-04T17:30:00.000Z');
    expect(isTimeInWindow(MON_START, MON_END, now, undefined, 'UTC')).toBe(true);
    expect(isTimeInWindow(MON_START, MON_END, now, undefined, 'Europe/Paris')).toBe(true);
  });
});


describe('CleanupStatusCardComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  // Pin Date to a fixed time outside the cleanup window (23:00–03:00) so that
  // tests expecting state.kind === 'scheduled' are stable at any real clock time.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_OUTSIDE_WINDOW);
  });

  let fixture: ComponentFixture<CleanupStatusCardComponent>;
  let comp: CleanupStatusCardComponent;
  let svc: ReturnType<typeof makeSvc>;
  let langSubject: Subject<string>;

  function makeSvc(configResult = of(CFG_ENABLED), jobsResult = of([] as CleanupJob[])) {
    return {
      getCleanupConfiguration: vi.fn().mockReturnValue(configResult),
      getCleanupJobs: vi.fn().mockReturnValue(jobsResult),
      triggerCleanup: vi.fn().mockReturnValue(of({ id: 'j1' })),
      setJobRetries: vi.fn().mockReturnValue(of(undefined)),
      getJobStacktrace: vi.fn().mockReturnValue(of('stack trace here')),
      isAdmin$: of(null as boolean | null)
    };
  }

  async function create(
    svcOverrides?: Partial<ReturnType<typeof makeSvc>>,
    configResult = of(CFG_ENABLED),
    jobsResult = of([] as CleanupJob[])
  ): Promise<void> {
    langSubject = new Subject();
    svc = { ...makeSvc(configResult, jobsResult), ...svcOverrides };

    await TestBed.configureTestingModule({
      imports: [CleanupStatusCardComponent],
      providers: [
        {
          provide: TranslateService,
          useValue: {
            currentLang$: langSubject.asObservable(),
            locale: 'en-US',
            instant: (key: string, params?: Record<string, string>) =>
              params ? `${key}(${JSON.stringify(params)})` : key
          }
        },
        { provide: HistoryCleanupService, useValue: svc }
      ],
      schemas: [NO_ERRORS_SCHEMA]
    }).compileComponents();

    fixture = TestBed.createComponent(CleanupStatusCardComponent);
    comp = fixture.componentInstance;
  }

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });


  it('starts in loading state before first fetch completes', async () => {
    const slow$ = new Subject<HistoryCleanupConfiguration>();
    await create({ getCleanupConfiguration: vi.fn().mockReturnValue(slow$) });
    expect(comp.state.kind).toBe('loading');
  });

  it('calls getCleanupConfiguration and getCleanupJobs on init', async () => {
    await create();
    fixture.detectChanges();
    expect(svc.getCleanupConfiguration).toHaveBeenCalled();
    expect(svc.getCleanupJobs).toHaveBeenCalled();
  });

  it('shows noSchedule state when config enabled, no window, no jobs', async () => {
    await create({}, of(CFG_NO_WINDOW), of([]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('noSchedule');
  });

  it('shows loadError state when fetch fails', async () => {
    await create({
      getCleanupConfiguration: vi.fn().mockReturnValue(throwError(() => ({ status: 500 })))
    });
    fixture.detectChanges();
    expect(comp.state.kind).toBe('loadError');
  });

  it('loadError state shows title, Unavailable badge, and Retry button', async () => {
    await create({
      getCleanupConfiguration: vi.fn().mockReturnValue(throwError(() => ({ status: 500 })))
    });
    fixture.detectChanges();
    expect(comp.state.kind).toBe('loadError');
    const title = fixture.nativeElement.querySelector('.cs-title');
    expect(title?.textContent).toContain('loadError.title');
    const badge = fixture.nativeElement.querySelector('.cs-state-badge--loadError');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain('badge.loadError');
    const retryBtn = fixture.nativeElement.querySelector('.cs-btn--retry');
    expect(retryBtn).not.toBeNull();
  });

  it('onLoadRetry re-fetches after loadError', async () => {
    let calls = 0;
    await create({
      getCleanupConfiguration: vi.fn().mockImplementation(() => {
        calls++;
        return calls === 1
          ? throwError(() => ({ status: 500 }))
          : of(CFG_ENABLED);
      })
    });
    fixture.detectChanges();
    expect(comp.state.kind).toBe('loadError');
    comp.onLoadRetry();
    fixture.detectChanges();
    expect(comp.state.kind).not.toBe('loadError');
  });

  it('shows disabled state when engine not enabled', async () => {
    await create({}, of(CFG_DISABLED), of([]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('disabled');
  });

  it('shows running state when active job has no due date', async () => {
    const job = makeJob({ dueDate: null });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('running');
  });

  it('shows failed state when job has retries=0 and exceptionMessage', async () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'OOME' });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('failed');
  });

  it('shows scheduled state when window configured and job has future dueDate', async () => {
    const job = makeJob({ dueDate: FUTURE_DUE });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('scheduled');
  });


  it('re-fetches when poll$ emits again', async () => {
    await create();
    fixture.detectChanges();
    const initCalls = (svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length;
    // Simulate a timer tick by directly emitting on poll$
    (comp as unknown as { poll$: Subject<void> }).poll$.next();
    expect((svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(initCalls);
  });

  it('stops polling after component is destroyed', async () => {
    await create();
    fixture.detectChanges();
    fixture.destroy();
    const callsBefore = (svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length;
    (comp as unknown as { poll$: Subject<void> }).poll$.next();
    expect((svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
  });


  it('does not emit passCompleted on first poll', async () => {
    const job = makeJob({ id: 'j1', dueDate: FUTURE_DUE });
    const spy = vi.fn();
    await create({}, of(CFG_ENABLED), of([job]));
    comp.passCompleted.subscribe(spy);
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();
  });

  it('emits passCompleted when job dueDate changes between polls', async () => {
    const DUE_B = new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString();
    let callCount = 0;
    const getCleanupJobsMock = vi.fn().mockImplementation(() => {
      callCount++;
      return callCount === 1
        ? of([makeJob({ id: 'j1', dueDate: FUTURE_DUE })])
        : of([makeJob({ id: 'j1', dueDate: DUE_B })]);
    });
    const spy = vi.fn();
    await create({ getCleanupJobs: getCleanupJobsMock }, of(CFG_ENABLED));
    comp.passCompleted.subscribe(spy);
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();

    (comp as unknown as { poll$: Subject<void> }).poll$.next();
    fixture.detectChanges();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('emits passCompleted when job disappears between polls', async () => {
    let callCount = 0;
    const getCleanupJobsMock = vi.fn().mockImplementation(() => {
      callCount++;
      return callCount === 1
        ? of([makeJob({ id: 'j1', dueDate: null })])
        : of([]);
    });
    const spy = vi.fn();
    await create({ getCleanupJobs: getCleanupJobsMock }, of(CFG_NO_WINDOW));
    comp.passCompleted.subscribe(spy);
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();

    (comp as unknown as { poll$: Subject<void> }).poll$.next();
    fixture.detectChanges();
    expect(comp.state.kind).toBe('noSchedule');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('does not emit passCompleted when job sig stays the same between polls', async () => {
    const job = makeJob({ id: 'j1', dueDate: FUTURE_DUE });
    const spy = vi.fn();
    await create({}, of(CFG_ENABLED), of([job]));
    comp.passCompleted.subscribe(spy);
    fixture.detectChanges();

    (comp as unknown as { poll$: Subject<void> }).poll$.next();
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();
  });

  it('does not emit passCompleted on loadError (jobSig skipped)', async () => {
    let callCount = 0;
    const getCleanupConfigMock = vi.fn().mockImplementation(() => {
      callCount++;
      return callCount === 1
        ? of(CFG_ENABLED)
        : throwError(() => ({ status: 500 }));
    });
    const spy = vi.fn();
    await create({ getCleanupConfiguration: getCleanupConfigMock });
    comp.passCompleted.subscribe(spy);
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();

    (comp as unknown as { poll$: Subject<void> }).poll$.next();
    fixture.detectChanges();
    expect(comp.state.kind).toBe('loadError');
    expect(spy).not.toHaveBeenCalled();
  });


  it('shows confirm dialog when onCleanupNow() called', async () => {
    await create();
    fixture.detectChanges();
    comp.onCleanupNow();
    fixture.detectChanges();
    expect(comp.showConfirm).toBe(true);
  });

  it('hides confirm and does NOT call triggerCleanup on cancel', async () => {
    await create();
    fixture.detectChanges();
    comp.onCleanupNow();
    comp.onCancelConfirm();
    fixture.detectChanges();
    expect(comp.showConfirm).toBe(false);
    expect(svc.triggerCleanup).not.toHaveBeenCalled();
  });

  it('calls triggerCleanup on confirm and refreshes', async () => {
    await create();
    fixture.detectChanges();
    const initCalls = (svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length;
    comp.onConfirmCleanup();
    fixture.detectChanges();
    expect(svc.triggerCleanup).toHaveBeenCalledTimes(1);
    expect((svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(initCalls);
  });

  it('sets sessionDisabled and clears actionError when triggerCleanup returns 403', async () => {
    await create({
      triggerCleanup: vi.fn().mockReturnValue(throwError(() => ({ status: 403, error: null })))
    });
    fixture.detectChanges();
    comp.onConfirmCleanup();
    fixture.detectChanges();
    expect(comp.sessionDisabled).toBe(true);
    expect(comp.actionError).toBe('');
  });

  it('button is disabled when isAdmin is false', async () => {
    const adminSubject = new Subject<boolean | null>();
    await create({ isAdmin$: adminSubject.asObservable() });
    fixture.detectChanges();
    adminSubject.next(false);
    fixture.detectChanges();
    expect(comp.isAdmin).toBe(false);
  });

  it('button is not disabled when isAdmin is true', async () => {
    const adminSubject = new Subject<boolean | null>();
    await create({ isAdmin$: adminSubject.asObservable() });
    fixture.detectChanges();
    adminSubject.next(true);
    fixture.detectChanges();
    expect(comp.isAdmin).toBe(true);
    expect(comp.sessionDisabled).toBe(false);
  });

  it('shows server message when triggerCleanup returns 400 with message', async () => {
    await create({
      triggerCleanup: vi.fn().mockReturnValue(throwError(() => ({
        status: 400,
        error: { message: 'Invalid parameters' }
      })))
    });
    fixture.detectChanges();
    comp.onConfirmCleanup();
    fixture.detectChanges();
    expect(comp.actionError).toBe('Invalid parameters');
  });

  it('falls back to generic error when no message on non-403', async () => {
    await create({
      triggerCleanup: vi.fn().mockReturnValue(throwError(() => ({ status: 500, error: null })))
    });
    fixture.detectChanges();
    comp.onConfirmCleanup();
    fixture.detectChanges();
    expect(comp.actionError).toContain('cleanup.error.generic');
  });

  it('dismisses action error', async () => {
    await create({
      triggerCleanup: vi.fn().mockReturnValue(throwError(() => ({ status: 500, error: null })))
    });
    fixture.detectChanges();
    comp.onConfirmCleanup();
    fixture.detectChanges();
    expect(comp.actionError).toBeTruthy();
    comp.dismissActionError();
    expect(comp.actionError).toBe('');
  });

  it('clears action error on new confirm', async () => {
    await create();
    fixture.detectChanges();
    comp.actionError = 'previous error';
    comp.onConfirmCleanup();
    fixture.detectChanges();
    expect(comp.actionError).toBe('');
  });


  it('calls setJobRetries(jobId, 1) for each failed job on retry', async () => {
    const job1 = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err1' });
    const job2 = makeJob({ id: 'j2', retries: 0, exceptionMessage: 'err2' });
    await create({}, of(CFG_ENABLED), of([job1, job2]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('failed');

    comp.onRetry();
    fixture.detectChanges();

    expect(svc.setJobRetries).toHaveBeenCalledWith('j1', 1);
    expect(svc.setJobRetries).toHaveBeenCalledWith('j2', 1);
  });

  it('refreshes after retry', async () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'err' });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    const initCalls = (svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length;
    comp.onRetry();
    fixture.detectChanges();
    expect((svc.getCleanupConfiguration as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(initCalls);
  });

  it('shows generic retry error when any setJobRetries fails (non-403)', async () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'err' });
    await create(
      { setJobRetries: vi.fn().mockReturnValue(throwError(() => ({ status: 500 }))) },
      of(CFG_ENABLED),
      of([job])
    );
    fixture.detectChanges();
    comp.onRetry();
    fixture.detectChanges();
    expect(comp.actionError).toContain('cleanup.retry.error');
    expect(comp.retryDisabled).toBe(false);
  });

  it('shows 403 retry error and sets retryDisabled when setJobRetries returns 403', async () => {
    const job = makeJob({ retries: 0, exceptionMessage: 'err' });
    await create(
      { setJobRetries: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))) },
      of(CFG_ENABLED),
      of([job])
    );
    fixture.detectChanges();
    comp.onRetry();
    fixture.detectChanges();
    expect(comp.retryDisabled).toBe(true);
    expect(comp.actionError).toContain('cleanup.retry.error.403');
  });


  it('loads stack trace when details is opened', async () => {
    const job = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err' });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();

    const details = document.createElement('details');
    details.open = true;
    comp.onDetailsToggle('j1', { target: details } as unknown as Event);
    fixture.detectChanges();

    expect(svc.getJobStacktrace).toHaveBeenCalledWith('j1');
    expect(comp.stackTrace['j1']).toBe('stack trace here');
  });

  it('does not load stack trace again when already loaded', async () => {
    const job = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err' });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();

    const details = document.createElement('details');
    details.open = true;
    comp.onDetailsToggle('j1', { target: details } as unknown as Event);
    comp.onDetailsToggle('j1', { target: details } as unknown as Event);
    fixture.detectChanges();

    expect(svc.getJobStacktrace).toHaveBeenCalledTimes(1);
  });

  it('shows loading while stack trace is fetching', async () => {
    const slow$ = new Subject<string>();
    const job = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err' });
    await create(
      { getJobStacktrace: vi.fn().mockReturnValue(slow$) },
      of(CFG_ENABLED),
      of([job])
    );
    fixture.detectChanges();

    const details = document.createElement('details');
    details.open = true;
    comp.onDetailsToggle('j1', { target: details } as unknown as Event);
    fixture.detectChanges();

    expect(comp.stackTrace['j1']).toBe('loading');
  });

  it('shows error when stack trace fetch fails', async () => {
    const job = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err' });
    await create(
      { getJobStacktrace: vi.fn().mockReturnValue(throwError(() => ({ status: 500 }))) },
      of(CFG_ENABLED),
      of([job])
    );
    fixture.detectChanges();

    const details = document.createElement('details');
    details.open = true;
    comp.onDetailsToggle('j1', { target: details } as unknown as Event);
    fixture.detectChanges();

    expect(comp.stackTrace['j1']).toBe('error');
  });

  it('does not load stack trace when details is closed', async () => {
    const job = makeJob({ id: 'j1', retries: 0, exceptionMessage: 'err' });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();

    const details = document.createElement('details');
    details.open = false;
    comp.onDetailsToggle('j1', { target: details } as unknown as Event);

    expect(svc.getJobStacktrace).not.toHaveBeenCalled();
  });


  it('failedJobs returns empty array when state is not failed', async () => {
    await create();
    fixture.detectChanges();
    expect(comp.failedJobs).toEqual([]);
  });

  it('stateTitle returns key string for disabled state', async () => {
    await create({}, of(CFG_DISABLED), of([]));
    fixture.detectChanges();
    expect(comp.stateTitle).toContain('state.disabled');
  });

  it('stateTitle returns key string for noSchedule state (no jobs)', async () => {
    await create({}, of(CFG_NO_WINDOW), of([]));
    fixture.detectChanges();
    expect(comp.stateTitle).toContain('state.noSchedule');
    expect(comp.stateTitle).not.toContain('WithJob');
  });

  it('stateTitle returns noScheduleWithJob when noSchedule state has nextJobDueDate', async () => {
    const futureDue = new Date(Date.now() + 10 * 60_000).toISOString();
    const job = makeJob({ dueDate: futureDue });
    await create({}, of(CFG_NO_WINDOW), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('noSchedule');
    if (comp.state.kind === 'noSchedule') {
      expect(comp.state.nextJobDueDate).not.toBeNull();
    }
    expect(comp.stateTitle).toContain('state.noScheduleWithJob');
  });

  it('stateTitle returns key string with params for scheduled state', async () => {
    const job = makeJob({ dueDate: FUTURE_DUE });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    expect(comp.stateTitle).toContain('state.scheduled');
  });

  it('scheduledWindowStart/End reflect config values', async () => {
    const job = makeJob({ dueDate: FUTURE_DUE });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('scheduled');
    expect(comp.scheduledWindowStart).toBe('23:00');
    expect(comp.scheduledWindowEnd).toBe('03:00');
  });


  describe('stateBadgeKey', () => {
    it('returns manualOnly for noSchedule', async () => {
      await create({}, of(CFG_NO_WINDOW), of([]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('noSchedule');
      expect(comp.stateBadgeKey).toContain('badge.manualOnly');
    });

    it('returns scheduled for scheduled state', async () => {
      const job = makeJob({ dueDate: FUTURE_DUE });
      await create({}, of(CFG_ENABLED), of([job]));
      fixture.detectChanges();
      expect(comp.stateBadgeKey).toContain('badge.scheduled');
    });

    it('returns failed for failed state', async () => {
      const job = makeJob({ retries: 0, exceptionMessage: 'err' });
      await create({}, of(CFG_ENABLED), of([job]));
      fixture.detectChanges();
      expect(comp.stateBadgeKey).toContain('badge.failed');
    });

    it('returns disabled for disabled state', async () => {
      await create({}, of(CFG_DISABLED), of([]));
      fixture.detectChanges();
      expect(comp.stateBadgeKey).toContain('badge.disabled');
    });

    it('returns empty string for loading state', async () => {
      const slow$ = new Subject<HistoryCleanupConfiguration>();
      await create({ getCleanupConfiguration: vi.fn().mockReturnValue(slow$) });
      expect(comp.state.kind).toBe('loading');
      expect(comp.stateBadgeKey).toBe('');
    });

    it('returns active for running state', async () => {
      const job = makeJob({ dueDate: null });
      await create({}, of(CFG_NO_WINDOW), of([job]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('running');
      expect(comp.stateBadgeKey).toContain('badge.active');
    });
  });


  describe('cleanupWindowLine', () => {
    it('shows formatted window when configured', async () => {
      const job = makeJob({ dueDate: FUTURE_DUE });
      await create({}, of(CFG_ENABLED), of([job]));
      fixture.detectChanges();
      expect(comp.cleanupWindowLine).toContain('info.window');
      expect(comp.cleanupWindowLine).toContain('23:00');
      expect(comp.cleanupWindowLine).toContain('03:00');
    });

    it('shows "not configured" when no window', async () => {
      await create({}, of(CFG_NO_WINDOW), of([]));
      fixture.detectChanges();
      expect(comp.cleanupWindowLine).toContain('info.window');
      expect(comp.cleanupWindowLine).toContain('windowNotConfigured');
    });

    it('returns empty string while loading', async () => {
      const slow$ = new Subject<HistoryCleanupConfiguration>();
      await create({ getCleanupConfiguration: vi.fn().mockReturnValue(slow$) });
      expect(comp.cleanupWindowLine).toBe('');
    });
  });


  describe('cleanupWindowLine with ISO dates (different day)', () => {
    const CFG_MON_ISO: HistoryCleanupConfiguration = {
      enabled: true,
      batchWindowStartTime: '2027-01-04T16:00:00.000Z',
      batchWindowEndTime:   '2027-01-04T19:00:00.000Z'
    };

    it('EN: includes day name when window is on a different day', async () => {
      const job = makeJob({ dueDate: '2027-01-04T16:00:00.000Z' });
      await create({}, of(CFG_MON_ISO), of([job]));
      fixture.detectChanges();
      const line = comp.cleanupWindowLine;
      expect(line).toContain('info.window');
      expect(line).toContain('Mon');
    });

    it('EN: same-day window does not show day name', async () => {
      const job = makeJob({ dueDate: FUTURE_DUE });
      await create({}, of(CFG_ENABLED), of([job]));
      fixture.detectChanges();
      const line = comp.cleanupWindowLine;
      expect(line).toContain('23:00');
      expect(line).not.toMatch(/Mon|Tue|Wed|Thu|Fri|Sat|Sun/);
    });

    it('midnight-spanning window shows both day names when start and end are on different days', async () => {
      const cfgSpan: HistoryCleanupConfiguration = {
        enabled: true,
        batchWindowStartTime: '2027-01-04T16:00:00.000Z',
        batchWindowEndTime:   '2027-01-05T11:00:00.000Z'
      };
      const job = makeJob({ dueDate: '2027-01-04T16:00:00.000Z' });
      await create({}, of(cfgSpan), of([job]));
      fixture.detectChanges();
      const line = comp.cleanupWindowLine;
      expect(line).toContain('Mon');
      expect(line).toContain('Tue');
    });

    it('FR locale: includes French day name', async () => {
      const job = makeJob({ dueDate: '2027-01-04T16:00:00.000Z' });
      await create({}, of(CFG_MON_ISO), of([job]));
      fixture.detectChanges();
      const translateSvc = TestBed.inject(TranslateService);
      (translateSvc as unknown as { locale: string }).locale = 'fr-FR';
      const line = comp.cleanupWindowLine;
      expect(line).toContain('lun.');
    });
  });

  describe('runningNextPassLine / noScheduleNextPassLine with ISO dates', () => {
    it('EN: shows nextPassOn with day name when dueDate is not today', async () => {
      await create();
      fixture.detectChanges();
      comp.state = { kind: 'running', dueDate: '2027-01-04T16:00:00.000Z' };
      const line = comp.runningNextPassLine;
      expect(line).toContain('nextPassOn');
      expect(line).toContain('Mon');
    });

    it('EN: shows nextPass (no date) when dueDate is today', async () => {
      await create();
      fixture.detectChanges();
      const futureDue = new Date(Date.now() + 10 * 60_000).toISOString();
      comp.state = { kind: 'running', dueDate: futureDue };
      const line = comp.runningNextPassLine;
      expect(line).toContain('info.nextPass');
      expect(line).not.toContain('nextPassOn');
    });

    it('FR locale: shows nextPassOn with French date format', async () => {
      await create();
      fixture.detectChanges();
      const translateSvc = TestBed.inject(TranslateService);
      (translateSvc as unknown as { locale: string }).locale = 'fr-FR';
      comp.state = { kind: 'running', dueDate: '2027-01-04T16:00:00.000Z' };
      const line = comp.runningNextPassLine;
      expect(line).toContain('nextPassOn');
      expect(line).toContain('lun.');
    });

    it('noScheduleNextPassLine also uses nextPassOn for different-day due date', async () => {
      await create();
      fixture.detectChanges();
      comp.state = { kind: 'noSchedule', nextJobDueDate: '2027-01-04T16:00:00.000Z' };
      const line = comp.noScheduleNextPassLine;
      expect(line).toContain('nextPassOn');
      expect(line).toContain('Mon');
    });
  });

  describe('formatRelativeTime with days', () => {
    it('returns day-unit for diff >= 24 h', () => {
      const target = Date.now() + 6 * 24 * 60 * 60 * 1000; // 6 days
      const result = comp.formatRelativeTime(target);
      // en-US RTF: "in 6 days"
      expect(result).toMatch(/6/);
      expect(result).toMatch(/day/);
    });

    it('returns hour-unit for diff between 1h and 24h', () => {
      const target = Date.now() + 3 * 60 * 60 * 1000;
      const result = comp.formatRelativeTime(target);
      expect(result).toMatch(/3/);
      expect(result).toMatch(/hour/);
    });
  });

  describe('cleanupEnabledLine', () => {
    it('returns historyEnabled key when config.enabled=true', async () => {
      await create({}, of(CFG_NO_WINDOW), of([]));
      fixture.detectChanges();
      expect(comp.cleanupEnabledLine).toContain('historyEnabled');
    });
  });


  it('disabled state: subtitle present, info rows absent, button disabled with tooltip', async () => {
    await create({}, of(CFG_DISABLED), of([]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('disabled');
    const subtitle = fixture.nativeElement.querySelector('.cs-info-row');
    expect(subtitle).not.toBeNull();
    expect(subtitle?.textContent).toContain('disabled.subtitle');
    expect(fixture.nativeElement.querySelector('.cs-info-rows')).toBeNull();
    const btn = fixture.nativeElement.querySelector('.cs-btn') as HTMLButtonElement;
    expect(btn?.disabled).toBe(true);
    const wrapper = fixture.nativeElement.querySelector('.cs-btn-wrapper');
    expect(wrapper?.getAttribute('title')).toContain('disabledEngine');
  });

  it('scheduled state: info rows are present', async () => {
    const job = makeJob({ dueDate: FUTURE_DUE });
    await create({}, of(CFG_ENABLED), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('scheduled');
    expect(fixture.nativeElement.querySelector('.cs-info-rows')).not.toBeNull();
  });

  it('running state: button is enabled (not disabled)', async () => {
    const job = makeJob({ dueDate: null });
    await create({}, of(CFG_NO_WINDOW), of([job]));
    fixture.detectChanges();
    expect(comp.state.kind).toBe('running');
    const btn = fixture.nativeElement.querySelector('.cs-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn?.disabled).toBe(false);
  });

  describe('runningNextPassLine', () => {
    it('returns nextPassNow when dueDate is null', async () => {
      const job = makeJob({ dueDate: null });
      await create({}, of(CFG_NO_WINDOW), of([job]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('running');
      expect(comp.runningNextPassLine).toContain('nextPassNow');
    });

    it('returns nextPassNow when dueDate is in the past', async () => {
      const job = makeJob({ dueDate: PAST_DUE_FIXED });
      await create({}, of(CFG_ENABLED), of([job]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('running');
      expect(comp.runningNextPassLine).toContain('nextPassNow');
    });

    it('returns formatted time key when dueDate is in the future', async () => {
      const futureDue = new Date(Date.now() + 10 * 60_000).toISOString();
      await create();
      fixture.detectChanges();
      comp.state = { kind: 'running', dueDate: futureDue };
      expect(comp.runningNextPassLine).toContain('info.nextPass');
    });

    it('returns empty string when state is not running', async () => {
      await create({}, of(CFG_NO_WINDOW), of([]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('noSchedule');
      expect(comp.runningNextPassLine).toBe('');
    });
  });

  describe('noScheduleNextPassLine', () => {
    it('returns empty string when nextJobDueDate is null (no jobs)', async () => {
      await create({}, of(CFG_NO_WINDOW), of([]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('noSchedule');
      expect(comp.noScheduleNextPassLine).toBe('');
    });

    it('returns formatted time key when nextJobDueDate is in the future', async () => {
      const futureDue = new Date(Date.now() + 10 * 60_000).toISOString();
      const job = makeJob({ dueDate: futureDue });
      await create({}, of(CFG_NO_WINDOW), of([job]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('noSchedule');
      if (comp.state.kind === 'noSchedule') {
        expect(comp.state.nextJobDueDate).toBe(futureDue);
      }
      expect(comp.noScheduleNextPassLine).toContain('info.nextPass');
    });

    it('returns nextPassNow when nextJobDueDate is in the past (state set directly)', async () => {
      await create();
      fixture.detectChanges();
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      comp.state = { kind: 'noSchedule', nextJobDueDate: pastDue };
      expect(comp.noScheduleNextPassLine).toContain('nextPassNow');
    });

    it('returns empty string when state is not noSchedule', async () => {
      await create({}, of(CFG_DISABLED), of([]));
      fixture.detectChanges();
      expect(comp.state.kind).toBe('disabled');
      expect(comp.noScheduleNextPassLine).toBe('');
    });
  });

  it('calls markForCheck when language changes', async () => {
    await create({}, of(CFG_DISABLED), of([]));
    fixture.detectChanges();
    const spy = vi.spyOn(comp['cdr'], 'markForCheck');
    langSubject.next('fr');
    expect(spy).toHaveBeenCalled();
  });

  describe('icon box state class', () => {
    it('icon box has cs-icon-box--scheduled class in scheduled state', async () => {
      const job = makeJob({ dueDate: FUTURE_DUE });
      await create({}, of(CFG_ENABLED), of([job]));
      fixture.detectChanges();
      const box = fixture.nativeElement.querySelector('.cs-icon-box');
      expect(box?.classList.contains('cs-icon-box--scheduled')).toBe(true);
    });

    it('icon box has cs-icon-box--disabled class in disabled state', async () => {
      await create({}, of(CFG_DISABLED), of([]));
      fixture.detectChanges();
      const box = fixture.nativeElement.querySelector('.cs-icon-box');
      expect(box?.classList.contains('cs-icon-box--disabled')).toBe(true);
    });

    it('icon box has cs-icon-box--noSchedule class in noSchedule state', async () => {
      await create({}, of(CFG_NO_WINDOW), of([]));
      fixture.detectChanges();
      const box = fixture.nativeElement.querySelector('.cs-icon-box');
      expect(box?.classList.contains('cs-icon-box--noSchedule')).toBe(true);
    });
  });
});
