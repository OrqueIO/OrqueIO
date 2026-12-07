import 'zone.js';
import 'zone.js/testing';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

import { ProcessInstanceSearchComponent } from './process-instance-search';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { AuthService } from '../../../../services/auth';
import { SearchInstancesStateService } from '../../../../services/search-instances-state.service';
import { NavigationHistoryService } from '../../../../services/navigation-history.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { historicQueryPlan } from '../../../../services/historic-query-bodies';
import { SavedFiltersMenuComponent } from '../../../../shared/saved-filters/saved-filters-menu.component';
import { SavedFiltersStore } from '../../../../shared/saved-filters/saved-filters.store';

/**
 * Search Instances does not offer the Activity ID criterion. Coming from a link, it is not applied,
 * gets no pill, and a message says that criteria of the link were ignored; the other criteria of
 * the link still apply. A saved filter that uses it is greyed, with the "not available" tooltip.
 */

const translateService = {
  currentLang: 'en',
  currentLang$: new BehaviorSubject('en'),
  instant: (key: string, params?: Record<string, unknown>) => params ? `${key} ${JSON.stringify(params)}` : key,
  locale: 'en'
};

const DEFINITION: MultiValueFilter = { field: 'processDefinition', values: ['actCriteriaTest'] };
const BUSINESS_KEY: MultiValueFilter = { field: 'businessKey', values: ['ACT-'] };
const ACTIVITY: MultiValueFilter = { field: 'activityId', values: ['Task_A'] };

describe('Search Instances: criteria of a link that this screen does not offer', () => {
  beforeAll(() => initTestEnvironment());

  let cockpitService: { getProcessDefinitions: any; searchProcessInstancesGlobal: any; searchProcessInstancesGlobalCount: any };
  let navigate: ReturnType<typeof vi.spyOn>;

  async function open(criteria: MultiValueFilter[]) {
    const queryParams = { criteria: JSON.stringify(criteria) };
    const authEvents = new Subject<unknown>();
    await TestBed.configureTestingModule({
      imports: [ProcessInstanceSearchComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: CockpitService, useValue: cockpitService },
        { provide: NavMenuService, useValue: { setMenuItems: vi.fn(), clearMenuItems: vi.fn() } },
        { provide: TranslateService, useValue: translateService },
        SearchInstancesStateService,
        NavigationHistoryService,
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
        { provide: ActivatedRoute, useValue: { snapshot: { queryParams }, queryParams: of(queryParams) } }
      ]
    }).compileComponents();
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ProcessInstanceSearchComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  const message = (el: HTMLElement) => el.querySelector('[data-testid="search-link-criteria-ignored"]');

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    cockpitService = {
      getProcessDefinitions: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobal: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobalCount: vi.fn().mockReturnValue(of(0))
    };
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('Activity ID in the link: ignored (no pill), message shown, the other criteria still applied', async () => {
    const { component, el } = await open([DEFINITION, ACTIVITY, BUSINESS_KEY]);

    expect(component.activePills).toEqual([DEFINITION, BUSINESS_KEY]);
    expect(el.querySelectorAll('.pill-wrapper').length).toBe(2);
    expect(el.textContent).not.toContain('Task_A');
    expect(message(el)?.textContent).toContain('cockpit.processes.search.linkCriteriaIgnored');

    // The search runs with the other criteria only: the results are not filtered by the activity
    expect(cockpitService.searchProcessInstancesGlobal).toHaveBeenCalledWith([DEFINITION, BUSINESS_KEY], false, false, 0, 20);
    const sentCriteria = cockpitService.searchProcessInstancesGlobal.mock.calls[0][0] as MultiValueFilter[];
    const [body] = historicQueryPlan(sentCriteria).bodies;
    expect(body).toMatchObject({ processDefinitionKeyIn: ['actCriteriaTest'], processInstanceBusinessKeyLike: '%ACT-%' });
    expect(Object.keys(body).some(k => /activit/i.test(k))).toBe(false);

    // The URL keeps only the applied criteria
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({
      queryParams: expect.objectContaining({ criteria: JSON.stringify([DEFINITION, BUSINESS_KEY]) })
    }));
  });

  it('only Activity ID in the link: no pill, no search, the message', async () => {
    const { component, el } = await open([ACTIVITY]);

    expect(component.activePills).toEqual([]);
    expect(el.querySelectorAll('.pill-wrapper').length).toBe(0);
    expect(cockpitService.searchProcessInstancesGlobal).not.toHaveBeenCalled();
    expect(message(el)).not.toBeNull();
  });

  it('a link without such criteria: no message', async () => {
    const { component, el } = await open([DEFINITION, BUSINESS_KEY]);

    expect(component.activePills).toEqual([DEFINITION, BUSINESS_KEY]);
    expect(message(el)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('the message goes away with the next search of the user', async () => {
    const { fixture, component, el } = await open([DEFINITION, ACTIVITY]);
    expect(message(el)).not.toBeNull();

    component.executeSearch();
    fixture.detectChanges();
    expect(message(el)).toBeNull();
  });
});

describe('Search Instances: a saved filter with Activity ID', () => {
  beforeAll(() => initTestEnvironment());

  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('is greyed, with the tooltip of the criteria not available here, and cannot be applied', async () => {
    await TestBed.configureTestingModule({
      imports: [SavedFiltersMenuComponent],
      providers: [{ provide: TranslateService, useValue: translateService }]
    }).compileComponents();
    const store = TestBed.inject(SavedFiltersStore);
    const fixture = TestBed.createComponent(SavedFiltersMenuComponent);
    fixture.componentRef.setInput('screen', 'search');
    fixture.componentRef.setInput('currentCriteria', []);
    store.filters.set([
      { name: 'At approval', criteria: [DEFINITION, ACTIVITY], variableNamesIgnoreCase: false, variableValuesIgnoreCase: false, savedFrom: 'migration' } as any,
      { name: 'By key', criteria: [BUSINESS_KEY], variableNamesIgnoreCase: false, variableValuesIgnoreCase: false, savedFrom: 'search' } as any
    ]);
    const loaded = vi.fn();
    fixture.componentInstance.filterLoaded.subscribe(loaded);
    fixture.detectChanges();

    const buttons = [...fixture.nativeElement.querySelectorAll('.menu-filter-load-btn')] as HTMLButtonElement[];
    const withActivity = buttons.find(b => b.textContent!.includes('At approval'))!;
    const byKey = buttons.find(b => b.textContent!.includes('By key'))!;

    expect(withActivity.classList).toContain('menu-filter-load-btn--unavailable');
    expect(withActivity.getAttribute('aria-disabled')).toBe('true');
    expect(withActivity.getAttribute('title')).toContain('savedFilters.unavailableHere');
    expect(withActivity.getAttribute('title')).toContain('cockpit.processes.filters.activityId');
    expect(byKey.classList).not.toContain('menu-filter-load-btn--unavailable');

    withActivity.click();
    expect(loaded).not.toHaveBeenCalled();
  });
});
