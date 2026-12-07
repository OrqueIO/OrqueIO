/**
 * Test: Set removal time (processes) batch operation
 *
 * Covers:
 * - buildHistoricQueryForBatch: state criterion mapping for all states
 * - execute(): payload construction for all modes (absolute/cleared/calculated)
 * - execute(): multi-batch logic for multiple states and "terminated"
 * - Consistency between displayed instances and batch queries
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of, forkJoin } from 'rxjs';
import { BatchOperationsWizardComponent } from './batch-operations-wizard';
import { MultiValueFilter } from '../../../../services/cockpit.service';



import { anyInstance, executionQueryOf, wizard } from '../../../../testing/batch-wizard-harness';
function getLockedFilterState(selectedOperationId: string): string | null {
  const desc = Object.getOwnPropertyDescriptor(BatchOperationsWizardComponent.prototype, 'lockedFilterState');
  return desc?.get?.call({ selectedOperationId }) as string | null;
}

function buildQuery(
  selectedOperationId: string,
  filterCriteria: MultiValueFilter[]
): Record<string, unknown> {
  const stub = {
    selectedOperationId,
    filterCriteria,
    vnIgnoreCase: false,
    vvIgnoreCase: false,
    lockedFilterState: getLockedFilterState(selectedOperationId)
  };
  return executionQueryOf(stub);
}

describe('BatchOperationsWizardComponent — removal-time-process: buildHistoricQueryForBatch state mapping', () => {

  it('single state: active → active=true, unfinished=true', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'state', values: ['active'] }
    ]);

    expect(result['active']).toBe(true);
    expect(result['unfinished']).toBe(true);
    expect(result['suspended']).toBeUndefined();
    expect(result['completed']).toBeUndefined();
    expect(result['finished']).toBeUndefined();
  });

  it('single state: suspended → suspended=true, unfinished=true', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'state', values: ['suspended'] }
    ]);

    expect(result['suspended']).toBe(true);
    expect(result['unfinished']).toBe(true);
    expect(result['active']).toBeUndefined();
    expect(result['completed']).toBeUndefined();
    expect(result['finished']).toBeUndefined();
  });

  it('single state: completed → completed=true, finished=true', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'state', values: ['completed'] }
    ]);

    expect(result['completed']).toBe(true);
    expect(result['finished']).toBe(true);
    expect(result['active']).toBeUndefined();
    expect(result['suspended']).toBeUndefined();
    expect(result['unfinished']).toBeUndefined();
  });

  it('single state: terminated → one query: externally OR internally terminated (as the list)', () => {
    const result = buildQuery('removal-time-process', [{ field: 'state', values: ['terminated'] }]);
    expect(result).toEqual({ orQueries: [{ externallyTerminated: true, internallyTerminated: true }] });
  });


  it('no state criterion → no state restrictions in query', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'processDefinition', values: ['invoice'] }
    ]);

    expect(result['active']).toBeUndefined();
    expect(result['suspended']).toBeUndefined();
    expect(result['completed']).toBeUndefined();
    expect(result['finished']).toBeUndefined();
    expect(result['unfinished']).toBeUndefined();
    expect(result['processDefinitionKeyIn']).toEqual(['invoice']);
  });

  it('active + suspended in one pill → one query with the native unfinished flag', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'state', values: ['active', 'suspended'] }
    ]);
    expect(result).toEqual({ unfinished: true });
  });

  it('state + processDefinition → both criteria applied', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'state', values: ['active'] },
      { field: 'processDefinition', values: ['invoice', 'order'] }
    ]);

    expect(result['active']).toBe(true);
    expect(result['unfinished']).toBe(true);
    expect(result['processDefinitionKeyIn']).toEqual(['invoice', 'order']);
  });

  it('state + businessKey → both criteria applied', () => {
    const result = buildQuery('removal-time-process', [
      { field: 'state', values: ['completed'] },
      { field: 'businessKey', values: ['BK-001'] }
    ]);

    expect(result['completed']).toBe(true);
    expect(result['finished']).toBe(true);
    expect(result['processInstanceBusinessKeyLike']).toBe('%BK-001%');
  });
});

describe('BatchOperationsWizardComponent — removal-time-process: execute() payload construction', () => {

  let component: BatchOperationsWizardComponent;
  let mockProcessInstanceService: any;

  beforeEach(() => {
    mockProcessInstanceService = {
      setRemovalTimeAsync: vi.fn().mockReturnValue(of({ id: 'batch-123' }))
    };

    component = Object.create(BatchOperationsWizardComponent.prototype);
    component.processInstanceService = mockProcessInstanceService;
    component.selectedOperationId = 'removal-time-process';
    component.mode = 'instances';
    component.selectedIds = new Set(['pi-1', 'pi-2']);
    component.filterCriteria = [];
    component.removalTimeMode = 'cleared';
    component.removalTimeAbsoluteDate = '';
    component.removalTimeHierarchical = false;
    component.removalTimeUpdateInChunks = false;
    component.destroyRef = { onDestroy: vi.fn() };
    component.cdr = { markForCheck: vi.fn() };
  });

  it('Instances mode + cleared → clearedRemovalTime=true', async () => {
    component.removalTimeMode = 'cleared';

    component.execute();

    await new Promise(resolve => setTimeout(resolve, 20));

    expect(mockProcessInstanceService.setRemovalTimeAsync).toHaveBeenCalledTimes(1);
    const payload = mockProcessInstanceService.setRemovalTimeAsync.mock.calls[0][0];

    expect(payload.historicProcessInstanceIds).toEqual(['pi-1', 'pi-2']);
    expect(payload.clearedRemovalTime).toBe(true);
    expect(payload.calculatedRemovalTime).toBeUndefined();
    expect(payload.absoluteRemovalTime).toBeUndefined();
    expect(payload.hierarchical).toBeUndefined();
    expect(payload.updateInChunks).toBeUndefined();
  });

  it('Instances mode + calculated → calculatedRemovalTime=true', async () => {
    component.removalTimeMode = 'calculated';

    component.execute();

    await new Promise(resolve => setTimeout(resolve, 20));

    const payload = mockProcessInstanceService.setRemovalTimeAsync.mock.calls[0][0];

    expect(payload.calculatedRemovalTime).toBe(true);
    expect(payload.clearedRemovalTime).toBeUndefined();
    expect(payload.absoluteRemovalTime).toBeUndefined();
  });

  it('Instances mode + absolute → absoluteRemovalTime with ISO8601 date', async () => {
    component.removalTimeMode = 'absolute';
    component.removalTimeAbsoluteDate = '2027-12-31T23:59:59.999+00:00';

    component.execute();

    await new Promise(resolve => setTimeout(resolve, 20));

    const payload = mockProcessInstanceService.setRemovalTimeAsync.mock.calls[0][0];

    expect(payload.absoluteRemovalTime).toBeDefined();
    expect(payload.absoluteRemovalTime).toContain('2027-12-31');
    expect(payload.clearedRemovalTime).toBeUndefined();
    expect(payload.calculatedRemovalTime).toBeUndefined();
  });

  it('hierarchical=true → hierarchical in payload', async () => {
    component.removalTimeHierarchical = true;

    component.execute();

    await new Promise(resolve => setTimeout(resolve, 20));

    const payload = mockProcessInstanceService.setRemovalTimeAsync.mock.calls[0][0];
    expect(payload.hierarchical).toBe(true);
  });

  it('updateInChunks=true → updateInChunks in payload', async () => {
    component.removalTimeUpdateInChunks = true;

    component.execute();

    await new Promise(resolve => setTimeout(resolve, 20));

    const payload = mockProcessInstanceService.setRemovalTimeAsync.mock.calls[0][0];
    expect(payload.updateInChunks).toBe(true);
  });
});

/** Query mode: Continue resolves the list's queries; Execute recounts them, then sends one batch per query. */
function executeQuery(component: any): void {
  component.resolvedBatchQueries = component.historicQueryPlanForBatch().bodies;
  component.instancesTotal = component.resolvedBatchQueries.length;
  component.processInstanceService.countHistoricProcessInstances = vi.fn(() => of(1));
  component.execute();
}

describe('BatchOperationsWizardComponent — removal-time-process: Query mode execution (real wizard, in-memory engine)', () => {
  const ended = '2026-02-01T10:00:00.000+0000';
  const INSTANCES = () => [
    anyInstance('active', { definitionKey: 'invoice' }),
    anyInstance('suspended', { definitionKey: 'invoice', state: 'SUSPENDED' }),
    anyInstance('completed', { definitionKey: 'invoice', state: 'COMPLETED', endTime: ended }),
    anyInstance('external', { definitionKey: 'invoice', state: 'EXTERNALLY_TERMINATED', endTime: ended }),
    anyInstance('internal', { definitionKey: 'invoice', state: 'INTERNALLY_TERMINATED', endTime: ended }),
    anyInstance('other', { definitionKey: 'order' })
  ];
  const runWith = (states: string[]) => wizard({
    operation: 'removal-time-process',
    criteria: [{ field: 'state', values: states }, { field: 'processDefinition', values: ['invoice'] }],
    instances: INSTANCES(),
    setup: c => { c.removalTimeMode = 'calculated'; }
  }).continue().execute().sent();

  it('Query mode + single state → one native query (no ids)', () => {
    const sent = runWith(['active']);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.historicProcessInstanceIds).toBeUndefined();
    expect(sent[0].body.historicProcessInstanceQuery).toEqual({ active: true, unfinished: true, processDefinitionKeyIn: ['invoice'] });
    expect(sent[0].selected).toEqual(['active']);
  });

  it('Query mode + active and suspended → one batch on the unfinished instances', () => {
    const sent = runWith(['active', 'suspended']);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.historicProcessInstanceQuery).toEqual({ unfinished: true, processDefinitionKeyIn: ['invoice'] });
    expect(sent[0].selected).toEqual(['active', 'suspended']);
  });

  it('Query mode + "terminated" → one batch: externally OR internally terminated', () => {
    const sent = runWith(['terminated']);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.historicProcessInstanceQuery).toEqual({
      processDefinitionKeyIn: ['invoice'], orQueries: [{ externallyTerminated: true, internallyTerminated: true }]
    });
    expect(sent[0].selected).toEqual(['external', 'internal']);
  });

  it('Query mode + 3 states (active + completed + terminated) → one batch with the states in an OR group', () => {
    const sent = runWith(['active', 'completed', 'terminated']);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.historicProcessInstanceQuery.orQueries).toEqual([
      { active: true, completed: true, externallyTerminated: true, internallyTerminated: true }
    ]);
    expect(sent[0].selected).toEqual(['active', 'completed', 'external', 'internal']);
    expect(sent[0].body.calculatedRemovalTime).toBe(true);
  });

  it('Instances mode → 1 batch with the selected ids', () => {
    const run = wizard({ operation: 'removal-time-process', mode: 'instances', instances: INSTANCES(), setup: c => { c.removalTimeMode = 'calculated'; } });
    run.component.selectedIds = new Set(['active', 'completed']);
    const sent = run.continue().execute().sent();
    expect(sent).toHaveLength(1);
    expect(sent[0].body.historicProcessInstanceIds).toEqual(['active', 'completed']);
  });
});

describe('BatchOperationsWizardComponent — removal-time-process: consistency checks', () => {

  it('buildDisplayStatePill returns generic state pill for removal-time-process', () => {
    const component = Object.create(BatchOperationsWizardComponent.prototype);
    component.selectedOperationId = 'removal-time-process';

    const filterCriteria: MultiValueFilter[] = [
      { field: 'state', values: ['active', 'suspended'] },
      { field: 'processDefinition', values: ['invoice'] }
    ];

    const result = component.buildDisplayStatePill('removal-time-process', filterCriteria);

    expect(result).toBeDefined();
    expect(result?.field).toBe('state');
    expect(result?.values).toEqual(['active', 'suspended']);
  });

  it('buildDisplayStatePill returns null when no state criterion', () => {
    const component = Object.create(BatchOperationsWizardComponent.prototype);
    component.selectedOperationId = 'removal-time-process';

    const filterCriteria: MultiValueFilter[] = [
      { field: 'processDefinition', values: ['invoice'] }
    ];

    const result = component.buildDisplayStatePill('removal-time-process', filterCriteria);

    expect(result).toBeNull();
  });

  it('buildDisplayStatePill returns active state pill for suspend operation', () => {
    const component = Object.create(BatchOperationsWizardComponent.prototype);

    const filterCriteria: MultiValueFilter[] = [];

    const result = component.buildDisplayStatePill('suspend', filterCriteria);

    expect(result).toBeDefined();
    expect(result?.field).toBe('state');
    expect(result?.values).toEqual(['active']);
  });
});
