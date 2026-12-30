import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AdminService } from '../../../services/admin/admin.service';

// ---- Domain types ------------------------------------------------

export interface CleanableProcessInstanceReportItem {
  processDefinitionId: string;
  processDefinitionKey: string;
  processDefinitionName: string | null;
  processDefinitionVersion: number;
  historyTimeToLive: number | null;
  finishedProcessInstanceCount: number;
  cleanableProcessInstanceCount: number;
  tenantId: string | null;
}

export interface CleanableDecisionInstanceReportItem {
  decisionDefinitionId: string;
  decisionDefinitionKey: string;
  decisionDefinitionName: string | null;
  decisionDefinitionVersion: number;
  historyTimeToLive: number | null;
  finishedDecisionInstanceCount: number;
  cleanableDecisionInstanceCount: number;
  tenantId: string | null;
}

export interface CleanableCaseInstanceReportItem {
  caseDefinitionId: string;
  caseDefinitionKey: string;
  caseDefinitionName: string | null;
  caseDefinitionVersion: number;
  historyTimeToLive: number | null;
  finishedCaseInstanceCount: number;
  cleanableCaseInstanceCount: number;
  tenantId: string | null;
}

export interface CleanableBatchReportItem {
  batchType: string;
  historyTimeToLive: number | null;
  finishedBatchesCount: number;
  cleanableBatchesCount: number;
}

export interface HistoryCleanupConfiguration {
  enabled: boolean;
  batchWindowStartTime: string | null;
  batchWindowEndTime: string | null;
}

export interface CleanupJob {
  id: string;
  dueDate: string | null;
  suspended: boolean;
  retries: number;
  exceptionMessage: string | null;
  failedActivityId: string | null;
  createTime: string | null;
}

export interface MetricSum {
  result: number;
}

export interface MetricInterval {
  name: string;
  timestamp: string;
  reporter: string;
  value: number;
}

export interface CountResult {
  count: number;
}

export type DefinitionKind = 'process' | 'decision' | 'case';

export interface SiblingDefinition {
  id: string;
  version: number;
  historyTimeToLive: number | null;
}

// ---- Service -------------------------------------------------------

@Injectable({ providedIn: 'root' })
export class HistoryCleanupService extends AdminService {

  enforceHistoryTimeToLive = false;

  // Admin status is inferred from GET batch cleanable-count: 200 → likely admin, 403 → non-admin.
  // Engine admins (adminGroups / adminUsers) bypass permission checks and always get 200.
  // A non-admin with READ_HISTORY on BATCH would also receive 200 and appear as admin here;
  // the POST 403 safety net (sessionDisabled) covers that edge case at trigger time.
  private readonly adminStatusSubject = new BehaviorSubject<boolean | null>(null);
  readonly isAdmin$ = this.adminStatusSubject.asObservable();

  notifyAdminStatus(isAdmin: boolean): void {
    this.adminStatusSubject.next(isAdmin);
  }

  private readonly historyUrl = `${this.engineUrl}/history`;

  // --- Cleanable reports ---

  getCleanableProcessReport(compact: boolean, firstResult: number, maxResults: number, sortOrder: 'asc' | 'desc' = 'desc'): Observable<CleanableProcessInstanceReportItem[]> {
    const url = `${this.historyUrl}/process-definition/cleanable-process-instance-report`
      + `?sortBy=finished&sortOrder=${sortOrder}&compact=${compact}&firstResult=${firstResult}&maxResults=${maxResults}`;
    return this.http.get<CleanableProcessInstanceReportItem[]>(url, { withCredentials: true });
  }

  getCleanableProcessReportCount(compact: boolean): Observable<CountResult> {
    return this.http.get<CountResult>(
      `${this.historyUrl}/process-definition/cleanable-process-instance-report/count?compact=${compact}`,
      { withCredentials: true }
    );
  }

  getCleanableDecisionReport(compact: boolean, firstResult: number, maxResults: number, sortOrder: 'asc' | 'desc' = 'desc'): Observable<CleanableDecisionInstanceReportItem[]> {
    const url = `${this.historyUrl}/decision-definition/cleanable-decision-instance-report`
      + `?sortBy=finished&sortOrder=${sortOrder}&compact=${compact}&firstResult=${firstResult}&maxResults=${maxResults}`;
    return this.http.get<CleanableDecisionInstanceReportItem[]>(url, { withCredentials: true });
  }

  getCleanableDecisionReportCount(compact: boolean): Observable<CountResult> {
    return this.http.get<CountResult>(
      `${this.historyUrl}/decision-definition/cleanable-decision-instance-report/count?compact=${compact}`,
      { withCredentials: true }
    );
  }

  getCleanableCaseReport(compact: boolean, firstResult: number, maxResults: number, sortOrder: 'asc' | 'desc' = 'desc'): Observable<CleanableCaseInstanceReportItem[]> {
    const url = `${this.historyUrl}/case-definition/cleanable-case-instance-report`
      + `?sortBy=finished&sortOrder=${sortOrder}&compact=${compact}&firstResult=${firstResult}&maxResults=${maxResults}`;
    return this.http.get<CleanableCaseInstanceReportItem[]>(url, { withCredentials: true });
  }

  getCleanableCaseReportCount(compact: boolean): Observable<CountResult> {
    return this.http.get<CountResult>(
      `${this.historyUrl}/case-definition/cleanable-case-instance-report/count?compact=${compact}`,
      { withCredentials: true }
    );
  }

  getCleanableBatchReport(compact: boolean, firstResult: number, maxResults: number, sortOrder: 'asc' | 'desc' = 'desc'): Observable<CleanableBatchReportItem[]> {
    const url = `${this.historyUrl}/batch/cleanable-batch-report`
      + `?sortBy=finished&sortOrder=${sortOrder}&compact=${compact}&firstResult=${firstResult}&maxResults=${maxResults}`;
    return this.http.get<CleanableBatchReportItem[]>(url, { withCredentials: true });
  }

  getCleanableBatchReportCount(compact: boolean): Observable<CountResult> {
    return this.http.get<CountResult>(
      `${this.historyUrl}/batch/cleanable-batch-report/count?compact=${compact}`,
      { withCredentials: true }
    );
  }

  // --- Cleanup configuration & jobs ---

  getCleanupConfiguration(): Observable<HistoryCleanupConfiguration> {
    return this.get<HistoryCleanupConfiguration>(`${this.historyUrl}/cleanup/configuration`);
  }

  // 404 means no jobs exist → return empty array; all other errors propagate.
  getCleanupJobs(): Observable<CleanupJob[]> {
    return this.get<CleanupJob[]>(`${this.historyUrl}/cleanup/jobs`).pipe(
      catchError((error: { status: number }) => {
        if (error.status === 404) {
          return of([] as CleanupJob[]);
        }
        throw error;
      })
    );
  }

  // --- Job management ---

  getJobStacktrace(jobId: string): Observable<string> {
    return this.http.get(`${this.engineUrl}/job/${encodeURIComponent(jobId)}/stacktrace`, {
      responseType: 'text',
      withCredentials: true
    });
  }

  setJobRetries(jobId: string, retries: number): Observable<void> {
    return this.put<void>(`${this.engineUrl}/job/${encodeURIComponent(jobId)}/retries`, { retries });
  }

  // --- Trigger cleanup ---

  triggerCleanup(): Observable<CleanupJob> {
    return this.post<CleanupJob>(`${this.historyUrl}/cleanup?immediatelyDue=true`, null);
  }

  // --- Sibling definitions (same key + tenant) ---

  getSiblingDefinitions(kind: DefinitionKind, key: string, tenantId: string | null | undefined): Observable<SiblingDefinition[]> {
    const segment = kind === 'process' ? 'process-definition'
      : kind === 'decision' ? 'decision-definition'
      : 'case-definition';
    const tenantParam = tenantId
      ? `&tenantIdIn=${encodeURIComponent(tenantId)}`
      : '&withoutTenantId=true';
    const url = `${this.engineUrl}/${segment}?key=${encodeURIComponent(key)}&sortBy=version&sortOrder=asc&maxResults=1000${tenantParam}`;
    return this.http.get<SiblingDefinition[]>(url, { withCredentials: true });
  }

  // --- Update TTL ---

  updateHistoryTimeToLive(kind: DefinitionKind, definitionId: string, days: number | null): Observable<void> {
    const segment = kind === 'process' ? 'process-definition'
      : kind === 'decision' ? 'decision-definition'
      : 'case-definition';
    return this.put<void>(
      `${this.engineUrl}/${segment}/${encodeURIComponent(definitionId)}/history-time-to-live`,
      { historyTimeToLive: days }
    );
  }

  // --- Metrics ---
  // HttpParams' default encoder rewrites %2B back to + (which servers parse as space).
  // We pre-encode dates with encodeURIComponent and embed them directly in the URL string
  // so Angular sends them verbatim, preserving the %2B timezone offset.

  getMetricSum(name: string, start: Date, end: Date): Observable<MetricSum> {
    const url = `${this.engineUrl}/metrics/${encodeURIComponent(name)}/sum`
      + `?startDate=${this.encodedDate(start)}&endDate=${this.encodedDate(end)}`;
    return this.http.get<MetricSum>(url, { withCredentials: true });
  }

  getMetricIntervals(name: string, start: Date, end: Date, intervalSeconds: number, maxResults?: number): Observable<MetricInterval[]> {
    let url = `${this.engineUrl}/metrics`
      + `?name=${encodeURIComponent(name)}&startDate=${this.encodedDate(start)}&endDate=${this.encodedDate(end)}&interval=${intervalSeconds}`;
    if (maxResults !== undefined) {
      url += `&maxResults=${maxResults}`;
    }
    return this.http.get<MetricInterval[]>(url, { withCredentials: true });
  }

  // --- Date utilities (public so the spec can verify the format directly) ---

  // Produces yyyy-MM-dd'T'HH:mm:ss.SSS+0000 (always UTC, always +0000).
  formatDate(date: Date): string {
    const pad = (n: number, len = 2): string => n.toString().padStart(len, '0');
    const y  = date.getUTCFullYear();
    const mo = pad(date.getUTCMonth() + 1);
    const d  = pad(date.getUTCDate());
    const h  = pad(date.getUTCHours());
    const mi = pad(date.getUTCMinutes());
    const s  = pad(date.getUTCSeconds());
    const ms = pad(date.getUTCMilliseconds(), 3);
    return `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}+0000`;
  }

  // Returns encodeURIComponent(formatDate(date)): + → %2B, : → %3A.
  encodedDate(date: Date): string {
    return encodeURIComponent(this.formatDate(date));
  }
}
