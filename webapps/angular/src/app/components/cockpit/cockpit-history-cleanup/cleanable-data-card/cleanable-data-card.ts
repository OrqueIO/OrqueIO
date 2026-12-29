import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import {
  HistoryCleanupService,
  CleanableProcessInstanceReportItem,
  CleanableDecisionInstanceReportItem,
  CleanableCaseInstanceReportItem,
  CleanableBatchReportItem
} from '../history-cleanup.service';
import { TtlEditDialogComponent } from './ttl-edit-dialog/ttl-edit-dialog';
import { BATCH_TYPE_LABELS } from '../../../../models/cockpit/batch.model';

export type TabKey = 'process' | 'decision' | 'case' | 'batch';

type RawPageItem =
  | CleanableProcessInstanceReportItem
  | CleanableDecisionInstanceReportItem
  | CleanableCaseInstanceReportItem
  | CleanableBatchReportItem;

export interface NormalizedItem {
  id: string;
  key: string;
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
  rawItems: RawPageItem[];
  tab: TabKey;
  totalCount: number;
}

@Component({
  selector: 'app-cleanable-data-card',
  standalone: true,
  imports: [CommonModule, RouterModule, TranslatePipe, TtlEditDialogComponent],
  templateUrl: './cleanable-data-card.html',
  styleUrl: './cleanable-data-card.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CleanableDataCardComponent implements OnInit, OnChanges {
  private svc = inject(HistoryCleanupService);
  private cdr = inject(ChangeDetectorRef);
  private translateSvc = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private el = inject(ElementRef);

  @ViewChild('tableContainer') tableContainerRef?: ElementRef<HTMLDivElement>;

  @Input() compact = true;
  @Input() reloadToken = 0;
  @Output() ttlClick = new EventEmitter<NormalizedItem>();

  readonly tabKeys: readonly TabKey[] = ['process', 'decision', 'case', 'batch'];
  currentTab: TabKey = 'process';
  sortOrder: 'asc' | 'desc' = 'desc';
  selectedItem: NormalizedItem | null = null;
  triggerEl: HTMLElement | null = null;
  page = 1;
  pageSize = 20;
  readonly pageSizes = [10, 20, 50, 100];

  loading = false;
  error = false;
  batchForbidden = false;
  items: NormalizedItem[] = [];
  totalCount = 0;
  tabCounts: Partial<Record<TabKey, number>> = {};

  private reload$ = new Subject<void>();
  private rawPage: { items: RawPageItem[]; tab: TabKey } | null = null;

  get footerStart(): number {
    return this.totalCount === 0 ? 0 : (this.page - 1) * this.pageSize + 1;
  }

  get footerEnd(): number {
    return Math.min(this.page * this.pageSize, this.totalCount);
  }

  get hasTenant(): boolean {
    return this.items.some(i => !!i.tenantId);
  }

  get totalPages(): number {
    return this.pageSize > 0 ? Math.ceil(this.totalCount / this.pageSize) : 1;
  }

  get defColumnLabel(): string {
    switch (this.currentTab) {
      case 'process':  return 'cockpit.historyCleanup.cleanableData.col.processDef';
      case 'decision': return 'cockpit.historyCleanup.cleanableData.col.decisionDef';
      case 'case':     return 'cockpit.historyCleanup.cleanableData.col.caseDef';
      default:         return '';
    }
  }

  get emptyTitleKey(): string {
    if (this.currentTab === 'batch') {
      return 'cockpit.historyCleanup.cleanableData.empty.batch';
    }
    const suffix = this.compact ? '.filtered' : '.all';
    return `cockpit.historyCleanup.cleanableData.empty.${this.currentTab}${suffix}`;
  }

  get emptyHasFilterHint(): boolean {
    return this.currentTab !== 'batch' && this.compact;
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
      this.rawPage = { items: result.rawItems, tab: result.tab };
      this.cdr.markForCheck();
    });

    this.reload$.pipe(
      switchMap(() =>
        forkJoin({
          process:  this.svc.getCleanableProcessReportCount(this.compact).pipe(catchError(() => of({ count: 0 }))),
          decision: this.svc.getCleanableDecisionReportCount(this.compact).pipe(catchError(() => of({ count: 0 }))),
          case:     this.svc.getCleanableCaseReportCount(this.compact).pipe(catchError(() => of({ count: 0 }))),
          batch:    this.svc.getCleanableBatchReportCount(this.compact).pipe(
            map(r => { this.svc.notifyAdminStatus(true); this.batchForbidden = false; return r; }),
            catchError((err: { status: number }) => {
              if (err.status === 403) { this.svc.notifyAdminStatus(false); this.batchForbidden = true; }
              return of({ count: 0 });
            })
          ),
        })
      ),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(counts => {
      this.tabCounts = { process: counts.process.count, decision: counts.decision.count, case: counts.case.count, batch: counts.batch.count };
      this.cdr.markForCheck();
    });

    this.translateSvc.currentLang$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.renormalizePage();
        this.cdr.markForCheck();
      });

    this.reload$.next();
  }

  toggleSort(): void {
    this.sortOrder = this.sortOrder === 'desc' ? 'asc' : 'desc';
    this.page = 1;
    if (this.tableContainerRef) {
      this.tableContainerRef.nativeElement.scrollTop = 0;
    }
    this.reload$.next();
  }

  setTab(tab: TabKey): void {
    this.currentTab = tab;
    this.page = 1;
    this.reload$.next();
  }

  onSwitchClick(): void {
    this.compact = !this.compact;
    this.page = 1;
    this.reload$.next();
  }

  onTablistKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') { return; }
    event.preventDefault();
    const idx = this.tabKeys.indexOf(this.currentTab);
    const next = event.key === 'ArrowRight'
      ? (idx + 1) % this.tabKeys.length
      : (idx - 1 + this.tabKeys.length) % this.tabKeys.length;
    this.setTab(this.tabKeys[next]);
    const btns = (this.el.nativeElement as HTMLElement).querySelectorAll('[role="tab"]') as NodeListOf<HTMLButtonElement>;
    btns[next]?.focus();
  }

  onPrevPage(): void {
    this.page--;
    this.reload$.next();
  }

  onNextPage(): void {
    this.page++;
    this.reload$.next();
  }

  onPageSizeChange(event: Event): void {
    const v = +(event.target as HTMLSelectElement).value;
    if (this.pageSizes.includes(v)) {
      this.pageSize = v;
      this.page = 1;
      this.reload$.next();
    }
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

  private loadPage(): Observable<PageResult> {
    const { compact, page, pageSize, sortOrder } = this;
    const firstResult = (page - 1) * pageSize;

    switch (this.currentTab) {
      case 'process':
        return forkJoin({
          items: this.svc.getCleanableProcessReport(compact, firstResult, pageSize, sortOrder),
          count: this.svc.getCleanableProcessReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeProcess(i)),
          rawItems: r.items as RawPageItem[],
          tab: 'process' as TabKey,
          totalCount: r.count.count
        })));

      case 'decision':
        return forkJoin({
          items: this.svc.getCleanableDecisionReport(compact, firstResult, pageSize, sortOrder),
          count: this.svc.getCleanableDecisionReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeDecision(i)),
          rawItems: r.items as RawPageItem[],
          tab: 'decision' as TabKey,
          totalCount: r.count.count
        })));

      case 'case':
        return forkJoin({
          items: this.svc.getCleanableCaseReport(compact, firstResult, pageSize, sortOrder),
          count: this.svc.getCleanableCaseReportCount(compact)
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeCase(i)),
          rawItems: r.items as RawPageItem[],
          tab: 'case' as TabKey,
          totalCount: r.count.count
        })));

      case 'batch':
        return forkJoin({
          items: this.svc.getCleanableBatchReport(compact, firstResult, pageSize, sortOrder).pipe(
            catchError((err: { status: number }) => {
              if (err.status === 403) return of([] as CleanableBatchReportItem[]);
              throw err;
            })
          ),
          count: this.svc.getCleanableBatchReportCount(compact).pipe(
            map(r => { this.svc.notifyAdminStatus(true); this.batchForbidden = false; return r; }),
            catchError((err: { status: number }) => {
              if (err.status === 403) { this.svc.notifyAdminStatus(false); this.batchForbidden = true; return of({ count: 0 }); }
              throw err;
            })
          )
        }).pipe(map(r => ({
          items: r.items.map(i => this.normalizeBatch(i)),
          rawItems: r.items as RawPageItem[],
          tab: 'batch' as TabKey,
          totalCount: r.count.count
        })));
    }
  }

  private renormalizePage(): void {
    if (!this.rawPage) return;
    this.items = this.rawPage.items.map(raw => {
      switch (this.rawPage!.tab) {
        case 'process':  return this.normalizeProcess(raw as CleanableProcessInstanceReportItem);
        case 'decision': return this.normalizeDecision(raw as CleanableDecisionInstanceReportItem);
        case 'case':     return this.normalizeCase(raw as CleanableCaseInstanceReportItem);
        case 'batch':    return this.normalizeBatch(raw as CleanableBatchReportItem);
      }
    });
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
      key: item.processDefinitionKey,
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
      key: item.decisionDefinitionKey,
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
      key: item.caseDefinitionKey,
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
    const i18nKey = BATCH_TYPE_LABELS[item.batchType]
      ?? ('BATCH_TYPE_' + item.batchType.toUpperCase().replace(/-/g, '_'));
    const translated = this.translateSvc.instant(i18nKey);
    const name = translated === i18nKey ? item.batchType : translated;
    const label = this.ttlLabel(item.historyTimeToLive);
    return {
      id: item.batchType,
      key: item.batchType,
      name,
      finished: item.finishedBatchesCount,
      cleanable: item.cleanableBatchesCount,
      ttl: item.historyTimeToLive,
      ttlLabel: label,
      ttlAriaLabel: '',
      routerLink: undefined,
      definitionId: item.batchType,
      kind: 'batch'
    };
  }
}
