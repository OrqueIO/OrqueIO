import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { ProcessInstanceSearchComponent } from './process-instance-search';
import { MigrationInstancesStepComponent } from '../process-migration-wizard/migration-instances-step.component';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { ProcessDefinitionService } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { AuthService } from '../../../../services/auth';
import { SearchInstancesStateService } from '../../../../services/search-instances-state.service';
import { NavigationHistoryService } from '../../../../services/navigation-history.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const en: Record<string, string> = JSON.parse(
  readFileSync(join(__dirname, '../../../../../assets/i18n/en.json'), 'utf-8')
);

function translate(key: string, params?: Record<string, string>): string {
  let text = en[key] ?? key;
  for (const [name, value] of Object.entries(params ?? {})) {
    text = text.replace(new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`, 'g'), value);
  }
  return text;
}

const USER_KEY = 'cockpit-saved-filters:default:alice';

/**
 * "Save current filter" shared between Search Instances and step 3 of the migration:
 * one list per user, a filter saved on one screen is listed (and applied, converted) on the
 * other, a filter using criteria the screen cannot apply is greyed with a tooltip, a delete
 * removes it everywhere. Batch operations has no saved filters menu.
 */
describe('Saved filters shared between Search Instances and the migration (step 3)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let processInstanceService: {
    queryRuntimeProcessInstances: ReturnType<typeof vi.fn>;
    queryRuntimeProcessInstancesCount: ReturnType<typeof vi.fn>;
    queryProcessInstances: ReturnType<typeof vi.fn>;
  };
  let cockpitService: {
    getProcessDefinitions: ReturnType<typeof vi.fn>;
    searchProcessInstancesGlobal: ReturnType<typeof vi.fn>;
    searchProcessInstancesGlobalCount: ReturnType<typeof vi.fn>;
  };
  const fixtures: ComponentFixture<unknown>[] = [];

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    processInstanceService = {
      queryRuntimeProcessInstances: vi.fn().mockReturnValue(of([])),
      queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(0)),
      queryProcessInstances: vi.fn().mockReturnValue(of([]))
    };
    cockpitService = {
      getProcessDefinitions: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobal: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobalCount: vi.fn().mockReturnValue(of(0))
    };
    const authEvents = new Subject<unknown>();

    await TestBed.configureTestingModule({
      imports: [ProcessInstanceSearchComponent, MigrationInstancesStepComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParams: {} }, queryParams: of({}) } },
        { provide: CockpitService, useValue: cockpitService },
        { provide: ProcessInstanceService, useValue: processInstanceService },
        { provide: ProcessDefinitionService, useValue: { getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })) } },
        { provide: NavMenuService, useValue: { setMenuItems: vi.fn(), clearMenuItems: vi.fn() } },
        {
          provide: AuthService,
          useValue: {
            currentAuthentication: { name: 'alice', authorizedApps: ['cockpit'] },
            authEvents$: authEvents.asObservable(),
            events$: authEvents.asObservable(),
            isAuthenticated: vi.fn().mockReturnValue(of(true)),
            canAccess: vi.fn().mockReturnValue(true)
          }
        },
        {
          provide: TranslateService,
          useValue: { currentLang: 'en', currentLang$: new BehaviorSubject('en'), instant: translate, locale: 'en' }
        },
        SearchInstancesStateService,
        NavigationHistoryService
      ]
    }).compileComponents();
  });

  afterEach(() => {
    fixtures.splice(0).forEach(f => f.destroy());
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  // ---------- helpers ----------

  function createSearch(): ComponentFixture<ProcessInstanceSearchComponent> {
    const fixture = TestBed.createComponent(ProcessInstanceSearchComponent);
    fixtures.push(fixture);
    fixture.detectChanges();
    return fixture;
  }

  function createMigration(): ComponentFixture<MigrationInstancesStepComponent> {
    const fixture = TestBed.createComponent(MigrationInstancesStepComponent);
    fixtures.push(fixture);
    fixture.componentRef.setInput('sourceDefinitionId', 'invoice:1:abc');
    fixture.componentRef.setInput('sourceVersion', 1);
    fixture.componentRef.setInput('targetDefinitionId', 'invoice:2:def');
    fixture.detectChanges();
    return fixture;
  }

  async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function openSearchMenu(fixture: ComponentFixture<ProcessInstanceSearchComponent>): Promise<HTMLElement> {
    const button = fixture.nativeElement.querySelector('[data-testid="search-saved-filters"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe(en['migration.instances.saveFilter']);
    button.click();
    await settle(fixture);
    return fixture.nativeElement.querySelector('app-saved-filters-menu') as HTMLElement;
  }

  async function openMigrationMenu(fixture: ComponentFixture<MigrationInstancesStepComponent>): Promise<HTMLElement> {
    const button = fixture.nativeElement.querySelector(
      '.filter-new-save-menu-wrapper button.filter-action-btn'
    ) as HTMLButtonElement;
    button.click();
    await settle(fixture);
    return fixture.nativeElement.querySelector('app-saved-filters-menu') as HTMLElement;
  }

  async function saveAs(fixture: ComponentFixture<unknown>, menu: HTMLElement, name: string): Promise<void> {
    const input = menu.querySelector('.menu-input') as HTMLInputElement;
    input.value = name;
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    (menu.querySelector('.menu-btn-save') as HTMLButtonElement).click();
    await settle(fixture);
  }

  const rows = (menu: HTMLElement) =>
    Array.from(menu.querySelectorAll('.menu-filter-load-btn') as NodeListOf<HTMLButtonElement>);
  const row = (menu: HTMLElement, name: string) => rows(menu).find(b => b.textContent!.trim() === name)!;
  const badge = (menu: HTMLElement) => menu.querySelector('.menu-badge')!.textContent!.trim();

  // ---------- tests ----------

  it('a filter saved in Search Instances is listed in the migration and applied there (State -> Active instances)', async () => {
    const search = createSearch();
    search.componentInstance.activePills = [
      { field: 'businessKey', values: ['GOLD'] },
      { field: 'state', values: ['active'] }
    ];
    await saveAs(search, await openSearchMenu(search), 'Gold running');
    expect(search.componentInstance.statusMessage).toEqual({ type: 'success', text: en['migration.instances.filterSaved'] });
    expect(JSON.parse(localStorage.getItem(USER_KEY)!).filters[0]).toEqual(expect.objectContaining({
      name: 'Gold running', savedFrom: 'search',
      criteria: [{ field: 'businessKey', values: ['GOLD'] }, { field: 'state', values: ['active'] }]
    }));

    const migration = createMigration();
    const menu = await openMigrationMenu(migration);
    const entry = row(menu, 'Gold running');
    expect(entry.classList.contains('menu-filter-load-btn--unavailable')).toBe(false);
    expect(entry.getAttribute('title')).toBeNull();

    entry.click();
    await settle(migration);

    expect(migration.componentInstance.filterCriteria()).toEqual([
      { field: 'businessKey', values: ['GOLD'] },
      { field: 'stateActive', values: [] }
    ]);
    expect(processInstanceService.queryRuntimeProcessInstances).toHaveBeenLastCalledWith(
      expect.objectContaining({ processDefinitionId: 'invoice:1:abc', businessKeyLike: '%GOLD%', active: true }),
      0, 10
    );
  });

  it('a filter saved in the migration is listed in Search Instances and applied there (Suspended instances -> State)', async () => {
    const migration = createMigration();
    migration.componentInstance.filterCriteria.set([
      { field: 'instanceId', values: ['pi-1'] },
      { field: 'stateSuspended', values: [] }
    ]);
    await saveAs(migration, await openMigrationMenu(migration), 'Suspended pi-1');

    const search = createSearch();
    const menu = await openSearchMenu(search);
    expect(badge(menu)).toBe('1');
    row(menu, 'Suspended pi-1').click();
    await settle(search);

    const expected: MultiValueFilter[] = [
      { field: 'instanceId', values: ['pi-1'] },
      { field: 'state', values: ['suspended'] }
    ];
    expect(search.componentInstance.activePills).toEqual(expected);
    expect(search.componentInstance.searchExecuted).toBe(true);
    expect(cockpitService.searchProcessInstancesGlobal).toHaveBeenLastCalledWith(expected, false, false, 0, 20);
    expect(search.nativeElement.querySelectorAll('.pill-wrapper').length).toBe(2);
    expect(search.componentInstance.showSavedFiltersMenu).toBe(false);
  });

  it('a filter using criteria not available here is greyed, not applicable, with a tooltip; the counter counts every filter', async () => {
    const search = createSearch();
    search.componentInstance.activePills = [
      { field: 'processDefinition', values: ['invoice'] },
      { field: 'state', values: ['active', 'completed'] }
    ];
    await saveAs(search, await openSearchMenu(search), 'Finished invoices');
    search.componentInstance.activePills = [{ field: 'businessKey', values: ['GOLD'] }];
    await saveAs(search, search.nativeElement.querySelector('app-saved-filters-menu'), 'Gold');

    const migration = createMigration();
    const menu = await openMigrationMenu(migration);
    expect(badge(menu)).toBe('2');

    const greyed = row(menu, 'Finished invoices');
    expect(greyed.classList.contains('menu-filter-load-btn--unavailable')).toBe(true);
    expect(greyed.getAttribute('aria-disabled')).toBe('true');
    expect(greyed.getAttribute('title')).toBe(
      'Uses criteria not available here: Process Definition, State (Completed)'
    );
    expect(row(menu, 'Gold').classList.contains('menu-filter-load-btn--unavailable')).toBe(false);

    const callsBefore = processInstanceService.queryRuntimeProcessInstances.mock.calls.length;
    greyed.click();
    await settle(migration);
    expect(migration.componentInstance.filterCriteria()).toEqual([]);
    expect(processInstanceService.queryRuntimeProcessInstances.mock.calls.length).toBe(callsBefore);
    expect(migration.nativeElement.querySelector('app-saved-filters-menu')).not.toBeNull();
  });

  it('a migration-only criterion is greyed in Search Instances', async () => {
    const migration = createMigration();
    migration.componentInstance.filterCriteria.set([{ field: 'incidentType', values: ['failedJob'] }]);
    await saveAs(migration, await openMigrationMenu(migration), 'Failed jobs');

    const search = createSearch();
    const entry = row(await openSearchMenu(search), 'Failed jobs');
    expect(entry.getAttribute('title')).toBe('Uses criteria not available here: Incident Type');
    entry.click();
    await settle(search);
    expect(search.componentInstance.activePills).toEqual([]);
    expect(cockpitService.searchProcessInstancesGlobal).not.toHaveBeenCalled();
  });

  it('deleting a filter in Search Instances deletes it in the migration', async () => {
    const search = createSearch();
    search.componentInstance.activePills = [{ field: 'businessKey', values: ['A'] }];
    const menu = await openSearchMenu(search);
    await saveAs(search, menu, 'A');
    await saveAs(search, menu, 'B');

    (menu.querySelector('.menu-filter-delete-btn') as HTMLButtonElement).click();
    await settle(search);
    (menu.querySelector('.menu-btn-delete') as HTMLButtonElement).click();
    await settle(search);
    expect(rows(menu).map(b => b.textContent!.trim())).toEqual(['B']);

    const migration = createMigration();
    expect(rows(await openMigrationMenu(migration)).map(b => b.textContent!.trim())).toEqual(['B']);
  });

  it('saving an existing name asks before replacing it', async () => {
    const search = createSearch();
    search.componentInstance.activePills = [{ field: 'businessKey', values: ['OLD'] }];
    const menu = await openSearchMenu(search);
    await saveAs(search, menu, 'Gold');

    search.componentInstance.activePills = [{ field: 'businessKey', values: ['NEW'] }];
    await saveAs(search, menu, 'gold');

    const confirm = menu.querySelector('.menu-replace-confirm') as HTMLElement;
    expect(confirm.textContent).toContain('A filter named "Gold" already exists. Replace it?');
    expect(JSON.parse(localStorage.getItem(USER_KEY)!).filters[0].criteria).toEqual([{ field: 'businessKey', values: ['OLD'] }]);

    (confirm.querySelector('.menu-btn-replace') as HTMLButtonElement).click();
    await settle(search);
    expect(menu.querySelector('.menu-replace-confirm')).toBeNull();
    const filters = JSON.parse(localStorage.getItem(USER_KEY)!).filters;
    expect(filters).toHaveLength(1);
    expect(filters[0].criteria).toEqual([{ field: 'businessKey', values: ['NEW'] }]);
  });

  it('cancelling the replacement keeps the saved filter', async () => {
    const search = createSearch();
    search.componentInstance.activePills = [{ field: 'businessKey', values: ['OLD'] }];
    const menu = await openSearchMenu(search);
    await saveAs(search, menu, 'Gold');
    search.componentInstance.activePills = [{ field: 'businessKey', values: ['NEW'] }];
    await saveAs(search, menu, 'Gold');

    (menu.querySelector('.menu-replace-confirm .menu-btn-cancel') as HTMLButtonElement).click();
    await settle(search);
    expect(menu.querySelector('.menu-replace-confirm')).toBeNull();
    expect(JSON.parse(localStorage.getItem(USER_KEY)!).filters[0].criteria).toEqual([{ field: 'businessKey', values: ['OLD'] }]);
  });
});
