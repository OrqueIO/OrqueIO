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
    // `allowed` is the MIGRATE_INSTANCE answer; the batch permissions of Correlate are granted
    checkAuthorization.mockImplementation((permission: string) =>
      of(permission === 'MIGRATE_INSTANCE' ? (options.allowed === undefined ? true : options.allowed) : true));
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
      getProcessInstanceMessageSubscriptions: vi.fn().mockReturnValue(of([
        { id: 's1', eventType: 'message', eventName: 'invoiceReceived', executionId: 'pi-1', processInstanceId: 'pi-1', activityId: 'Receive_1', createdDate: '' }
      ])),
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

    it('without the entry point (permission check pending), the field shows the version only, without the row layout', () => {
      cockpitService.getProcessInstance.mockReturnValue(of(instanceOf(v1, 'ACTIVE')));
      cockpitService.getProcessDefinition.mockReturnValue(of(v1));
      cockpitService.getProcessDefinitionVersions.mockReturnValue(of([v2, v1]));
      checkAuthorization.mockReturnValue(new Subject<boolean>());
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      fixture.detectChanges();
      expect(field().classList.contains('definition-version--migrate')).toBe(false);
      expect(field().children.length).toBe(1);
      expect(field().textContent!.trim()).toBe('1');
    });
  });

  describe('while MIGRATE_INSTANCE is being checked', () => {
    let check$: Subject<boolean | null>;

    function openPending(state = 'ACTIVE'): void {
      check$ = new Subject<boolean | null>();
      cockpitService.getProcessInstance.mockReturnValue(of(instanceOf(v1, state)));
      cockpitService.getProcessDefinition.mockReturnValue(of(v1));
      cockpitService.getProcessDefinitionVersions.mockReturnValue(of([v3, v2, v1]));
      checkAuthorization.mockImplementation((permission: string) => permission === 'MIGRATE_INSTANCE' ? check$ : of(true));
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      fixture.detectChanges();
    }

    it('shows the action bar button disabled with "Checking permissions…", at its place (2nd, after Correlate)', () => {
      openPending();
      const button = query('instance-migrate-btn') as HTMLButtonElement;
      expect(button).not.toBeNull();
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('title')).toBe('Checking permissions…');
      expect(Array.from(button.parentElement!.children).indexOf(button)).toBe(1);
      expect(button.previousElementSibling?.getAttribute('data-testid')).toBe('instance-correlate-btn');
    });

    it('a click does nothing while checking', () => {
      openPending();
      (query('instance-migrate-btn') as HTMLButtonElement).click();
      fixture.componentInstance.openMigrationWizard();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('the bar keeps its shape: same buttons before and after the answer, then enabled with the usual tooltip', () => {
      openPending();
      const before = Array.from(query('instance-migrate-btn')!.parentElement!.children).map(b => b.getAttribute('data-testid') ?? b.getAttribute('title'));
      check$.next(true);
      check$.complete();
      fixture.detectChanges();
      const button = query('instance-migrate-btn') as HTMLButtonElement;
      const after = Array.from(button.parentElement!.children).map(b => b.getAttribute('data-testid') ?? b.getAttribute('title'));
      expect(after).toEqual(before);
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('title')).toBe('Migrate this instance to another version\nCurrently on v1 · latest is v3');
    });

    it('also for a suspended instance', () => {
      openPending('SUSPENDED');
      expect((query('instance-migrate-btn') as HTMLButtonElement).disabled).toBe(true);
      expect(query('instance-migrate-btn')!.getAttribute('title')).toBe('Checking permissions…');
    });
  });

  it('shows the entry point for a suspended instance too', () => {
    setup({ definition: v1, versions: [v2, v1], state: 'SUSPENDED' });
    expect(query('instance-migrate-btn')).not.toBeNull();
  });

  describe('completed or deleted instance (COMPLETED, EXTERNALLY_TERMINATED, INTERNALLY_TERMINATED)', () => {
    const notRunningMigrate = 'Only running instances can be migrated.';
    const notRunningCorrelate = 'Only running instances can receive messages.';
    const correlate = () => query('instance-correlate-btn') as HTMLButtonElement;
    const migrate = () => query('instance-migrate-btn') as HTMLButtonElement;
    const actionTitles = () => Array.from(correlate().parentElement!.querySelectorAll('button')).map(b => b.getAttribute('title'));

    for (const state of ['COMPLETED', 'EXTERNALLY_TERMINATED', 'INTERNALLY_TERMINATED']) {
      describe(state, () => {
        it('shows Correlate then Migrate, at the same place and in the same order, both disabled', () => {
          setup({ definition: v1, versions: [v2, v1], state });
          expect(Array.from(correlate().parentElement!.children)).toEqual([correlate(), migrate()]);
          expect(correlate().disabled).toBe(true);
          expect(correlate().getAttribute('aria-disabled')).toBe('true');
          expect(migrate().disabled).toBe(true);
          expect(migrate().getAttribute('aria-disabled')).toBe('true');
          // same disabled style as Migrate without MIGRATE_INSTANCE (the .toolbar-btn:disabled rule)
          expect(correlate().className).toBe(migrate().className);
          expect(migrate().classList.contains('toolbar-btn--info')).toBe(true);
        });

        it('explains why in the tooltips, and keeps the accessible names', () => {
          setup({ definition: v1, versions: [v2, v1], state });
          expect(migrate().getAttribute('title')).toBe(notRunningMigrate);
          expect(correlate().getAttribute('title')).toBe(notRunningCorrelate);
          expect(migrate().getAttribute('aria-label')).toBe(en['cockpit.processDetail.migrateEntry.ariaLabel']);
          expect(correlate().getAttribute('aria-label')).toBe(en['cockpit.correlateMessage.ariaLabel']);
        });

        it('shows the "⇄ Migrate" link of "Definition version" disabled, with the same tooltip and no badge', () => {
          setup({ definition: v1, versions: [v2, v1], state });
          const link = query('instance-migrate-link') as HTMLAnchorElement;
          expect(link).not.toBeNull();
          expect(link.getAttribute('aria-disabled')).toBe('true');
          expect(link.classList.contains('migrate-link--disabled')).toBe(true);
          expect(link.getAttribute('title')).toBe(notRunningMigrate);
          expect(query('instance-latest-badge')).toBeNull();
        });

        it('keeps the other actions (Cancel, Suspend/Resume, Add variable, Retry) hidden, as before', () => {
          setup({ definition: v1, versions: [v2, v1], state });
          expect(actionTitles()).toEqual([notRunningCorrelate, notRunningMigrate]);
        });

        it('a click does nothing and sends no request (no permission check, no correlation)', () => {
          setup({ definition: v1, versions: [v2, v1], state });
          const http = TestBed.inject(HttpTestingController);
          const component = fixture.componentInstance;
          expect(http.match(() => true).length).toBe(0);

          // the disabled buttons swallow the click; the handlers are also called directly (keyboard, script)
          correlate().click();
          migrate().click();
          (query('instance-migrate-link') as HTMLAnchorElement).click();
          component.openCorrelateMessage();
          component.openMigrationWizard();
          fixture.detectChanges();

          expect(component.showCorrelateModal).toBe(false);
          expect(fixture.nativeElement.querySelector('app-correlate-message-modal')).toBeNull();
          expect(router.navigate).not.toHaveBeenCalled();
          expect(checkAuthorization).not.toHaveBeenCalled();
          expect(cockpitService.getProcessDefinitionVersions).not.toHaveBeenCalled();
          expect(http.match(() => true).length).toBe(0);
        });
      });
    }

    it('ended instance AND no MIGRATE_INSTANCE: the "instance ended" tooltip wins', () => {
      setup({ definition: v1, versions: [v2, v1], state: 'COMPLETED', allowed: false });
      const component = fixture.componentInstance;
      // even with a known "denied" answer, the ended state comes first
      component.migrateInstancePermission = false;
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      expect(component.migrateInstanceDenied).toBe(true);
      expect(migrate().disabled).toBe(true);
      expect(migrate().getAttribute('title')).toBe(notRunningMigrate);
      expect(query('instance-migrate-link')!.getAttribute('title')).toBe(notRunningMigrate);
    });
  });

  describe('running and suspended instances: Migrate and the other actions unchanged', () => {
    const correlate = () => query('instance-correlate-btn') as HTMLButtonElement;
    const actionTitles = () => Array.from(correlate().parentElement!.querySelectorAll('button')).map(b => b.getAttribute('title'));

    it('running (waiting for a message): Correlate and Migrate enabled, followed by the other actions', () => {
      setup({ definition: v1, versions: [v3, v2, v1] });
      expect(correlate().disabled).toBe(false);
      expect(correlate().getAttribute('aria-disabled')).toBeNull();
      const button = query('instance-migrate-btn') as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBeNull();
      expect(actionTitles()).toEqual([
        'Correlate message. Waiting for: invoiceReceived',
        'Migrate this instance to another version\nCurrently on v1 · latest is v3',
        en['cockpit.processDetail.actions.cancel'],
        en['cockpit.processDetail.actions.suspend'],
        en['cockpit.processDetail.actions.addVariable'],
      ]);
    });

    it('running: Correlate opens the modal', () => {
      setup({ definition: v1, versions: [v2, v1] });
      correlate().click();
      fixture.detectChanges();
      expect(fixture.componentInstance.showCorrelateModal).toBe(true);
    });

    it('suspended: Migrate enabled, Correlate disabled (the engine ignores suspended instances), Resume instead of Suspend', () => {
      setup({ definition: v1, versions: [v2, v1], state: 'SUSPENDED' });
      expect(correlate().disabled).toBe(true);
      expect((query('instance-migrate-btn') as HTMLButtonElement).disabled).toBe(false);
      expect(actionTitles().slice(2)).toEqual([
        en['cockpit.processDetail.actions.cancel'],
        en['cockpit.processDetail.actions.resume'],
        en['cockpit.processDetail.actions.addVariable'],
      ]);
    });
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
      expect(checkAuthorization.mock.calls.filter((c: unknown[]) => c[0] === 'MIGRATE_INSTANCE').length).toBe(1);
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

      const requests = TestBed.inject(HttpTestingController).match(req =>
        req.url.endsWith('/authorization/check') && req.params.get('permissionName') === 'MIGRATE_INSTANCE');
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
