import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  EventEmitter,
  Input,
  OnChanges,
  OnInit,
  Output,
  SimpleChanges,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, forkJoin } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { PaginationComponent, PageChangeEvent } from '../../../../shared/pagination/pagination';
import {
  HistoryCleanupService,
  CleanableProcessInstanceReportItem,
  CleanableDecisionInstanceReportItem,
  CleanableCaseInstanceReportItem,
  CleanableBatchReportItem
} from '../history-cleanup.service';
import { TtlEditDialogComponent } from './ttl-edit-dialog/ttl-edit-dialog';

export type TabKey = 'process' | 'decision' | 'case' | 'batch';

export interface NormalizedItem {
  id: string;
  name: string;
  version?: number;
  tenantId?: string | null;
  finished: number;
  cleanable: number;
  ttl: number | null;
  ttlLabel: string;
  ttlAriaLabel: string;
  routerLink?: string[];
  definitionId: string;
  kind: TabKey;
}

interface PageResult {
  items: NormalizedItem[];
  totalCount: number;
}

@Component({
  selector: 'app-cleanable-data-card',
  standalone: true,
  imports: [CommonModule, RouterModule, TranslatePipe, PaginationComponent, TtlEditDialogComponent],
  templateUrl: './cleanable-data-card.html',
  styleUrl: './cleanable-data-card.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CleanableDataCardComponent implements OnInit, OnChanges {
  private svc = inject(HistoryCleanupService);
  private cdr = inject(ChangeDetectorRef);
  private translateSvc = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  @Input() compact = true;
  @Input() reloadToken = 0;
  @Output() ttlClick = new EventEmitter<NormalizedItem>();

  currentTab: TabKey = 'process';
  selectedItem: NormalizedItem | null = null;
  triggerEl: HTMLElement | null = null;
  page = 1;
  pageSize = 25;
  readonly pageSizes = [10, 25, 50, 100];

  loading = false;
  error = false;
  items: NormalizedItem[] = [];
  totalCount = 0;

  private reload$ = new Subject<void>();

  get footerStart(): number {
    return this.totalCount === 0 ? 0 : (this.page - 1) * this.pageSize + 1;
  }

  get footerEnd(): number {
    return Math.min(this.page * this.pageSize, this.totalCount);
  }

  get defColumnLabel(): string {
    switch (this.currentTab) {
      case 'process':  return 'cockpit.historyCleanup.cleanableData.col.processDef';
      case 'decision': return 'cockpit.historyCleanup.cleanableData.col.decisionDef';
      case 'case':     return 'cockpit.historyCleanup.cleanableData.col.caseDef';
      default:         return '';
    }
  }

  get emptyMessageKey(): string {
    switch (this.currentTab) {
      case 'process':  return this.compact
        ? 'cockpit.historyCleanup.cleanableData.empty.process'
        : 'cockpit.historyCleanup.cleanableData.empty.processAll';
      case 'decision': return 'cockpit.historyCleanup.cleanableData.empty.decision';
      case 'case':     return 'cockpit.historyCleanup.cleanableData.empty.case';
      case 'batch':    return 'cockpit.historyCleanup.cleanableData.empty.batch';
    }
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
        this.items = [];
        this.cdr.markForCheck();
        return this.loadPage().pipe(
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
      this.loading = false;
      this.items = result.items;
      this.totalCount = result.totalCount;
      this.cdr.markForCheck();
    });

    this.reload$.next();
  }

  setTab(tab: TabKey): void {
    this.currentTab = tab;
    this.page = 1;
    this.reload$.next();
  }

  onCompactChange(event: Event): void {
    this.compact = (event.target as HTMLInputElement).checked;
    this.page = 1;
    this.reload$.next();
  }

  onPageChange(e: PageChangeEvent): void {
    this.page = e.current;
    this.pageSize = e.size;
    this.reload$.next();
  }

  onTtlClick(item: NormalizedItem, event: MouseEvent): void {
    this.ttlClick.emit(item);
    this.selectedItem = item;
    this.triggerEl = event.currentTarget as HTMLElement;
    this.cdr.markForCheck();
  }

  onDialogSaved(): void {
    this.reload$.next();
  }

  onDialogClosed(): void {
    this.selectedItem = null;
    this.triggerEl = null;
    this.cdr.markForCheck();
  }

  retry(): void {
    this.reload$.next();
  }

  formatNumber(n: number): string {
    return n.toLocaleString(this.translateSvc.locale);
  }

  private loadPage(): Observable<PageResult> {
    const { compact, page, pageSize } = this;
    const firstResult = (page - 1) * pageSize;

    switch (this.currentTab) {
      case 'process':
        return forkJoin({
          items: this.svc.getCleanableProcessReport(compact, firstResult, pageSize),
          count: this.svc.getCleanableProcessReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeProcess(i)),
          totalCount: r.count.count
        })));

      case 'decision':
        return forkJoin({
          items: this.svc.getCleanableDecisionReport(compact, firstResult, pageSize),
          count: this.svc.getCleanableDecisionReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeDecision(i)),
          totalCount: r.count.count
        })));

      case 'case':
        return forkJoin({
          items: this.svc.getCleanableCaseReport(compact, firstResult, pageSize),
          count: this.svc.getCleanableCaseReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeCase(i)),
          totalCount: r.count.count
        })));

      case 'batch':
        return forkJoin({
          items: this.svc.getCleanableBatchReport(compact, firstResult, pageSize),
          count: this.svc.getCleanableBatchReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeBatch(i)),
          totalCount: r.count.count
        })));
    }
  }

  private ttlLabel(ttl: number | null): string {
    return ttl !== null
      ? this.translateSvc.instant('cockpit.historyCleanup.ttl.days', { n: String(ttl) })
      : this.translateSvc.instant('cockpit.historyCleanup.ttl.notSet');
  }

  private normalizeProcess(item: CleanableProcessInstanceReportItem): NormalizedItem {
    const name = item.processDefinitionName || item.processDefinitionKey;
    const label = this.ttlLabel(item.historyTimeToLive);
    return {
      id: item.processDefinitionId,
      name,
      version: item.processDefinitionVersion,
      tenantId: item.tenantId,
      finished: item.finishedProcessInstanceCount,
      cleanable: item.cleanableProcessInstanceCount,
      ttl: item.historyTimeToLive,
      ttlLabel: label,
      ttlAriaLabel: this.translateSvc.instant('cockpit.historyCleanup.ttl.editAriaLabel', {
        name,
        version: String(item.processDefinitionVersion),
        value: label
      }),
      routerLink: ['/cockpit/processes', item.processDefinitionKey, 'definition'],
      definitionId: item.processDefinitionId,
      kind: 'process'
    };
  }

  private normalizeDecision(item: CleanableDecisionInstanceReportItem): NormalizedItem {
    const name = item.decisionDefinitionName || item.decisionDefinitionKey;
    const label = this.ttlLabel(item.historyTimeToLive);
    return {
      id: item.decisionDefinitionId,
      name,
      version: item.decisionDefinitionVersion,
      tenantId: item.tenantId,
      finished: item.finishedDecisionInstanceCount,
      cleanable: item.cleanableDecisionInstanceCount,
      ttl: item.historyTimeToLive,
      ttlLabel: label,
      ttlAriaLabel: this.translateSvc.instant('cockpit.historyCleanup.ttl.editAriaLabel', {
        name,
        version: String(item.decisionDefinitionVersion),
        value: label
      }),
      routerLink: ['/cockpit/decisions', item.decisionDefinitionId],
      definitionId: item.decisionDefinitionId,
      kind: 'decision'
    };
  }

  private normalizeCase(item: CleanableCaseInstanceReportItem): NormalizedItem {
    const name = item.caseDefinitionName || item.caseDefinitionKey;
    const label = this.ttlLabel(item.historyTimeToLive);
    return {
      id: item.caseDefinitionId,
      name,
      version: item.caseDefinitionVersion,
      tenantId: item.tenantId,
      finished: item.finishedCaseInstanceCount,
      cleanable: item.cleanableCaseInstanceCount,
      ttl: item.historyTimeToLive,
      ttlLabel: label,
      ttlAriaLabel: this.translateSvc.instant('cockpit.historyCleanup.ttl.editAriaLabel', {
        name,
        version: String(item.caseDefinitionVersion),
        value: label
      }),
      routerLink: undefined,
      definitionId: item.caseDefinitionId,
      kind: 'case'
    };
  }

  private normalizeBatch(item: CleanableBatchReportItem): NormalizedItem {
    const typeKey = 'BATCH_TYPE_' + item.batchType.toUpperCase().replace(/-/g, '_');
    const label = this.ttlLabel(item.historyTimeToLive);
    return {
      id: item.batchType,
      name: this.translateSvc.instant(typeKey),
      finished: item.finishedBatchCount,
      cleanable: item.cleanableBatchCount,
      ttl: item.historyTimeToLive,
      ttlLabel: label,
      ttlAriaLabel: '',
      routerLink: undefined,
      definitionId: item.batchType,
      kind: 'batch'
    };
  }
}
