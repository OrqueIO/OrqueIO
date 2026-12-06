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
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { readFileSync } from 'fs';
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

describe('ProcessMigrationWizardComponent - entry points (?from=process|instance)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessMigrationWizardComponent>;
  let component: ProcessMigrationWizardComponent;
  let cockpitService: any;
  let processDefinitionService: any;
  let processInstanceService: any;
  let migrationService: any;
  let isAuthorized: any;
  let checkAuthorization: any;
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

  const runningInstance = { id: 'pi-9', processDefinitionId: 'pd1:1', processDefinitionKey: 'OrderProcess', state: 'ACTIVE' };

  beforeEach(async () => {
    queryParams = {};
    cockpitService = {
      getProcessDefinitionsWithStatistics: vi.fn(),
      getProcessInstance: vi.fn().mockReturnValue(of(runningInstance)),
      getProcessDefinitions: vi.fn().mockReturnValue(of([]))
    };
    processDefinitionService = {
      getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })),
      getActivityStatistics: vi.fn().mockReturnValue(of([])),
      getProcessDefinitionsStatisticsRaw: vi.fn()
    };
    processInstanceService = {
      queryRuntimeProcessInstances: vi.fn().mockReturnValue(of([{ id: 'pi-9', definitionId: 'pd1:1', suspended: false }])),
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
        { provide: CockpitService, useValue: cockpitService },
        { provide: ProcessDefinitionService, useValue: processDefinitionService },
        { provide: ProcessInstanceService, useValue: processInstanceService },
        { provide: MigrationService, useValue: migrationService },
        TranslateService
      ]
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    isAuthorized = vi.spyOn(TestBed.inject(PermissionService), 'isAuthorized').mockReturnValue(of(true));
    checkAuthorization = vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true));
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });

  afterEach(() => {
    localStorage.removeItem('migration-wizard-link:snap-1');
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

  const query = (testId: string): HTMLElement | null =>
    fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
  const text = (el: HTMLElement | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const bannerText = (): string =>
    text(fixture.nativeElement.querySelector('[data-testid="migration-entry-banner"] .fallback-banner-message'));

  describe('MIGRATE_INSTANCE check at the entry point (same check as the Migrate buttons)', () => {
    it('true: prefilled, no warning', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });

      expect(component.sourceKey()).toBe('OrderProcess');
      expect(component.targetVersion()).toBe(3);
      expect(component.entryWarning()).toBeNull();
      expect(component.permissionUnverified()).toBe(false);
      expect(query('migration-permission-unverified')).toBeNull();
    });

    it('false: a real denial blocks at step 1 (no prefill, forbidden warning)', () => {
      checkAuthorization.mockReturnValue(of(false));
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });

      expect(component.currentStep()).toBe(1);
      expect(component.sourceKey()).toBe('');
      expect(component.entryWarning()).toBe('migration.entryPoint.warning.forbidden');
      expect(query('migration-permission-unverified')).toBeNull();
    });

    it('null (check failed): not blocking, prefilled with the "could not be verified" warning', () => {
      checkAuthorization.mockReturnValue(of(null));
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });

      expect(component.sourceKey()).toBe('OrderProcess');
      expect(component.targetVersion()).toBe(3);
      expect(component.entryWarning()).toBeNull();
      expect(component.migratePermissionMessage()).toBeNull();
      expect(component.permissionUnverified()).toBe(true);
      expect(text(query('migration-permission-unverified')))
        .toBe(en['migration.permission.unverified']);
    });

    it('null without a target in the link: the warning is shown as soon as the source is prefilled', () => {
      checkAuthorization.mockReturnValue(of(null));
      open({ source: 'pd1:1', from: 'process' });

      expect(component.sourceKey()).toBe('OrderProcess');
      expect(component.targetDefinitionId()).toBeNull();
      expect(text(query('migration-permission-unverified'))).toBe(en['migration.permission.unverified']);
    });

    it('null from the instance view: the instance is still preselected', () => {
      checkAuthorization.mockReturnValue(of(null));
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-9', from: 'instance' });

      expect(component.instancesStepState()?.processInstanceIds).toEqual(['pi-9']);
      expect(component.permissionUnverified()).toBe(true);
    });
  });

  describe('from the process view', () => {
    it('selects source and target and generates the plan as a manual selection does', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });

      expect(checkAuthorization).toHaveBeenCalledWith('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, 'OrderProcess');
      expect(isAuthorized).not.toHaveBeenCalled();
      expect(query('migration-permission-unverified')).toBeNull();
      expect(component.sourceKey()).toBe('OrderProcess');
      expect(component.sourceVersion()).toBe(1);
      expect(component.targetKey()).toBe('OrderProcess');
      expect(component.targetVersion()).toBe(3);
      expect(component.sourceDefinitionId()).toBe('pd1:1');
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(migrationService.generateMigrationPlan).toHaveBeenCalledWith({
        sourceProcessDefinitionId: 'pd1:1',
        targetProcessDefinitionId: 'pd1:3'
      });
      expect(component.instancesStepState()).toBeNull();
      expect(component.linkFilterCriteria()).toBeNull();
    });

    it('shows the information banner, the Change link and the back link; not the shared-link banner', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });

      expect(bannerText()).toBe(
        'Opened from the process Order Process v1. Target set to the latest version (v3). Change'
      );
      expect(component.showFallbackBanner()).toBe(false);
      const back = query('migration-entry-back') as HTMLAnchorElement;
      expect(text(back)).toBe('← Back to process');
      expect(back.getAttribute('href')).toBe('/cockpit/processes/OrderProcess/instances?definitionId=pd1:1');
      expect(query('migration-entry-warning')).toBeNull();
    });

    it('"Change" moves the focus to the source selector', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });
      (query('migration-entry-change') as HTMLAnchorElement).click();
      expect(document.activeElement?.id).toBe('sourceKey');
    });

    it('leaves the target empty with "Select a target process and version" when the source is the latest version', () => {
      open({ source: 'pd1:3', from: 'process' });

      expect(component.sourceDefinitionId()).toBe('pd1:3');
      expect(component.targetKey()).toBe('');
      expect(component.targetDefinitionId()).toBeNull();
      expect(migrationService.generateMigrationPlan).not.toHaveBeenCalled();
      expect(bannerText()).toContain('Opened from the process Order Process v3.');
      expect(text(fixture.nativeElement.querySelector('[data-testid="migration-entry-banner"] strong')))
        .toBe('Select a target process and version');
      expect(bannerText()).not.toContain('Target set to');
      (query('migration-entry-change') as HTMLAnchorElement).click();
      expect(document.activeElement?.id).toBe('targetKey');
    });

    it('hides the banner when the user changes the target by hand, and behaves as today', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });
      component.onTargetVersionChange(2);
      fixture.detectChanges();

      expect(query('migration-entry-banner')).toBeNull();
      expect(component.targetDefinitionId()).toBe('pd1:2');
      expect(migrationService.generateMigrationPlan).toHaveBeenLastCalledWith({
        sourceProcessDefinitionId: 'pd1:1',
        targetProcessDefinitionId: 'pd1:2'
      });
      // The back link stays available
      expect(query('migration-entry-back')).not.toBeNull();
    });
  });

  describe('from the instance view', () => {
    it('validates the instance and preselects it for step 3', () => {
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-9', from: 'instance' });

      expect(cockpitService.getProcessInstance).toHaveBeenCalledWith('pi-9');
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(component.instancesStepState()).toEqual({
        mode: 'instance', processInstanceIds: ['pi-9'], totalCount: 1, label: ''
      });
      expect(component.linkFilterCriteria()).toEqual([{ field: 'instanceId', values: ['pi-9'] }]);
      expect(bannerText()).toBe(
        'Opened from instance pi-9 of Order Process v1. Target set to the latest version (v3). ' +
        'This instance is preselected in step 3. Change'
      );
      const back = query('migration-entry-back') as HTMLAnchorElement;
      expect(text(back)).toBe('← Back to instance');
      expect(back.getAttribute('href')).toBe('/cockpit/processes/instance/pi-9');
    });

    it('step 3 lists the instance and has it selected', async () => {
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-9', from: 'instance' });
      component.currentStep.set(3);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const step3 = fixture.debugElement.query(By.directive(MigrationInstancesStepComponent))
        .componentInstance as MigrationInstancesStepComponent;
      expect(processInstanceService.queryRuntimeProcessInstances).toHaveBeenCalledWith(
        expect.objectContaining({ processDefinitionId: 'pd1:1', processInstanceIds: ['pi-9'] }),
        expect.any(Number),
        expect.any(Number)
      );
      expect(Array.from(step3.selectedIds())).toEqual(['pi-9']);
    });

    it('single-version source without target: instance preselected and "Select a target process and version"', () => {
      cockpitService.getProcessInstance.mockReturnValue(of(
        { id: 'pi-5', processDefinitionId: 'pd2:1', processDefinitionKey: 'InvoiceProcess', state: 'ACTIVE' }
      ));
      open({ source: 'pd2:1', instanceId: 'pi-5', from: 'instance' });

      expect(component.sourceDefinitionId()).toBe('pd2:1');
      expect(component.targetKey()).toBe('');
      expect(component.targetDefinitionId()).toBeNull();
      expect(component.instancesStepState()).toEqual({
        mode: 'instance', processInstanceIds: ['pi-5'], totalCount: 1, label: ''
      });
      expect(component.linkFilterCriteria()).toEqual([{ field: 'instanceId', values: ['pi-5'] }]);
      expect(text(fixture.nativeElement.querySelector('[data-testid="migration-entry-banner"] strong')))
        .toBe('Select a target process and version');
      expect(query('migration-entry-warning')).toBeNull();

      // Choosing a target of another process keeps the preselected instance
      component.targetKey.set('OrderProcess');
      component.onTargetVersionChange(3);
      fixture.detectChanges();
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(component.instancesStepState()?.processInstanceIds).toEqual(['pi-5']);
      expect(component.linkFilterCriteria()).toEqual([{ field: 'instanceId', values: ['pi-5'] }]);
    });

    it('drops the preselection and the instance filter when the source is changed by hand', () => {
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-9', from: 'instance' });
      component.onSourceVersionChange(2);
      fixture.detectChanges();

      expect(component.instancesStepState()).toBeNull();
      expect(component.linkFilterCriteria()).toBeNull();
      expect(query('migration-entry-banner')).toBeNull();
    });
  });

  describe('invalid parameters: empty wizard + warning, nothing in the console', () => {
    let warnSpy: any;
    let errorSpy: any;
    beforeEach(() => {
      warnSpy = vi.spyOn(console, 'warn');
      errorSpy = vi.spyOn(console, 'error');
    });

    function expectEmptyWizard(warning: string): void {
      expect(component.sourceKey()).toBe('');
      expect(component.targetKey()).toBe('');
      expect(component.sourceDefinitionId()).toBeNull();
      expect(component.instancesStepState()).toBeNull();
      expect(component.currentStep()).toBe(1);
      expect(query('migration-entry-banner')).toBeNull();
      expect(component.showFallbackBanner()).toBe(false);
      expect(text(query('migration-entry-warning'))).toContain(en[warning]);
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    }

    it('unknown source definition', () => {
      open({ source: 'unknown:9', target: 'pd1:3', from: 'process' });
      expectEmptyWizard('migration.entryPoint.warning.source');
      expect(text(query('migration-entry-back'))).toBe('← Back to process');
    });

    it('deleted target version', () => {
      open({ source: 'pd1:1', target: 'pd1:7', from: 'process' });
      expectEmptyWizard('migration.entryPoint.warning.target');
    });

    it('target of another process definition key', () => {
      open({ source: 'pd1:1', target: 'pd2:1', from: 'process' });
      expectEmptyWizard('migration.entryPoint.warning.target');
    });

    it('missing permission', () => {
      checkAuthorization.mockReturnValue(of(false));
      open({ source: 'pd1:1', target: 'pd1:3', from: 'process' });
      expectEmptyWizard('migration.entryPoint.warning.forbidden');
    });

    it('finished instance', () => {
      cockpitService.getProcessInstance.mockReturnValue(of({ ...runningInstance, state: 'COMPLETED' }));
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-9', from: 'instance' });
      expectEmptyWizard('migration.entryPoint.warning.instance');
    });

    it('unknown instance', () => {
      cockpitService.getProcessInstance.mockReturnValue(of(null));
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'nope', from: 'instance' });
      expectEmptyWizard('migration.entryPoint.warning.instance');
    });

    it('instance of another version than the source', () => {
      cockpitService.getProcessInstance.mockReturnValue(of({ ...runningInstance, processDefinitionId: 'pd1:2' }));
      open({ source: 'pd1:1', target: 'pd1:3', instanceId: 'pi-9', from: 'instance' });
      expectEmptyWizard('migration.entryPoint.warning.instance');
    });

    it('from=instance without instanceId', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'instance' });
      expectEmptyWizard('migration.entryPoint.warning.instance');
    });

    it('the warning can be dismissed', () => {
      open({ source: 'unknown:9', from: 'process' });
      component.dismissEntryWarning();
      fixture.detectChanges();
      expect(query('migration-entry-warning')).toBeNull();
    });
  });

  describe('without the from parameter (no regression)', () => {
    it('opening without any parameter is identical to today', () => {
      open({});

      expect(component.loadingState()).toBe('loaded');
      expect(component.currentStep()).toBe(1);
      expect(component.sourceKey()).toBe('');
      expect(component.targetKey()).toBe('');
      expect(component.sourceDefinitionId()).toBeNull();
      expect(component.targetDefinitionId()).toBeNull();
      expect(component.showFallbackBanner()).toBe(false);
      expect(component.linkFilterCriteria()).toBeNull();
      expect(component.instancesStepState()).toBeNull();
      expect(component.entryFrom()).toBeNull();
      expect(component.entryContext()).toBeNull();
      expect(component.entryBackLink()).toBeNull();
      expect(component.entryWarning()).toBeNull();
      expect(query('migration-entry-banner')).toBeNull();
      expect(query('migration-entry-warning')).toBeNull();
      expect(query('migration-entry-back')).toBeNull();
      expect(checkAuthorization).not.toHaveBeenCalled();
      expect(cockpitService.getProcessInstance).not.toHaveBeenCalled();
      expect(migrationService.generateMigrationPlan).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('the shared link of step 3 (source, target, criteria) works as before', () => {
      const criteria = [
        { field: 'businessKey', values: ['B-1'] },
        { field: 'processDefinition', values: ['OrderProcess'] },
        { field: 'state', values: ['active'] }
      ];
      open({ source: 'pd1:1', target: 'pd1:3', criteria: JSON.stringify(criteria), vnIgnoreCase: 'true', shared: '1' });

      expect(component.showFallbackBanner()).toBe(true);
      expect(fixture.nativeElement.querySelector('[data-testid="migration-shared-link-banner"]')?.textContent
        ?.replace(/\s+/g, ' ').trim())
        .toBe(`${en['migration.fallbackBanner.message']} ${en['migration.fallbackBanner.notIncluded']}`);
      expect(component.sourceDefinitionId()).toBe('pd1:1');
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(component.linkFilterCriteria()).toEqual([{ field: 'businessKey', values: ['B-1'] }]);
      expect(component.linkVnIgnoreCase()).toBe(true);
      expect(component.currentStep()).toBe(1);
      expect(component.instancesStepState()).toBeNull();
      expect(query('migration-entry-banner')).toBeNull();
      expect(query('migration-entry-back')).toBeNull();
      // Only the step 1 check of the selected source and target, no entry-point check
      expect(checkAuthorization).toHaveBeenCalledTimes(2);
    });

    it('a stored snapshot (restore=) is no longer used: the link state comes from the URL only', () => {
      localStorage.setItem('migration-wizard-link:snap-1', JSON.stringify({
        sourceDefinitionId: 'pd1:1',
        targetDefinitionId: 'pd1:2',
        instructions: [{ sourceActivityIds: ['a'], targetActivityIds: ['a'] }],
        variables: [],
        filterCriteria: [{ field: 'businessKey', values: ['B-2'] }],
        vnIgnoreCase: false,
        vvIgnoreCase: true,
        mode: 'query',
        createdAt: new Date().toISOString()
      }));
      open({ restore: 'snap-1' });

      expect(component.currentStep()).toBe(1);
      expect(component.sourceDefinitionId()).toBeNull();
      expect(component.targetDefinitionId()).toBeNull();
      expect(component.editableInstructions()).toEqual([]);
      expect(component.linkFilterCriteria()).toBeNull();
      expect(component.showFallbackBanner()).toBe(false);
      expect(router.navigate).not.toHaveBeenCalled();
      expect(query('migration-entry-banner')).toBeNull();
      expect(checkAuthorization).not.toHaveBeenCalled();
    });

    it('an unknown from value is ignored: values restored, no entry banner, no shared-link banner', () => {
      open({ source: 'pd1:1', target: 'pd1:3', from: 'elsewhere' });
      expect(component.entryFrom()).toBeNull();
      expect(component.sourceDefinitionId()).toBe('pd1:1');
      expect(component.targetDefinitionId()).toBe('pd1:3');
      expect(component.showFallbackBanner()).toBe(false);
      expect(query('migration-entry-banner')).toBeNull();
    });
  });
});
