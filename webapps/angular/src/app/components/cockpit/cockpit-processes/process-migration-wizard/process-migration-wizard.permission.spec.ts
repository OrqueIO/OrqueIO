import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { of, Subject } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { ProcessMigrationWizardComponent } from './process-migration-wizard.component';
import { CockpitService, ProcessDefinitionStatistics } from '../../../../services/cockpit.service';
import { ProcessDefinitionService, ProcessDefinition } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { MigrationService } from '../../../../services/migration.service';
import { PermissionService } from '../../../../services/permission.service';
import { AuthService } from '../../../../services/auth';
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

describe('ProcessMigrationWizardComponent - MIGRATE_INSTANCE check at step 1', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessMigrationWizardComponent>;
  let component: ProcessMigrationWizardComponent;
  let processDefinitionService: any;
  let migrationService: any;
  let checkAuthorization: any;
  let queryParams: Record<string, string>;
  /** Engine answer per process definition key (missing key = granted). */
  let answers: Record<string, boolean | null>;

  const defs: ProcessDefinition[] = [
    { id: 'pd1:1', key: 'OrderProcess', name: 'Order Process', version: 1, deploymentId: 'dep1', suspended: false },
    { id: 'pd1:3', key: 'OrderProcess', name: 'Order Process', version: 3, deploymentId: 'dep4', suspended: false },
    { id: 'pd2:1', key: 'InvoiceProcess', name: 'Invoice Process', version: 1, deploymentId: 'dep3', suspended: false }
  ];

  const stats: ProcessDefinitionStatistics[] = defs.map(def => ({
    id: def.id, key: def.key, name: def.name, version: def.version, suspended: false,
    instances: 0, failedJobs: 0, incidents: [], definition: def
  }));

  beforeEach(async () => {
    queryParams = {};
    answers = {};
    processDefinitionService = {
      getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })),
      getActivityStatistics: vi.fn().mockReturnValue(of([])),
      getProcessDefinitionsStatisticsRaw: vi.fn()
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
          useValue: { getProcessInstance: vi.fn().mockReturnValue(of(null)), getProcessDefinitions: vi.fn().mockReturnValue(of([])) }
        },
        { provide: ProcessDefinitionService, useValue: processDefinitionService },
        {
          provide: ProcessInstanceService,
          useValue: {
            queryRuntimeProcessInstances: vi.fn().mockReturnValue(of([])),
            queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(0)),
            queryProcessInstances: vi.fn().mockReturnValue(of([]))
          }
        },
        { provide: MigrationService, useValue: migrationService },
        TranslateService
      ]
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    checkAuthorization = vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization')
      .mockImplementation((_permission: string, _resource: any, key?: string) =>
        of(key !== undefined && key in answers ? answers[key] : true));
  });

  /** Opens the wizard; definitions arrive after init, as with the real (asynchronous) HTTP call. */
  function open(params: Record<string, string> = {}): void {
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

  /** Manual selection, as the user does with the four selectors. */
  function select(source: [string, number], target: [string, number]): void {
    component.onSourceKeyChange(source[0]);
    component.onSourceVersionChange(source[1]);
    component.onTargetKeyChange(target[0]);
    component.onTargetVersionChange(target[1]);
    fixture.detectChanges();
  }

  const banner = (): HTMLElement | null =>
    fixture.nativeElement.querySelector('[data-testid="migration-permission-error"]');
  const setVariablesButton = (): HTMLButtonElement =>
    Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find(b => (b.textContent ?? '').includes(en['migration.setVariables']))!;
  const text = (el: HTMLElement | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const unverifiedWarning = (): HTMLElement | null =>
    fixture.nativeElement.querySelector('[data-testid="migration-permission-unverified"]');

  it('checks MIGRATE_INSTANCE on the source and target keys as soon as both are chosen by hand', () => {
    open();
    expect(checkAuthorization).not.toHaveBeenCalled();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(checkAuthorization).toHaveBeenCalledWith('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, 'OrderProcess');
    expect(checkAuthorization).toHaveBeenCalledWith('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, 'InvoiceProcess');
  });

  it('missing on the source: error banner naming the source, "Set Variables" disabled with the same explanation', () => {
    answers = { OrderProcess: false };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);

    const expected = 'You are not allowed to migrate instances from Order Process v1 to Invoice Process v1: '
      + 'MIGRATE_INSTANCE is missing on Order Process. Contact your administrator.';
    expect(banner()?.getAttribute('role')).toBe('alert');
    expect(text(banner())).toBe(expected);
    const button = setVariablesButton();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('title')).toBe(expected);
    expect(component.canGoToSetVariables()).toBe(false);
  });

  it('missing on the target: the banner names the target', () => {
    answers = { InvoiceProcess: false };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(text(banner())).toBe('You are not allowed to migrate instances from Order Process v1 to Invoice Process v1: '
      + 'MIGRATE_INSTANCE is missing on Invoice Process. Contact your administrator.');
    expect(setVariablesButton().disabled).toBe(true);
  });

  it('missing on both: the banner names both definitions', () => {
    answers = { OrderProcess: false, InvoiceProcess: false };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(text(banner())).toContain('MIGRATE_INSTANCE is missing on Order Process, Invoice Process.');
    expect(setVariablesButton().disabled).toBe(true);
  });

  it('version migration of the same process: the process is named once', () => {
    answers = { OrderProcess: false };
    open();
    select(['OrderProcess', 1], ['OrderProcess', 3]);
    expect(text(banner())).toBe('You are not allowed to migrate instances from Order Process v1 to Order Process v3: '
      + 'MIGRATE_INSTANCE is missing on Order Process. Contact your administrator.');
  });

  it('the mapping stays visible and usable: plan generated, both diagram panels and the selectors stay enabled', () => {
    answers = { OrderProcess: false };
    open();
    select(['OrderProcess', 1], ['OrderProcess', 3]);
    expect(migrationService.generateMigrationPlan).toHaveBeenCalledWith({
      sourceProcessDefinitionId: 'pd1:1',
      targetProcessDefinitionId: 'pd1:3'
    });
    expect(component.migrationPlan()).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.diagram-panel-source')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.diagram-panel-target')).not.toBeNull();
    for (const id of ['sourceKey', 'targetKey']) {
      expect((fixture.nativeElement.querySelector(`#${id}`) as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('also applies to a prefilled selection (shared link source/target)', () => {
    answers = { InvoiceProcess: false };
    open({ source: 'pd1:1', target: 'pd2:1' });
    expect(component.sourceDefinitionId()).toBe('pd1:1');
    expect(component.targetDefinitionId()).toBe('pd2:1');
    expect(text(banner())).toContain('MIGRATE_INSTANCE is missing on Invoice Process.');
  });

  it('all permissions present: nothing visible changes (same disabled reason as without any check)', () => {
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(banner()).toBeNull();
    expect(component.setVariablesDisabledReason()).toBe('migration.addAtLeastOneMapping');
    expect(setVariablesButton().getAttribute('title')).toBe(en['migration.addAtLeastOneMapping']);
  });

  it('a failed check (null) does not block, and says the engine will check at execution', () => {
    answers = { OrderProcess: null, InvoiceProcess: null };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(banner()).toBeNull();
    expect(component.setVariablesDisabledReason()).toBe('migration.addAtLeastOneMapping');
    expect(text(unverifiedWarning())).toBe(en['migration.permission.unverified']);
  });

  it('a failed check on the target only (null) shows the same warning', () => {
    answers = { InvoiceProcess: null };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(banner()).toBeNull();
    expect(text(unverifiedWarning())).toBe(en['migration.permission.unverified']);
  });

  it('allowed on both (true): no warning', () => {
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(unverifiedWarning()).toBeNull();
  });

  it('a real denial (false) keeps blocking, with the error banner and without the warning', () => {
    answers = { OrderProcess: false, InvoiceProcess: null };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(banner()).not.toBeNull();
    expect(component.setVariablesDisabledReason()).toBe('migration.permission.missing');
    expect(unverifiedWarning()).toBeNull();
  });

  it('the warning is only shown at step 1', () => {
    answers = { OrderProcess: null };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    component.currentStep.set(2);
    fixture.detectChanges();
    expect(unverifiedWarning()).toBeNull();
  });

  it('choosing an allowed target removes the banner', () => {
    answers = { InvoiceProcess: false };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    expect(banner()).not.toBeNull();
    component.onTargetKeyChange('OrderProcess');
    component.onTargetVersionChange(3);
    fixture.detectChanges();
    expect(banner()).toBeNull();
    expect(component.setVariablesDisabledReason()).not.toBe('migration.permission.missing');
  });

  it('the banner is only shown at step 1', () => {
    answers = { OrderProcess: false };
    open();
    select(['OrderProcess', 1], ['InvoiceProcess', 1]);
    component.currentStep.set(2);
    fixture.detectChanges();
    expect(banner()).toBeNull();
  });

  describe('through the real HTTP check (authorized field, network error)', () => {
    function selectWithEngine(answer: (key: string) => object | 'network-error'): void {
      checkAuthorization.mockRestore();
      vi.spyOn(TestBed.inject(AuthService), 'currentAuthentication', 'get')
        .mockReturnValue({ name: 'test', authorizedApps: ['cockpit'] });
      open();
      select(['OrderProcess', 1], ['InvoiceProcess', 1]);
      const requests = TestBed.inject(HttpTestingController).match(req => req.url.endsWith('/authorization/check'));
      expect(requests.map(r => r.request.params.get('resourceId')).sort()).toEqual(['InvoiceProcess', 'OrderProcess']);
      for (const request of requests) {
        expect(request.request.params.get('permissionName')).toBe('MIGRATE_INSTANCE');
        expect(request.request.params.get('resourceType')).toBe('6');
        const body = answer(request.request.params.get('resourceId')!);
        if (body === 'network-error') {
          request.error(new ProgressEvent('error'));
        } else {
          request.flush(body);
        }
      }
      fixture.detectChanges();
    }

    it('{ authorized: false } on the source shows the banner', () => {
      selectWithEngine(key => ({ authorized: key !== 'OrderProcess' }));
      expect(text(banner())).toContain('MIGRATE_INSTANCE is missing on Order Process.');
    });

    it('a network error does not block, and shows the warning', () => {
      selectWithEngine(() => 'network-error');
      expect(banner()).toBeNull();
      expect(component.setVariablesDisabledReason()).toBe('migration.addAtLeastOneMapping');
      expect(text(unverifiedWarning())).toBe(en['migration.permission.unverified']);
    });
  });
});
