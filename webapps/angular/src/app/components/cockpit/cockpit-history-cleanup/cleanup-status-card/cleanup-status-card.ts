import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  EventEmitter,
  OnInit,
  Output,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Observable,
  Subject,
  forkJoin,
  fromEvent,
  merge,
  of,
  timer
} from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { ConfirmDialogComponent } from '../../../../shared/confirm-dialog/confirm-dialog';
import {
  CleanupJob,
  HistoryCleanupConfiguration,
  HistoryCleanupService
} from '../history-cleanup.service';


export type CleanupState =
  | { kind: 'loading' }
  | { kind: 'loadError' }
  | { kind: 'disabled' }
  | { kind: 'failed'; jobs: CleanupJob[] }
  | { kind: 'running'; dueDate: string | null }
  | { kind: 'scheduled'; targetMs: number; windowStart: string; windowEnd: string }
  | { kind: 'noSchedule'; nextJobDueDate: string | null };


export function computeCleanupState(
  config: HistoryCleanupConfiguration,
  jobs: CleanupJob[],
  now: Date,
  locale?: string,
  timeZone?: string
): Exclude<CleanupState, { kind: 'loading' } | { kind: 'loadError' }> {
  if (!config.enabled) return { kind: 'disabled' };

  const failedJobs = jobs.filter(j => !j.suspended && j.retries === 0 && !!j.exceptionMessage);
  if (failedJobs.length > 0) return { kind: 'failed', jobs: failedJobs };

  const hasWindow = !!(config.batchWindowStartTime && config.batchWindowEndTime);
  const activeJobs = jobs.filter(j => !j.suspended);

  const isJobRunning = (j: CleanupJob): boolean => {
    if (j.dueDate === null) return true;
    if (new Date(j.dueDate).getTime() <= now.getTime()) return true;
    if (!hasWindow) return false;
    return isTimeInWindow(config.batchWindowStartTime!, config.batchWindowEndTime!, now, locale, timeZone);
  };

  if (activeJobs.some(isJobRunning)) {
    const runningJob = activeJobs.find(isJobRunning);
    return { kind: 'running', dueDate: runningJob?.dueDate ?? null };
  }

  if (hasWindow) {
    const futureJob = activeJobs.find(
      j => j.dueDate !== null && new Date(j.dueDate).getTime() > now.getTime()
    );
    const targetMs = futureJob
      ? new Date(futureJob.dueDate!).getTime()
      : nextWindowStartMs(config.batchWindowStartTime!, now, locale, timeZone);
    return {
      kind: 'scheduled',
      targetMs,
      windowStart: formatWindowTime(config.batchWindowStartTime!, locale, timeZone),
      windowEnd: formatWindowTime(config.batchWindowEndTime!, locale, timeZone)
    };
  }

  const nextJob = activeJobs
    .filter(j => j.dueDate !== null && new Date(j.dueDate).getTime() > now.getTime())
    .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime())[0];
  return { kind: 'noSchedule', nextJobDueDate: nextJob?.dueDate ?? null };
}

function parseWindowTime(isoOrTime: string): Date | null {
  if (isoOrTime.includes('T')) {
    return new Date(isoOrTime);
  }
  if (/[+\-]\d{2}:?\d{2}$/.test(isoOrTime) || isoOrTime.endsWith('Z')) {
    const today = new Date().toISOString().slice(0, 10);
    return new Date(`${today}T${isoOrTime}`);
  }
  return null;
}

function getMinutesInZone(d: Date, timeZone?: string): number {
  if (!timeZone) return d.getHours() * 60 + d.getMinutes();
  const parts = new Intl.DateTimeFormat('en', {
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone
  }).formatToParts(d);
  return Number(parts.find(p => p.type === 'hour')?.value ?? 0) * 60
       + Number(parts.find(p => p.type === 'minute')?.value ?? 0);
}

export function extractHHmm(
  isoOrTime: string,
  locale: string = typeof navigator !== 'undefined' ? (navigator.language || 'en-US') : 'en-US',
  timeZone?: string
): string {
  const d = parseWindowTime(isoOrTime);
  if (d === null || isNaN(d.getTime())) {
    return isoOrTime.length >= 5 ? isoOrTime.substring(0, 5) : isoOrTime;
  }
  const dtf = new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(timeZone ? { timeZone } : {})
  });
  const parts = dtf.formatToParts(d);
  const h = parts.find(p => p.type === 'hour')?.value ?? '00';
  const m = parts.find(p => p.type === 'minute')?.value ?? '00';
  return `${h}:${m}`;
}

export function isTimeInWindow(
  start: string, end: string, now: Date,
  locale?: string, timeZone?: string
): boolean {
  if (start.includes('T') && end.includes('T')) {
    const nowMs = now.getTime();
    return new Date(start).getTime() <= nowMs && nowMs < new Date(end).getTime();
  }
  const [sh, sm] = extractHHmm(start, locale, timeZone).split(':').map(Number);
  const [eh, em] = extractHHmm(end, locale, timeZone).split(':').map(Number);
  const nowMin = getMinutesInZone(now, timeZone);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  return startMin <= endMin
    ? nowMin >= startMin && nowMin < endMin
    : nowMin >= startMin || nowMin < endMin;
}

function nextWindowStartMs(
  start: string, now: Date,
  locale?: string, timeZone?: string
): number {
  if (start.includes('T')) {
    return new Date(start).getTime();
  }
  const [sh, sm] = extractHHmm(start, locale, timeZone).split(':').map(Number);
  const targetMin = sh * 60 + sm;
  const nowMin = getMinutesInZone(now, timeZone);
  let diffMin = targetMin - nowMin;
  if (diffMin <= 0) diffMin += 24 * 60;
  return now.getTime() + diffMin * 60_000;
}

export function formatWindowTime(t: string, locale?: string, timeZone?: string): string {
  if (!t) return '';
  return extractHHmm(t, locale, timeZone);
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}


@Component({
  selector: 'app-cleanup-status-card',
  standalone: true,
  imports: [CommonModule, TranslatePipe, ConfirmDialogComponent],
  templateUrl: './cleanup-status-card.html',
  styleUrl: './cleanup-status-card.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CleanupStatusCardComponent implements OnInit {
  private svc = inject(HistoryCleanupService);
  private cdr = inject(ChangeDetectorRef);
  private translateSvc = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  @Output() passCompleted = new EventEmitter<void>();

  state: CleanupState = { kind: 'loading' };
  showConfirm = false;
  actionError = '';
  stackTrace: Record<string, string | 'loading' | 'error'> = {};
  isAdmin: boolean | null = null;
  sessionDisabled = false;
  retryDisabled = false;
  private rawConfig: HistoryCleanupConfiguration | null = null;

  private prevJobSig: string | undefined = undefined;
  private readonly poll$ = new Subject<void>();
  private readonly refresh$ = new Subject<void>();

  ngOnInit(): void {
    this.svc.isAdmin$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(isAdmin => { this.isAdmin = isAdmin; this.cdr.markForCheck(); });

    this.translateSvc.currentLang$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.cdr.markForCheck());

    merge(this.poll$, this.refresh$).pipe(
      switchMap(() => this.fetch()),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(({ state, jobSig }) => this.applyState(state, jobSig));

    this.poll$.next();

    timer(5000, 5000).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => {
      if (!document.hidden) this.poll$.next();
    });

    fromEvent(document, 'visibilitychange').pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => {
      if (!document.hidden) this.poll$.next();
    });
  }

  private fetch(): Observable<{ state: CleanupState; jobSig: string | undefined }> {
    return forkJoin({
      config: this.svc.getCleanupConfiguration(),
      jobs: this.svc.getCleanupJobs()
    }).pipe(
      map(({ config, jobs }) => {
        this.rawConfig = config;
        const state = computeCleanupState(config, jobs, new Date());
        const jobSig = jobs
          .filter(j => !j.suspended)
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(j => `${j.id}:${j.dueDate ?? 'null'}`)
          .join(';');
        return { state, jobSig };
      }),
      catchError(() => of({ state: { kind: 'loadError' } as CleanupState, jobSig: undefined as string | undefined }))
    );
  }

  private applyState(next: CleanupState, jobSig: string | undefined): void {
    if (jobSig !== undefined) {
      if (this.prevJobSig !== undefined && jobSig !== this.prevJobSig) {
        this.passCompleted.emit();
      }
      this.prevJobSig = jobSig;
    }
    this.state = next;
    this.cdr.markForCheck();
  }


  get failedJobs(): CleanupJob[] {
    return this.state.kind === 'failed' ? this.state.jobs : [];
  }

  get scheduledTargetMs(): number {
    return this.state.kind === 'scheduled' ? this.state.targetMs : 0;
  }

  get scheduledWindowStart(): string {
    return this.state.kind === 'scheduled' ? this.state.windowStart : '';
  }

  get scheduledWindowEnd(): string {
    return this.state.kind === 'scheduled' ? this.state.windowEnd : '';
  }

  get stateTitle(): string {
    switch (this.state.kind) {
      case 'loading':
      case 'loadError':
        return '';
      case 'disabled':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.disabled');
      case 'failed':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.failed');
      case 'running':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.windowOpen');
      case 'scheduled':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.scheduled', {
          when: this.formatRelativeTime(this.state.targetMs)
        });
      case 'noSchedule':
        return this.state.nextJobDueDate
          ? this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.noScheduleWithJob')
          : this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.noSchedule');
    }
  }

  get stateSubtitle(): string {
    switch (this.state.kind) {
      case 'loading':
      case 'loadError':
        return '';
      case 'disabled':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.disabled.subtitle');
      case 'failed':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.failed.subtitle');
      case 'running':
        return '';
      case 'scheduled':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.scheduled.subtitle', {
          start: this.state.windowStart,
          end: this.state.windowEnd
        });
      case 'noSchedule':
        return this.translateSvc.instant('cockpit.historyCleanup.cleanup.state.noSchedule.subtitle');
    }
  }

  get stateBadgeKey(): string {
    switch (this.state.kind) {
      case 'loading':
      case 'loadError':
        return '';
      case 'disabled':
        return 'cockpit.historyCleanup.cleanup.state.badge.disabled';
      case 'failed':
        return 'cockpit.historyCleanup.cleanup.state.badge.failed';
      case 'running':
        return 'cockpit.historyCleanup.cleanup.state.badge.active';
      case 'scheduled':
        return 'cockpit.historyCleanup.cleanup.state.badge.scheduled';
      case 'noSchedule':
        return 'cockpit.historyCleanup.cleanup.state.badge.manualOnly';
    }
  }

  get cleanupWindowLine(): string {
    if (this.state.kind === 'loading' || this.state.kind === 'loadError' || this.state.kind === 'disabled' || !this.rawConfig) return '';
    const locale = this.translateSvc.locale;
    let windowStr: string;
    if (this.rawConfig.batchWindowStartTime && this.rawConfig.batchWindowEndTime) {
      const start = this.rawConfig.batchWindowStartTime;
      const end   = this.rawConfig.batchWindowEndTime;
      const startTime = formatWindowTime(start, locale);
      const endTime   = formatWindowTime(end, locale);
      if (start.includes('T')) {
        const startDate = new Date(start);
        if (!isSameLocalDay(startDate, new Date())) {
          const startDay = startDate.toLocaleDateString(locale, { weekday: 'short' });
          const endDate  = new Date(end);
          windowStr = isSameLocalDay(startDate, endDate)
            ? `${startDay} ${startTime} – ${endTime}`
            : `${startDay} ${startTime} – ${endDate.toLocaleDateString(locale, { weekday: 'short' })} ${endTime}`;
        } else {
          windowStr = `${startTime} – ${endTime}`;
        }
      } else {
        windowStr = `${startTime} – ${endTime}`;
      }
    } else {
      windowStr = this.translateSvc.instant('cockpit.historyCleanup.cleanup.info.windowNotConfigured');
    }
    return this.translateSvc.instant('cockpit.historyCleanup.cleanup.info.window', { window: windowStr });
  }

  get cleanupEnabledLine(): string {
    if (this.state.kind === 'loading' || this.state.kind === 'loadError' || this.state.kind === 'disabled' || !this.rawConfig) return '';
    return this.translateSvc.instant('cockpit.historyCleanup.cleanup.info.historyEnabled');
  }

  private formatNextPassLine(dueDate: string | null): string {
    if (!dueDate || new Date(dueDate).getTime() <= Date.now()) {
      return this.translateSvc.instant('cockpit.historyCleanup.cleanup.info.nextPassNow');
    }
    const due    = new Date(dueDate);
    const locale = this.translateSvc.locale;
    const timeStr = new Intl.DateTimeFormat(locale, {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(due);
    if (!isSameLocalDay(due, new Date())) {
      const dateStr = due.toLocaleDateString(locale, {
        weekday: 'short', month: 'short', day: 'numeric'
      });
      return this.translateSvc.instant('cockpit.historyCleanup.cleanup.info.nextPassOn', {
        date: dateStr, time: timeStr
      });
    }
    return this.translateSvc.instant('cockpit.historyCleanup.cleanup.info.nextPass', { time: timeStr });
  }

  get runningNextPassLine(): string {
    if (this.state.kind !== 'running') return '';
    return this.formatNextPassLine(this.state.dueDate);
  }

  get noScheduleNextPassLine(): string {
    if (this.state.kind !== 'noSchedule') return '';
    if (!this.state.nextJobDueDate) return '';
    return this.formatNextPassLine(this.state.nextJobDueDate);
  }

  get iconBoxClass(): string {
    return this.state.kind === 'running' ? 'scheduled' : this.state.kind;
  }

  get stateBadgeClass(): string {
    return this.state.kind === 'running' ? 'scheduled' : this.state.kind;
  }

  formatRelativeTime(targetMs: number): string {
    const diffMs = targetMs - Date.now();
    const diffMin = Math.round(diffMs / 60_000);
    const rtf = new Intl.RelativeTimeFormat(this.translateSvc.locale, { numeric: 'auto' });
    if (Math.abs(diffMin) >= 24 * 60) {
      return rtf.format(Math.round(diffMin / (24 * 60)), 'day');
    }
    if (Math.abs(diffMin) >= 60) {
      return rtf.format(Math.round(diffMin / 60), 'hour');
    }
    return rtf.format(diffMin, 'minute');
  }


  onCleanupNow(): void {
    this.showConfirm = true;
    this.cdr.markForCheck();
  }

  onCancelConfirm(): void {
    this.showConfirm = false;
    this.cdr.markForCheck();
  }

  onConfirmCleanup(): void {
    this.showConfirm = false;
    this.actionError = '';
    this.cdr.markForCheck();

    this.svc.triggerCleanup()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => { this.refresh$.next(); },
        error: (err: { status: number; error?: { message?: string } }) => {
          if (err.status === 403) {
            this.sessionDisabled = true;
          } else {
            this.actionError = err.error?.message
              || this.translateSvc.instant('cockpit.historyCleanup.cleanup.error.generic');
          }
          this.cdr.markForCheck();
        }
      });
  }

  dismissActionError(): void {
    this.actionError = '';
    this.cdr.markForCheck();
  }


  onLoadRetry(): void {
    this.refresh$.next();
  }


  onRetry(): void {
    if (this.state.kind !== 'failed') return;
    const jobs = this.state.jobs;
    this.actionError = '';
    this.cdr.markForCheck();

    forkJoin(
      jobs.map(j => this.svc.setJobRetries(j.id, 1).pipe(
        map(() => true as const),
        catchError((err: { status: number }) => {
          if (err.status === 403) this.retryDisabled = true;
          return of(false as const);
        })
      ))
    ).pipe(takeUntilDestroyed(this.destroyRef))
     .subscribe(results => {
       if (results.some(r => !r)) {
         this.actionError = this.retryDisabled
           ? this.translateSvc.instant('cockpit.historyCleanup.cleanup.retry.error.403')
           : this.translateSvc.instant('cockpit.historyCleanup.cleanup.retry.error');
         this.cdr.markForCheck();
       }
       this.refresh$.next();
     });
  }


  onDetailsToggle(jobId: string, event: Event): void {
    if ((event.target as HTMLDetailsElement).open) {
      this.loadStackTrace(jobId);
    }
  }

  private loadStackTrace(jobId: string): void {
    if (this.stackTrace[jobId] !== undefined) return;
    this.stackTrace[jobId] = 'loading';
    this.cdr.markForCheck();

    this.svc.getJobStacktrace(jobId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: trace => { this.stackTrace[jobId] = trace; this.cdr.markForCheck(); },
        error: () => { this.stackTrace[jobId] = 'error'; this.cdr.markForCheck(); }
      });
  }
}
