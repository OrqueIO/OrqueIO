import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { Observable, of, Subject, throwError } from 'rxjs';
import { ProcessDetailComponent, MESSAGE_SUBSCRIPTIONS_TIMEOUT_MS } from './process-detail';
import { CockpitService, EventSubscription, ProcessDefinition, ProcessInstanceDetail } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { PermissionService } from '../../../../services/permission.service';
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import { readFileSync } from 'fs';
import { join } from 'path';

const I18N_DIR = join(__dirname, '../../../../../assets/i18n');
const LANGS = ['en', 'fr', 'de', 'zh-CN', 'zh-TW'];
const i18n: Record<string, Record<string, string>> = Object.fromEntries(
  LANGS.map(lang => [lang, JSON.parse(readFileSync(join(I18N_DIR, `${lang}.json`), 'utf-8'))])
);
const en = i18n['en'];

function translate(key: string, params?: { [key: string]: string }): string {
  let text = en[key] ?? key;
  for (const name of Object.keys(params || {})) {
    text = text.replace(new RegExp(`{{${name}}}`, 'g'), params![name]);
  }
  return text;
}

const TIP = {
  ended: 'Only running instances can receive messages.',
  suspended: 'Suspended instances cannot receive messages. Activate the instance first.',
  loading: 'Checking which messages this instance is waiting for…',
  notWaiting: 'This instance is not waiting for any message.',
  plain: 'Correlate message',
  checkingPermissions: 'Checking permissions…',
  noPermission: "You don't have permission to correlate messages.",
};

function sub(eventName: string, activityId: string): EventSubscription {
  return { id: `s-${eventName}-${activityId}`, eventType: 'message', eventName, executionId: 'ex-1', processInstanceId: 'pi-1', activityId, createdDate: '' };
}

/** Diagram elements as bpmn-js gives them (only what buildMessageNodeMap reads). */
const ELEMENTS = [
  { id: 'Receive_1', type: 'bpmn:ReceiveTask', businessObject: { messageRef: { name: 'invoiceReceived' } } },
  {
    id: 'Catch_1', type: 'bpmn:IntermediateCatchEvent',
    businessObject: { eventDefinitions: [{ $type: 'bpmn:MessageEventDefinition', messageRef: { name: 'paymentReceived' } }] }
  },
  {
    id: 'Catch_Expr', type: 'bpmn:IntermediateCatchEvent',
    businessObject: { eventDefinitions: [{ $type: 'bpmn:MessageEventDefinition', messageRef: { name: 'order-${orderId}' } }] }
  },
  { id: 'Task_1', type: 'bpmn:UserTask', businessObject: {} },
];

type Answer<T> = T | 'error' | 'pending';

describe('ProcessDetailComponent - Correlate message entry point', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessDetailComponent>;
  let component: ProcessDetailComponent;
  let cockpitService: any;
  let checkAuthorization: any;
  let routeParams$: Subject<any>;
  let router: Router;
  let viewer: { getAllElements: any; addCorrelateOverlays: any; clearCorrelateOverlays: any; resize: any };
  let subscriptions$: Subject<EventSubscription[]>;
  let permissions$: Subject<boolean | null>;

  const v1: ProcessDefinition = { id: 'invoice:1:a', key: 'invoice', name: 'Invoice', version: 1, deploymentId: 'd1', suspended: false };

  function answer<T>(value: Answer<T>, pending: Subject<T>): Observable<T> {
    if (value === 'pending') return pending;
    if (value === 'error') return throwError(() => new Error('boom'));
    return of(value);
  }

  interface Child { id: string; state: string; subscriptions?: Answer<EventSubscription[]> }

  function setup(options: {
    state?: string;
    subscriptions?: Answer<EventSubscription[]>;
    create?: Answer<boolean | null>;
    createCorrelate?: Answer<boolean | null>;
    /** Called instances (history, as loaded by the view) and the call activity that started each one */
    children?: Child[];
    callActivityMapping?: Map<string, string[]>;
  } = {}): void {
    const instance = {
      id: 'pi-1', processDefinitionId: v1.id, processDefinitionKey: 'invoice',
      startTime: '2026-01-01T00:00:00.000+0000', state: options.state ?? 'ACTIVE', variables: [], activities: [],
    } as ProcessInstanceDetail;
    cockpitService.getProcessInstance.mockReturnValue(of(instance));
    subscriptions$ = new Subject<EventSubscription[]>();
    permissions$ = new Subject<boolean | null>();
    const children = options.children ?? [];
    cockpitService.getCalledProcessInstances.mockReturnValue(of(children.map(c => ({ id: c.id, state: c.state, processDefinitionId: 'child:1:x', processDefinitionKey: 'child', startTime: '' }))));
    cockpitService.getCallActivityMapping.mockReturnValue(of(options.callActivityMapping ?? new Map<string, string[]>()));
    cockpitService.getProcessInstanceMessageSubscriptions.mockImplementation((id: string) => {
      if (id === 'pi-1') return answer(options.subscriptions ?? [sub('invoiceReceived', 'Receive_1')], subscriptions$);
      const child = children.find(c => c.id === id);
      return answer(child?.subscriptions ?? [], new Subject<EventSubscription[]>());
    });
    // null is a real answer (failed check): only a missing option means "granted"
    const create = 'create' in options ? options.create! : true;
    const createCorrelate = 'createCorrelate' in options ? options.createCorrelate! : true;
    checkAuthorization.mockImplementation((permission: string) => {
      if (permission === 'CREATE') return answer(create, permissions$);
      if (permission === 'CREATE_BATCH_CORRELATE_MESSAGE') return answer(createCorrelate, permissions$);
      return of(true);
    });
    fixture.detectChanges();
    routeParams$.next({ id: 'pi-1' });
    fixture.detectChanges();
  }

  const button = (): HTMLButtonElement => fixture.nativeElement.querySelector('[data-testid="instance-correlate-btn"]');
  const refresh = (): void => { fixture.componentRef.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
  const batchChecks = (): unknown[][] => checkAuthorization.mock.calls.filter((c: unknown[]) => c[1] === RESOURCE_TYPE.BATCH);

  // As in the process view: the wrapper carries the tooltip (also shown when the button is disabled)
  const wrapper = (): HTMLElement => button().parentElement as HTMLElement;

  function expectDisabled(tooltip: string): void {
    expect(button()).not.toBeNull();
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().getAttribute('title')).toBe(tooltip);
    // the disabled button cannot take the focus: the wrapper does, named by the reason
    expect(wrapper().classList.contains('pl-correlate-wrapper')).toBe(true);
    expect(wrapper().getAttribute('title')).toBe(tooltip);
    expect(wrapper().getAttribute('tabindex')).toBe('0');
    expect(wrapper().getAttribute('role')).toBe('group');
    expect(wrapper().getAttribute('aria-label')).toBe(tooltip);
  }

  function expectEnabled(tooltip: string): void {
    expect(button()).not.toBeNull();
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-disabled')).toBeNull();
    expect(button().getAttribute('title')).toBe(tooltip);
    expect(wrapper().classList.contains('pl-correlate-wrapper')).toBe(true);
    expect(wrapper().getAttribute('title')).toBe(tooltip);
    expect(wrapper().getAttribute('tabindex')).toBeNull();
    expect(wrapper().getAttribute('role')).toBeNull();
    expect(wrapper().getAttribute('aria-label')).toBeNull();
  }

  beforeEach(async () => {
    routeParams$ = new Subject();
    cockpitService = {
      getProcessInstance: vi.fn(),
      getProcessDefinition: vi.fn().mockReturnValue(of(v1)),
      getProcessDefinitionVersions: vi.fn().mockReturnValue(of([v1])),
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
      getProcessInstanceMessageSubscriptions: vi.fn(),
      getEventSubscriptions: vi.fn().mockReturnValue(of([sub('fromActivity', 'Catch_1')])),
    };

    await TestBed.configureTestingModule({
      imports: [ProcessDetailComponent],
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
    checkAuthorization = vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization');
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ProcessDetailComponent);
    component = fixture.componentInstance;
    // A stand-in for the bpmn-js viewer (the view query would otherwise reset the property)
    viewer = {
      getAllElements: vi.fn().mockReturnValue(ELEMENTS),
      addCorrelateOverlays: vi.fn(),
      clearCorrelateOverlays: vi.fn(),
      resize: vi.fn(),
    };
    Object.defineProperty(component, 'bpmnViewer', { get: () => viewer, set: () => undefined, configurable: true });
  });

  describe('button: one row per case of the table', () => {
    for (const state of ['COMPLETED', 'EXTERNALLY_TERMINATED', 'INTERNALLY_TERMINATED']) {
      it(`${state}: disabled, "${TIP.ended}"`, () => {
        setup({ state });
        expectDisabled(TIP.ended);
      });
    }

    it('SUSPENDED: disabled, "Suspended instances cannot receive messages. Activate the instance first."', () => {
      setup({ state: 'SUSPENDED' });
      expectDisabled(TIP.suspended);
    });

    it('ACTIVE, subscriptions loading: disabled, "Checking which messages this instance is waiting for…"', () => {
      setup({ subscriptions: 'pending' });
      expectDisabled(TIP.loading);
    });

    it('ACTIVE, no subscription: disabled, "This instance is not waiting for any message."', () => {
      setup({ subscriptions: [] });
      expectDisabled(TIP.notWaiting);
    });

    it('ACTIVE, the request failed: enabled, "Correlate message" (the engine stays the judge)', () => {
      setup({ subscriptions: 'error' });
      expectEnabled(TIP.plain);
    });

    describe(`ACTIVE, no answer within ${MESSAGE_SUBSCRIPTIONS_TIMEOUT_MS} ms`, () => {
      beforeEach(() => { vi.useFakeTimers(); });
      afterEach(() => { vi.useRealTimers(); });

      it('treated as a failed request: enabled, "Correlate message" (the engine stays the judge)', () => {
        setup({ subscriptions: 'pending' });
        vi.advanceTimersByTime(MESSAGE_SUBSCRIPTIONS_TIMEOUT_MS - 1);
        refresh();
        expectDisabled(TIP.loading);
        vi.advanceTimersByTime(1);
        refresh();
        expectEnabled(TIP.plain);
        expect(component.messageSubscriptions).toBeNull();
      });

      it('envelopes on every message element of the diagram, as for a failed request', () => {
        setup({ subscriptions: 'pending' });
        component.onBpmnViewerReady();
        vi.advanceTimersByTime(MESSAGE_SUBSCRIPTIONS_TIMEOUT_MS);
        const nodes = [...viewer.addCorrelateOverlays.mock.calls.at(-1)[0].entries()];
        expect(nodes).toEqual([['Receive_1', 'invoiceReceived'], ['Catch_1', 'paymentReceived']]);
      });

      it('an answer arriving after the delay is ignored', () => {
        setup({ subscriptions: 'pending' });
        vi.advanceTimersByTime(MESSAGE_SUBSCRIPTIONS_TIMEOUT_MS);
        subscriptions$.next([]);
        subscriptions$.complete();
        refresh();
        expectEnabled(TIP.plain);
      });
    });

    it('ACTIVE, one subscription: enabled, "Correlate message. Waiting for: <name>"', () => {
      setup({ subscriptions: [sub('invoiceReceived', 'Receive_1')] });
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('ACTIVE, three names: all listed', () => {
      setup({ subscriptions: [sub('a', 'A'), sub('b', 'B'), sub('c', 'C')] });
      expectEnabled('Correlate message. Waiting for: a, b, c');
    });

    it('ACTIVE, more than three names: three, then "+N" (a name awaited twice counts once)', () => {
      setup({ subscriptions: [sub('a', 'A'), sub('b', 'B'), sub('a', 'A2'), sub('c', 'C'), sub('d', 'D'), sub('e', 'E')] });
      expectEnabled('Correlate message. Waiting for: a, b, c +2');
    });

    it('updates from "checking" to enabled once the subscriptions arrive', () => {
      setup({ subscriptions: 'pending' });
      expectDisabled(TIP.loading);
      subscriptions$.next([sub('invoiceReceived', 'Receive_1')]);
      subscriptions$.complete();
      refresh();
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('stays at the same place, first in the action bar, right before Migrate', () => {
      setup({ subscriptions: [] });
      const bar = button().closest('.toolbar-actions')!;
      expect(bar.firstElementChild).toBe(wrapper());
      expect(wrapper().nextElementSibling?.querySelector('button')?.getAttribute('data-testid')).toBe('instance-migrate-btn');
    });
  });

  describe('permission to create the correlation batch (CREATE or CREATE_BATCH_CORRELATE_MESSAGE on Batch)', () => {
    it('checks both permissions on Batch, as the engine does', () => {
      setup();
      expect(batchChecks()).toEqual([['CREATE', RESOURCE_TYPE.BATCH], ['CREATE_BATCH_CORRELATE_MESSAGE', RESOURCE_TYPE.BATCH]]);
    });

    it('both denied: disabled, "You don\'t have permission to correlate messages."', () => {
      setup({ create: false, createCorrelate: false });
      expectDisabled(TIP.noPermission);
    });

    it('CREATE_BATCH_CORRELATE_MESSAGE alone is enough (granted, not merely "unknown")', () => {
      setup({ create: false, createCorrelate: true });
      expect(component.correlatePermission).toBe(true);
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('CREATE alone is enough (granted, not merely "unknown")', () => {
      setup({ create: true, createCorrelate: false });
      expect(component.correlatePermission).toBe(true);
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('a granted permission wins over a failed check', () => {
      setup({ create: null, createCorrelate: true });
      expect(component.correlatePermission).toBe(true);
    });

    it('a failed check does not block (one denied, the other unknown)', () => {
      setup({ create: false, createCorrelate: null });
      expect(component.correlatePermission).toBeNull();
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('both checks failed: enabled', () => {
      setup({ create: null, createCorrelate: null });
      expect(component.correlatePermission).toBeNull();
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('while the check runs (subscriptions known): disabled, "Checking permissions…"', () => {
      setup({ create: 'pending', createCorrelate: 'pending' });
      expectDisabled(TIP.checkingPermissions);
    });
  });

  describe('tooltip priority: ended, suspended, loading, no subscription, then permission', () => {
    it('ended wins over everything (even with known subscriptions and a denied permission)', () => {
      setup({ state: 'COMPLETED' });
      component.messageSubscriptions = [];
      component.correlatePermission = false;
      refresh();
      expectDisabled(TIP.ended);
    });

    it('suspended wins over loading, no subscription and permission', () => {
      setup({ state: 'SUSPENDED' });
      expectDisabled(TIP.suspended);
      component.messageSubscriptions = [];
      component.correlatePermission = false;
      refresh();
      expectDisabled(TIP.suspended);
    });

    it('loading wins over a denied permission', () => {
      setup({ subscriptions: 'pending', create: false, createCorrelate: false });
      expectDisabled(TIP.loading);
    });

    it('no subscription wins over a denied permission', () => {
      setup({ subscriptions: [], create: false, createCorrelate: false });
      expectDisabled(TIP.notWaiting);
    });

    it('no subscription wins over a permission check in progress', () => {
      setup({ subscriptions: [], create: 'pending', createCorrelate: 'pending' });
      expectDisabled(TIP.notWaiting);
    });

    it('a failed subscription request still shows a denied permission', () => {
      setup({ subscriptions: 'error', create: false, createCorrelate: false });
      expectDisabled(TIP.noPermission);
    });
  });

  describe('requests', () => {
    it('ACTIVE: exactly one subscription request, for this instance', () => {
      setup();
      expect(cockpitService.getProcessInstanceMessageSubscriptions).toHaveBeenCalledTimes(1);
      expect(cockpitService.getProcessInstanceMessageSubscriptions).toHaveBeenCalledWith('pi-1');
    });

    for (const state of ['SUSPENDED', 'COMPLETED', 'EXTERNALLY_TERMINATED', 'INTERNALLY_TERMINATED']) {
      it(`${state}: no subscription request and no batch permission check`, () => {
        setup({ state });
        expect(cockpitService.getProcessInstanceMessageSubscriptions).not.toHaveBeenCalled();
        expect(batchChecks()).toEqual([]);
      });
    }

    const disabledCases: [string, Parameters<typeof setup>[0]][] = [
      ['completed', { state: 'COMPLETED' }],
      ['suspended', { state: 'SUSPENDED' }],
      ['loading', { subscriptions: 'pending' }],
      ['not waiting', { subscriptions: [] }],
      ['no permission', { create: false, createCorrelate: false }],
    ];
    for (const [name, options] of disabledCases) {
      it(`${name}: a click (or a direct call) does nothing and sends no request`, () => {
        setup(options);
        const callsBefore = Object.values(cockpitService).map((f: any) => f.mock.calls.length);
        const checksBefore = checkAuthorization.mock.calls.length;
        const http = TestBed.inject(HttpTestingController);
        const httpBefore = http.match(() => true).length;

        button().click();
        component.openCorrelateMessage();
        refresh();

        expect(component.showCorrelateModal).toBe(false);
        expect(fixture.nativeElement.querySelector('app-correlate-message-modal')).toBeNull();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(Object.values(cockpitService).map((f: any) => f.mock.calls.length)).toEqual(callsBefore);
        expect(checkAuthorization.mock.calls.length).toBe(checksBefore);
        expect(httpBefore).toBe(0);
        expect(http.match(() => true).length).toBe(0);
      });
    }
  });

  describe('correlation modal', () => {
    const modalInput = (): HTMLInputElement => fixture.nativeElement.querySelector('app-correlate-message-modal input');
    const suggestionTexts = (): string[] =>
      Array.from(fixture.nativeElement.querySelectorAll('app-correlate-message-modal .cm-suggestions li')).map((li: any) => li.textContent.trim());

    function openModal(): void {
      component.onBpmnViewerReady();
      vi.runAllTimers();
      button().click();
      refresh();
    }

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('a single awaited message: the field is prefilled and stays free', async () => {
      setup({ subscriptions: [sub('invoiceReceived', 'Receive_1')] });
      openModal();
      await fixture.whenStable();
      expect(modalInput().value).toBe('invoiceReceived');
      expect(component.correlateSuggestions).toEqual(['invoiceReceived']);
      modalInput().value = 'somethingElse';
      modalInput().dispatchEvent(new Event('input'));
      refresh();
      expect(modalInput().value).toBe('somethingElse');
    });

    it('several awaited messages: not prefilled, the awaited names are suggested (not the diagram ones)', async () => {
      setup({ subscriptions: [sub('paymentReceived', 'Catch_1'), sub('cancelOrder', 'Boundary_9')] });
      openModal();
      await fixture.whenStable();
      expect(modalInput().value).toBe('');
      modalInput().dispatchEvent(new Event('focus'));
      refresh();
      expect(suggestionTexts()).toEqual(['paymentReceived', 'cancelOrder']);
      expect(suggestionTexts()).not.toContain('invoiceReceived');
    });

    it('the request failed: the names read from the diagram are suggested, nothing prefilled', async () => {
      setup({ subscriptions: 'error' });
      openModal();
      await fixture.whenStable();
      expect(modalInput().value).toBe('');
      modalInput().dispatchEvent(new Event('focus'));
      refresh();
      expect(suggestionTexts()).toEqual(['invoiceReceived', 'paymentReceived']);
    });
  });

  describe('diagram envelopes', () => {
    function viewerReady(): void {
      component.onBpmnViewerReady();
      // only the viewer's own setTimeout: the delay of the subscription request must not elapse
      vi.advanceTimersByTime(0);
    }
    const lastNodes = (): [string, string][] => [...viewer.addCorrelateOverlays.mock.calls.at(-1)[0].entries()];

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('only on the elements with an active subscription, with the awaited name', () => {
      setup({ subscriptions: [sub('invoiceReceived', 'Receive_1')] });
      viewerReady();
      expect(lastNodes()).toEqual([['Receive_1', 'invoiceReceived']]);
    });

    it('uses the real message name of the subscription (an expression in the diagram)', () => {
      setup({ subscriptions: [sub('order-42', 'Catch_Expr')] });
      viewerReady();
      expect(lastNodes()).toEqual([['Catch_Expr', 'order-42']]);
    });

    it('the subscription is the source of truth for the name, even when the diagram has another static name', () => {
      setup({ subscriptions: [sub('invoiceReceivedV2', 'Receive_1')] });
      viewerReady();
      expect(lastNodes()).toEqual([['Receive_1', 'invoiceReceivedV2']]);
    });

    it('ignores a subscription whose activity is not in the diagram', () => {
      setup({ subscriptions: [sub('invoiceReceived', 'Receive_1'), sub('elsewhere', 'Not_In_Diagram')] });
      viewerReady();
      expect(lastNodes()).toEqual([['Receive_1', 'invoiceReceived']]);
    });

    it('the request failed: on every message element of the diagram (previous behaviour)', () => {
      setup({ subscriptions: 'error' });
      viewerReady();
      expect(lastNodes()).toEqual([['Receive_1', 'invoiceReceived'], ['Catch_1', 'paymentReceived']]);
    });

    const noEnvelope: [string, Parameters<typeof setup>[0]][] = [
      ['no subscription', { subscriptions: [] }],
      ['suspended instance', { state: 'SUSPENDED' }],
      ['completed instance', { state: 'COMPLETED' }],
      ['subscriptions loading', { subscriptions: 'pending' }],
      ['no permission', { create: false, createCorrelate: false }],
    ];
    for (const [name, options] of noEnvelope) {
      it(`none for: ${name}`, () => {
        setup(options);
        viewerReady();
        expect(viewer.addCorrelateOverlays).not.toHaveBeenCalled();
        expect(viewer.clearCorrelateOverlays).toHaveBeenCalled();
      });
    }

    it('drawn when the subscriptions arrive after the diagram', () => {
      setup({ subscriptions: 'pending' });
      viewerReady();
      expect(viewer.addCorrelateOverlays).not.toHaveBeenCalled();
      subscriptions$.next([sub('paymentReceived', 'Catch_1')]);
      subscriptions$.complete();
      expect(lastNodes()).toEqual([['Catch_1', 'paymentReceived']]);
    });

    it('a click on an envelope opens the modal with that message, without any request', () => {
      setup({ subscriptions: [sub('invoiceReceived', 'Receive_1'), sub('paymentReceived', 'Catch_1')] });
      viewerReady();
      const onClick = viewer.addCorrelateOverlays.mock.calls.at(-1)[1];
      onClick('paymentReceived', 'Catch_1');
      refresh();
      expect(component.showCorrelateModal).toBe(true);
      expect(component.correlateInitialMessageName).toBe('paymentReceived');
      expect(component.correlateSuggestionsEnabled).toBe(false);
      expect(cockpitService.getEventSubscriptions).not.toHaveBeenCalled();
    });

    it('request failed: a click on an envelope asks for that activity, as before', () => {
      setup({ subscriptions: 'error' });
      viewerReady();
      const onClick = viewer.addCorrelateOverlays.mock.calls.at(-1)[1];
      onClick('paymentReceived', 'Catch_1');
      expect(cockpitService.getEventSubscriptions).toHaveBeenCalledWith(expect.objectContaining({ processInstanceId: 'pi-1', activityId: 'Catch_1', eventType: 'message' }));
      expect(component.correlateInitialMessageName).toBe('fromActivity');
      expect(component.showCorrelateModal).toBe(true);
    });
  });

  /**
   * One row per CORR case checked on the dev server: what GET /event-subscription?processInstanceId=…&eventType=message
   * returned for that instance (the other subscription types, noted in comments, are not returned by this query).
   */
  describe('CORR cases a–o (message subscriptions returned by the engine)', () => {
    const W = 'Correlate message. Waiting for: ';
    const CASES: [string, string, EventSubscription[], boolean, string][] = [
      ['a', 'ACTIVE', [sub('CORR_A', 'Receive_A')], true, W + 'CORR_A'],
      ['b', 'ACTIVE', [sub('CORR_B', 'Catch_B')], true, W + 'CORR_B'],
      ['c interrupting boundary', 'ACTIVE', [sub('CORR_C_INT', 'Boundary_C')], true, W + 'CORR_C_INT'],
      ['c non-interrupting boundary', 'ACTIVE', [sub('CORR_C_NONINT', 'Boundary_C')], true, W + 'CORR_C_NONINT'],
      ['d interrupting event subprocess', 'ACTIVE', [sub('CORR_D_INT', 'Start_D')], true, W + 'CORR_D_INT'],
      ['d non-interrupting event subprocess', 'ACTIVE', [sub('CORR_D_NONINT', 'Start_D')], true, W + 'CORR_D_NONINT'],
      ['e event-based gateway (message + timer)', 'ACTIVE', [sub('CORR_E', 'Catch_E_Msg')], true, W + 'CORR_E'],
      ['f parallel multi-instance (3 subscriptions, one name)', 'ACTIVE',
        [sub('CORR_F_PAR', 'Receive_F'), { ...sub('CORR_F_PAR', 'Receive_F'), id: 's2' }, { ...sub('CORR_F_PAR', 'Receive_F'), id: 's3' }], true, W + 'CORR_F_PAR'],
      ['f sequential multi-instance', 'ACTIVE', [sub('CORR_F_SEQ', 'Receive_F')], true, W + 'CORR_F_SEQ'],
      ['g ${…} name (resolved by the engine)', 'ACTIVE', [sub('corr-g-42', 'Receive_G')], true, W + 'corr-g-42'],
      ['h incident on another branch', 'ACTIVE', [sub('CORR_H', 'Receive_H')], true, W + 'CORR_H'],
      ['i two messages in parallel', 'ACTIVE', [sub('CORR_I1', 'Receive_I1'), sub('CORR_I2', 'Receive_I2')], true, W + 'CORR_I1, CORR_I2'],
      ['j tenant', 'ACTIVE', [{ ...sub('CORR_J', 'Receive_J'), tenantId: 'corr-tenant' }], true, W + 'CORR_J'],
      ['k conditional (engine: conditional@Catch_K only)', 'ACTIVE', [], false, TIP.notWaiting],
      ['l signal (engine: signal@Catch_L_Signal only)', 'ACTIVE', [], false, TIP.notWaiting],
      ['l timer (a job, no subscription)', 'ACTIVE', [], false, TIP.notWaiting],
      ['m asyncBefore receive task, job not executed yet', 'ACTIVE', [], false, TIP.notWaiting],
      ['n suspended (engine: message@Receive_A, ignored)', 'SUSPENDED', [sub('CORR_A', 'Receive_A')], false, TIP.suspended],
      ['o completed', 'COMPLETED', [], false, TIP.ended],
    ];
    for (const [name, state, subscriptions, enabled, tooltip] of CASES) {
      it(`${name}: ${enabled ? 'enabled' : 'disabled'}, "${tooltip}"`, () => {
        setup({ state, subscriptions });
        if (enabled) expectEnabled(tooltip); else expectDisabled(tooltip);
      });
    }
  });

  describe('CORR case p: parent of a call activity whose called instance waits for a message', () => {
    const CALLED = 'A called instance is waiting for a message: CORR_P. Open it to correlate.';
    const child = (id: string, state = 'ACTIVE', subscriptions: Answer<EventSubscription[]> = [sub('CORR_P', 'Receive_P')]): Child => ({ id, state, subscriptions });
    const childRequests = (): string[] => cockpitService.getProcessInstanceMessageSubscriptions.mock.calls.map((c: unknown[]) => c[0]).filter((id: string) => id !== 'pi-1');

    it('the parent stays disabled, with "A called instance is waiting for a message: <name>. Open it to correlate."', () => {
      setup({ subscriptions: [], children: [child('child-1')] });
      expectDisabled(CALLED);
      expect(component.calledMessageWait).toEqual({ instanceId: 'child-1', messageNames: ['CORR_P'] });
    });

    it('one request per ACTIVE called instance only (completed and suspended ones are not asked)', () => {
      setup({ subscriptions: [], children: [child('done', 'COMPLETED'), child('paused', 'SUSPENDED'), child('child-1')] });
      expect(childRequests()).toEqual(['child-1']);
      expectDisabled(CALLED);
    });

    it(`at most ${5} called instances are asked`, () => {
      const children = Array.from({ length: 8 }, (_, i) => child(`child-${i}`, 'ACTIVE', []));
      setup({ subscriptions: [], children });
      expect(childRequests()).toEqual(['child-0', 'child-1', 'child-2', 'child-3', 'child-4']);
      expectDisabled(TIP.notWaiting);
    });

    it('the first called instance that waits is the one named (all its names)', () => {
      setup({ subscriptions: [], children: [
        child('c1', 'ACTIVE', []),
        child('c2', 'ACTIVE', [sub('CORR_X', 'R'), sub('CORR_Y', 'R2')]),
        child('c3', 'ACTIVE', [sub('CORR_Z', 'R3')]),
      ] });
      expectDisabled('A called instance is waiting for a message: CORR_X, CORR_Y. Open it to correlate.');
      expect(component.calledMessageWait?.instanceId).toBe('c2');
    });

    it('no called instance waits: "not waiting", as before', () => {
      setup({ subscriptions: [], children: [child('child-1', 'ACTIVE', [])] });
      expectDisabled(TIP.notWaiting);
    });

    it('a failed request on a called instance is ignored (no false hint)', () => {
      setup({ subscriptions: [], children: [child('child-1', 'ACTIVE', 'error')] });
      expectDisabled(TIP.notWaiting);
    });

    it('no request for the called instances when the parent waits for a message itself (it is enabled)', () => {
      setup({ subscriptions: [sub('invoiceReceived', 'Receive_1')], children: [child('child-1')] });
      expect(childRequests()).toEqual([]);
      expectEnabled('Correlate message. Waiting for: invoiceReceived');
    });

    it('no request for the called instances when the parent subscriptions failed (enabled, engine judges)', () => {
      setup({ subscriptions: 'error', children: [child('child-1')] });
      expect(childRequests()).toEqual([]);
      expectEnabled(TIP.plain);
    });

    for (const state of ['SUSPENDED', 'COMPLETED']) {
      it(`no request for the called instances of a ${state} parent`, () => {
        setup({ state, children: [child('child-1')] });
        expect(childRequests()).toEqual([]);
        expect(cockpitService.getProcessInstanceMessageSubscriptions).not.toHaveBeenCalled();
      });
    }

    it('no request at all without called instances', () => {
      setup({ subscriptions: [] });
      expect(cockpitService.getProcessInstanceMessageSubscriptions).toHaveBeenCalledTimes(1);
    });

    it('the parent priority stays: a denied permission is not shown, the called-instance hint is', () => {
      setup({ subscriptions: [], children: [child('child-1')], create: false, createCorrelate: false });
      expectDisabled(CALLED);
    });

    describe('indication towards the called instance', () => {
      const CALL_ELEMENTS = [...ELEMENTS, { id: 'Call_P', type: 'bpmn:CallActivity', businessObject: {} }];

      beforeEach(() => { vi.useFakeTimers(); viewer.getAllElements.mockReturnValue(CALL_ELEMENTS); });
      afterEach(() => { vi.useRealTimers(); });

      it('an envelope on the call activity, labelled "Open the called instance waiting for <name>", opens it', () => {
        setup({ subscriptions: [], children: [child('child-1')], callActivityMapping: new Map([['Call_P', ['child-1']]]) });
        component.onBpmnViewerReady();
        vi.runAllTimers();
        const [nodes, onClick, labelFor] = viewer.addCorrelateOverlays.mock.calls.at(-1);
        expect([...nodes.entries()]).toEqual([['Call_P', 'CORR_P']]);
        expect(labelFor('CORR_P')).toBe('Open the called instance waiting for CORR_P');
        onClick('CORR_P', 'Call_P');
        expect(router.navigate).toHaveBeenCalledWith(['/cockpit/processes/instance', 'child-1'], { queryParams: { from: 'pi-1' } });
        expect(component.showCorrelateModal).toBe(false);
      });

      it('no envelope when the call activity of the waiting instance is unknown (mapping not loaded)', () => {
        setup({ subscriptions: [], children: [child('child-1')] });
        component.onBpmnViewerReady();
        vi.runAllTimers();
        expect(viewer.addCorrelateOverlays).not.toHaveBeenCalled();
      });
    });
  });

  describe('i18n', () => {
    const KEYS = [
      'cockpit.correlateMessage.notRunning', 'cockpit.correlateMessage.suspended', 'cockpit.correlateMessage.checkingSubscriptions',
      'cockpit.correlateMessage.notWaiting', 'cockpit.correlateMessage.waitingFor', 'cockpit.correlateMessage.moreNames',
      'cockpit.correlateMessage.checkingPermissions', 'cockpit.correlateMessage.noPermission',
      'cockpit.processDetail.migrateEntry.checkingPermissions',
      'cockpit.correlateMessage.calledInstanceWaiting', 'cockpit.correlateMessage.openCalledInstance',
    ];

    for (const lang of LANGS) {
      it(`${lang}: every tooltip is translated, with its placeholders`, () => {
        for (const key of KEYS) {
          expect(i18n[lang][key], `${lang} ${key}`).toBeTruthy();
        }
        expect(i18n[lang]['cockpit.correlateMessage.waitingFor']).toContain('{{names}}');
        expect(i18n[lang]['cockpit.correlateMessage.moreNames']).toBe('+{{count}}');
      });
    }

    describe('batch wizard: the corrected note (only active instances waiting for the message receive it)', () => {
      const NOTE_KEYS = ['cockpit.batchOps.correlate.anyStateNote', 'cockpit.batchOps.confirm.correlateSummary', 'cockpit.batchOps.confirm.correlateQuerySummary'];
      // The former claims, in each language
      const FORMER = [
        'Active and suspended instances can both receive a message',
        'Les instances actives et suspendues peuvent toutes deux recevoir un message',
        'Sowohl aktive als auch angehaltene Instanzen können eine Nachricht empfangen',
        '活动实例和已暂停实例均可接收消息',
        '活動與已暫停的實例皆可接收訊息',
        'A message will be correlated to',
        'Un message sera corrélé à',
      ];

      it('English wording', () => {
        expect(en['cockpit.batchOps.correlate.anyStateNote']).toBe(
          'Targets running (unfinished) process instances. Only active instances that are waiting for this message receive it; suspended instances are ignored by the engine.');
        expect(en['cockpit.batchOps.confirm.correlateSummary']).toBe(
          'The message will be sent to {{count}} process instance(s). Only the active instances waiting for it receive it.');
        expect(en['cockpit.batchOps.confirm.correlateQuerySummary']).toBe(
          'The message will be sent to all matching process instances. Only the active instances waiting for it receive it.');
      });

      for (const lang of LANGS) {
        it(`${lang}: no file still says that suspended instances receive messages`, () => {
          const raw = readFileSync(join(I18N_DIR, `${lang}.json`), 'utf-8');
          for (const former of FORMER) expect(raw).not.toContain(former);
          for (const key of NOTE_KEYS) expect(i18n[lang][key], `${lang} ${key}`).toBeTruthy();
          expect(i18n[lang]['cockpit.batchOps.confirm.correlateSummary']).toContain('{{count}}');
        });
      }
    });

    it('English texts are the requested ones', () => {
      expect(en['cockpit.correlateMessage.notRunning']).toBe(TIP.ended);
      expect(en['cockpit.correlateMessage.suspended']).toBe(TIP.suspended);
      expect(en['cockpit.correlateMessage.checkingSubscriptions']).toBe(TIP.loading);
      expect(en['cockpit.correlateMessage.notWaiting']).toBe(TIP.notWaiting);
      expect(en['cockpit.correlateMessage.noPermission']).toBe(TIP.noPermission);
      expect(en['cockpit.processDetail.migrateEntry.checkingPermissions']).toBe(TIP.checkingPermissions);
    });
  });
});
