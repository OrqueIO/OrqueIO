import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { AuthService } from '../../../../services/auth';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { ProcessListComponent } from './process-list';
import { CockpitService, ProcessDefinition } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { PermissionService } from '../../../../services/permission.service';
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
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

describe('ProcessListComponent - Migrate entry point', () => {
  beforeAll(() => { initTestEnvironment(); });

  let component: ProcessListComponent;
  let fixture: ComponentFixture<ProcessListComponent>;
  let cockpitService: any;
  let permissionService: { checkAuthorization: any };
  let routeParams$: Subject<any>;
  let router: Router;

  const v1: ProcessDefinition = { id: 'invoice:1:a', key: 'invoice', name: 'Invoice', version: 1, deploymentId: 'd1', suspended: false };
  const v2: ProcessDefinition = { id: 'invoice:2:b', key: 'invoice', name: 'Invoice', version: 2, deploymentId: 'd2', suspended: false };
  const v3: ProcessDefinition = { id: 'invoice:3:c', key: 'invoice', name: 'Invoice', version: 3, deploymentId: 'd3', suspended: false };

  function setup(options: {
    displayed: ProcessDefinition;
    versions: ProcessDefinition[];
    allowed?: boolean | null;
    runningInDisplayed?: number;
  }): void {
    cockpitService.getProcessDefinitionByKey.mockReturnValue(of(options.displayed));
    cockpitService.getProcessDefinitionVersions.mockReturnValue(of(options.versions));
    cockpitService.getActivityStatisticsOrError.mockReturnValue(of(
      options.runningInDisplayed ? [{ id: 'task', instances: options.runningInDisplayed, failedJobs: 0, incidents: [] }] : []
    ));
    permissionService.checkAuthorization.mockReturnValue(of(options.allowed === undefined ? true : options.allowed));
    fixture.detectChanges();
    routeParams$.next({ key: 'invoice' });
    fixture.detectChanges();
  }

  function migrateButton(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('[data-testid="process-migrate-btn"]');
  }

  beforeEach(async () => {
    routeParams$ = new Subject();

    cockpitService = {
      getProcessDefinitionByKey: vi.fn(),
      getProcessDefinitionById: vi.fn(),
      getProcessDefinitionVersions: vi.fn(),
      queryProcessInstances: vi.fn().mockReturnValue(of([])),
      queryProcessInstancesCount: vi.fn().mockReturnValue(of(0)),
      getIncidentsByProcessDefinitionKey: vi.fn().mockReturnValue(of([])),
      getIncidentsByProcessDefinitionId: vi.fn().mockReturnValue(of([])),
      getBpmn20Xml: vi.fn().mockReturnValue(of(null)),
      getActivityStatisticsOrError: vi.fn().mockReturnValue(of([])),
      getJobDefinitionsByProcessDefinitionKey: vi.fn().mockReturnValue(of({ jobDefinitions: [], count: 0 })),
      getJobDefinitionsByProcessDefinitionId: vi.fn().mockReturnValue(of({ jobDefinitions: [], count: 0 })),
      getCalledProcessDefinitions: vi.fn().mockReturnValue(of([])),
    };

    localStorage.removeItem('processListPreferences');

    await TestBed.configureTestingModule({
      imports: [ProcessListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: CockpitService, useValue: cockpitService },
        { provide: NavMenuService, useValue: { setMenuItems: vi.fn(), clearMenuItems: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: { params: routeParams$.asObservable(), snapshot: { queryParams: {} } },
        },
      ],
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    permissionService = { checkAuthorization: vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true)) };
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ProcessListComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    localStorage.removeItem('processListPreferences');
  });

  function expectRightBeforeEnvelope(button: HTMLButtonElement): void {
    const wrapper = button.parentElement!;
    expect(wrapper.closest('.version-selector')).toBeNull();
    expect(wrapper.parentElement?.classList.contains('section-actions')).toBe(true);
    // The envelope comes next, in its own tooltip wrapper (its tooltip also shows when it is disabled)
    const next = wrapper.nextElementSibling as HTMLElement | null;
    expect(next?.classList.contains('pl-correlate-wrapper')).toBe(true);
    const envelope = next?.firstElementChild as HTMLElement | null;
    expect(envelope?.getAttribute('data-testid')).toBe('process-correlate-btn');
    expect(envelope?.classList.contains('pl-toolbar-btn--info')).toBe(true);
    expect(envelope?.querySelector('fa-icon')).not.toBeNull();
  }

  describe('single-version process (no version selector)', () => {
    it('is visible and enabled when the only version has running instances, outside the selector block', () => {
      setup({ displayed: v1, versions: [v1], runningInDisplayed: 10 });
      expect(fixture.nativeElement.querySelector('.version-selector')).toBeNull();
      const button = migrateButton();
      expect(button).not.toBeNull();
      expect(button!.disabled).toBe(false);
      expectRightBeforeEnvelope(button!);
      expect(button!.parentElement!.getAttribute('title')).toBe('Migrate the running instances of v1 to another version');
    });

    it('is disabled with a tooltip when the only version has no running instance', () => {
      setup({ displayed: v1, versions: [v1], runningInDisplayed: 0 });
      const button = migrateButton()!;
      expect(button.disabled).toBe(true);
      expect(button.parentElement!.getAttribute('title')).toBe('No running instances in this version');
    });

    it('navigates with source = the only version and no target', () => {
      setup({ displayed: v1, versions: [v1], runningInDisplayed: 10 });
      migrateButton()!.click();
      expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
        queryParams: { source: v1.id, from: 'process' }
      });
    });

    it('still uses the displayed definition when the version list is empty', () => {
      setup({ displayed: v1, versions: [], runningInDisplayed: 10 });
      const button = migrateButton()!;
      expect(button.disabled).toBe(false);
      button.click();
      expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
        queryParams: { source: v1.id, from: 'process' }
      });
    });
  });

  it('is rendered right before the envelope, independently of the version selector, with 2 versions', () => {
    setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3 });
    const button = migrateButton();
    expect(button).not.toBeNull();
    expect(button!.textContent).toContain('Migrate');
    expect(fixture.nativeElement.querySelector('.version-selector select')).not.toBeNull();
    expectRightBeforeEnvelope(button!);
    expect(button!.disabled).toBe(false);
    expect(button!.parentElement!.getAttribute('title')).toBe('Migrate the running instances of v2 to another version');
  });

  it('checks MIGRATE_INSTANCE on the process definition key', () => {
    setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3 });
    expect(permissionService.checkAuthorization).toHaveBeenCalledWith('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, 'invoice');
  });

  describe('without the MIGRATE_INSTANCE permission', () => {
    const noPermission = "You don't have permission to migrate instances of this process. Contact your administrator.";

    it('is shown but disabled, with the permission tooltip, and does not navigate', () => {
      setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3, allowed: false });
      const button = migrateButton()!;
      expect(button).not.toBeNull();
      expect(button.disabled).toBe(true);
      expect(button.parentElement!.getAttribute('title')).toBe(noPermission);
      expect(button.getAttribute('aria-label')).toBe(noPermission);
      component.openMigrationWizard();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('the permission reason comes before "no running instance"', () => {
      setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 0, allowed: false });
      expect(migrateButton()!.parentElement!.getAttribute('title')).toBe(noPermission);
    });

    it('the permission reason comes before "All versions"', () => {
      setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3, allowed: false });
      component.selectedVersion = 'all';
      (component as any).cdr.markForCheck();
      fixture.detectChanges();
      expect(migrateButton()!.disabled).toBe(true);
      expect(migrateButton()!.parentElement!.getAttribute('title')).toBe(noPermission);
    });

    it('is also shown disabled for a single-version process', () => {
      setup({ displayed: v1, versions: [v1], runningInDisplayed: 10, allowed: false });
      expect(migrateButton()!.disabled).toBe(true);
      expect(migrateButton()!.parentElement!.getAttribute('title')).toBe(noPermission);
    });
  });

  it('a failed permission check (null) does not block: current behaviour', () => {
    setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3, allowed: null });
    const button = migrateButton()!;
    expect(button.disabled).toBe(false);
    expect(button.parentElement!.getAttribute('title')).toBe('Migrate the running instances of v2 to another version');
  });

  it('is not rendered while the permission check is pending', () => {
    setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3 });
    permissionService.checkAuthorization.mockReturnValue(new Subject<boolean | null>());
    (component as any).loadMigratePermission();
    (component as any).cdr.markForCheck();
    fixture.detectChanges();
    expect(migrateButton()).toBeNull();
  });

  it('is disabled with a tooltip when the displayed version has no running instance', () => {
    setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 0 });
    const button = migrateButton()!;
    expect(button.disabled).toBe(true);
    expect(button.parentElement!.getAttribute('title')).toBe('No running instances in this version');
  });

  it('is disabled when "All versions" is selected', () => {
    setup({ displayed: v2, versions: [v2, v1], runningInDisplayed: 3 });
    component.selectedVersion = 'all';
    (component as any).cdr.markForCheck();
    fixture.detectChanges();
    const button = migrateButton()!;
    expect(button.disabled).toBe(true);
    expect(button.parentElement!.getAttribute('title')).toBe('Select a version to migrate');
  });

  it('navigates to the wizard with source = displayed version and target = latest version', () => {
    setup({ displayed: v1, versions: [v3, v2, v1], runningInDisplayed: 5 });
    migrateButton()!.click();
    expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
      queryParams: { source: v1.id, target: v3.id, from: 'process' }
    });
  });

  it('omits the target when the displayed version is already the latest one', () => {
    setup({ displayed: v3, versions: [v3, v2, v1], runningInDisplayed: 5 });
    migrateButton()!.click();
    expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
      queryParams: { source: v3.id, from: 'process' }
    });
  });

  describe('through the real HTTP check of PermissionService (no checkAuthorization mock)', () => {
    function openWithEngineAnswer(body: object | 'network-error'): void {
      permissionService.checkAuthorization.mockRestore();
      vi.spyOn(TestBed.inject(AuthService), 'currentAuthentication', 'get')
        .mockReturnValue({ name: 'jonny1', authorizedApps: ['cockpit'] });
      cockpitService.getProcessDefinitionByKey.mockReturnValue(of(v2));
      cockpitService.getProcessDefinitionVersions.mockReturnValue(of([v2, v1]));
      cockpitService.getActivityStatisticsOrError.mockReturnValue(of([{ id: 'task', instances: 1, failedJobs: 0, incidents: [] }]));
      fixture.detectChanges();
      routeParams$.next({ key: 'invoice' });

      const requests = TestBed.inject(HttpTestingController).match(req => req.url.endsWith('/authorization/check'));
      expect(requests.length).toBe(1);
      expect(requests[0].request.params.get('permissionName')).toBe('MIGRATE_INSTANCE');
      expect(requests[0].request.params.get('resourceType')).toBe('6');
      expect(requests[0].request.params.get('resourceId')).toBe('invoice');
      if (body === 'network-error') {
        requests[0].error(new ProgressEvent('error'));
      } else {
        requests[0].flush(body);
      }
      fixture.detectChanges();
    }

    it('shows the button enabled when the engine answers { authorized: true }', () => {
      openWithEngineAnswer({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: 'invoice', authorized: true });
      expect(migrateButton()).not.toBeNull();
      expect(migrateButton()!.disabled).toBe(false);
    });

    it('shows the button disabled when the engine answers { authorized: false }', () => {
      openWithEngineAnswer({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: 'invoice', authorized: false });
      expect(migrateButton()!.disabled).toBe(true);
      expect(migrateButton()!.parentElement!.getAttribute('title'))
        .toBe("You don't have permission to migrate instances of this process. Contact your administrator.");
    });

    it('does not block when the check fails (network error)', () => {
      openWithEngineAnswer('network-error');
      expect(migrateButton()!.disabled).toBe(false);
    });
  });

  describe('version selector (unchanged by the feature)', () => {
    it('shows the original option labels: "All versions", then "v3", "v2", "v1"', () => {
      setup({ displayed: v3, versions: [v3, v2, v1], runningInDisplayed: 5 });
      const select: HTMLSelectElement = fixture.nativeElement.querySelector('.version-selector select');
      select.dispatchEvent(new Event('mousedown'));
      select.dispatchEvent(new Event('focus'));
      fixture.detectChanges();

      const labels = Array.from(select.options).map(o => o.textContent!.replace(/\s+/g, ' ').trim());
      expect(labels).toEqual(['All versions', 'v3', 'v2', 'v1']);
    });

    it('opening the selector does not call /process-definition/statistics', () => {
      setup({ displayed: v3, versions: [v3, v2, v1], runningInDisplayed: 5 });
      const select: HTMLSelectElement = fixture.nativeElement.querySelector('.version-selector select');
      select.dispatchEvent(new Event('mousedown'));
      select.dispatchEvent(new Event('focus'));
      fixture.detectChanges();

      TestBed.inject(HttpTestingController).expectNone(req => req.url.includes('/process-definition/statistics'));
    });
  });

  it('the disabled state comes from the activity statistics of the displayed version (no extra call)', () => {
    setup({ displayed: v1, versions: [v3, v2, v1], runningInDisplayed: 5 });
    expect(cockpitService.getActivityStatisticsOrError).toHaveBeenCalledWith(v1.id, true);
    expect(migrateButton()!.disabled).toBe(false);

    // Display v2, whose activity statistics report no running instance
    cockpitService.getActivityStatisticsOrError.mockReturnValue(of([]));
    component.selectedVersion = v2.id;
    component.onVersionChange();
    (component as any).cdr.markForCheck();
    fixture.detectChanges();

    expect(cockpitService.getActivityStatisticsOrError).toHaveBeenLastCalledWith(v2.id, true);
    expect(migrateButton()!.disabled).toBe(true);
    TestBed.inject(HttpTestingController).expectNone(req => req.url.includes('/process-definition/statistics'));
  });
});
