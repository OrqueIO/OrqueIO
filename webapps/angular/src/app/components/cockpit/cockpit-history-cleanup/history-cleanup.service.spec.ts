import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { initTestEnvironment } from '../../../testing/test-utils';
import { HistoryCleanupService, CleanupJob } from './history-cleanup.service';

describe('HistoryCleanupService', () => {
  let service: HistoryCleanupService;
  let httpMock: HttpTestingController;
  const base = '/orqueio/api/engine/engine/default';
  const history = `${base}/history`;

  beforeAll(() => { initTestEnvironment(); });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [HistoryCleanupService, provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(HistoryCleanupService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { httpMock.verify(); });

  // ---- formatDate ------------------------------------------------

  it('formatDate: produces yyyy-MM-dd T HH:mm:ss.SSS+0000 for a UTC Date', () => {
    const d = new Date('2026-12-15T10:30:45.123Z');
    expect(service.formatDate(d)).toBe('2026-12-15T10:30:45.123+0000');
  });

  it('formatDate: pads single-digit fields', () => {
    const d = new Date('2026-01-02T03:04:05.006Z');
    expect(service.formatDate(d)).toBe('2026-01-02T03:04:05.006+0000');
  });

  it('encodedDate: contains %2B and %3A', () => {
    const d = new Date('2026-12-01T00:00:00.000Z');
    const encoded = service.encodedDate(d);
    expect(encoded).toContain('%2B');
    expect(encoded).toContain('%3A');
    expect(encoded).not.toContain('+');
  });

  // ---- Process report --------------------------------------------

  it('getCleanableProcessReport: correct URL, sortBy=finished, sortOrder=desc, pagination', () => {
    service.getCleanableProcessReport(true, 0, 50).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/process-definition/cleanable-process-instance-report') &&
      !r.url.includes('/count')
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.url).toContain('sortBy=finished');
    expect(req.request.url).toContain('sortOrder=desc');
    expect(req.request.url).toContain('compact=true');
    expect(req.request.url).toContain('firstResult=0');
    expect(req.request.url).toContain('maxResults=50');
    req.flush([]);
  });

  it('getCleanableProcessReportCount: correct URL and compact param', () => {
    service.getCleanableProcessReportCount(false).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/process-definition/cleanable-process-instance-report/count')
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.url).toContain('compact=false');
    req.flush({ count: 7 });
  });

  // ---- Decision report -------------------------------------------

  it('getCleanableDecisionReport: correct URL, sortBy=finished, sortOrder=desc', () => {
    service.getCleanableDecisionReport(true, 10, 20).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/decision-definition/cleanable-decision-instance-report') &&
      !r.url.includes('/count')
    );
    expect(req.request.url).toContain('sortBy=finished');
    expect(req.request.url).toContain('sortOrder=desc');
    expect(req.request.url).toContain('firstResult=10');
    expect(req.request.url).toContain('maxResults=20');
    req.flush([]);
  });

  it('getCleanableDecisionReportCount: correct URL', () => {
    service.getCleanableDecisionReportCount(true).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/decision-definition/cleanable-decision-instance-report/count')
    );
    expect(req.request.url).toContain('compact=true');
    req.flush({ count: 0 });
  });

  // ---- Case report -----------------------------------------------

  it('getCleanableCaseReport: correct URL, sortBy=finished, sortOrder=desc', () => {
    service.getCleanableCaseReport(false, 0, 100).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/case-definition/cleanable-case-instance-report') &&
      !r.url.includes('/count')
    );
    expect(req.request.url).toContain('sortBy=finished');
    expect(req.request.url).toContain('sortOrder=desc');
    req.flush([]);
  });

  it('getCleanableCaseReportCount: correct URL', () => {
    service.getCleanableCaseReportCount(false).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/case-definition/cleanable-case-instance-report/count')
    );
    expect(req.request.url).toContain('compact=false');
    req.flush({ count: 0 });
  });

  // ---- Batch report ----------------------------------------------

  it('getCleanableBatchReport: correct URL, sortBy=finished, sortOrder=desc', () => {
    service.getCleanableBatchReport(true, 0, 50).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/batch/cleanable-batch-report') &&
      !r.url.includes('/count')
    );
    expect(req.request.url).toContain('sortBy=finished');
    expect(req.request.url).toContain('sortOrder=desc');
    req.flush([]);
  });

  it('getCleanableBatchReportCount: correct URL', () => {
    service.getCleanableBatchReportCount(true).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/batch/cleanable-batch-report/count')
    );
    expect(req.request.url).toContain('compact=true');
    req.flush({ count: 3 });
  });

  // ---- Cleanup configuration ------------------------------------

  it('getCleanupConfiguration: calls /history/cleanup/configuration', () => {
    service.getCleanupConfiguration().subscribe();
    const req = httpMock.expectOne(r => r.url.includes('/history/cleanup/configuration'));
    expect(req.request.method).toBe('GET');
    req.flush({ enabled: true, batchWindowStartTime: null, batchWindowEndTime: null });
  });

  // ---- getCleanupJobs with 404 handling -------------------------

  it('getCleanupJobs: calls /history/cleanup/jobs', () => {
    const mockJobs: CleanupJob[] = [
      { id: 'j1', dueDate: null, suspended: false, retries: 3, exceptionMessage: null, failedActivityId: null, createTime: null }
    ];
    let result: CleanupJob[] | undefined;
    service.getCleanupJobs().subscribe(jobs => { result = jobs; });
    const req = httpMock.expectOne(r => r.url.includes('/history/cleanup/jobs'));
    expect(req.request.method).toBe('GET');
    req.flush(mockJobs);
    expect(result).toEqual(mockJobs);
  });

  it('getCleanupJobs: 404 → returns empty array', () => {
    let result: CleanupJob[] | undefined;
    service.getCleanupJobs().subscribe(jobs => { result = jobs; });
    const req = httpMock.expectOne(r => r.url.includes('/history/cleanup/jobs'));
    req.flush(null, { status: 404, statusText: 'Not Found' });
    expect(result).toEqual([]);
  });

  it('getCleanupJobs: 500 propagates as error', () => {
    let error: unknown;
    service.getCleanupJobs().subscribe({ error: (e) => { error = e; } });
    const req = httpMock.expectOne(r => r.url.includes('/history/cleanup/jobs'));
    req.flush(null, { status: 500, statusText: 'Server Error' });
    expect((error as { status: number })?.status).toBe(500);
  });

  // ---- getJobStacktrace -----------------------------------------

  it('getJobStacktrace: calls /job/{id}/stacktrace with responseType text', () => {
    let result: string | undefined;
    service.getJobStacktrace('job-abc-123').subscribe(s => { result = s; });
    const req = httpMock.expectOne(r => r.url.includes('/job/job-abc-123/stacktrace'));
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('text');
    req.flush('java.lang.RuntimeException\n\tat org.camunda.Engine.run(Engine.java:42)');
    expect(result).toContain('RuntimeException');
  });

  // ---- setJobRetries --------------------------------------------

  it('setJobRetries: PUT /job/{id}/retries with correct body', () => {
    service.setJobRetries('job-abc', 3).subscribe();
    const req = httpMock.expectOne(r => r.url.includes('/job/job-abc/retries'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ retries: 3 });
    req.flush(null);
  });

  // ---- triggerCleanup -------------------------------------------

  it('triggerCleanup: POST to /history/cleanup with immediatelyDue=true', () => {
    service.triggerCleanup().subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/history/cleanup') && r.url.includes('immediatelyDue=true')
    );
    expect(req.request.method).toBe('POST');
    req.flush({ id: 'job-new', dueDate: null, suspended: false, retries: 3, exceptionMessage: null, failedActivityId: null, createTime: null });
  });

  // ---- updateHistoryTimeToLive ----------------------------------

  it('updateHistoryTimeToLive: PUT /process-definition/{id}/history-time-to-live with days', () => {
    service.updateHistoryTimeToLive('process', 'def-proc-1', 30).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/process-definition/def-proc-1/history-time-to-live')
    );
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ historyTimeToLive: 30 });
    req.flush(null);
  });

  it('updateHistoryTimeToLive: null payload sends historyTimeToLive: null', () => {
    service.updateHistoryTimeToLive('process', 'def-proc-1', null).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/process-definition/def-proc-1/history-time-to-live')
    );
    expect(req.request.body).toEqual({ historyTimeToLive: null });
    req.flush(null);
  });

  it('updateHistoryTimeToLive: decision → /decision-definition/{id}/history-time-to-live', () => {
    service.updateHistoryTimeToLive('decision', 'def-dec-1', 7).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/decision-definition/def-dec-1/history-time-to-live')
    );
    expect(req.request.body).toEqual({ historyTimeToLive: 7 });
    req.flush(null);
  });

  it('updateHistoryTimeToLive: case → /case-definition/{id}/history-time-to-live', () => {
    service.updateHistoryTimeToLive('case', 'def-case-1', 14).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/case-definition/def-case-1/history-time-to-live')
    );
    expect(req.request.method).toBe('PUT');
    req.flush(null);
  });

  // ---- getMetricSum — %2B in URL --------------------------------

  it('getMetricSum: URL contains %2B for timezone offset', () => {
    const start = new Date('2026-12-01T00:00:00.000Z');
    const end   = new Date('2026-12-15T23:59:59.999Z');
    service.getMetricSum('history-cleanup-removed-process-instances', start, end).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/metrics/') && r.url.includes('/sum')
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.url).toContain('%2B');
    expect(req.request.url).toContain('startDate=');
    expect(req.request.url).toContain('endDate=');
    expect(req.request.url).not.toContain('+0000');
    req.flush({ result: 1024 });
  });

  // ---- getMetricIntervals — %2B in URL --------------------------

  it('getMetricIntervals: URL contains %2B, name, and interval', () => {
    const start = new Date('2026-12-01T00:00:00.000Z');
    const end   = new Date('2026-12-15T23:59:59.999Z');
    service.getMetricIntervals('history-cleanup-removed-process-instances', start, end, 3600).subscribe();
    const req = httpMock.expectOne(r =>
      r.url.includes('/metrics') && r.url.includes('interval=3600')
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.url).toContain('%2B');
    expect(req.request.url).toContain('name=history-cleanup-removed-process-instances');
    expect(req.request.url).toContain('startDate=');
    expect(req.request.url).toContain('endDate=');
    req.flush([]);
  });
});
