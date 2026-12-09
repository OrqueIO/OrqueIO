import 'zone.js';
import 'zone.js/testing';
import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { Observable, of, Subject, throwError } from 'rxjs';
import BpmnModdle from 'bpmn-moddle';
import { ProcessListComponent } from './process-list';
import { CockpitService, ProcessDefinition } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { PermissionService } from '../../../../services/permission.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import { BpmnViewerComponent } from '../../../../shared/bpmn-viewer/bpmn-viewer';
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

const NO_MESSAGE_ELEMENT = 'This process has no element that waits for a message.';
const NO_RUNNING = 'No running instance of this process to correlate.';
const CHECKING = 'Checking…';
const SCOPE_V3 = 'Correlate a message with the running instances of version 3';
const SCOPE_V1 = 'Correlate a message with the running instances of version 1';
const SCOPE_ALL = 'Correlate a message with the running instances of all versions';

/**
 * Elements as the bpmn-js element registry gives them (id, type, businessObject, parent), built from the REAL XML
 * parsed by bpmn-moddle (the parser of bpmn-js): bpmn-js itself cannot render in jsdom (no SVG getBBox).
 * Every flow element is listed, at any depth, with its container as parent, like the registry.
 */
function registryElements(definitions: any): any[] {
  const elements: any[] = [];
  const visit = (container: any, parent: any) => {
    for (const bo of container.flowElements ?? []) {
      const element = { id: bo.id, type: bo.$type, businessObject: bo, parent };
      elements.push(element);
      if (bo.flowElements) visit(bo, element);
    }
  };
  for (const root of definitions.rootElements ?? []) {
    if (root.$type !== 'bpmn:Process') continue;
    const process = { id: root.id, type: root.$type, businessObject: root, parent: undefined };
    elements.push(process);
    visit(root, process);
  }
  return elements;
}

/** Stand-in for app-bpmn-viewer: parses the XML, then emits viewerReady (or error), like the real viewer. */
@Component({ selector: 'app-bpmn-viewer', standalone: true, template: '' })
class FakeBpmnViewerComponent implements OnChanges {
  @Input() xml: string | null = null;
  @Input() activityBadges: unknown;
  @Input() showExpandButton = false;
  @Input() isExpanded = false;
  @Input() enableCallActivityNavigation = false;
  @Input() parentBreadcrumb: unknown;
  @Output() viewerReady = new EventEmitter<void>();
  @Output() error = new EventEmitter<Error>();
  @Output() expandToggle = new EventEmitter<void>();
  @Output() callActivityClick = new EventEmitter<unknown>();
  @Output() elementClick = new EventEmitter<unknown>();

  static failImport = false;
  elements: any[] = [];
  done: Promise<void> = Promise.resolve();

  ngOnChanges(): void {
    const xml = this.xml;
    if (!xml) return;
    this.done = (async () => {
      if (FakeBpmnViewerComponent.failImport) {
        this.error.emit(new Error('import failed'));
        return;
      }
      const { rootElement } = await new BpmnModdle().fromXML(xml);
      this.elements = registryElements(rootElement);
      this.viewerReady.emit();
    })();
  }

  getAllElements(): any[] { return this.elements; }
  addCorrelateOverlays(): void {}
  clearCorrelateOverlays(): void {}
  setCorrelateOverlaysDisabled(): void {}
  resize(): void {}
  showCallActivityError(): void {}
}

// ==================== BPMN fixtures ====================

function definitions(processBody: string, messageName = 'invoiceReceived'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:message id="Msg" name="${messageName}" />
  <bpmn:signal id="Sig" name="aSignal" />
  <bpmn:process id="invoice" isExecutable="true">
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Approve" />
    ${processBody}
  </bpmn:process>
</bpmn:definitions>`;
}

/** The same fragment inside an embedded subprocess. */
function inEmbeddedSubprocess(fragment: string): string {
  return `<bpmn:subProcess id="Embedded"><bpmn:startEvent id="EmbeddedStart" />${fragment}</bpmn:subProcess>`;
}

const MESSAGE_ELEMENTS: { [type: string]: string } = {
  'receive task': '<bpmn:receiveTask id="Receive" messageRef="Msg" />',
  'intermediate message catch event': `
    <bpmn:intermediateCatchEvent id="Catch"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:intermediateCatchEvent>`,
  'message boundary event': `
    <bpmn:userTask id="Review" />
    <bpmn:boundaryEvent id="Boundary" attachedToRef="Review"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:boundaryEvent>`,
  'event subprocess with a message start event': `
    <bpmn:subProcess id="EventSub" triggeredByEvent="true">
      <bpmn:startEvent id="EventSubStart" isInterrupting="false"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:startEvent>
    </bpmn:subProcess>`,
  'message event after an event-based gateway': `
    <bpmn:eventBasedGateway id="Gateway" />
    <bpmn:intermediateCatchEvent id="AfterGatewayMessage"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="AfterGatewayTimer"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:sequenceFlow id="ToMessage" sourceRef="Gateway" targetRef="AfterGatewayMessage" />
    <bpmn:sequenceFlow id="ToTimer" sourceRef="Gateway" targetRef="AfterGatewayTimer" />`,
};

/** Message-related or waiting elements that do NOT wait for a message. */
const NO_MESSAGE_WAIT = `
  <bpmn:intermediateCatchEvent id="Timer"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
  <bpmn:intermediateCatchEvent id="SignalCatch"><bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateCatchEvent>
  <bpmn:intermediateThrowEvent id="MessageThrow"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:intermediateThrowEvent>
  <bpmn:sendTask id="Send" />
  <bpmn:endEvent id="MessageEnd"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:endEvent>
  ${inEmbeddedSubprocess('<bpmn:userTask id="Inner" />')}`;

const ONLY_MESSAGE_START = definitions('').replace(
  '<bpmn:startEvent id="Start" />',
  '<bpmn:startEvent id="Start"><bpmn:messageEventDefinition messageRef="Msg" /></bpmn:startEvent>');

const WITH_RECEIVE_TASK = definitions(MESSAGE_ELEMENTS['receive task']);
const WITHOUT_MESSAGE = definitions(NO_MESSAGE_WAIT);

describe('ProcessListComponent - Correlate message: enabled only when the scope can receive a message', () => {
  beforeAll(() => { initTestEnvironment(); });

  let component: ProcessListComponent;
  let fixture: ComponentFixture<ProcessListComponent>;
  let cockpitService: any;
  let routeParams$: Subject<any>;

  const v1: ProcessDefinition = { id: 'invoice:1:a', key: 'invoice', name: 'Invoice', version: 1, deploymentId: 'd1', suspended: false };
  const v3: ProcessDefinition = { id: 'invoice:3:c', key: 'invoice', name: 'Invoice', version: 3, deploymentId: 'd3', suspended: false };

  const running = (n: number) => n === 0 ? [] : [{ id: 'Approve', instances: n, failedJobs: 0, incidents: [] }];

  /** Diagram XML and running count per definition id. */
  let xmlById: { [id: string]: Observable<{ id: string; bpmn20Xml: string } | null> };
  let statsById: { [id: string]: Observable<any[]> };

  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i++) {
      (component as any).cdr.markForCheck();
      fixture.detectChanges();
      const viewer = fixture.debugElement.query(By.directive(FakeBpmnViewerComponent));
      if (viewer) await viewer.componentInstance.done;
    }
    (component as any).cdr.markForCheck();
    fixture.detectChanges();
  }

  async function open(options: { xml?: string; v3Running?: number; v1Xml?: string; v1Running?: number; count?: number } = {}): Promise<void> {
    xmlById[v3.id] ??= of({ id: v3.id, bpmn20Xml: options.xml ?? WITH_RECEIVE_TASK });
    statsById[v3.id] ??= of(running(options.v3Running ?? 2));
    xmlById[v1.id] ??= of({ id: v1.id, bpmn20Xml: options.v1Xml ?? WITH_RECEIVE_TASK });
    statsById[v1.id] ??= of(running(options.v1Running ?? 2));
    if (options.count !== undefined) cockpitService.queryProcessInstancesCount.mockReturnValue(of(options.count));
    fixture.detectChanges();
    routeParams$.next({ key: 'invoice' });
    await settle();
  }

  async function selectVersion(value: string): Promise<void> {
    component.selectedVersion = value;
    component.onVersionChange();
    await settle();
  }

  const button = (): HTMLButtonElement => fixture.nativeElement.querySelector('[data-testid="process-correlate-btn"]');
  const wrapper = (): HTMLElement => button().parentElement as HTMLElement;

  function expectEnabled(tooltip: string): void {
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-disabled')).toBeNull();
    expect(button().getAttribute('title')).toBe(tooltip);
    expect(wrapper().getAttribute('title')).toBe(tooltip);
  }

  function expectDisabled(tooltip: string): void {
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    // the wrapper carries the tooltip, so it shows on the disabled button
    expect(wrapper().getAttribute('title')).toBe(tooltip);
    expect(button().getAttribute('title')).toBe(tooltip);
    // and nothing opens, even through the handler
    button().click();
    component.openCorrelateMessage();
    fixture.detectChanges();
    expect(component.showCorrelateModal).toBe(false);
    expect(fixture.nativeElement.querySelector('app-correlate-message-modal')).toBeNull();
  }

  beforeEach(async () => {
    FakeBpmnViewerComponent.failImport = false;
    routeParams$ = new Subject();
    xmlById = {};
    statsById = {};
    cockpitService = {
      getProcessDefinitionByKey: vi.fn().mockReturnValue(of(v3)),
      getProcessDefinitionById: vi.fn(),
      getProcessDefinitionVersions: vi.fn().mockReturnValue(of([v3, v1])),
      queryProcessInstances: vi.fn().mockReturnValue(of([])),
      queryProcessInstancesCount: vi.fn().mockReturnValue(of(5)),
      getIncidentsByProcessDefinitionKey: vi.fn().mockReturnValue(of([])),
      getIncidentsByProcessDefinitionId: vi.fn().mockReturnValue(of([])),
      getBpmn20Xml: vi.fn((id: string) => xmlById[id]),
      getActivityStatisticsOrError: vi.fn((id: string) => statsById[id]),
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
        { provide: ActivatedRoute, useValue: { params: routeParams$.asObservable(), snapshot: { queryParams: {} } } },
      ],
    })
      .overrideComponent(ProcessListComponent, {
        remove: { imports: [BpmnViewerComponent] },
        add: { imports: [FakeBpmnViewerComponent] },
      })
      .compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true));
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ProcessListComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    localStorage.removeItem('processListPreferences');
    sessionStorage.removeItem('batchOpsWizardState');
  });

  describe('rule 1: the chosen version has no element that waits for a message', () => {
    it('no message element (timer, signal, message throw, send task, message end, embedded subprocess): disabled', async () => {
      await open({ xml: WITHOUT_MESSAGE });
      expectDisabled(NO_MESSAGE_ELEMENT);
    });

    it('only a message start event of the process itself: disabled (a batch cannot start an instance)', async () => {
      await open({ xml: ONLY_MESSAGE_START });
      expectDisabled(NO_MESSAGE_ELEMENT);
    });

    for (const [type, fragment] of Object.entries(MESSAGE_ELEMENTS)) {
      it(`${type}: enabled, with the scope tooltip`, async () => {
        await open({ xml: definitions(fragment) });
        expectEnabled(SCOPE_V3);
        button().click();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('app-correlate-message-modal')).not.toBeNull();
      });

      it(`${type} inside an embedded subprocess: enabled`, async () => {
        await open({ xml: definitions(inEmbeddedSubprocess(fragment)) });
        expectEnabled(SCOPE_V3);
      });
    }

    it('a message name given by an expression still waits for a message: enabled', async () => {
      await open({ xml: definitions(MESSAGE_ELEMENTS['receive task'], '${messageName}') });
      expectEnabled(SCOPE_V3);
    });

    it('follows the selector: v3 with a receive task enabled, v1 without message disabled, and back', async () => {
      await open({ xml: WITH_RECEIVE_TASK, v1Xml: WITHOUT_MESSAGE });
      expectEnabled(SCOPE_V3);
      await selectVersion(v1.id);
      expectDisabled(NO_MESSAGE_ELEMENT);
      await selectVersion(v3.id);
      expectEnabled(SCOPE_V3);
    });
  });

  describe('rule 2: no running instance in the chosen scope', () => {
    it('chosen version with a receive task but 0 running instance: disabled', async () => {
      await open({ xml: WITH_RECEIVE_TASK, v3Running: 0 });
      expectDisabled(NO_RUNNING);
    });

    it('priority: no running instance comes before no message element', async () => {
      await open({ xml: WITHOUT_MESSAGE, v3Running: 0 });
      expectDisabled(NO_RUNNING);
    });

    it('an older version with running instances, the latest without: follows the selector', async () => {
      await open({ xml: WITH_RECEIVE_TASK, v3Running: 0, v1Running: 1 });
      expectDisabled(NO_RUNNING);
      await selectVersion(v1.id);
      expectEnabled(SCOPE_V1);
    });
  });

  describe('rule 3: "All versions" (only the displayed diagram is known)', () => {
    it('diagram without message element but instances: stays enabled, scope "all versions"', async () => {
      await open({ xml: WITHOUT_MESSAGE, count: 4 });
      await selectVersion('all');
      expectEnabled(SCOPE_ALL);
    });

    it('displayed version with 0 running instance, but instances of the key: enabled', async () => {
      await open({ xml: WITH_RECEIVE_TASK, v3Running: 0, count: 4 });
      expectDisabled(NO_RUNNING);
      await selectVersion('all');
      expectEnabled(SCOPE_ALL);
    });

    it('no instance at all of any version (table count 0, no filter): disabled', async () => {
      await open({ xml: WITH_RECEIVE_TASK, count: 0 });
      await selectVersion('all');
      expectDisabled(NO_RUNNING);
    });

    it('count 0 under a filter does not say there is no running instance: enabled', async () => {
      await open({ xml: WITH_RECEIVE_TASK, count: 0 });
      component.filters.state = 'completed';
      await selectVersion('all');
      expectEnabled(SCOPE_ALL);
    });
  });

  describe('rule 5: loading, then load failures', () => {
    it('while the diagram is loading: disabled, "Checking…"', async () => {
      const xml$ = new Subject<{ id: string; bpmn20Xml: string }>();
      xmlById[v3.id] = xml$;
      await open();
      expectDisabled(CHECKING);
      xml$.next({ id: v3.id, bpmn20Xml: WITH_RECEIVE_TASK });
      await settle();
      expectEnabled(SCOPE_V3);
    });

    it('while the running count is loading: disabled, "Checking…"', async () => {
      const stats$ = new Subject<any[]>();
      statsById[v3.id] = stats$;
      await open({ xml: WITHOUT_MESSAGE });
      expectDisabled(CHECKING);
      stats$.next(running(1));
      await settle();
      expectDisabled(NO_MESSAGE_ELEMENT);
    });

    it('"All versions" while the count is loading: disabled, "Checking…"', async () => {
      await open();
      const count$ = new Subject<number>();
      cockpitService.queryProcessInstancesCount.mockReturnValue(count$);
      await selectVersion('all');
      expectDisabled(CHECKING);
      count$.next(3);
      count$.complete(); // the count is part of a forkJoin
      await settle();
      expectEnabled(SCOPE_ALL);
    });

    it('the diagram request fails: enabled (the engine judges)', async () => {
      xmlById[v3.id] = throwError(() => new Error('500'));
      await open();
      expectEnabled(SCOPE_V3);
    });

    it('the version has no diagram: enabled', async () => {
      xmlById[v3.id] = of(null);
      await open();
      expectEnabled(SCOPE_V3);
    });

    it('the diagram cannot be rendered: enabled', async () => {
      FakeBpmnViewerComponent.failImport = true;
      await open({ xml: WITHOUT_MESSAGE });
      expectEnabled(SCOPE_V3);
    });

    it('the running count request fails: enabled, and Migrate keeps its previous behaviour', async () => {
      statsById[v3.id] = throwError(() => new Error('500'));
      await open({ xml: WITH_RECEIVE_TASK });
      expectEnabled(SCOPE_V3);
      expect(component.selectedVersionRunningCount).toBe(0);
    });

    it('the count fails but the diagram is known without message: still disabled by rule 1', async () => {
      statsById[v3.id] = throwError(() => new Error('500'));
      await open({ xml: WITHOUT_MESSAGE });
      expectDisabled(NO_MESSAGE_ELEMENT);
    });

    it('"All versions": the count request fails: enabled', async () => {
      await open();
      cockpitService.queryProcessInstancesCount.mockReturnValue(throwError(() => new Error('500')));
      await selectVersion('all');
      expectEnabled(SCOPE_ALL);
    });

    it('the table is maximized, so the diagram is not rendered: enabled', async () => {
      await open({ xml: WITH_RECEIVE_TASK, v1Xml: WITHOUT_MESSAGE });
      component.tableMaximized = true;
      await selectVersion(v1.id);
      expectEnabled(SCOPE_V1);
    });
  });

  describe('quick version change: statistics of v1 arriving after those of v3', () => {
    /** v3 shown, v1 chosen (its statistics stay pending), back to v3 at once, then the v1 answer arrives. */
    async function v1AnsweredLate(v3Stats: any[], v1Stats: any[]): Promise<void> {
      const v1Stats$ = new Subject<any[]>();
      statsById[v3.id] = of(v3Stats);
      statsById[v1.id] = v1Stats$;
      await open({ xml: WITH_RECEIVE_TASK });
      await selectVersion(v1.id);
      await selectVersion(v3.id);
      v1Stats$.next(v1Stats);
      v1Stats$.complete();
      await settle();
    }

    it('v3 with running instances: Correlate, Migrate and the badges reflect v3 only', async () => {
      await v1AnsweredLate(running(2), [{ id: 'Receive', instances: 7, failedJobs: 0, incidents: [] }]);
      expectEnabled(SCOPE_V3);
      expect(component.selectedVersionRunningCount).toBe(2);
      expect(component.migrateButtonDisabled).toBe(false);
      expect(component.activityBadges.map(b => b.activityId)).toEqual(['Approve']);
    });

    it('v3 without running instance: Correlate and Migrate stay disabled, no badge from v1', async () => {
      await v1AnsweredLate(running(0), [{ id: 'Receive', instances: 7, failedJobs: 0, incidents: [] }]);
      expectDisabled(NO_RUNNING);
      expect(component.selectedVersionRunningCount).toBe(0);
      expect(component.migrateButtonDisabled).toBe(true);
      expect(component.activityBadges).toEqual([]);
    });

    it('a late failure of the v1 statistics is ignored too', async () => {
      const v1Stats$ = new Subject<any[]>();
      statsById[v1.id] = v1Stats$;
      await open({ xml: WITH_RECEIVE_TASK, v3Running: 2 });
      await selectVersion(v1.id);
      await selectVersion(v3.id);
      v1Stats$.error(new Error('500'));
      await settle();
      expectEnabled(SCOPE_V3);
      expect(component.selectedVersionRunningCount).toBe(2);
    });
  });

  it('sends no request of its own: one diagram and one statistics request per version, no event subscription', async () => {
    await open({ xml: WITHOUT_MESSAGE });
    await selectVersion(v1.id);
    await selectVersion('all');
    expect(cockpitService.getBpmn20Xml.mock.calls.map((c: unknown[]) => c[0])).toEqual([v3.id, v1.id, v3.id]);
    expect(cockpitService.getActivityStatisticsOrError.mock.calls.map((c: unknown[]) => c[0])).toEqual([v3.id, v1.id, v3.id]);
    const http = TestBed.inject(HttpTestingController);
    expect(http.match(() => true).length).toBe(0);
  });

  it('i18n: the three tooltips exist in the 5 languages', () => {
    for (const lang of ['en', 'fr', 'de', 'zh-CN', 'zh-TW']) {
      const texts = JSON.parse(readFileSync(join(I18N_DIR, `${lang}.json`), 'utf-8'));
      for (const key of ['noMessageElement', 'noRunningInstances', 'checking']) {
        expect(texts[`cockpit.correlateMessage.${key}`], `${lang} ${key}`).toBeTruthy();
      }
    }
    expect(en['cockpit.correlateMessage.noMessageElement']).toBe(NO_MESSAGE_ELEMENT);
    expect(en['cockpit.correlateMessage.noRunningInstances']).toBe(NO_RUNNING);
  });
});
