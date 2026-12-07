import 'zone.js';
import 'zone.js/testing';
import { describe, it, expect, afterEach } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { BatchOperationsWizardComponent } from './batch-operations-wizard';
import { MultiValueFilter } from '../../../../services/cockpit.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { createFakeEngine, FakeEngine, FakeInstance, selectedByExecution } from '../../../../testing/fake-engine';

/**
 * Query mode: the operation applies to the instances matching the criteria when it runs. The
 * queries are native (never IDs frozen at Continue); the number is counted again just before
 * sending, and the user confirms again when it changed; nothing is sent for 0 instances; several
 * batches are all shown, also when one fails.
 */

function instance(id: string, overrides: Partial<FakeInstance> = {}): FakeInstance {
  return {
    id, businessKey: `BK-${id}`, definitionKey: 'procA', definitionId: 'procA:1', state: 'ACTIVE',
    startTime: '2026-01-01T10:00:00.000+0000', endTime: null, superProcessInstanceId: null,
    subProcessInstanceIds: [], incidents: [], jobsRetrying: false, variables: {}, activities: ['Task_A'],
    ...overrides
  };
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0));
};

describe('Batch operations, Query mode at execution time', () => {
  let engine: FakeEngine;
  let fixture: ComponentFixture<BatchOperationsWizardComponent>;
  let component: BatchOperationsWizardComponent;

  async function mount(instances: FakeInstance[]): Promise<void> {
    initTestEnvironment();
    engine = createFakeEngine(instances);
    await TestBed.configureTestingModule({
      imports: [BatchOperationsWizardComponent],
      providers: [provideHttpClient(withInterceptors([engine.interceptor])), provideRouter([])]
    }).compileComponents();
    (TestBed.inject(TranslateService) as any).translations = { en: {} };
    try { sessionStorage.clear(); } catch { /* ignore */ }
    fixture = TestBed.createComponent(BatchOperationsWizardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  async function select(operation: string, criteria: MultiValueFilter[]): Promise<void> {
    component.onOperationSelect(operation);
    component.setMode('query');
    component.instancesPageSize = 1000;
    await settle();
    engine.requests.length = 0;
    component.onFilterChange({ criteria, vnIgnoreCase: false, vvIgnoreCase: false } as any);
    await settle();
  }

  async function continueAndExecute(): Promise<void> {
    component.continue();
    await settle();
    component.execute();
    await settle();
  }

  const el = (testId: string) => fixture.nativeElement.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
  const text = (testId: string) => (el(testId)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const sentTo = () => engine.executions.map(e => ({ path: e.path, selected: selectedByExecution(engine.instances, e.body, e.path).map(i => i.id).sort() }));

  afterEach(() => TestBed.resetTestingModule());

  it('the list and its count: one list request and one /count (native query, no resolution request)', async () => {
    await mount(['a', 'b', 'c'].map(id => instance(id)).concat(instance('d', { activities: ['Task_B'] })));
    await select('delete-running', [{ field: 'activityId', values: ['Task_A'] }]);

    expect(component.instancesTotal).toBe(3);
    const instanceRequests = engine.requests.filter(r => r.path.includes('process-instance'));
    expect(instanceRequests.map(r => r.path)).toEqual(['/history/process-instance', '/history/process-instance/count']);
    expect(instanceRequests[1].body).toEqual({ unfinished: true, activityIdIn: ['Task_A'] });
  });

  it('the count changed before Execute: nothing sent, the new number shown; a second confirmation runs on it', async () => {
    await mount(['a', 'b', 'c', 'd'].map(id => instance(id)));
    await select('suspend', [{ field: 'activityId', values: ['Task_A'] }]);
    component.continue();
    await settle();
    fixture.detectChanges();
    expect(text('batch-query-runs-at-execution')).toContain('cockpit.batchOps.confirm.queryRunsAtExecution');

    // Another user suspends "a" after the confirmation step was shown
    engine.instances.find(i => i.id === 'a')!.state = 'SUSPENDED';
    component.execute();
    await settle();
    fixture.detectChanges();
    expect(engine.executions).toHaveLength(0);
    expect(component.queryCheck).toEqual({ kind: 'mismatch', expected: 4, actual: 3 });
    expect(text('batch-query-check')).toContain('cockpit.batchOps.confirm.countMismatch');

    component.execute();
    await settle();
    // The query is native: the engine selects the active instances at the time it runs
    expect(sentTo()).toEqual([{ path: '/process-instance/suspended-async', selected: ['b', 'c', 'd'] }]);
    expect(engine.executions[0].body.historicProcessInstanceQuery).toEqual({ active: true, unfinished: true, activityIdIn: ['Task_A'] });
  });

  it('the recount fails: nothing sent', async () => {
    await mount([instance('a')]);
    await select('delete-running', []);
    component.continue();
    await settle();
    engine.failPaths = [/^\/history\/process-instance\/count$/];
    component.execute();
    await settle();
    expect(engine.executions).toHaveLength(0);
    expect(component.queryCheck).toEqual({ kind: 'failed' });
  });

  it('0 instance: the execute button is disabled, a message is shown, nothing is sent', async () => {
    await mount([instance('a', { activities: ['Task_B'] })]);
    await select('delete-running', [{ field: 'activityId', values: ['Task_A'] }]);
    expect(component.instancesTotal).toBe(0);
    component.continue();
    await settle();
    fixture.detectChanges();

    const button = el('batch-execute-query') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(text('batch-query-no-instances')).toContain('cockpit.batchOps.confirm.noInstances');
    engine.requests.length = 0;
    component.execute();
    await settle();
    expect(engine.requests).toHaveLength(0);
    expect(engine.executions).toHaveLength(0);
  });

  it('the count drops to 0 before Execute: nothing sent', async () => {
    await mount([instance('a')]);
    await select('suspend', []);
    component.continue();
    await settle();
    engine.instances[0].state = 'SUSPENDED';
    component.execute();
    await settle();
    expect(engine.executions).toHaveLength(0);
    expect(component.queryCheck).toEqual({ kind: 'empty' });
  });

  it('Delete running sends the historic query to delete-historic-query-based', async () => {
    await mount([instance('a'), instance('b', { activities: ['Task_B'] })]);
    await select('delete-running', [{ field: 'activityId', values: ['Task_A'] }]);
    await continueAndExecute();
    expect(sentTo()).toEqual([{ path: '/process-instance/delete-historic-query-based', selected: ['a'] }]);
    expect(component.confirmEndpoint).toContain('/process-instance/delete-historic-query-based');
  });

  describe('two business keys', () => {
    const DATA = () => [
      instance('k1', { businessKey: 'ORDER-1' }), instance('k2', { businessKey: 'ORDER-2' }),
      instance('x', { businessKey: 'INVOICE-9' })
    ];

    it('"Technical details" shows each request with its endpoint; both batches are created and listed', async () => {
      await mount(DATA());
      await select('suspend', [{ field: 'businessKey', values: ['ORDER-1', 'ORDER-2'] }]);
      component.continue();
      await settle();
      component.toggleTechnicalDetails();
      fixture.detectChanges();

      expect(component.confirmRequests).toHaveLength(2);
      const blocks = fixture.nativeElement.querySelectorAll('[data-testid="batch-tech-request"]');
      expect(blocks).toHaveLength(2);
      expect(blocks[0].textContent).toContain('/process-instance/suspended-async');
      expect(blocks[0].textContent).toContain('%ORDER-1%');
      expect(blocks[1].textContent).toContain('%ORDER-2%');

      component.execute();
      await settle();
      fixture.detectChanges();
      expect(sentTo()).toEqual([
        { path: '/process-instance/suspended-async', selected: ['k1'] },
        { path: '/process-instance/suspended-async', selected: ['k2'] }
      ]);
      expect(component.batchIds).toEqual(['batch-1', 'batch-2']);
      expect(text('batch-results-ids')).toContain('batch-1');
      expect(text('batch-results-ids')).toContain('batch-2');
    });

    it('one of the batches fails: the created one is listed, the remaining request is not sent', async () => {
      await mount(DATA());
      await select('suspend', [{ field: 'businessKey', values: ['ORDER-1', 'ORDER-2'] }]);
      component.continue();
      await settle();
      // Same count at Execute, but ORDER-2 matches nothing any more: the engine refuses its request
      engine.instances.find(i => i.id === 'k2')!.businessKey = 'ARCHIVED-2';
      engine.instances.push(instance('k3', { businessKey: 'ORDER-1b' }));
      component.execute();
      await settle();
      fixture.detectChanges();

      expect(component.batchIds).toEqual(['batch-1']);
      expect(component.batchPartialFailure).toBe(true);
      expect(text('batch-results-partial')).toContain('cockpit.batchOps.results.partialFailure');
      expect(text('batch-results-partial')).toContain('batch-1');
    });

    it('a third request is not sent after a failure', async () => {
      await mount([...DATA(), instance('k4', { businessKey: 'ORDER-4' })]);
      await select('suspend', [{ field: 'businessKey', values: ['ORDER-1', 'ORDER-2', 'ORDER-4'] }]);
      component.continue();
      await settle();
      engine.instances.find(i => i.id === 'k2')!.businessKey = 'ARCHIVED-2';
      engine.instances.push(instance('k5', { businessKey: 'ORDER-4b' }));
      engine.requests.length = 0;
      component.execute();
      await settle();

      const sent = engine.requests.filter(r => r.path === '/process-instance/suspended-async');
      expect(sent).toHaveLength(2);
      expect(component.batchIds).toEqual(['batch-1']);
    });

    it('keys that match the same instances: Query mode refuses the selection (no batch can target an instance twice)', async () => {
      await mount(DATA());
      await select('suspend', [{ field: 'businessKey', values: ['ORDER', 'ORDER-1'] }]);
      expect(component.instancesTotal).toBe(2);
      component.continue();
      await settle();
      fixture.detectChanges();
      expect(component.currentStep).toBe(1);
      expect(component.selectionIssue).toBe('overlap');
      expect(text('batch-selection-issue')).toContain('cockpit.batchOps.selection.overlap');
    });

    it('an instance of the list is suspended before Execute: neither Suspend nor Delete running (active only) targets it', async () => {
      for (const [operation, extra] of [['suspend', []], ['delete-running', [{ field: 'stateActive', values: [] }]]] as const) {
        await mount(DATA());
        await select(operation, [{ field: 'businessKey', values: ['ORDER-1', 'ORDER-2'] }, ...extra as MultiValueFilter[]]);
        expect(component.instancesTotal).toBe(2);
        component.continue();
        await settle();
        engine.instances.find(i => i.id === 'k2')!.state = 'SUSPENDED';

        component.execute();
        await settle();
        expect(engine.executions).toHaveLength(0);
        expect(component.queryCheck).toEqual({ kind: 'mismatch', expected: 2, actual: 1 });

        // Confirmed again: only the active instance is targeted (the request for ORDER-2 is refused, empty)
        component.execute();
        await settle();
        const selected = sentTo().flatMap(s => s.selected);
        expect(selected).toEqual(['k1']);
        TestBed.resetTestingModule();
      }
    });
  });
});
