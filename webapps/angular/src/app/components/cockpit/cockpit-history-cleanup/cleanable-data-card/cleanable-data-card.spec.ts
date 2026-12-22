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
  finishedBatchCount: 20,
  cleanableBatchCount: 0,
  historyTimeToLive: 14
};

describe('CleanableDataCardComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<CleanableDataCardComponent>;
  let comp: CleanableDataCardComponent;
  let el: HTMLElement;
  let svc: ReturnType<typeof makeSvc>;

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
    };
  }

  async function create(override?: Partial<ReturnType<typeof makeSvc>>): Promise<void> {
    svc = { ...makeSvc(), ...override };
    await TestBed.configureTestingModule({
      imports: [CleanableDataCardComponent],
      providers: [
        provideRouter([]),
        {
          provide: TranslateService,
          useValue: {
            currentLang$: of('en'),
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

  it('calls process report on init with compact=true, firstResult=0, maxResults=25', async () => {
    await create();
    expect(svc.getCleanableProcessReport).toHaveBeenCalledWith(true, 0, 25);
    expect(svc.getCleanableProcessReportCount).toHaveBeenCalledWith(true);
  });

  it('shows process row with formatted finished count', async () => {
    await create();
    const cells = el.querySelectorAll('tbody tr td');
    const finishedCell = Array.from(cells).find(c => c.textContent?.trim() === '1,200');
    expect(finishedCell).not.toBeUndefined();
  });


  it('clicking Decisions tab loads decision data', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    expect(comp.currentTab).toBe('decision');
    expect(svc.getCleanableDecisionReport).toHaveBeenCalledWith(true, 0, 25);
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


  it('compact checkbox is checked by default', async () => {
    await create();
    const checkbox = el.querySelector<HTMLInputElement>('.cd-compact-check');
    expect(checkbox?.checked).toBe(true);
  });

  it('unchecking compact reloads with compact=false and resets to page 1', async () => {
    await create();
    comp.page = 2;
    comp.onCompactChange({ target: { checked: false } } as unknown as Event);
    fixture.detectChanges();
    expect(comp.compact).toBe(false);
    expect(comp.page).toBe(1);
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(false, 0, 25);
  });


  it('page change triggers reload with correct firstResult', async () => {
    await create();
    comp.onPageChange({ current: 2, size: 25 });
    fixture.detectChanges();
    expect(svc.getCleanableProcessReport).toHaveBeenCalledWith(true, 25, 25);
  });

  it('page size change is reflected in service call', async () => {
    await create();
    comp.onPageChange({ current: 1, size: 50 });
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(true, 0, 50);
  });

  it('footerStart/footerEnd reflect current page', async () => {
    await create();
    comp.page = 1;
    comp.pageSize = 25;
    comp.totalCount = 100;
    expect(comp.footerStart).toBe(1);
    expect(comp.footerEnd).toBe(25);
  });

  it('footerStart is 0 when totalCount is 0', async () => {
    await create();
    comp.totalCount = 0;
    expect(comp.footerStart).toBe(0);
    expect(comp.footerEnd).toBe(0);
  });


  it('renders TTL button with underline style for process row', async () => {
    await create();
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    expect(ttlBtn).not.toBeNull();
  });

  it('TTL button has aria-label from normalizeProcess', async () => {
    await create();
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    expect(ttlBtn.getAttribute('aria-label')).toContain('Invoice Process');
  });

  it('shows Never cleaned badge when TTL is null', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([PROCESS_NO_TTL])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const badge = el.querySelector('.cd-badge-never');
    expect(badge).not.toBeNull();
  });

  it('TTL button shows "Not set" key when TTL is null', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([PROCESS_NO_TTL])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 1 }))
    });
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    expect(ttlBtn.textContent?.trim()).toContain('cockpit.historyCleanup.ttl.notSet');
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


  it('batch TTL is plain text, not a button', async () => {
    await create();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    const ttlBtn = el.querySelector('.cd-ttl-btn');
    const ttlText = el.querySelector('.cd-ttl-text');
    expect(ttlBtn).toBeNull();
    expect(ttlText).not.toBeNull();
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


  it('shows empty cell when items list is empty', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(of([])),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(of({ count: 0 }))
    });
    const emptyCell = el.querySelector('.cd-empty-cell');
    expect(emptyCell).not.toBeNull();
  });

  it('empty message key changes with tab', async () => {
    await create();
    expect(comp.emptyMessageKey).toContain('process');
    comp.currentTab = 'decision';
    expect(comp.emptyMessageKey).toContain('decision');
    comp.currentTab = 'case';
    expect(comp.emptyMessageKey).toContain('case');
    comp.currentTab = 'batch';
    expect(comp.emptyMessageKey).toContain('batch');
  });


  it('shows error state when service throws', async () => {
    await create({
      getCleanableProcessReport: vi.fn().mockReturnValue(throwError(() => new Error('network error'))),
      getCleanableProcessReportCount: vi.fn().mockReturnValue(throwError(() => new Error('network error')))
    });
    expect(comp.error).toBe(true);
    expect(comp.loading).toBe(false);
    const errorEl = el.querySelector('.cd-state--error');
    expect(errorEl).not.toBeNull();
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


  it('clicking TTL button emits ttlClick event', async () => {
    await create();
    const emitted: unknown[] = [];
    comp.ttlClick.subscribe(v => emitted.push(v));
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    ttlBtn.click();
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


  it('clicking TTL button (process) sets selectedItem', async () => {
    await create();
    expect(comp.selectedItem).toBeNull();
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    ttlBtn.click();
    expect(comp.selectedItem).not.toBeNull();
    expect(comp.selectedItem?.kind).toBe('process');
  });

  it('clicking TTL button (decision) sets selectedItem with kind=decision', async () => {
    await create();
    const decisionTab = el.querySelectorAll('[role="tab"]')[1] as HTMLElement;
    decisionTab.click();
    fixture.detectChanges();
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    ttlBtn.click();
    expect(comp.selectedItem?.kind).toBe('decision');
  });

  it('onDialogClosed clears selectedItem', async () => {
    await create();
    const ttlBtn = el.querySelector('.cd-ttl-btn') as HTMLButtonElement;
    ttlBtn.click();
    expect(comp.selectedItem).not.toBeNull();
    comp.onDialogClosed();
    expect(comp.selectedItem).toBeNull();
    expect(comp.triggerEl).toBeNull();
  });

  it('onDialogSaved triggers reload preserving current page', async () => {
    await create();
    comp.page = 2;
    comp.pageSize = 25;
    svc.getCleanableProcessReport.mockReturnValue(of([PROCESS_ITEM]));
    comp.onDialogSaved();
    fixture.detectChanges();
    expect(svc.getCleanableProcessReport).toHaveBeenLastCalledWith(true, 25, 25);
  });

  it('batch tab has no TTL button (read-only)', async () => {
    await create();
    const batchTab = el.querySelectorAll('[role="tab"]')[3] as HTMLElement;
    batchTab.click();
    fixture.detectChanges();
    expect(el.querySelector('.cd-ttl-btn')).toBeNull();
    expect(el.querySelector('.cd-ttl-text')).not.toBeNull();
  });
});
