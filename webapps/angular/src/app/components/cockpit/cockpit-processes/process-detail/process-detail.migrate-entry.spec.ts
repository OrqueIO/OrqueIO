import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { AuthService } from '../../../../services/auth';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { ProcessDetailComponent } from './process-detail';
import { CockpitService, ProcessInstanceDetail, ProcessDefinition } from '../../../../services/cockpit.service';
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

describe('ProcessDetailComponent - Migrate entry point', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessDetailComponent>;
  let cockpitService: any;
  let checkAuthorization: any;
  let routeParams$: Subject<any>;
  let router: Router;

  const v1: ProcessDefinition = { id: 'invoice:1:a', key: 'invoice', name: 'Invoice', version: 1, deploymentId: 'd1', suspended: false };
  const v2: ProcessDefinition = { id: 'invoice:2:b', key: 'invoice', name: 'Invoice', version: 2, deploymentId: 'd2', suspended: false };
  const v3: ProcessDefinition = { id: 'invoice:3:c', key: 'invoice', name: 'Invoice', version: 3, deploymentId: 'd3', suspended: false };

  function instanceOf(def: ProcessDefinition, state: string): ProcessInstanceDetail {
    return {
      id: 'pi-1', processDefinitionId: def.id, processDefinitionKey: 'invoice',
      startTime: '2026-01-01T00:00:00.000+0000', state, variables: [], activities: [],
    } as ProcessInstanceDetail;
  }

  function setup(options: { definition: ProcessDefinition; versions: ProcessDefinition[]; state?: string; allowed?: boolean | null }): void {
    cockpitService.getProcessInstance.mockReturnValue(of(instanceOf(options.definition, options.state ?? 'ACTIVE')));
    cockpitService.getProcessDefinition.mockReturnValue(of(options.definition));
    cockpitService.getProcessDefinitionVersions.mockReturnValue(of(options.versions));
    checkAuthorization.mockReturnValue(of(options.allowed === undefined ? true : options.allowed));
    fixture.detectChanges();
    routeParams$.next({ id: 'pi-1' });
    fixture.detectChanges();
  }

  const query = (testId: string): HTMLElement | null =>
    fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);

  beforeEach(async () => {
    routeParams$ = new Subject();

    cockpitService = {
      getProcessInstance: vi.fn(),
      getProcessDefinition: vi.fn(),
      getProcessDefinitionVersions: vi.fn(),
      getProcessInstanceVariables: vi.fn().mockReturnValue(of([])),
      getProcessInstanceActivities: vi.fn().mockReturnValue(of([])),
      getProcessInstanceIncidents: vi.fn().mockReturnValue(of([])),
      getHistoryIncidents: vi.fn().mockReturnValue(of([])),
      getBpmn20Xml: vi.fn().mockReturnValue(of(null)),
      getActivityStatistics: vi.fn().mockReturnValue(of([])),
      getActivityInstanceTree: vi.fn().mockReturnValue(of(null)),
      getJobsByProcessInstance: vi.fn().mockReturnValue(of([])),
      getUserTasksByProcessInstance: vi.fn().mockReturnValue(of([])),
      getHistoryUserTasksByProcessInstance: vi.fn().mockReturnValue(of([])),
      getExternalTasksByProcessInstance: vi.fn().mockReturnValue(of([])),
      getCalledProcessInstances: vi.fn().mockReturnValue(of([])),
      getCallActivityMapping: vi.fn().mockReturnValue(of(new Map<string, string[]>())),
    };

    await TestBed.configureTestingModule({
      imports: [ProcessDetailComponent],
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
    checkAuthorization = vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization');
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ProcessDetailComponent);
  });

  it('shows the icon (2nd in the action bar, right after Correlate) and the link for a running instance of a multi-version definition', () => {
    setup({ definition: v1, versions: [v3, v2, v1] });

    const button = query('instance-migrate-btn') as HTMLButtonElement;
    expect(button).not.toBeNull();
    const actions = Array.from(button.parentElement!.children);
    expect(actions.indexOf(button)).toBe(1);
    expect(button.previousElementSibling?.getAttribute('aria-label')).toBe(en['cockpit.correlateMessage.ariaLabel']);
    expect(button.nextElementSibling?.getAttribute('title')).toBe(en['cockpit.processDetail.actions.cancel']);
    expect(button.getAttribute('aria-label')).toBe('Migrate this instance');
    expect(button.getAttribute('title')).toBe('Migrate this instance to another version\nCurrently on v1 · latest is v3');
    expect(query('instance-migrate-link')?.textContent?.trim()).toBe('Migrate');
    expect(checkAuthorization).toHaveBeenCalledWith('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, 'invoice');
  });

  it('shows the "latest is" badge when the instance is not on the latest version', () => {
    setup({ definition: v1, versions: [v3, v2, v1] });
    expect(query('instance-latest-badge')?.textContent?.trim()).toBe('latest is 3');
  });

  it('hides the badge but keeps the link when the instance is on the latest version', () => {
    setup({ definition: v3, versions: [v3, v2, v1] });
    expect(query('instance-latest-badge')).toBeNull();
    expect(query('instance-migrate-link')).not.toBeNull();
  });

  describe('"Definition version" field of the Information panel', () => {
    const field = (): HTMLElement => query('instance-definition-version')!.parentElement!;

    it('version on the left, then the "latest is" badge, then the "⇄ Migrate" link (right-aligned row)', () => {
      setup({ definition: v1, versions: [v3, v2, v1] });
      expect(field().classList.contains('definition-version--migrate')).toBe(true);
      const children = Array.from(field().children).map(el => el.getAttribute('data-testid'));
      expect(children).toEqual(['instance-definition-version', 'instance-latest-badge', 'instance-migrate-link']);
      expect(query('instance-definition-version')!.textContent!.trim()).toBe('1');
    });

    it('the link carries the action bar icon (⇄) before its text', () => {
      setup({ definition: v1, versions: [v3, v2, v1] });
      const link = query('instance-migrate-link')!;
      const icon = link.querySelector('fa-icon.migrate-link-icon');
      expect(icon).not.toBeNull();
      expect(link.firstElementChild).toBe(icon);
      expect(icon!.querySelector('svg')?.getAttribute('data-icon'))
        .toBe(query('instance-migrate-btn')!.querySelector('svg')?.getAttribute('data-icon'));
      expect(link.textContent!.trim()).toBe('Migrate');
    });

    it('the link has the same tooltip as the action bar icon', () => {
      setup({ definition: v1, versions: [v3, v2, v1] });
      expect(query('instance-migrate-link')!.getAttribute('title'))
        .toBe(query('instance-migrate-btn')!.getAttribute('title'));
      expect(query('instance-migrate-link')!.getAttribute('title'))
        .toBe('Migrate this instance to another version\nCurrently on v1 · latest is v3');
    });

    it('without the entry point, the field shows the version only, without the row layout', () => {
      setup({ definition: v1, versions: [v2, v1], state: 'COMPLETED' });
      expect(field().classList.contains('definition-version--migrate')).toBe(false);
      expect(field().children.length).toBe(1);
      expect(field().textContent!.trim()).toBe('1');
    });
  });

  it('shows the entry point for a suspended instance too', () => {
    setup({ definition: v1, versions: [v2, v1], state: 'SUSPENDED' });
    expect(query('instance-migrate-btn')).not.toBeNull();
  });

  it('hides everything for a completed instance (and does not check permissions or versions)', () => {
    setup({ definition: v1, versions: [v2, v1], state: 'COMPLETED' });
    expect(query('instance-migrate-btn')).toBeNull();
    expect(query('instance-migrate-link')).toBeNull();
    expect(query('instance-latest-badge')).toBeNull();
    expect(checkAuthorization).not.toHaveBeenCalled();
    expect(cockpitService.getProcessDefinitionVersions).not.toHaveBeenCalled();
  });

  describe('running instance of a single-version definition', () => {
    // An instance with an incident is still "ACTIVE" in /history/process-instance (checked on the engine).
    it('shows the icon right after Correlate and the link, without the "latest is" badge', () => {
      setup({ definition: v1, versions: [v1] });

      expect(cockpitService.getProcessDefinitionVersions).toHaveBeenCalledWith('invoice');
      const button = query('instance-migrate-btn') as HTMLButtonElement;
      expect(button).not.toBeNull();
      expect(Array.from(button.parentElement!.children).indexOf(button)).toBe(1);
      expect(button.previousElementSibling?.getAttribute('aria-label')).toBe(en['cockpit.correlateMessage.ariaLabel']);
      expect(query('instance-migrate-link')?.textContent?.trim()).toBe('Migrate');
      expect(query('instance-latest-badge')).toBeNull();
    });

    it('navigates with source = v1, the instance and no target', () => {
      setup({ definition: v1, versions: [v1] });
      (query('instance-migrate-link') as HTMLAnchorElement).click();
      expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
        queryParams: { source: v1.id, instanceId: 'pi-1', from: 'instance' }
      });
    });
  });

  describe('without the MIGRATE_INSTANCE permission', () => {
    const noPermission = "You don't have permission to migrate instances of this process. Contact your administrator.";

    it('shows the icon and the link disabled, with the permission tooltip (versions loaded in a single call)', () => {
      setup({ definition: v1, versions: [v2, v1], allowed: false });

      const button = query('instance-migrate-btn') as HTMLButtonElement;
      expect(button).not.toBeNull();
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('title')).toBe(noPermission);
      expect(Array.from(button.parentElement!.children).indexOf(button)).toBe(1);

      const link = query('instance-migrate-link') as HTMLAnchorElement;
      expect(link).not.toBeNull();
      expect(link.getAttribute('aria-disabled')).toBe('true');
      expect(link.classList.contains('migrate-link--disabled')).toBe(true);
      expect(link.getAttribute('title')).toBe(noPermission);

      expect(cockpitService.getProcessDefinitionVersions).toHaveBeenCalledTimes(1);
      expect(checkAuthorization).toHaveBeenCalledTimes(1);
    });

    it('the link does not navigate', () => {
      setup({ definition: v1, versions: [v2, v1], allowed: false });
      (query('instance-migrate-link') as HTMLAnchorElement).click();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('is also shown disabled for a single-version process', () => {
      setup({ definition: v1, versions: [v1], allowed: false });
      expect((query('instance-migrate-btn') as HTMLButtonElement).disabled).toBe(true);
      expect(query('instance-latest-badge')).toBeNull();
    });
  });

  it('a failed permission check (null) does not block: icon and link enabled', () => {
    setup({ definition: v1, versions: [v2, v1], allowed: null });
    const button = query('instance-migrate-btn') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(query('instance-migrate-link')?.getAttribute('aria-disabled')).toBeNull();
    button.click();
    expect(router.navigate).toHaveBeenCalled();
  });

  describe('through the real HTTP check of PermissionService (no checkAuthorization mock)', () => {
    function openWithEngineAnswer(body: object): void {
      checkAuthorization.mockRestore();
      vi.spyOn(TestBed.inject(AuthService), 'currentAuthentication', 'get')
        .mockReturnValue({ name: 'jonny1', authorizedApps: ['cockpit'] });
      cockpitService.getProcessInstance.mockReturnValue(of(instanceOf(v1, 'ACTIVE')));
      cockpitService.getProcessDefinition.mockReturnValue(of(v1));
      cockpitService.getProcessDefinitionVersions.mockReturnValue(of([v2, v1]));
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

      const requests = TestBed.inject(HttpTestingController).match(req => req.url.endsWith('/authorization/check'));
      expect(requests.length).toBe(1);
      expect(requests[0].request.params.get('permissionName')).toBe('MIGRATE_INSTANCE');
      expect(requests[0].request.params.get('resourceType')).toBe('6');
      expect(requests[0].request.params.get('resourceId')).toBe('invoice');
      requests[0].flush(body);
      fixture.detectChanges();
    }

    it('shows the icon, the badge and the link when the engine answers { authorized: true }', () => {
      openWithEngineAnswer({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: 'invoice', authorized: true });
      expect(query('instance-migrate-btn')).not.toBeNull();
      expect(query('instance-latest-badge')?.textContent?.trim()).toBe('latest is 2');
      expect(query('instance-migrate-link')).not.toBeNull();
    });

    it('shows the icon and the link disabled when the engine answers { authorized: false }', () => {
      openWithEngineAnswer({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: 'invoice', authorized: false });
      expect((query('instance-migrate-btn') as HTMLButtonElement).disabled).toBe(true);
      expect(query('instance-migrate-link')?.getAttribute('aria-disabled')).toBe('true');
      expect(query('instance-latest-badge')?.textContent?.trim()).toBe('latest is 2');
    });
  });

  it('navigates to the wizard with source, latest target and instanceId (icon)', () => {
    setup({ definition: v1, versions: [v3, v2, v1] });
    (query('instance-migrate-btn') as HTMLButtonElement).click();
    expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
      queryParams: { source: v1.id, instanceId: 'pi-1', from: 'instance', target: v3.id }
    });
  });

  it('makes the same navigation from the Information panel link', () => {
    setup({ definition: v2, versions: [v3, v2, v1] });
    (query('instance-migrate-link') as HTMLAnchorElement).click();
    expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
      queryParams: { source: v2.id, instanceId: 'pi-1', from: 'instance', target: v3.id }
    });
  });

  it('omits the target when the instance is already on the latest version', () => {
    setup({ definition: v3, versions: [v3, v2, v1] });
    (query('instance-migrate-btn') as HTMLButtonElement).click();
    expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/migration'], {
      queryParams: { source: v3.id, instanceId: 'pi-1', from: 'instance' }
    });
  });
});
