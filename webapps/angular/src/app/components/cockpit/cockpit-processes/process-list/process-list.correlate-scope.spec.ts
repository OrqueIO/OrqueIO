import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { ProcessListComponent } from './process-list';
import { CockpitService, MultiValueFilter, ProcessDefinition } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { PermissionService } from '../../../../services/permission.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import { BatchOperationsWizardComponent } from '../../cockpit-batch/batch-operations-wizard/batch-operations-wizard';
import { readFileSync } from 'fs';
import { join } from 'path';

const I18N_DIR = join(__dirname, '../../../../../assets/i18n');
const en: { [key: string]: string } = JSON.parse(readFileSync(join(I18N_DIR, 'en.json'), 'utf-8'));

function translate(key: string, params?: { [key: string]: string }): string {
  let text = en[key] ?? key;
  for (const name of Object.keys(params || {})) {
    text = text.replace(new RegExp(`{{${name}}}`, 'g'), params![name]);
  }
  return text;
}

/** The historic query the batch wizard sends to POST /process-instance/message-async for this criterion. */
function batchQuery(criterion: MultiValueFilter): Record<string, unknown> {
  const lockedFilterState = Object.getOwnPropertyDescriptor(BatchOperationsWizardComponent.prototype, 'lockedFilterState')!
    .get!.call({ selectedOperationId: 'correlate' });
  return BatchOperationsWizardComponent.prototype.buildHistoricQueryForBatch.call({
    selectedOperationId: 'correlate', filterCriteria: [criterion], vnIgnoreCase: false, vvIgnoreCase: false, lockedFilterState
  });
}

describe('ProcessListComponent - Correlate message: scope of the batch', () => {
  beforeAll(() => { initTestEnvironment(); });

  let component: ProcessListComponent;
  let fixture: ComponentFixture<ProcessListComponent>;
  let cockpitService: any;
  let routeParams$: Subject<any>;
  let router: Router;

  const v1: ProcessDefinition = { id: 'invoice:1:a', key: 'invoice', name: 'Invoice', version: 1, deploymentId: 'd1', suspended: false };
  const v2: ProcessDefinition = { id: 'invoice:2:b', key: 'invoice', name: 'Invoice', version: 2, deploymentId: 'd2', suspended: false };
  const v3: ProcessDefinition = { id: 'invoice:3:c', key: 'invoice', name: 'Invoice', version: 3, deploymentId: 'd3', suspended: false };

  function setup(displayed = v3, versions = [v3, v2, v1]): void {
    cockpitService.getProcessDefinitionByKey.mockReturnValue(of(displayed));
    cockpitService.getProcessDefinitionVersions.mockReturnValue(of(versions));
    fixture.detectChanges();
    routeParams$.next({ key: 'invoice' });
    fixture.detectChanges();
  }

  function selectVersion(value: string): void {
    component.selectedVersion = value;
    component.onVersionChange();
    (component as any).cdr.markForCheck();
    fixture.detectChanges();
  }

  const button = (): HTMLButtonElement => fixture.nativeElement.querySelector('[data-testid="process-correlate-btn"]');

  /** Clicks Correlate, confirms the modal, and returns the criterion handed to the batch wizard. */
  function correlate(messageName: string | null = 'invoiceReceived'): MultiValueFilter {
    button().click();
    fixture.detectChanges();
    component.onCorrelateOpenBatchOp(messageName);
    const state = JSON.parse(sessionStorage.getItem('batchOpsWizardState')!);
    expect(state.operationId).toBe('correlate');
    expect(router.navigate).toHaveBeenCalledWith(['/cockpit/batch/operations']);
    expect(state.filterCriteria.length).toBe(1);
    return state.filterCriteria[0];
  }

  beforeEach(async () => {
    routeParams$ = new Subject();
    cockpitService = {
      getProcessDefinitionByKey: vi.fn(),
      getProcessDefinitionById: vi.fn(),
      getProcessDefinitionVersions: vi.fn(),
      queryProcessInstances: vi.fn().mockReturnValue(of([])),
      // Instances exist and run in every version: the button is enabled, only its scope is tested here
      queryProcessInstancesCount: vi.fn().mockReturnValue(of(3)),
      getIncidentsByProcessDefinitionKey: vi.fn().mockReturnValue(of([])),
      getIncidentsByProcessDefinitionId: vi.fn().mockReturnValue(of([])),
      getBpmn20Xml: vi.fn().mockReturnValue(of(null)),
      getActivityStatisticsOrError: vi.fn().mockReturnValue(of([{ id: 'task', instances: 1, failedJobs: 0, incidents: [] }])),
      getJobDefinitionsByProcessDefinitionKey: vi.fn().mockReturnValue(of({ jobDefinitions: [], count: 0 })),
      getJobDefinitionsByProcessDefinitionId: vi.fn().mockReturnValue(of({ jobDefinitions: [], count: 0 })),
      getCalledProcessDefinitions: vi.fn().mockReturnValue(of([])),
    };
    localStorage.removeItem('processListPreferences');
    sessionStorage.removeItem('batchOpsWizardState');

    await TestBed.configureTestingModule({
      imports: [ProcessListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: CockpitService, useValue: cockpitService },
        { provide: NavMenuService, useValue: { setMenuItems: vi.fn(), clearMenuItems: vi.fn() } },
        { provide: ActivatedRoute, useValue: { params: routeParams$.asObservable(), snapshot: { queryParams: {} } } },
      ],
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true));
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ProcessListComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    localStorage.removeItem('processListPreferences');
    sessionStorage.removeItem('batchOpsWizardState');
  });

  describe('selected version', () => {
    it('the latest version, shown by default: tooltip "version 3", batch on that version only', () => {
      setup();
      expect(button().getAttribute('title')).toBe('Correlate a message with the running instances of version 3');
      const criterion = correlate();
      expect(criterion).toEqual({ field: 'processDefinition', values: ['invoice'], processDefinitionIds: [v3.id] });
      const query = batchQuery(criterion);
      expect(query['processDefinitionIdIn']).toEqual([v3.id]);
      expect(query['unfinished']).toBe(true);
    });

    it('an older version chosen in the selector: the batch targets THAT version, not the loaded one', () => {
      setup();
      selectVersion(v1.id);
      expect(button().getAttribute('title')).toBe('Correlate a message with the running instances of version 1');
      const criterion = correlate();
      expect(criterion.processDefinitionIds).toEqual([v1.id]);
      expect(batchQuery(criterion)['processDefinitionIdIn']).toEqual([v1.id]);
      expect(batchQuery(criterion)['processDefinitionIdIn']).not.toContain(v3.id);
    });

    it('back from "All versions" to a version: scoped again', () => {
      setup();
      selectVersion('all');
      selectVersion(v2.id);
      expect(correlate().processDefinitionIds).toEqual([v2.id]);
    });

    it('a process loaded on an older version (definitionId in the URL) uses the selector, i.e. that version', () => {
      setup(v2, [v3, v2, v1]);
      expect(button().getAttribute('title')).toBe('Correlate a message with the running instances of version 2');
      expect(correlate().processDefinitionIds).toEqual([v2.id]);
    });
  });

  describe('"All versions"', () => {
    it('tooltip "of all versions", batch on every version of the key (no version id)', () => {
      setup();
      selectVersion('all');
      expect(button().getAttribute('title')).toBe('Correlate a message with the running instances of all versions');
      const criterion = correlate();
      expect(criterion).toEqual({ field: 'processDefinition', values: ['invoice'] });
      const query = batchQuery(criterion);
      expect(query['processDefinitionKeyIn']).toEqual(['invoice']);
      expect(query['processDefinitionIdIn']).toBeUndefined();
      expect(query['unfinished']).toBe(true);
    });
  });

  // No diagram here (unknown message elements): enabled; the disabled cases are in process-list.correlate-availability.spec.ts
  describe('enabled with running instances, without any request of its own', () => {
    for (const value of ['all', 'invoice:1:a', 'invoice:3:c']) {
      it(`enabled with the selector on ${value}, and no event-subscription request`, () => {
        setup();
        selectVersion(value);
        expect(button().disabled).toBe(false);
        expect(button().getAttribute('aria-disabled')).toBeNull();
        TestBed.inject(HttpTestingController).expectNone(req => req.url.includes('/event-subscription'));
      });
    }

    it('a click opens the modal', () => {
      setup();
      button().click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('app-correlate-message-modal')).not.toBeNull();
    });
  });

  it('the message name chosen in the modal is passed to the wizard', () => {
    setup();
    correlate('paymentReceived');
    expect(JSON.parse(sessionStorage.getItem('batchOpsWizardState')!).messageName).toBe('paymentReceived');
  });

  it('i18n: both scope tooltips exist in the 5 languages, with their placeholder', () => {
    for (const lang of ['en', 'fr', 'de', 'zh-CN', 'zh-TW']) {
      const texts = JSON.parse(readFileSync(join(I18N_DIR, `${lang}.json`), 'utf-8'));
      expect(texts['cockpit.correlateMessage.scopeVersion'], lang).toContain('{{version}}');
      expect(texts['cockpit.correlateMessage.scopeAllVersions'], lang).toBeTruthy();
    }
  });
});
