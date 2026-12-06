import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { MigrationConfirmStepComponent, ConfirmStepState, MigrationExecutionResult } from './migration-confirm-step.component';
import { MigrationService } from '../../../../services/migration.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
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

describe('MigrationConfirmStepComponent - batch permission (asynchronous mode)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<MigrationConfirmStepComponent>;
  let component: MigrationConfirmStepComponent;
  let checkAuthorization: any;
  /** Engine answer per permission name (missing = granted). */
  let answers: Record<string, boolean | null>;

  const plan = {
    sourceProcessDefinitionId: 'OrderProcess:1:a',
    targetProcessDefinitionId: 'OrderProcess:2:b',
    instructions: [{ sourceActivityIds: ['task'], targetActivityIds: ['task'] }]
  };

  beforeEach(async () => {
    answers = {};
    await TestBed.configureTestingModule({
      imports: [MigrationConfirmStepComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MigrationService, useValue: { validateMigrationPlan: vi.fn().mockReturnValue(of({ instructionReports: [] })) } },
        { provide: ProcessInstanceService, useValue: {
          queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(1)),
          queryRuntimeProcessInstances: vi.fn((query: { processInstanceIds?: string[] }) => of((query.processInstanceIds ?? []).map(id => ({ id }))))
        } },
        TranslateService
      ]
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation((key: string) => en[key] ?? key);
    checkAuthorization = vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization')
      .mockImplementation((permission: string) => of(permission in answers ? answers[permission] : true));
  });

  function create(initialState: ConfirmStepState | null = null): void {
    fixture = TestBed.createComponent(MigrationConfirmStepComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('migrationPlan', plan);
    fixture.componentRef.setInput('instancesState', { mode: 'instance', processInstanceIds: ['pi-1'], totalCount: 1, label: '' });
    fixture.componentRef.setInput('initialState', initialState);
    fixture.detectChanges();
    fixture.detectChanges();
  }

  const query = (testId: string): HTMLElement | null => fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
  const asyncCheckbox = (): HTMLInputElement => query('async-option')!.querySelector('input')!;
  const text = (el: HTMLElement | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('checks CREATE and CREATE_BATCH_MIGRATE_PROCESS_INSTANCES on the Batch resource', () => {
    create();
    expect(checkAuthorization).toHaveBeenCalledWith('CREATE', RESOURCE_TYPE.BATCH);
    expect(checkAuthorization).toHaveBeenCalledWith('CREATE_BATCH_MIGRATE_PROCESS_INSTANCES', RESOURCE_TYPE.BATCH);
  });

  it('with the batch permission: asynchronous mode on by default, nothing changes', () => {
    create();
    expect(component.asyncMode()).toBe(true);
    expect(asyncCheckbox().disabled).toBe(false);
    expect(query('async-no-permission')).toBeNull();
    expect(query('async-switched-to-sync')).toBeNull();
    expect(query('async-option')!.getAttribute('title')).toBeNull();
  });

  it('CREATE_BATCH_MIGRATE_PROCESS_INSTANCES alone is enough', () => {
    answers = { CREATE: false };
    create();
    expect(asyncCheckbox().disabled).toBe(false);
    expect(component.asyncMode()).toBe(true);
  });

  describe('without any batch permission', () => {
    beforeEach(() => {
      answers = { CREATE: false, CREATE_BATCH_MIGRATE_PROCESS_INSTANCES: false };
    });

    it('disables the asynchronous option with the explanation, and switches to synchronous with a message', () => {
      create();
      expect(asyncCheckbox().disabled).toBe(true);
      expect(asyncCheckbox().checked).toBe(false);
      expect(component.asyncMode()).toBe(false);
      expect(text(query('async-no-permission'))).toBe("You don't have permission to create migration batches");
      expect(query('async-option')!.getAttribute('title')).toBe("You don't have permission to create migration batches");
      expect(text(query('async-switched-to-sync'))).toBe(en['migration.confirm.switchedToSync']);
    });

    it('the synchronous mode stays possible: Execute emits a sync execution', () => {
      create();
      const emitted: MigrationExecutionResult[] = [];
      component.next.subscribe(result => emitted.push(result));
      component.onExecute();
      expect(emitted.length).toBe(1);
      expect(emitted[0].mode).toBe('sync');
      expect(component.getEndpoint()).toContain('/migration/execute');
      expect(component.getEndpoint()).not.toContain('executeAsync');
    });

    it('also switches a restored state that had the asynchronous mode on', () => {
      create({ asyncMode: true, skipCustomListeners: true, skipIoMappings: false });
      expect(component.asyncMode()).toBe(false);
      expect(component.skipCustomListeners()).toBe(true);
      expect(query('async-switched-to-sync')).not.toBeNull();
    });

    it('no switch message when synchronous was already selected', () => {
      create({ asyncMode: false, skipCustomListeners: false, skipIoMappings: false });
      expect(component.asyncMode()).toBe(false);
      expect(query('async-switched-to-sync')).toBeNull();
      expect(query('async-no-permission')).not.toBeNull();
    });
  });

  it('a failed check (null) does not block the asynchronous mode', () => {
    answers = { CREATE: null, CREATE_BATCH_MIGRATE_PROCESS_INSTANCES: false };
    create();
    expect(asyncCheckbox().disabled).toBe(false);
    expect(component.asyncMode()).toBe(true);
    expect(query('async-switched-to-sync')).toBeNull();
  });

  it('through the real HTTP check: { authorized: false } on both disables the asynchronous mode', () => {
    checkAuthorization.mockRestore();
    vi.spyOn(TestBed.inject(AuthService), 'currentAuthentication', 'get')
      .mockReturnValue({ name: 'test', authorizedApps: ['cockpit'] });
    create();
    const requests = TestBed.inject(HttpTestingController).match(req => req.url.endsWith('/authorization/check'));
    expect(requests.map(r => r.request.params.get('permissionName')).sort())
      .toEqual(['CREATE', 'CREATE_BATCH_MIGRATE_PROCESS_INSTANCES']);
    for (const request of requests) {
      expect(request.request.params.get('resourceType')).toBe('13');
      expect(request.request.params.get('resourceId')).toBe('*');
      request.flush({ authorized: false });
    }
    fixture.detectChanges();
    expect(asyncCheckbox().disabled).toBe(true);
    expect(component.asyncMode()).toBe(false);
  });
});
