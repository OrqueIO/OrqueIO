import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { Observable, of, Subject } from 'rxjs';
import { ProcessListComponent } from './process-list';
import { CockpitService, ProcessDefinition } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { PermissionService } from '../../../../services/permission.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { TranslateService } from '../../../../i18n/translate.service';
import { BpmnViewerComponent } from '../../../../shared/bpmn-viewer/bpmn-viewer';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The REAL app-bpmn-viewer is used (its envelopes are real DOM buttons); only bpmn-js is replaced, because it
 * cannot render in jsdom: importXML parses the real XML with bpmn-moddle and fills the element registry.
 */
const created = vi.hoisted(() => ({ envelopes: [] as HTMLButtonElement[] }));

vi.mock('bpmn-js/lib/NavigatedViewer', () => {
  function MockNavigatedViewer(this: any) {
    const noop = vi.fn();
    let elements: any[] = [];
    const eventBus = { on: noop, off: noop, fire: noop };
    const canvas = {
      resized: noop, zoom: noop, addMarker: noop, removeMarker: noop, scroll: noop,
      viewbox: vi.fn().mockReturnValue({ x: 0, y: 0, width: 800, height: 600, scale: 1, inner: { x: 0, y: 0, width: 800, height: 600 }, outer: { width: 800, height: 600 } }),
      setRootElement: noop, getRootElement: vi.fn(() => elements[0]), getRootElements: vi.fn(() => elements.slice(0, 1)),
      getContainer: vi.fn(() => document.createElement('div')),
    };
    const elementRegistry = {
      get: vi.fn((id: string) => elements.find(e => e.id === id) ?? null),
      getAll: vi.fn(() => elements),
      filter: vi.fn((fn: (e: any) => boolean) => elements.filter(fn)),
      forEach: vi.fn((fn: (e: any) => void) => elements.forEach(fn)),
      getGraphics: vi.fn(() => null),
    };
    let next = 0;
    const overlays = {
      add: vi.fn((_id: string, config: any) => {
        if (config?.html?.classList?.contains('bpmn-correlate-overlay')) created.envelopes.push(config.html);
        return `ov-${next++}`;
      }),
      remove: noop, clear: noop, get: vi.fn(() => []),
    };
    this.get = vi.fn((module: string) => ({ eventBus, canvas, elementRegistry, overlays, zoomScroll: { zoom: noop } } as any)[module] ?? null);
    this.on = noop;
    this.off = noop;
    this.importXML = vi.fn(async (xml: string) => {
      const { default: BpmnModdle } = await import('bpmn-moddle');
      const { rootElement } = await new BpmnModdle().fromXML(xml);
      elements = [];
      const visit = (container: any, parent: any) => {
        for (const bo of container.flowElements ?? []) {
          const element: any = { id: bo.id, type: bo.$type, businessObject: bo, parent };
          elements.push(element);
          if (bo.flowElements) visit(bo, element);
        }
      };
      for (const root of rootElement.rootElements ?? []) {
        if (root.$type !== 'bpmn:Process') continue;
        const process = { id: root.id, type: root.$type, businessObject: root };
        elements.push(process);
        visit(root, process);
      }
      return { warnings: [] };
    });
    this.destroy = noop;
  }
  return { default: MockNavigatedViewer };
});

const I18N_DIR = join(__dirname, '../../../../../assets/i18n');
const en: { [key: string]: string } = JSON.parse(readFileSync(join(I18N_DIR, 'en.json'), 'utf-8'));

function translate(key: string, params?: { [key: string]: string }): string {
  let text = en[key] ?? key;
  for (const name of Object.keys(params || {})) {
    text = text.replace(new RegExp(`{{${name}}}`, 'g'), params![name]);
  }
  return text;
}

const NO_RUNNING = 'No running instance of this process to correlate.';
const CHECKING = 'Checking…';
const ENVELOPE_LABEL = 'Correlate message: invoiceReceived';
const SCOPE_V3 = 'Correlate a message with the running instances of version 3';

const WITH_RECEIVE_TASK = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:message id="Msg" name="invoiceReceived" />
  <bpmn:process id="invoice" isExecutable="true">
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Approve" />
    <bpmn:receiveTask id="Receive" messageRef="Msg" />
  </bpmn:process>
</bpmn:definitions>`;

describe('ProcessListComponent - diagram envelopes follow the Correlate button', () => {
  beforeAll(() => { initTestEnvironment(); });

  let component: ProcessListComponent;
  let fixture: ComponentFixture<ProcessListComponent>;
  let cockpitService: any;
  let routeParams$: Subject<any>;

  const v1: ProcessDefinition = { id: 'invoice:1:a', key: 'invoice', name: 'Invoice', version: 1, deploymentId: 'd1', suspended: false };
  const v3: ProcessDefinition = { id: 'invoice:3:c', key: 'invoice', name: 'Invoice', version: 3, deploymentId: 'd3', suspended: false };
  const running = (n: number) => n === 0 ? [] : [{ id: 'Approve', instances: n, failedJobs: 0, incidents: [] }];

  let statsById: { [id: string]: Observable<any[]> };

  async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) {
      (component as any).cdr.markForCheck();
      fixture.detectChanges();
      await fixture.whenStable();
      // the XML import (bpmn-moddle, loaded on demand) is not tracked by whenStable: wait for its end
      for (let wait = 0; wait < 100 && (component as any).bpmnViewer?.loading; wait++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }
  }

  async function open(stats: Observable<any[]> = of(running(2))): Promise<void> {
    statsById[v3.id] ??= stats;
    statsById[v1.id] ??= of(running(0));
    fixture.detectChanges();
    routeParams$.next({ key: 'invoice' });
    await settle();
  }

  /** The envelope of the current diagram (the last one created). */
  const envelope = (): HTMLButtonElement => {
    expect(created.envelopes.length).toBeGreaterThan(0);
    return created.envelopes[created.envelopes.length - 1];
  };
  const correlateButton = (): HTMLButtonElement => fixture.nativeElement.querySelector('[data-testid="process-correlate-btn"]');
  const modal = () => fixture.nativeElement.querySelector('app-correlate-message-modal');

  /** Calls made to the services, to check that a click sends nothing. */
  const serviceCalls = () => Object.values(cockpitService).reduce((sum: number, fn: any) => sum + fn.mock.calls.length, 0);

  async function clickEnvelope(): Promise<void> {
    envelope().click();
    await settle();
  }

  function expectDisabledEnvelope(reason: string): void {
    const btn = envelope();
    expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    // same reason as the button
    expect(btn.title).toBe(reason);
    expect(correlateButton().getAttribute('title')).toBe(reason);
    expect(correlateButton().disabled).toBe(true);
  }

  async function expectClickDoesNothing(): Promise<void> {
    const before = serviceCalls();
    await clickEnvelope();
    expect(component.showCorrelateModal).toBe(false);
    expect(modal()).toBeNull();
    expect(serviceCalls()).toBe(before);
    expect(TestBed.inject(HttpTestingController).match(() => true).length).toBe(0);
  }

  beforeEach(async () => {
    created.envelopes.length = 0;
    routeParams$ = new Subject();
    statsById = {};
    cockpitService = {
      getProcessDefinitionByKey: vi.fn().mockReturnValue(of(v3)),
      getProcessDefinitionById: vi.fn(),
      getProcessDefinitionVersions: vi.fn().mockReturnValue(of([v3, v1])),
      queryProcessInstances: vi.fn().mockReturnValue(of([])),
      queryProcessInstancesCount: vi.fn().mockReturnValue(of(5)),
      getIncidentsByProcessDefinitionKey: vi.fn().mockReturnValue(of([])),
      getIncidentsByProcessDefinitionId: vi.fn().mockReturnValue(of([])),
      getBpmn20Xml: vi.fn((id: string) => of({ id, bpmn20Xml: WITH_RECEIVE_TASK })),
      getActivityStatisticsOrError: vi.fn((id: string) => statsById[id]),
      getJobDefinitionsByProcessDefinitionKey: vi.fn().mockReturnValue(of({ jobDefinitions: [], count: 0 })),
      getJobDefinitionsByProcessDefinitionId: vi.fn().mockReturnValue(of({ jobDefinitions: [], count: 0 })),
      getCalledProcessDefinitions: vi.fn().mockReturnValue(of([])),
      getEventSubscriptions: vi.fn().mockReturnValue(of([])),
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
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true));
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ProcessListComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    localStorage.removeItem('processListPreferences');
  });

  it('button enabled: the envelope is enabled, with its label, and opens the window with the message name', async () => {
    await open();
    expect(correlateButton().disabled).toBe(false);
    const btn = envelope();
    expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    expect(btn.title).toBe(ENVELOPE_LABEL);
    await clickEnvelope();
    expect(component.showCorrelateModal).toBe(true);
    expect(component.correlateInitialMessageName).toBe('invoiceReceived');
    expect(modal()).not.toBeNull();
  });

  it('0 running instance: the envelope is disabled with the same reason, and a click does nothing', async () => {
    await open(of(running(0)));
    expectDisabledEnvelope(NO_RUNNING);
    await expectClickDoesNothing();
  });

  it('"Checking…": the envelope is disabled with "Checking…", a click does nothing; then enabled again', async () => {
    const stats$ = new Subject<any[]>();
    await open(stats$);
    expectDisabledEnvelope(CHECKING);
    await expectClickDoesNothing();

    stats$.next(running(1));
    await settle();
    const btn = envelope();
    expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(false);
    expect(btn.title).toBe(ENVELOPE_LABEL);
    expect(correlateButton().getAttribute('title')).toBe(SCOPE_V3);
    await clickEnvelope();
    expect(modal()).not.toBeNull();
  });

  it('follows the version selector: the new diagram of a version without running instance gets disabled envelopes', async () => {
    await open();
    expect(envelope().classList.contains('bpmn-correlate-overlay--disabled')).toBe(false);
    component.selectedVersion = v1.id;
    component.onVersionChange();
    await settle();
    expectDisabledEnvelope(NO_RUNNING);
    await expectClickDoesNothing();
  });

  it('a viewer created again with the same reason (table maximized, then restored) gets disabled envelopes too', async () => {
    await open(of(running(0)));
    const first = (component as any).bpmnViewer;
    expectDisabledEnvelope(NO_RUNNING);
    component.tableMaximized = true;
    await settle();
    expect((component as any).bpmnViewer).toBeUndefined();
    component.tableMaximized = false;
    await settle();
    expect((component as any).bpmnViewer).not.toBe(first);
    expectDisabledEnvelope(NO_RUNNING);
    await expectClickDoesNothing();
  });

  it('the process view refuses the click itself too (not only the viewer)', async () => {
    await open(of(running(0)));
    const viewer = (component as any).bpmnViewer as BpmnViewerComponent;
    const spy = vi.spyOn(viewer, 'addCorrelateOverlays');
    component.onBpmnViewerReady();
    const onClick = spy.mock.calls[0][1];
    onClick('invoiceReceived', 'Receive');
    await settle();
    expect(component.showCorrelateModal).toBe(false);
    expect(modal()).toBeNull();
  });
});
