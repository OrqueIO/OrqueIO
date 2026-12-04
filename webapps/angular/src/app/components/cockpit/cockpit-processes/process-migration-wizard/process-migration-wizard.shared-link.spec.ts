import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { ProcessMigrationWizardComponent } from './process-migration-wizard.component';
import { MigrationInstancesStepComponent } from './migration-instances-step.component';
import { CockpitService, ProcessDefinitionStatistics } from '../../../../services/cockpit.service';
import { ProcessDefinitionService, ProcessDefinition } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { MigrationService } from '../../../../services/migration.service';
import { PermissionService } from '../../../../services/permission.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { AuthService } from '../../../../services/auth';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { readFileSync } from 'fs';
import { MIGRATION_WIZARD_PATH } from './migration-instances-step.component';
import { join } from 'path';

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

/**
 * Opening a shared "Copy filter link" URL: the state always comes from the URL, never from
 * localStorage, so the link behaves the same in every browser and for every user.
 */
describe('ProcessMigrationWizardComponent - opening a shared filter link', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessMigrationWizardComponent>;
  let component: ProcessMigrationWizardComponent;
  let processDefinitionService: any;
  let processInstanceService: any;
  let migrationService: any;
  let router: Router;
  let queryParams: Record<string, string>;

  const defs: ProcessDefinition[] = [
    { id: 'pd1:1', key: 'OrderProcess', name: 'Order Process', version: 1, deploymentId: 'dep1', suspended: false },
    { id: 'pd1:2', key: 'OrderProcess', name: 'Order Process', version: 2, deploymentId: 'dep2', suspended: false },
    { id: 'pd1:3', key: 'OrderProcess', name: 'Order Process', version: 3, deploymentId: 'dep4', suspended: false },
    { id: 'pd2:1', key: 'InvoiceProcess', name: 'Invoice Process', version: 1, deploymentId: 'dep3', suspended: false }
  ];

  const stats: ProcessDefinitionStatistics[] = defs.map(def => ({
    id: def.id, key: def.key, name: def.name, version: def.version, suspended: false,
    instances: 0, failedJobs: 0, incidents: [], definition: def
  }));

  const sharedCriteria = [
    { field: 'businessKey', values: ['B-1'] },
    { field: 'stateActive', values: [] }
  ];

  const sharedLink = {
    source: 'pd1:1',
    target: 'pd1:3',
    criteria: JSON.stringify(sharedCriteria),
    vnIgnoreCase: 'true',
    shared: '1'
  };

  beforeEach(async () => {
    localStorage.clear();
    queryParams = {};
    processDefinitionService = {
      getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })),
      getActivityStatistics: vi.fn().mockReturnValue(of([])),
      getProcessDefinitionsStatisticsRaw: vi.fn()
    };
    processInstanceService = {
      queryRuntimeProcessInstances: vi.fn().mockReturnValue(of([{ id: 'pi-1', definitionId: 'pd1:1', suspended: false }])),
      queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(1)),
      queryProcessInstances: vi.fn().mockReturnValue(of([]))
    };
    migrationService = {
      generateMigrationPlan: vi.fn().mockImplementation((req: any) => of({
        sourceProcessDefinitionId: req.sourceProcessDefinitionId,
        targetProcessDefinitionId: req.targetProcessDefinitionId,
        instructions: []
      })),
      validateMigrationPlan: vi.fn().mockReturnValue(of({ instructionReports: [] }))
    };

    await TestBed.configureTestingModule({
      imports: [ProcessMigrationWizardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { get queryParams() { return queryParams; } } } },
        {
          provide: CockpitService,
          useValue: {
            getProcessInstance: vi.fn().mockReturnValue(of(null)),
            getProcessDefinitions: vi.fn().mockReturnValue(of([]))
          }
        },
        { provide: ProcessDefinitionService, useValue: processDefinitionService },
        { provide: ProcessInstanceService, useValue: processInstanceService },
        { provide: MigrationService, useValue: migrationService },
        TranslateService
      ]
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    vi.spyOn(TestBed.inject(PermissionService), 'isAuthorized').mockReturnValue(of(true));
    vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true));
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  /** Opens the wizard; definitions arrive after init, as with the real (asynchronous) HTTP call. */
  function open(params: Record<string, string>): void {
    queryParams = params;
    const stats$ = new Subject<ProcessDefinitionStatistics[]>();
    processDefinitionService.getProcessDefinitionsStatisticsRaw.mockReturnValue(stats$);
    fixture = TestBed.createComponent(ProcessMigrationWizardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    stats$.next(stats);
    stats$.complete();
    fixture.detectChanges();
  }

  async function goToStep3(): Promise<void> {
    component.currentStep.set(3);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const normalize = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const bannerText = (): string =>
    normalize(fixture.nativeElement.querySelector('[data-testid="migration-shared-link-banner"]')?.textContent);
  const expectedSharedBanner = `${en['migration.fallbackBanner.message']} ${en['migration.fallbackBanner.notIncluded']}`;

  const sharedBannerShown = (): boolean =>
    fixture.nativeElement.querySelector('[data-testid="migration-shared-link-banner"]') !== null;
  const entryBannerShown = (): boolean =>
    fixture.nativeElement.querySelector('[data-testid="migration-entry-banner"]') !== null;

  const pillTexts = (): string[] =>
    Array.from(fixture.nativeElement.querySelectorAll('app-instance-filter-panel .pill-text-btn') as NodeListOf<HTMLElement>)
      .map(el => (el.textContent ?? '').replace(/\s+/g, ' ').trim());

  function expectStateFromLink(): void {
    expect(component.currentStep()).toBe(1);
    expect(component.showFallbackBanner()).toBe(true);
    expect(bannerText()).toBe(expectedSharedBanner);
    expect(component.sourceKey()).toBe('OrderProcess');
    expect(component.sourceVersion()).toBe(1);
    expect(component.sourceDefinitionId()).toBe('pd1:1');
    expect(component.targetKey()).toBe('OrderProcess');
    expect(component.targetVersion()).toBe(3);
    expect(component.targetDefinitionId()).toBe('pd1:3');
    expect(component.linkFilterCriteria()).toEqual(sharedCriteria);
    expect(component.linkVnIgnoreCase()).toBe(true);
    expect(component.linkVvIgnoreCase()).toBe(false);
    expect(migrationService.generateMigrationPlan).toHaveBeenCalledWith({
      sourceProcessDefinitionId: 'pd1:1',
      targetProcessDefinitionId: 'pd1:3'
    });
  }

  async function expectPillsAtStep3(): Promise<void> {
    await goToStep3();
    const step3 = fixture.debugElement.query(By.directive(MigrationInstancesStepComponent))
      .componentInstance as MigrationInstancesStepComponent;
    expect(step3.filterCriteria()).toEqual(sharedCriteria);
    expect(step3.vnIgnoreCase()).toBe(true);
    expect(pillTexts()).toEqual([
      expect.stringContaining('B-1'),
      en['cockpit.processes.globalSearch.pill.stateActive']
    ]);
    expect(processInstanceService.queryRuntimeProcessInstances).toHaveBeenLastCalledWith(
      expect.objectContaining({ processDefinitionId: 'pd1:1', businessKeyLike: '%B-1%', active: true }),
      expect.any(Number),
      expect.any(Number)
    );
  }

  describe('without anything in localStorage (another browser, another user)', () => {
    it('opens step 1 with source, target and filter restored from the URL, with the banner', () => {
      open(sharedLink);
      expectStateFromLink();
    });

    it('shows the filter as pills at step 3, "Active instances" included', async () => {
      open(sharedLink);
      await expectPillsAtStep3();
    });

    it('never reads localStorage', () => {
      const getItem = vi.spyOn(Storage.prototype, 'getItem');
      open(sharedLink);
      expect(getItem).not.toHaveBeenCalledWith(expect.stringMatching(/^migration-wizard-link:/));
    });
  });

  describe('with localStorage holding another wizard state (the URL wins)', () => {
    beforeEach(() => {
      localStorage.setItem('migration-wizard-link:snap-1', JSON.stringify({
        sourceDefinitionId: 'pd2:1',
        targetDefinitionId: 'pd1:2',
        instructions: [{ sourceActivityIds: ['x'], targetActivityIds: ['y'] }],
        variables: [{ name: 'v', value: 1 }],
        filterCriteria: [{ field: 'businessKey', values: ['FROM-STORAGE'] }],
        vnIgnoreCase: false,
        vvIgnoreCase: true,
        mode: 'query',
        createdAt: new Date().toISOString()
      }));
    });

    it('a link built before the fix (with restore=) opens step 1 from the URL, not the stored snapshot', () => {
      open({ restore: 'snap-1', ...sharedLink });

      expectStateFromLink();
      expect(component.editableInstructions()).toEqual([]);
      expect(component.variables()).toEqual([]);
      expect(component.linkFilterCriteria()).not.toContainEqual({ field: 'businessKey', values: ['FROM-STORAGE'] });
    });

    it('step 3 shows the pills of the URL', async () => {
      open({ restore: 'snap-1', ...sharedLink });
      await expectPillsAtStep3();
      expect(pillTexts().join(' ')).not.toContain('FROM-STORAGE');
    });

    it('a restore id alone no longer restores anything', () => {
      open({ restore: 'snap-1' });

      expect(component.currentStep()).toBe(1);
      expect(component.sourceDefinitionId()).toBeNull();
      expect(component.targetDefinitionId()).toBeNull();
      expect(component.linkFilterCriteria()).toBeNull();
      expect(component.showFallbackBanner()).toBe(false);
    });

    it('removes the obsolete snapshots left by older versions', () => {
      localStorage.setItem('unrelated-key', 'kept');
      open(sharedLink);

      expect(localStorage.getItem('migration-wizard-link:snap-1')).toBeNull();
      expect(localStorage.getItem('unrelated-key')).toBe('kept');
    });
  });

  describe('banners: "Opened from a shared link" only for a copied link', () => {
    it('a copied link (shared=1) shows the shared-link banner and no entry banner', () => {
      open(sharedLink);

      expect(sharedBannerShown()).toBe(true);
      expect(entryBannerShown()).toBe(false);
    });

    it('Migrate button of the process view (from=process): entry banner only', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });

      expect(entryBannerShown()).toBe(true);
      expect(sharedBannerShown()).toBe(false);
      expect(component.showFallbackBanner()).toBe(false);
    });

    it('Migrate button of the instance view (from=instance): entry banner only', () => {
      (TestBed.inject(CockpitService) as any).getProcessInstance.mockReturnValue(of(
        { id: 'pi-1', processDefinitionId: 'pd1:1', processDefinitionKey: 'OrderProcess', state: 'ACTIVE' }
      ));
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-1', from: 'instance' });

      expect(entryBannerShown()).toBe(true);
      expect(sharedBannerShown()).toBe(false);
      expect(component.showFallbackBanner()).toBe(false);
    });

    it('from=process wins over a shared marker added by hand: entry banner only', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process', shared: '1' });

      expect(entryBannerShown()).toBe(true);
      expect(sharedBannerShown()).toBe(false);
    });

    it('a URL with source and target that was not copied (no shared=1): restored, no banner', () => {
      open({ source: 'pd1:1', target: 'pd1:3', criteria: JSON.stringify(sharedCriteria) });

      expect(component.sourceDefinitionId()).toBe('pd1:1');
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(component.linkFilterCriteria()).toEqual(sharedCriteria);
      expect(sharedBannerShown()).toBe(false);
      expect(entryBannerShown()).toBe(false);
    });

    it('opening the wizard from the menu (no parameter): no banner', () => {
      open({});

      expect(sharedBannerShown()).toBe(false);
      expect(entryBannerShown()).toBe(false);
    });
  });

  describe('what a shared link does not carry (variables, mapping changes)', () => {
    const step3 = (): MigrationInstancesStepComponent =>
      fixture.debugElement.query(By.directive(MigrationInstancesStepComponent)).componentInstance;
    const copyButton = (): HTMLButtonElement =>
      fixture.nativeElement.querySelector('[data-testid="migration-copy-filter-link"]');

    let writeText: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    });

    it('the "Copy filter link" tooltip says that variables and mapping changes are not included', async () => {
      open({ source: 'pd1:1', target: 'pd1:3' });
      await goToStep3();

      expect(copyButton().getAttribute('title')).toBe(
        'Copy a link to this source, target and filter. Variables and mapping changes are not included.'
      );
      expect(copyButton().getAttribute('title')).toBe(en['migration.instances.copyFilterLinkTooltip']);
      expect(copyButton().getAttribute('aria-description')).toBe(en['migration.instances.copyFilterLinkTooltip']);
      expect(copyButton().getAttribute('aria-label')).toBe(en['migration.instances.copyFilterLink']);
    });

    it('the "Opened from a shared link" banner says that variables and mapping changes are not part of it', () => {
      open(sharedLink);

      expect(normalize(fixture.nativeElement.querySelector('[data-testid="migration-shared-link-note"]')?.textContent))
        .toBe('Variables and mapping changes are not part of shared links.');
      expect(bannerText()).toBe(
        'Opened from a shared link. Source, target and filter were restored. Review the mapping, then continue. '
        + 'Variables and mapping changes are not part of shared links.'
      );
    });

    it('a link copied after adding a variable in step 2 restores no variable (expected behaviour)', async () => {
      // Sender: source/target chosen, a variable added in step 2, then the link copied in step 3
      open({ source: 'pd1:1', target: 'pd1:3' });
      component.currentStep.set(2);
      fixture.detectChanges();
      component.onAddVariable();
      component.onSaveVariable({ name: 'customerTier', type: 'String', value: 'GOLD-SECRET' });
      expect(component.variables()).toEqual([{ name: 'customerTier', type: 'String', value: 'GOLD-SECRET' }]);

      await goToStep3();
      expect(step3().variables()).toHaveLength(1);
      copyButton().click();
      await fixture.whenStable();

      expect(writeText).toHaveBeenCalledTimes(1);
      const copied = new URL(writeText.mock.calls[0][0] as string);
      expect(copied.pathname).toBe(MIGRATION_WIZARD_PATH);
      expect([...copied.searchParams.keys()].sort()).toEqual(['shared', 'source', 'target']);
      expect(copied.href).not.toContain('customerTier');
      expect(copied.href).not.toContain('GOLD-SECRET');
      fixture.destroy();

      // Recipient: opens the copied link
      open(Object.fromEntries(copied.searchParams.entries()));

      expectStateFromLinkWithoutFilter();
      expect(component.variables()).toEqual([]);
      component.currentStep.set(2);
      fixture.detectChanges();
      expect(component.variables()).toEqual([]);
      expect(fixture.nativeElement.textContent).not.toContain('customerTier');
      await goToStep3();
      expect(step3().variables()).toEqual([]);
    });

    function expectStateFromLinkWithoutFilter(): void {
      expect(component.currentStep()).toBe(1);
      expect(component.sourceDefinitionId()).toBe('pd1:1');
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(component.linkFilterCriteria()).toBeNull();
      expect(bannerText()).toBe(expectedSharedBanner);
    }
  });

  describe('translations of the two texts', () => {
    const languages = ['en', 'fr', 'de', 'zh-CN', 'zh-TW'];
    const keys = ['migration.instances.copyFilterLinkTooltip', 'migration.fallbackBanner.notIncluded'];
    const read = (lang: string): { [key: string]: string } =>
      JSON.parse(readFileSync(join(__dirname, `../../../../../assets/i18n/${lang}.json`), 'utf-8'));

    it.each(languages)('%s has both texts', lang => {
      const dict = read(lang);
      for (const key of keys) {
        expect(typeof dict[key]).toBe('string');
        expect(dict[key].trim().length).toBeGreaterThan(0);
        if (lang !== 'en') {
          expect(dict[key]).not.toBe(en[key]);
        }
      }
    });
  });

  describe('saved filters ("Save current filter") survive the shared links', () => {
    const SAVED_FILTERS_KEY = 'cockpit-saved-filters';
    const USER_KEY = 'cockpit-saved-filters:default:demo';
    const goldCriteria = [
      { field: 'businessKey', values: ['GOLD'] },
      { field: 'stateActive', values: [] }
    ];
    const savedFilters = [{
      name: 'Gold customers',
      criteria: goldCriteria,
      processDefinitionId: 'pd1:1',
      savedAt: '2026-11-30T10:00:00.000Z'
    }];
    const storedValue = JSON.stringify(savedFilters);

    beforeEach(() => {
      (TestBed.inject(AuthService) as any).updateAuthentication({ name: 'demo', authorizedApps: ['cockpit'] });
      localStorage.setItem(SAVED_FILTERS_KEY, storedValue);
      localStorage.setItem('migration-wizard-link:old-1', JSON.stringify({ createdAt: '2026-11-01T00:00:00.000Z' }));
      localStorage.setItem('migration-wizard-link:old-2', 'not even json');
    });

    const step3 = (): MigrationInstancesStepComponent =>
      fixture.debugElement.query(By.directive(MigrationInstancesStepComponent)).componentInstance;

    async function openSavedFiltersMenu(): Promise<HTMLElement> {
      const button = fixture.nativeElement.querySelector(
        '.filter-new-save-menu-wrapper button.filter-action-btn'
      ) as HTMLButtonElement;
      expect(button.getAttribute('aria-label')).toBe(en['migration.instances.saveFilter']);
      button.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('app-saved-filters-menu') as HTMLElement;
    }

    it('survive opening the wizard without a link, then opening a shared link, and still apply', async () => {
      // 1. Wizard opened from the menu (no link)
      open({});
      expect(localStorage.getItem(SAVED_FILTERS_KEY)).toBe(storedValue);
      fixture.destroy();

      // 2. Shared link opened, with snapshots of older versions still in localStorage
      open(sharedLink);
      expect(localStorage.getItem('migration-wizard-link:old-1')).toBeNull();
      expect(localStorage.getItem('migration-wizard-link:old-2')).toBeNull();
      expect(localStorage.getItem(SAVED_FILTERS_KEY)).toBe(storedValue);

      // 3. Step 3: the filter is listed under "SAVED FILTERS"
      await goToStep3();
      const menu = await openSavedFiltersMenu();
      expect(normalize(menu.querySelector('.menu-section-title')?.textContent)).toBe(en['migration.instances.savedFilters']);
      expect(normalize(menu.querySelector('.menu-badge')?.textContent)).toBe('1');
      const entries = Array.from(menu.querySelectorAll('.menu-filter-load-btn') as NodeListOf<HTMLButtonElement>);
      expect(entries.map(b => normalize(b.textContent))).toEqual(['Gold customers']);

      // 4. ...and applies: criteria, pills and instance query replaced by the saved filter
      entries[0].click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(step3().filterCriteria()).toEqual(goldCriteria);
      expect(pillTexts()).toEqual([
        expect.stringContaining('GOLD'),
        en['cockpit.processes.globalSearch.pill.stateActive']
      ]);
      expect(processInstanceService.queryRuntimeProcessInstances).toHaveBeenLastCalledWith(
        expect.objectContaining({ processDefinitionId: 'pd1:1', businessKeyLike: '%GOLD%', active: true }),
        expect.any(Number),
        expect.any(Number)
      );
      expect(step3().statusMessage()).toEqual({ type: 'success', text: en['migration.instances.filterLoaded'] });

      // The filters of the old shared key now belong to the user (common format), nothing lost
      expect(localStorage.getItem(SAVED_FILTERS_KEY)).toBeNull();
      expect(JSON.parse(localStorage.getItem(USER_KEY)!).filters).toEqual([
        expect.objectContaining({
          name: 'Gold customers',
          criteria: [{ field: 'businessKey', values: ['GOLD'] }, { field: 'state', values: ['active'] }]
        })
      ]);
    });
  });
});
