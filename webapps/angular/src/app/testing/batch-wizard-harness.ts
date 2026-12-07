import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { BatchOperationsWizardComponent } from '../components/cockpit/cockpit-batch/batch-operations-wizard/batch-operations-wizard';
import { MultiValueFilter } from '../services/cockpit.service';
import { TranslateService } from '../i18n/translate.service';
import { initTestEnvironment } from './test-utils';
import { createFakeEngine, FakeEngine, FakeInstance, selectedByExecution } from './fake-engine';


export interface WizardOptions {
  operation: string;
  mode?: 'instances' | 'query';
  criteria?: MultiValueFilter[];
  vnIgnoreCase?: boolean;
  vvIgnoreCase?: boolean;
  instances?: FakeInstance[];
  setup?: (component: BatchOperationsWizardComponent) => void;
}

export interface WizardRun {
  component: BatchOperationsWizardComponent;
  engine: FakeEngine;
  continue(): WizardRun;
  execute(): WizardRun;
  sent(): Array<{ path: string; body: any; selected: string[] }>;
}

export function anyInstance(id: string, overrides: Partial<FakeInstance> = {}): FakeInstance {
  return {
    id, businessKey: `BK-${id}`, definitionKey: 'proc', definitionId: 'proc:1', state: 'ACTIVE',
    startTime: '2026-01-01T10:00:00.000+0000', endTime: null, superProcessInstanceId: null,
    subProcessInstanceIds: [], incidents: [], jobsRetrying: false, variables: {}, activities: [],
    ...overrides
  };
}

export function wizard(options: WizardOptions): WizardRun {
  initTestEnvironment();
  TestBed.resetTestingModule();
  const engine = createFakeEngine(options.instances ?? []);
  TestBed.configureTestingModule({
    imports: [BatchOperationsWizardComponent],
    providers: [provideHttpClient(withInterceptors([engine.interceptor])), provideRouter([])]
  });
  (TestBed.inject(TranslateService) as any).translations = { en: {} };
  try { sessionStorage.clear(); } catch { /* ignore */ }
  const fixture = TestBed.createComponent(BatchOperationsWizardComponent);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  component.onOperationSelect(options.operation);
  component.setMode(options.mode ?? 'query');
  component.instancesPageSize = 1000;
  component.onFilterChange({
    criteria: options.criteria ?? [],
    vnIgnoreCase: options.vnIgnoreCase ?? false,
    vvIgnoreCase: options.vvIgnoreCase ?? false
  } as any);
  options.setup?.(component);
  const run: WizardRun = {
    component,
    engine,
    continue: () => { component.continue(); return run; },
    execute: () => { component.execute(); return run; },
    sent: () => engine.executions.map(e => ({
      path: e.path, body: e.body, selected: selectedByExecution(engine.instances, e.body, e.path).map(i => i.id).sort()
    }))
  };
  return run;
}

export function executionQueryOf(stub: { selectedOperationId: string; filterCriteria: MultiValueFilter[]; vnIgnoreCase?: boolean; vvIgnoreCase?: boolean }): Record<string, unknown> {
  const run = wizard({
    operation: stub.selectedOperationId, criteria: stub.filterCriteria,
    vnIgnoreCase: stub.vnIgnoreCase, vvIgnoreCase: stub.vvIgnoreCase,
    setup: c => { if (c.selectedOperationId === 'set-variables') c.variableDefinitions = [{ name: 'v', type: 'String', value: 'x' } as any]; }
  }).continue();
  const queries = run.component.resolvedBatchQueries ?? [];
  if (queries.length !== 1) throw new Error(`expected one query, got ${queries.length}`);
  return queries[0];
}

const PROCESS_QUERY_OPERATIONS = new Set([
  'suspend', 'activate', 'delete-running', 'delete-finished', 'set-retries-jobs', 'set-retries-external',
  'set-variables', 'correlate', 'removal-time-process'
]);

function accessorOf(name: string): PropertyDescriptor | undefined {
  return Object.getOwnPropertyDescriptor(BatchOperationsWizardComponent.prototype, name);
}

export function componentFor(stub: Record<string, any>, instances: FakeInstance[] = []): BatchOperationsWizardComponent {
  const mode = stub['mode'] ?? 'instances';
  const handled = new Set(['selectedOperationId', 'mode', 'filterCriteria', 'vnIgnoreCase', 'vvIgnoreCase']);
  const run = wizard({
    operation: stub['selectedOperationId'],
    mode,
    criteria: stub['filterCriteria'] ?? [],
    vnIgnoreCase: stub['vnIgnoreCase'] ?? false,
    vvIgnoreCase: stub['vvIgnoreCase'] ?? false,
    instances,
    setup: component => {
      for (const [key, value] of Object.entries(stub)) {
        const accessor = accessorOf(key);
        if (handled.has(key) || typeof value === 'function' || accessor?.get || accessor?.set) continue;
        (component as any)[key] = value;
      }
    }
  });
  if (mode === 'query' && PROCESS_QUERY_OPERATIONS.has(stub['selectedOperationId'])) run.continue();
  return run.component;
}
