import 'zone.js';
import 'zone.js/testing';
import { ChangeDetectorRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { APP_BASE_HREF } from '@angular/common';
import { FormBuilder } from '@angular/forms';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

import { ProcessInstanceSearchComponent } from './process-instance-search';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { AuthService } from '../../../../services/auth';
import { SearchInstancesStateService } from '../../../../services/search-instances-state.service';
import { NavigationHistoryService } from '../../../../services/navigation-history.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { authGuard } from '../../../../guards/auth.guard';
import { guestGuard } from '../../../../guards/guest.guard';
import { LoginComponent } from '../../../login/login';
import { initTestEnvironment } from '../../../../testing/test-utils';

const translateService = {
  currentLang: 'en',
  currentLang$: new BehaviorSubject('en'),
  instant: (key: string) => key,
  locale: 'en'
};

const APPLIED: MultiValueFilter[] = [
  { field: 'businessKey', values: ['B 1&2'] },
  { field: 'state', values: ['active', 'suspended'] },
  { field: 'processDefinition', values: [], processDefinitionIds: ['invoice:2:abc'] }
];

/**
 * "Copy filter link" of Search Instances: the URL starts with the application base href
 * (/orqueio/app/ in production, / with ng serve), carries only the criteria of the last search,
 * uses no localStorage, and opening it (in any browser, also after the login page) restores the
 * pills and runs the search.
 */
describe('ProcessInstanceSearchComponent - Copy filter link', () => {
  beforeAll(() => { initTestEnvironment(); });

  let cockpitService: {
    getProcessDefinitions: ReturnType<typeof vi.fn>;
    searchProcessInstancesGlobal: ReturnType<typeof vi.fn>;
    searchProcessInstancesGlobalCount: ReturnType<typeof vi.fn>;
  };
  let writeText: ReturnType<typeof vi.fn>;

  function baseProviders(): unknown[] {
    const authEvents = new Subject<unknown>();
    return [
      provideHttpClient(),
      provideHttpClientTesting(),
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
      }
    ];
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    cockpitService = {
      getProcessDefinitions: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobal: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobalCount: vi.fn().mockReturnValue(of(0))
    };
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  describe('building the link', () => {
    let fixture: ComponentFixture<ProcessInstanceSearchComponent>;
    let component: ProcessInstanceSearchComponent;

    async function setUp(baseHref: string): Promise<void> {
      await TestBed.configureTestingModule({
        imports: [ProcessInstanceSearchComponent],
        providers: [
          ...baseProviders() as any[],
          provideRouter([]),
          { provide: APP_BASE_HREF, useValue: baseHref },
          { provide: ActivatedRoute, useValue: { snapshot: { queryParams: {} }, queryParams: of({}) } }
        ]
      }).compileComponents();
      fixture = TestBed.createComponent(ProcessInstanceSearchComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    }

    async function searchWith(pills: MultiValueFilter[], vvIgnoreCase = false): Promise<void> {
      component.activePills = pills;
      component.variableValuesIgnoreCase = vvIgnoreCase;
      component.executeSearch();
      fixture.detectChanges();
    }

    async function copiedUrl(): Promise<URL> {
      const button = fixture.nativeElement.querySelector('[data-testid="search-copy-filter-link"]') as HTMLButtonElement;
      button.click();
      await fixture.whenStable();
      expect(writeText).toHaveBeenCalledTimes(1);
      return new URL(writeText.mock.calls[0][0] as string);
    }

    it('production: the link starts with the application prefix /orqueio/app/', async () => {
      await setUp('/orqueio/app/');
      await searchWith(APPLIED);
      const url = await copiedUrl();

      expect(url.origin).toBe(window.location.origin);
      expect(url.pathname).toBe('/orqueio/app/cockpit/processes/search');
    });

    it('development (ng serve, base href "/"): the link is /cockpit/processes/search', async () => {
      await setUp('/');
      await searchWith(APPLIED);
      expect((await copiedUrl()).pathname).toBe('/cockpit/processes/search');
    });

    it('carries the applied criteria and options, nothing else', async () => {
      await setUp('/orqueio/app/');
      await searchWith(APPLIED, true);
      const url = await copiedUrl();

      expect(JSON.parse(url.searchParams.get('criteria')!)).toEqual(APPLIED);
      expect(url.searchParams.get('vvIgnoreCase')).toBe('true');
      expect([...url.searchParams.keys()]).toEqual(['criteria', 'vvIgnoreCase']);
      expect(component.statusMessage).toEqual({ type: 'success', text: 'migration.instances.linkCopied' });
    });

    it('pills added or changed after the search are not in the link', async () => {
      await setUp('/orqueio/app/');
      await searchWith(APPLIED);
      component.activePills = [...APPLIED, { field: 'withIncidents', values: [] }];
      component.variableNamesIgnoreCase = true;
      const url = await copiedUrl();

      expect(JSON.parse(url.searchParams.get('criteria')!)).toEqual(APPLIED);
      expect(url.searchParams.has('vnIgnoreCase')).toBe(false);
    });

    it('before any search: the link only opens the screen', async () => {
      await setUp('/orqueio/app/');
      component.activePills = APPLIED;
      const url = await copiedUrl();

      expect(url.pathname).toBe('/orqueio/app/cockpit/processes/search');
      expect(url.search).toBe('');
    });

    it('the query string is safe for the servlet container (no raw JSON brackets or quotes)', async () => {
      await setUp('/orqueio/app/');
      await searchWith(APPLIED);
      await copiedUrl();
      expect(writeText.mock.calls[0][0] as string).not.toMatch(/[\[\]{}"\s]/);
    });

    it('reads and writes nothing in localStorage', async () => {
      await setUp('/orqueio/app/');
      await searchWith(APPLIED);
      const getItem = vi.spyOn(Storage.prototype, 'getItem');
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      await copiedUrl();

      expect(getItem).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
    });

    it('has the same button and icon as the migration, with the tooltip of this screen', async () => {
      await setUp('/');
      const button = fixture.nativeElement.querySelector('[data-testid="search-copy-filter-link"]') as HTMLButtonElement;
      expect(button.classList.contains('filter-action-btn')).toBe(true);
      expect(button.querySelector('fa-icon')).not.toBeNull();
      expect(button.getAttribute('title')).toBe('cockpit.processes.globalSearch.copyFilterLinkTooltip');
      expect(button.getAttribute('aria-label')).toBe('migration.instances.copyFilterLink');
      // Next to the saved filters button
      expect(button.nextElementSibling?.classList.contains('saved-filters-wrapper')).toBe(true);
    });

    it('reports a failure when the clipboard is refused', async () => {
      writeText.mockRejectedValue(new Error('denied'));
      await setUp('/');
      await searchWith(APPLIED);
      await component.copyFilterLink();
      expect(component.statusMessage).toEqual({ type: 'error', text: 'migration.instances.linkCopyFailed' });
    });
  });

  describe('opening the link', () => {
    function linkQueryParams(): Record<string, string> {
      return { criteria: JSON.stringify(APPLIED), vvIgnoreCase: 'true' };
    }

    it('in another browser (empty localStorage and sessionStorage): pills restored and search launched', async () => {
      await TestBed.configureTestingModule({
        imports: [ProcessInstanceSearchComponent],
        providers: [
          ...baseProviders() as any[],
          provideRouter([]),
          { provide: ActivatedRoute, useValue: { snapshot: { queryParams: linkQueryParams() }, queryParams: of(linkQueryParams()) } }
        ]
      }).compileComponents();
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);

      const fixture = TestBed.createComponent(ProcessInstanceSearchComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      expect(component.activePills).toEqual(APPLIED);
      expect(component.variableValuesIgnoreCase).toBe(true);
      expect(component.searchExecuted).toBe(true);
      expect(component.appliedPills).toEqual(APPLIED);
      expect(fixture.nativeElement.querySelectorAll('.pill-wrapper').length).toBe(APPLIED.length);
      expect(cockpitService.searchProcessInstancesGlobal).toHaveBeenCalledWith(APPLIED, false, true, 0, 20);
      fixture.destroy();
    });

    it('after the login page: the login returns to the link, which restores the pills and runs the search', async () => {
      await TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: CockpitService, useValue: cockpitService },
          { provide: NavMenuService, useValue: { setMenuItems: vi.fn(), clearMenuItems: vi.fn() } },
          { provide: TranslateService, useValue: translateService },
          SearchInstancesStateService,
          NavigationHistoryService,
          provideRouter([
            { path: 'login', component: ProcessInstanceSearchComponent, canActivate: [guestGuard] },
            { path: 'cockpit/processes/search', component: ProcessInstanceSearchComponent, canActivate: [authGuard] },
            { path: '**', redirectTo: 'login' }
          ])
        ]
      }).compileComponents();

      const authService = TestBed.inject(AuthService);
      const router = TestBed.inject(Router);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(authService, 'getAuthentication').mockReturnValue(of(null));
      vi.spyOn(authService, 'login').mockImplementation(() => {
        (authService as any).updateAuthentication({ name: 'alice', authorizedApps: ['cockpit'] });
        return of({ name: 'alice' } as any);
      });

      const link = router.serializeUrl(router.createUrlTree(['/cockpit/processes/search'], { queryParams: linkQueryParams() }));
      const harness = await RouterTestingHarness.create();
      try {
        // Not logged in: the guard keeps the link and shows the login page
        await harness.navigateByUrl(link);
        expect(router.url).toBe('/login');
        expect(sessionStorage.getItem('orqueio_return_url')).toBe(link);
        expect(cockpitService.searchProcessInstancesGlobal).not.toHaveBeenCalled();

        const login = new LoginComponent(
          TestBed.inject(FormBuilder),
          authService,
          router,
          {} as any,
          { addError: vi.fn() } as any,
          translateService as any,
          {} as any,
          { markForCheck: vi.fn(), detectChanges: vi.fn() } as unknown as ChangeDetectorRef
        );
        login.loginForm = TestBed.inject(FormBuilder).group({ username: ['alice'], password: ['secret'] });
        login.onSubmit();
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(router.url).toBe(link);
        const page = harness.routeDebugElement!.componentInstance as ProcessInstanceSearchComponent;
        expect(page.activePills).toEqual(APPLIED);
        expect(page.searchExecuted).toBe(true);
        expect(cockpitService.searchProcessInstancesGlobal).toHaveBeenCalledWith(APPLIED, false, true, 0, 20);
      } finally {
        TestBed.inject(HttpTestingController).match(() => true).forEach(req => req.flush(null));
        (authService as any).authChannel?.close?.();
      }
    });
  });
});
