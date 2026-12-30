import 'zone.js';
import 'zone.js/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';

import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import { HistoryCleanupService } from '../history-cleanup.service';
import { CleanableDataCardComponent } from './cleanable-data-card';

const PROCESS_ITEM = {
  processDefinitionId: 'pid1',
  processDefinitionKey: 'invoice',
  processDefinitionName: 'Invoice Process',
  processDefinitionVersion: 2,
  tenantId: null,
  finishedProcessInstanceCount: 1200,
  cleanableProcessInstanceCount: 50,
  historyTimeToLive: 30
};

const PROCESS_NO_TTL = {
  ...PROCESS_ITEM,
  processDefinitionId: 'pid2',
  processDefinitionKey: 'order',
  processDefinitionName: 'Order',
  historyTimeToLive: null,
  cleanableProcessInstanceCount: 0
};

const DECISION_ITEM = {
  decisionDefinitionId: 'did1',
  decisionDefinitionKey: 'creditCheck',
  decisionDefinitionName: 'Credit Check',
  decisionDefinitionVersion: 1,
  tenantId: 'tenant-a',
  finishedDecisionInstanceCount: 500,
  cleanableDecisionInstanceCount: 100,
  historyTimeToLive: 60
};

const CASE_ITEM = {
  caseDefinitionId: 'cid1',
  caseDefinitionKey: 'caseKey',
  caseDefinitionName: 'My Case',
  caseDefinitionVersion: 1,
  tenantId: null,
  finishedCaseInstanceCount: 10,
  cleanableCaseInstanceCount: 5,
  historyTimeToLive: 90
};

const BATCH_ITEM = {
  batchType: 'aPDeletion',
  finishedBatchesCount: 20,
  cleanableBatchesCount: 0,
  historyTimeToLive: 14
};

const BATCH_ITEM_API = {
  batchType: 'instance-deletion',
  finishedBatchesCount: 1,
  cleanableBatchesCount: 0,
  historyTimeToLive: 0
};

describe('CleanableDataCardComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<CleanableDataCardComponent>;
  let comp: CleanableDataCardComponent;
  let el: HTMLElement;
  let svc: ReturnType<typeof makeSvc>;
  let langSubject: Subject<string>;

  function makeSvc() {
    return {
      getCleanableProcessReport: vi.fn().mockReturnValue(of([PROCESS_ITEM])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 })),
      getCleanableDecisionReport: vi.fn().mockReturnValue(of([DECISION_ITEM])),
      getCleanableDecisionReportCount: vi.fn().mockReturnValue(of({ count: 1 })),
      getCleanableCaseReport: vi.fn().mockReturnValue(of([CASE_ITEM])),
      getCleanableCaseReportCount: vi.fn().mockReturnValue(of({ count: 1 })),
      getCleanableBatchReport: vi.fn().mockReturnValue(of([BATCH_ITEM])),
      getCleanableBatchReportCount: vi.fn().mockReturnValue(of({ count: 1 })),
      updateHistoryTimeToLive: vi.fn().mockReturnValue(of(undefined)),
      notifyAdminStatus: vi.fn(),
    };
  }

  async function create(override?: Partial<ReturnType<typeof makeSvc>>): Promise<void> {
    langSubject = new Subject<string>();
    svc = { ...makeSvc(), ...override };
    await TestBed.configureTestingModule({
      imports: [CleanableDataCardComponent],
      providers: [
        provideRouter([]),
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

    fixture = TestBed.createComponent(CleanableDataCardComponent);
    comp = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
  }

  afterEach(() => { TestBed.resetTestingModule(); });


  it('renders the card section with correct aria-label', async () => {
    await create();
    const section = el.querySelector('section.cd-card');
    expect(section).not.toBeNull();
  });

  it('defaults to process tab with aria-selected=true', async () => {
    await create();
    const tabs = el.querySelectorAll('[role="tab"]');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('aria-selected')).toBe('false');
    expect(tabs[2].getAttribute('aria-selected')).toBe('false');
    expect(tabs[3].getAttribute('aria-selected')).toBe('false');
  });

  it('calls process report on init with compact=true, firstResult=0, maxResults=20', async () => {
    await create();
    expect(svc.getCleanableProcessReport).toHaveBeenCalledWith(true, 0, 20, 'desc');
    expect(svc.getCleanableProcessReportCount).toHaveBeenCalledWith(true);
  });

  it('shows process row finished count without thousands separator', async () => {
    await create();
    const cells = el.querySelectorAll('tbody tr td');
    const finishedCell = Array.from(cells).find(c => c.textContent?.trim() === '1200');
    expect(finishedCell).not.toBeUndefined();
  });

  it('finished and cleanable display 1045 without thousands separator', async () => {
    const item = { ...PROCESS_ITEM, finishedProcessInstanceCount: 1045, cleanableProcessInstanceCount: 1045 };
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([item])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const matches = Array.from(el.querySelectorAll('tbody tr td')).filter(c => c.textContent?.trim() === '1045');
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });


  it('clicking Decisions tab loads decision data', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    expect(comp.currentTab).toBe('decision');
    expect(svc.getCleanableDecisionReport).toHaveBeenCalledWith(true, 0, 20, 'desc');
  });

  it('tab switch resets page to 1', async () => {
    await create();
    comp.page = 3;
    const caseTab = el.querySelectorAll('[role="tab"]')[2] as HTMLElement;
    caseTab.click();
    expect(comp.page).toBe(1);
  });

  it('clicking Batch tab renders 4-column table', async () => {
    await create();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(comp.currentTab).toBe('batch');
    const headers = el.querySelectorAll('thead th');
    expect(headers.length).toBe(4);
  });

  it('batch tab uses finishedBatchesCount and cleanableBatchesCount from API', async () => {
    await create({ getCleanableBatchReport: vi.fn().mockReturnValue(of([BATCH_ITEM_API])) });
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(comp.items.length).toBe(1);
    expect(comp.items[0].finished).toBe(1);
    expect(comp.items[0].cleanable).toBe(0);
  });

  it('batch normalizeBatch falls back to raw batchType when translation key is missing', async () => {
    const unknownBatch = { batchType: 'unknown-custom-type', finishedBatchesCount: 5, cleanableBatchesCount: 2, historyTimeToLive: 7 };
    await create({ getCleanableBatchReport: vi.fn().mockReturnValue(of([unknownBatch])) });
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(comp.items[0].name).toBe('unknown-custom-type');
  });


  it('cancels stale process response when tab switches before it resolves', async () => {
    const slow$ = new Subject<typeof PROCESS_ITEM[]>();
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(slow$),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 0 }))
    });

    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();

    slow$.next([PROCESS_ITEM]);
    slow$.complete();
    fixture.detectChanges();

    expect(comp.currentTab).toBe('decision');
    expect(comp.items.every(i => i.kind === 'decision')).toBe(true);
  });


  it('switch is on by default (compact=true)', async () => {
    await create();
    const switchBtn = el.querySelector('[role="switch"]');
    expect(switchBtn?.getAttribute('aria-checked')).toBe('true');
  });

  it('clicking switch flips compact and resets page to 1', async () => {
    await create();
    expect(comp.compact).toBe(true);
    comp.page = 2;
    comp.onSwitchClick();
    fixture.detectChanges();
    expect(comp.compact).toBe(false);
    expect(comp.page).toBe(1);
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(false, 0, 20, 'desc');
  });

  it('switch aria-checked reflects compact state', async () => {
    await create();
    comp.onSwitchClick();
    fixture.detectChanges();
    const switchBtn = el.querySelector('[role="switch"]');
    expect(switchBtn?.getAttribute('aria-checked')).toBe('false');
  });

  it('tab badge always visible even when count is 0', async () => {
    await create({
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 0 }))
    });
    fixture.detectChanges();
    const badges = el.querySelectorAll('.cd-seg-badge');
    expect(badges.length).toBe(4);
    expect(badges[0].textContent?.trim()).toBe('0');
  });

  it('active tab badge has blue class, inactive has grey', async () => {
    await create();
    fixture.detectChanges();
    const badges = el.querySelectorAll('.cd-seg-badge');
    expect(badges[0].classList.contains('cd-seg-badge--active')).toBe(true);
    expect(badges[1].classList.contains('cd-seg-badge--active')).toBe(false);
  });

  it('ArrowRight key navigates to next tab', async () => {
    await create();
    const seg = el.querySelector('.cd-seg') as HTMLElement;
    seg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(comp.currentTab).toBe('decision');
  });

  it('ArrowLeft key on first tab wraps to last', async () => {
    await create();
    const seg = el.querySelector('.cd-seg') as HTMLElement;
    seg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(comp.currentTab).toBe('batch');
  });

  it('ArrowRight key wraps from last tab to first', async () => {
    await create();
    comp.currentTab = 'batch';
    const seg = el.querySelector('.cd-seg') as HTMLElement;
    seg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(comp.currentTab).toBe('process');
  });


  it('onNextPage triggers reload with correct firstResult', async () => {
    await create();
    comp.page = 1;
    comp.onNextPage();
    fixture.detectChanges();
    expect(comp.page).toBe(2);
    expect(svc.getCleanableProcessReport).toHaveBeenCalledWith(true, 20, 20, 'desc');
  });

  it('onPrevPage decrements page and reloads', async () => {
    await create();
    comp.page = 3;
    comp.onPrevPage();
    fixture.detectChanges();
    expect(comp.page).toBe(2);
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(true, 20, 20, 'desc');
  });

  it('onPageSizeChange resets page and reloads', async () => {
    await create();
    comp.onPageSizeChange({ target: { value: '50' } } as unknown as Event);
    expect(comp.pageSize).toBe(50);
    expect(comp.page).toBe(1);
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(true, 0, 50, 'desc');
  });

  it('footerStart/footerEnd reflect current page', async () => {
    await create();
    comp.page = 1;
    comp.pageSize = 20;
    comp.totalCount = 100;
    expect(comp.footerStart).toBe(1);
    expect(comp.footerEnd).toBe(20);
  });

  it('totalPages is correct', async () => {
    await create();
    comp.totalCount = 100;
    comp.pageSize = 20;
    expect(comp.totalPages).toBe(5);
    comp.totalCount = 101;
    expect(comp.totalPages).toBe(6);
    comp.totalCount = 0;
    expect(comp.totalPages).toBe(0);
  });

  it('footerStart is 0 when totalCount is 0', async () => {
    await create();
    comp.totalCount = 0;
    expect(comp.footerStart).toBe(0);
    expect(comp.footerEnd).toBe(0);
  });


  it('renders Edit TTL button in Actions column', async () => {
    await create();
    const actionBtn = el.querySelector('.cd-action-btn') as HTMLButtonElement;
    expect(actionBtn).not.toBeNull();
  });

  it('Edit TTL button has aria-label from normalizeProcess', async () => {
    await create();
    const actionBtn = el.querySelector('.cd-action-btn') as HTMLButtonElement;
    expect(actionBtn.getAttribute('aria-label')).toContain('Invoice Process');
  });

  it('shows Never cleaned badge when TTL is null', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([PROCESS_NO_TTL])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const badge = el.querySelector('.cd-badge-never');
    expect(badge).not.toBeNull();
  });

  it('shows only the badge (no pill) when TTL is null', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([PROCESS_NO_TTL])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    expect(el.querySelector('.cd-badge-never')).not.toBeNull();
    expect(el.querySelector('.cd-ttl-pill')).toBeNull();
  });

  it('no Never cleaned badge when TTL is set', async () => {
    await create();
    const badge = el.querySelector('.cd-badge-never');
    expect(badge).toBeNull();
  });


  it('shows em-dash for null tenantId', async () => {
    await create();
    const tenantCells = el.querySelectorAll('td.cd-tenant');
    expect(tenantCells[0].textContent?.trim()).toBe('—');
  });

  it('shows tenantId when present (decision)', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    const tenantCells = el.querySelectorAll('td.cd-tenant');
    expect(tenantCells[0].textContent?.trim()).toBe('tenant-a');
  });

  it('hasTenant is false when no row has a tenantId (process)', async () => {
    await create();
    expect(comp.hasTenant).toBe(false);
  });

  it('hasTenant is true when at least one row has a tenantId (decision)', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    expect(comp.hasTenant).toBe(true);
  });

  it('tenant column hidden (display:none) when no row has tenantId', async () => {
    await create();
    const tenantTh = el.querySelector('th.cd-col-tenant') as HTMLElement;
    expect(tenantTh?.style.display).toBe('none');
  });

  it('tenant column visible when decision tab has tenantId', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    const tenantTh = el.querySelector('th.cd-col-tenant') as HTMLElement;
    expect(tenantTh?.style.display).toBe('');
  });


  it('process name is a link with routerLink', async () => {
    await create();
    const nameCell = el.querySelector('th.cd-name-cell');
    const link = nameCell?.querySelector('a');
    expect(link).not.toBeNull();
  });

  it('decision name is a link', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    const nameCell = el.querySelector('th.cd-name-cell');
    const link = nameCell?.querySelector('a');
    expect(link).not.toBeNull();
  });

  it('case name is plain text (no link)', async () => {
    await create();
    const caseTab = el.querySelectorAll('[role="tab"]')[2] as HTMLElement;
    caseTab.click();
    fixture.detectChanges();
    const nameCell = el.querySelector('th.cd-name-cell');
    const link = nameCell?.querySelector('a');
    expect(link).toBeNull();
  });


  it('batch TTL is a pill, not a button', async () => {
    await create();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    const actionBtn = el.querySelector('.cd-action-btn');
    const ttlPill = el.querySelector('.cd-ttl-pill');
    expect(actionBtn).toBeNull();
    expect(ttlPill).not.toBeNull();
  });


  it('cleanable cell has bold positive class when count > 0', async () => {
    await create();
    const cleanableCells = el.querySelectorAll('.cd-cleanable--pos');
    expect(cleanableCells.length).toBeGreaterThan(0);
  });

  it('cleanable cell has zero class when cleanable is 0', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([{ ...PROCESS_ITEM, cleanableProcessInstanceCount: 0 }])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const zeroCells = el.querySelectorAll('.cd-cleanable--zero');
    expect(zeroCells.length).toBeGreaterThan(0);
  });


  it('shows empty frame when items list is empty', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 0 }))
    });
    expect(el.querySelector('.cd-frame')).not.toBeNull();
    expect(el.querySelector('.cd-frame-title')).not.toBeNull();
    expect(el.querySelector('.cd-toolbar')).toBeNull();
    expect(el.querySelector('.cd-table-container')).toBeNull();
  });

  it('empty frame shows filtered title when compact=true', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 0 }))
    });
    expect(comp.compact).toBe(true);
    expect(comp.emptyTitleKey).toContain('process.filtered');
    expect(comp.emptyHasFilterHint).toBe(true);
    expect(el.querySelector('.cd-frame-desc')).not.toBeNull();
  });

  it('empty frame shows unfiltered title when compact=false', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 0 }))
    });
    comp.compact = false;
    fixture.detectChanges();
    expect(comp.emptyTitleKey).toContain('process.all');
    expect(comp.emptyHasFilterHint).toBe(false);
  });

  it('emptyTitleKey changes with tab and compact state', async () => {
    await create();
    comp.currentTab = 'process'; comp.compact = true;
    expect(comp.emptyTitleKey).toContain('process.filtered');
    comp.compact = false;
    expect(comp.emptyTitleKey).toContain('process.all');
    comp.currentTab = 'decision'; comp.compact = true;
    expect(comp.emptyTitleKey).toContain('decision.filtered');
    comp.currentTab = 'case';
    expect(comp.emptyTitleKey).toContain('case.filtered');
    comp.currentTab = 'batch';
    expect(comp.emptyTitleKey).toContain('batch');
    expect(comp.emptyHasFilterHint).toBe(false);
  });


  it('shows error state when service throws', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(throwError(() => new Error('network error'))),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(throwError(() => new Error('network error')))
    });
    expect(comp.error).toBe(true);
    expect(comp.loading).toBe(false);
    const errorEl = el.querySelector('.cd-frame.cd-frame--error');
    expect(errorEl).not.toBeNull();
    const title = el.querySelector('.cd-frame-title');
    expect(title?.textContent).toContain('loadError.title');
    const retryBtn = el.querySelector('.cd-retry-btn');
    expect(retryBtn).not.toBeNull();
  });

  it('tab badge counts are hidden during error state', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(throwError(() => new Error('fail'))),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(throwError(() => new Error('fail')))
    });
    expect(comp.error).toBe(true);
    fixture.detectChanges();
    const badges = el.querySelectorAll('.cd-seg-badge');
    expect(badges.length).toBe(0);
  });

  it('tab badge counts are hidden during loading state', async () => {
    const slow$ = new Subject<typeof PROCESS_ITEM[]>();
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(slow$),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(new Subject())
    });
    expect(comp.loading).toBe(true);
    fixture.detectChanges();
    const badges = el.querySelectorAll('.cd-seg-badge');
    expect(badges.length).toBe(0);
  });

  it('tab badges reappear once data is loaded', async () => {
    const slow$ = new Subject<typeof PROCESS_ITEM[]>();
    const countSubj = new Subject<{ count: number }>();
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(slow$),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(countSubj)
    });
    expect(comp.loading).toBe(true);
    slow$.next([PROCESS_ITEM]);
    slow$.complete();
    countSubj.next({ count: 1 });
    countSubj.complete();
    fixture.detectChanges();
    expect(comp.loading).toBe(false);
    const badges = el.querySelectorAll('.cd-seg-badge');
    expect(badges.length).toBe(4);
  });

  it('retry button triggers reload', async () => {
    let calls = 0;
    await create({
      getCleanableProcessReport: vi.fn().mockImplementation(() => {
        calls++;
        if (calls === 1) return throwError(() => new Error('fail'));
        return of([PROCESS_ITEM]);
      }),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    expect(comp.error).toBe(true);
    comp.retry();
    fixture.detectChanges();
    expect(comp.error).toBe(false);
    expect(comp.items.length).toBe(1);
  });


  it('clicking Edit TTL button emits ttlClick event', async () => {
    await create();
    const emitted: unknown[] = [];
    comp.ttlClick.subscribe(v => emitted.push(v));
    const actionBtn = el.querySelector('.cd-action-btn') as HTMLButtonElement;
    actionBtn.click();
    expect(emitted.length).toBe(1);
    expect((emitted[0] as { kind: string }).kind).toBe('process');
  });


  it('defColumnLabel returns correct key per tab', async () => {
    await create();
    comp.currentTab = 'process';
    expect(comp.defColumnLabel).toContain('processDef');
    comp.currentTab = 'decision';
    expect(comp.defColumnLabel).toContain('decisionDef');
    comp.currentTab = 'case';
    expect(comp.defColumnLabel).toContain('caseDef');
  });


  it('clicking Edit TTL button (process) sets selectedItem', async () => {
    await create();
    expect(comp.selectedItem).toBeNull();
    const actionBtn = el.querySelector('.cd-action-btn') as HTMLButtonElement;
    actionBtn.click();
    expect(comp.selectedItem).not.toBeNull();
    expect(comp.selectedItem?.kind).toBe('process');
  });

  it('clicking Edit TTL button (decision) sets selectedItem with kind=decision', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    const actionBtn = el.querySelector('.cd-action-btn') as HTMLButtonElement;
    actionBtn.click();
    expect(comp.selectedItem?.kind).toBe('decision');
  });

  it('onDialogClosed clears selectedItem', async () => {
    await create();
    const actionBtn = el.querySelector('.cd-action-btn') as HTMLButtonElement;
    actionBtn.click();
    expect(comp.selectedItem).not.toBeNull();
    comp.onDialogClosed();
    expect(comp.selectedItem).toBeNull();
    expect(comp.triggerEl).toBeNull();
  });

  it('onDialogSaved triggers reload preserving current page', async () => {
    await create();
    comp.page = 2;
    comp.pageSize = 20;
    svc.getCleanableProcessReport.mockReturnValue(of([PROCESS_ITEM]));
    comp.onDialogSaved();
    fixture.detectChanges();
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(true, 20, 20, 'desc');
  });

  it('renders toolbar with results info when data is loaded', async () => {
    await create();
    expect(el.querySelector('.cd-toolbar')).not.toBeNull();
    expect(el.querySelector('.cd-results-info')).not.toBeNull();
    expect(el.querySelector('.page-size-selector')).not.toBeNull();
  });

  it('does not render old footer element', async () => {
    await create();
    expect(el.querySelector('.cd-footer')).toBeNull();
  });

  it('batch tab has no Edit TTL button', async () => {
    await create();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(el.querySelector('.cd-action-btn')).toBeNull();
  });


  it('action button label is "action.edit" key (not editTtl)', async () => {
    await create();
    const btn = el.querySelector('.cd-action-btn') as HTMLElement;
    expect(btn.textContent).toContain('action.edit');
    expect(btn.textContent).not.toContain('editTtl');
  });

  it('version badge is shown for process items', async () => {
    await create();
    const badge = el.querySelector('.cd-version-badge');
    expect(badge).not.toBeNull();
    expect(badge?.textContent?.trim()).toContain('v2');
  });

  it('definition key element is not rendered', async () => {
    await create();
    expect(el.querySelector('.cd-def-key')).toBeNull();
  });

  it('sortOrder defaults to desc', async () => {
    await create();
    expect(comp.sortOrder).toBe('desc');
    const finishedTh = el.querySelector('th[aria-sort]');
    expect(finishedTh?.getAttribute('aria-sort')).toBe('descending');
  });

  it('toggleSort flips sortOrder from desc to asc and reloads page 1', async () => {
    await create();
    comp.page = 2;
    comp.toggleSort();
    fixture.detectChanges();
    expect(comp.sortOrder).toBe('asc');
    expect(comp.page).toBe(1);
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(true, 0, 20, 'asc');
  });

  it('toggleSort twice returns to desc', async () => {
    await create();
    comp.toggleSort();
    comp.toggleSort();
    expect(comp.sortOrder).toBe('desc');
  });

  it('aria-sort reflects asc after toggleSort', async () => {
    await create();
    comp.toggleSort();
    fixture.detectChanges();
    const finishedTh = el.querySelector('th[aria-sort]');
    expect(finishedTh?.getAttribute('aria-sort')).toBe('ascending');
  });

  it('neverCleaned badge text includes ttlLabel and neverCleaned key', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([PROCESS_NO_TTL])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const badge = el.querySelector('.cd-badge-never');
    expect(badge?.textContent).toContain('ttl.notSet');
    expect(badge?.textContent).toContain('neverCleaned');
  });

  it('TTL pill is shown when TTL is set', async () => {
    await create();
    expect(el.querySelector('.cd-ttl-pill')).not.toBeNull();
  });

  it('cleanable number is displayed (no bar elements)', async () => {
    await create();
    expect(el.querySelector('.cd-cleanable-bar')).toBeNull();
    expect(el.querySelector('.cd-cleanable-fill')).toBeNull();
    const pos = el.querySelector('.cd-cleanable--pos');
    expect(pos).not.toBeNull();
    expect(pos?.textContent?.trim()).toBe('50');
  });

  it('cleanable number is displayed when finished=0 and cleanable>0', async () => {
    const edgeItem = { ...PROCESS_ITEM, finishedProcessInstanceCount: 0, cleanableProcessInstanceCount: 7 };
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([edgeItem])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const pos = el.querySelector('.cd-cleanable--pos');
    expect(pos).not.toBeNull();
    expect(pos?.textContent?.trim()).toBe('7');
  });

  it('tab badge appears after tabCounts are loaded', async () => {
    await create();
    fixture.detectChanges();
    const badges = el.querySelectorAll('.cd-seg-badge');
    expect(badges.length).toBeGreaterThan(0);
  });


  it('case strategy note is visible in the Cases tab', async () => {
    await create();
    const caseTab = el.querySelectorAll('[role="tab"]')[2] as HTMLElement;
    caseTab.click();
    fixture.detectChanges();
    expect(comp.currentTab).toBe('case');
    expect(el.querySelector('.cd-case-note')).not.toBeNull();
  });

  it('case strategy note is absent in Process, Decision and Batch tabs', async () => {
    await create();
    for (const idx of [0, 1, 3]) {
      (el.querySelectorAll('[role="tab"]')[idx] as HTMLElement).click();
      fixture.detectChanges();
      expect(el.querySelector('.cd-case-note')).toBeNull();
    }
  });

  it('batch: instance-update-suspension-state uses BATCH_TYPE_SUSPENSION i18n key (not raw generation)', async () => {
    const customInstant = (key: string) =>
      key === 'BATCH_TYPE_SUSPENSION' ? 'Process Instance State Change' : key;
    svc = { ...makeSvc(), getCleanableBatchReport: vi.fn().mockReturnValue(of([{
      batchType: 'instance-update-suspension-state',
      finishedBatchesCount: 5,
      cleanableBatchesCount: 1,
      historyTimeToLive: 7
    }])) };
    await TestBed.configureTestingModule({
      imports: [CleanableDataCardComponent],
      providers: [
        provideRouter([]),
        {
          provide: TranslateService,
          useValue: { currentLang$: of('en'), locale: 'en-US', instant: customInstant }
        },
        { provide: HistoryCleanupService, useValue: svc }
      ],
      schemas: [NO_ERRORS_SCHEMA]
    }).compileComponents();
    fixture = TestBed.createComponent(CleanableDataCardComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    const nameCell = el.querySelector('th.cd-name-cell');
    expect(nameCell?.textContent?.trim()).toBe('Process Instance State Change');
  });

  it('batch: unknown type falls back to raw batchType string', async () => {
    await create({
      getCleanableBatchReport: vi.fn().mockReturnValue(of([{
        batchType: 'my-custom-type',
        finishedBatchesCount: 3,
        cleanableBatchesCount: 0,
        historyTimeToLive: 1
      }]))
    });
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    const nameCell = el.querySelector('th.cd-name-cell');
    expect(nameCell?.textContent?.trim()).toBe('my-custom-type');
  });

  it('batch: TTL pill has title tooltip attribute', async () => {
    await create();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    const pill = el.querySelector('.cd-ttl-pill') as HTMLElement;
    expect(pill).not.toBeNull();
    expect(pill.getAttribute('title')).toBe('cockpit.historyCleanup.cleanableData.batch.ttlTooltip');
  });

  it('batch: not-set badge shown when TTL is null', async () => {
    await create({
      getCleanableBatchReport: vi.fn().mockReturnValue(of([{
        batchType: 'instance-deletion',
        finishedBatchesCount: 2,
        cleanableBatchesCount: 0,
        historyTimeToLive: null
      }]))
    });
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(el.querySelector('.cd-badge-never')).not.toBeNull();
    expect(el.querySelector('.cd-ttl-pill')).toBeNull();
  });

  it('batch tab: shows lock frame and sets batchForbidden when batch count returns 403', async () => {
    await create({
      getCleanableBatchReportCount: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))),
      getCleanableBatchReport: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))),
    });
    fixture.detectChanges();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(comp.batchForbidden).toBe(true);
    const lockFrame = el.querySelector('.cd-frame');
    expect(lockFrame?.textContent).toContain('cockpit.historyCleanup.batch.adminOnly.title');
  });

  it('batch tab: hides count badge when batchForbidden', async () => {
    await create({
      getCleanableBatchReportCount: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))),
      getCleanableBatchReport: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))),
    });
    fixture.detectChanges();
    const batchTabBtn = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    // The batch badge should not be rendered when forbidden
    const badgesBeforeSwitch = batchTabBtn.querySelectorAll('.cd-seg-badge');
    expect(badgesBeforeSwitch.length).toBe(0);
  });

  it('batch tab: notifies admin=false when batch count returns 403', async () => {
    await create({
      getCleanableBatchReportCount: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))),
      getCleanableBatchReport: vi.fn().mockReturnValue(throwError(() => ({ status: 403 }))),
    });
    fixture.detectChanges();
    expect(svc.notifyAdminStatus).toHaveBeenCalledWith(false);
  });

  it('batch tab: notifies admin=true when batch count returns 200', async () => {
    await create();
    fixture.detectChanges();
    expect(svc.notifyAdminStatus).toHaveBeenCalledWith(true);
  });

  it('does NOT re-fetch on language change: re-normalizes items in place (no REST call)', async () => {
    await create();
    fixture.detectChanges();
    const callsBefore = (svc.getCleanableProcessReport as ReturnType<typeof vi.fn>).mock.calls.length;
    langSubject.next('fr');
    fixture.detectChanges();
    // No new REST call
    expect((svc.getCleanableProcessReport as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
    // Items still present and re-normalized with new locale
    expect(comp.items.length).toBeGreaterThan(0);
    expect(comp.items[0].ttlLabel).toContain('ttl.days');
  });
});
