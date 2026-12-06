import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MigrationInstancesStepComponent, InstancesStepState } from './migration-instances-step.component';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { ProcessDefinitionService } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const en: { [key: string]: string } = JSON.parse(
  readFileSync(join(__dirname, '../../../../../assets/i18n/en.json'), 'utf-8')
);

function translate(key: string, params?: { [key: string]: string }): string {
  let text = en[key] ?? key;
  for (const name of Object.keys(params || {})) {
    text = text.replace(new RegExp(`{{${name}}}`, 'g'), params![name]);
  }
  return text;
}

const TOTAL = 35;
const ALL_IDS = Array.from({ length: TOTAL }, (_, i) => `pi-${String(i + 1).padStart(2, '0')}`);

/**
 * Step 3 (Select Instances): the rows-per-page list (10, 25, 50, 100) reloads the instances with
 * the chosen size from page 1, updates the table and the counters, keeps the selection, the
 * filter and the mode, and the size survives a round trip to step 4.
 */
describe('MigrationInstancesStepComponent - rows per page', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<MigrationInstancesStepComponent>;
  let component: MigrationInstancesStepComponent;
  let queryRuntime: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    queryRuntime = vi.fn((query: { processInstanceIds?: string[] }, first: number, max: number) => {
      if (query?.processInstanceIds) {
        return of(query.processInstanceIds.filter(id => ALL_IDS.includes(id))
          .map(id => ({ id, definitionId: 'pd1:1', suspended: false })));
      }
      return of(ALL_IDS.slice(first, first + max).map(id => ({ id, definitionId: 'pd1:1', suspended: false })));
    });

    await TestBed.configureTestingModule({
      imports: [MigrationInstancesStepComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ProcessInstanceService,
          useValue: {
            queryRuntimeProcessInstances: queryRuntime,
            queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(TOTAL)),
            queryProcessInstances: vi.fn().mockReturnValue(of([]))
          }
        },
        { provide: ProcessDefinitionService, useValue: { getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })) } },
        { provide: CockpitService, useValue: { getProcessDefinitions: vi.fn().mockReturnValue(of([])) } },
        {
          provide: TranslateService,
          useValue: { currentLang: 'en', currentLang$: new BehaviorSubject('en'), instant: translate }
        }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  async function create(options: { criteria?: MultiValueFilter[]; initialState?: InstancesStepState | null } = {}): Promise<void> {
    fixture = TestBed.createComponent(MigrationInstancesStepComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('sourceDefinitionId', 'pd1:1');
    fixture.componentRef.setInput('sourceVersion', 1);
    fixture.componentRef.setInput('targetDefinitionId', 'pd1:2');
    if (options.criteria) {
      fixture.componentRef.setInput('initialCriteria', options.criteria);
    }
    if (options.initialState) {
      fixture.componentRef.setInput('initialState', options.initialState);
    }
    await settle();
  }

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const el = (): HTMLElement => fixture.nativeElement;
  const text = (selector: string): string =>
    (el().querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rowIds = (): string[] =>
    Array.from(el().querySelectorAll('tbody tr .col-id') as NodeListOf<HTMLElement>)
      .map(td => (td.textContent ?? '').trim());
  const checkboxOf = (id: string): HTMLInputElement =>
    el().querySelector(`tbody input[aria-label="${translate('migration.instances.selectInstance', { id })}"]`) as HTMLInputElement;
  /** Requests of the instance table (the selection check is a separate request). */
  const tableQueries = (): [Record<string, unknown>, number, number][] =>
    (queryRuntime.mock.calls as [Record<string, unknown>, number, number][])
      .filter(([query]) => !('processInstanceIds' in (query ?? {})));
  const lastQuery = (): [Record<string, unknown>, number, number] =>
    tableQueries()[tableQueries().length - 1];

  async function choosePageSize(size: number): Promise<void> {
    const select = el().querySelector('.page-size-select') as HTMLSelectElement;
    select.value = String(size);
    select.dispatchEvent(new Event('change'));
    await settle();
  }

  async function goToNextPage(): Promise<void> {
    (el().querySelector('.btn-next') as HTMLButtonElement).click();
    await settle();
  }

  function expectPage(size: number): void {
    const shown = Math.min(size, TOTAL);
    const [, firstResult, maxResults] = lastQuery();
    expect(firstResult).toBe(0);
    expect(maxResults).toBe(size);
    expect(component.pageSize()).toBe(size);
    expect(component.currentPage()).toBe(1);
    expect(rowIds()).toEqual(ALL_IDS.slice(0, shown));
    expect(text('.pagination-summary')).toBe(`Showing 1-${shown} of ${TOTAL}`);
    expect(text('.page-indicator')).toBe(`1 / ${Math.ceil(TOTAL / size)}`);
    expect(text('.select-all-label span')).toBe(`Select all ${shown} rows on this page`);
    expect((el().querySelector('.page-size-select') as HTMLSelectElement).value).toBe(String(size));
  }

  it('starts with 10 rows per page', async () => {
    await create();
    expectPage(10);
  });

  it.each([25, 50, 100])('choosing %i reloads page 1 with maxResults=%i and updates the table and counters', async size => {
    await create();
    await choosePageSize(size);
    expectPage(size);
  });

  it('choosing 10 again after 25 reloads with maxResults=10', async () => {
    await create();
    await choosePageSize(25);
    await choosePageSize(10);
    expectPage(10);
  });

  it('from page 2, a new size goes back to page 1 (firstResult=0)', async () => {
    await create();
    await goToNextPage();
    expect(lastQuery()[1]).toBe(10);
    expect(text('.page-indicator')).toBe('2 / 4');

    await choosePageSize(25);
    expectPage(25);
  });

  it('keeps the instances selected on several pages', async () => {
    await create();
    checkboxOf('pi-02').click();
    await settle();
    await goToNextPage();
    checkboxOf('pi-12').click();
    await settle();
    expect([...component.selectedIds()].sort()).toEqual(['pi-02', 'pi-12']);

    await choosePageSize(50);

    expect([...component.selectedIds()].sort()).toEqual(['pi-02', 'pi-12']);
    expect(checkboxOf('pi-02').checked).toBe(true);
    expect(checkboxOf('pi-12').checked).toBe(true);
    expect(checkboxOf('pi-03').checked).toBe(false);
    expect(text('.selection-count')).toBe('2 instance(s) selected');
  });

  it('keeps the filter and the mode', async () => {
    const criteria: MultiValueFilter[] = [{ field: 'businessKey', values: ['B-1'] }];
    await create({ criteria });
    component.onModeChange('query');
    await settle();

    await choosePageSize(25);

    expect(component.mode()).toBe('query');
    expect(component.filterCriteria()).toEqual(criteria);
    expect(lastQuery()[0]).toEqual(expect.objectContaining({ processDefinitionId: 'pd1:1', businessKeyLike: '%B-1%' }));
    expect(lastQuery()[2]).toBe(25);
  });

  describe('round trip to step 4 and back', () => {
    it('the chosen size is kept', async () => {
      await create();
      await choosePageSize(50);
      checkboxOf('pi-30').click();
      await settle();
      let emitted: InstancesStepState | null = null;
      component.next.subscribe(state => (emitted = state));
      component.onNextClick();
      expect(emitted!.pageSize).toBe(50);
      fixture.destroy();
      queryRuntime.mockClear();

      // Step 3 is created again by the wizard with the state of the previous visit
      await create({ initialState: emitted });

      expect(tableQueries()).toHaveLength(1);
      expectPage(50);
      expect([...component.selectedIds()]).toEqual(['pi-30']);
      expect(checkboxOf('pi-30').checked).toBe(true);
    });

    it('the selection made on other pages is restored too', async () => {
      await create();
      checkboxOf('pi-01').click();
      await settle();
      await goToNextPage();
      checkboxOf('pi-15').click();
      await settle();
      let emitted: InstancesStepState | null = null;
      component.next.subscribe(state => (emitted = state));
      component.onNextClick();
      fixture.destroy();

      await create({ initialState: emitted });

      expectPage(10);
      expect([...component.selectedIds()].sort()).toEqual(['pi-01', 'pi-15']);
      expect(text('.selection-count')).toBe('2 instance(s) selected');
    });

    it('the back button keeps the size as well', async () => {
      await create();
      await choosePageSize(100);
      let emitted: InstancesStepState | null = null;
      component.back.subscribe(state => (emitted = state));
      component.onBackClick();

      expect(emitted!.pageSize).toBe(100);
    });

    it('an unknown size in the state is ignored (10 rows)', async () => {
      await create({ initialState: { mode: 'instance', processInstanceIds: [], totalCount: 0, label: '', pageSize: 7 } });
      expectPage(10);
    });
  });
});
