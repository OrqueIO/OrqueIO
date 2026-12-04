import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { APP_BASE_HREF, BrowserPlatformLocation, PlatformLocation } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { MigrationInstancesStepComponent } from './migration-instances-step.component';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { ProcessDefinitionService } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

/**
 * "Copy filter link" (step 3): the copied URL must start with the application base href
 * (/orqueio/app/ in production, served by the webapp SPA fallback) and carry the whole state
 * in its query string, without anything stored in localStorage.
 */
describe('MigrationInstancesStepComponent - Copy filter link', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<MigrationInstancesStepComponent>;
  let component: MigrationInstancesStepComponent;
  let writeText: ReturnType<typeof vi.fn>;
  let baseElement: HTMLBaseElement | null = null;

  const criteria: MultiValueFilter[] = [
    { field: 'businessKey', values: ['B 1&2'] },
    { field: 'stateActive', values: [] },
    { field: 'variables', values: ['amount_gt_100'] }
  ];

  async function setUp(baseHref: string | null, initialCriteria: MultiValueFilter[] = criteria): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [MigrationInstancesStepComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        ...(baseHref === null
          ? [{ provide: PlatformLocation, useClass: BrowserPlatformLocation }]
          : [{ provide: APP_BASE_HREF, useValue: baseHref }]),
        {
          provide: ProcessInstanceService,
          useValue: {
            queryRuntimeProcessInstances: vi.fn().mockReturnValue(of([])),
            queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(0)),
            queryProcessInstances: vi.fn().mockReturnValue(of([]))
          }
        },
        { provide: ProcessDefinitionService, useValue: { getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })) } },
        { provide: CockpitService, useValue: { getProcessDefinitions: vi.fn().mockReturnValue(of([])) } },
        {
          provide: TranslateService,
          useValue: { currentLang: 'en', currentLang$: new BehaviorSubject('en'), instant: (key: string) => key }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(MigrationInstancesStepComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('sourceDefinitionId', 'invoice:1:abc');
    fixture.componentRef.setInput('sourceVersion', 1);
    fixture.componentRef.setInput('targetDefinitionId', 'invoice:2:def');
    fixture.componentRef.setInput('initialCriteria', initialCriteria);
    fixture.componentRef.setInput('initialVnIgnoreCase', true);
    fixture.detectChanges();
  }

  async function copiedUrl(): Promise<URL> {
    await component.copyFilterLink();
    expect(writeText).toHaveBeenCalledTimes(1);
    return new URL(writeText.mock.calls[0][0] as string);
  }

  beforeEach(() => {
    localStorage.clear();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  afterEach(() => {
    baseElement?.remove();
    baseElement = null;
    localStorage.clear();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('production: the link starts with the application prefix /orqueio/app/', async () => {
    await setUp('/orqueio/app/');
    const url = await copiedUrl();

    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe('/orqueio/app/cockpit/processes/migration');
  });

  it('uses the <base href> written by the server when no APP_BASE_HREF is provided', async () => {
    baseElement = document.createElement('base');
    baseElement.setAttribute('href', '/engine-ctx/orqueio/app/');
    document.head.appendChild(baseElement);
    await setUp(null);
    const url = await copiedUrl();

    expect(url.pathname).toBe('/engine-ctx/orqueio/app/cockpit/processes/migration');
  });

  it('development (ng serve, base href "/"): the link is /cockpit/processes/migration', async () => {
    await setUp('/');
    const url = await copiedUrl();

    expect(url.pathname).toBe('/cockpit/processes/migration');
  });

  it('carries source, target, filter and options in the URL; no restore id', async () => {
    await setUp('/orqueio/app/');
    const url = await copiedUrl();

    expect(url.searchParams.get('source')).toBe('invoice:1:abc');
    expect(url.searchParams.get('target')).toBe('invoice:2:def');
    expect(JSON.parse(url.searchParams.get('criteria')!)).toEqual(criteria);
    expect(url.searchParams.get('vnIgnoreCase')).toBe('true');
    expect(url.searchParams.has('vvIgnoreCase')).toBe(false);
    expect(url.searchParams.has('restore')).toBe(false);
    expect(url.searchParams.get('shared')).toBe('1');
    expect(component.statusMessage()).toEqual({ type: 'success', text: 'migration.instances.linkCopied' });
  });

  it('the query string is safe for the servlet container (no raw JSON brackets or quotes)', async () => {
    await setUp('/orqueio/app/');
    await component.copyFilterLink();
    const raw = writeText.mock.calls[0][0] as string;

    expect(raw).not.toMatch(/[\[\]{}"\s]/);
  });

  it('writes nothing to localStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await setUp('/orqueio/app/');
    await component.copyFilterLink();

    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it('without filter: only source, target and the shared-link marker', async () => {
    await setUp('/orqueio/app/', []);
    component.vnIgnoreCase.set(false);
    const url = await copiedUrl();

    expect(url.pathname).toBe('/orqueio/app/cockpit/processes/migration');
    expect([...url.searchParams.keys()]).toEqual(['source', 'target', 'shared']);
  });

  it('reports a failure when the clipboard is refused', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    await setUp('/orqueio/app/');
    await component.copyFilterLink();

    expect(component.statusMessage()).toEqual({ type: 'error', text: 'migration.instances.linkCopyFailed' });
  });
});
