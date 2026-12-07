import 'zone.js';
import 'zone.js/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { BatchOperationsWizardComponent } from './batch-operations-wizard';
import { MultiValueFilter } from '../../../../services/cockpit.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { createFakeEngine, FakeEngine, FakeInstance, FakeState, selectedByExecution } from '../../../../testing/fake-engine';

/**
 * Query mode: the execution request must select exactly the instances the list shows.
 *
 * The real wizard runs against an in-memory engine that evaluates historic and runtime queries
 * (unknown fields are ignored, as the engine ignores them). For every process instance operation
 * and every criterion the filter panel offers it, the spec loads the list, continues, executes,
 * and compares the instances the execution request selects with the listed ones.
 */

const STATES: FakeState[] = ['ACTIVE', 'SUSPENDED', 'COMPLETED', 'EXTERNALLY_TERMINATED', 'INTERNALLY_TERMINATED'];
const UNFINISHED: FakeState[] = ['ACTIVE', 'SUSPENDED'];
const FINISHED: FakeState[] = ['COMPLETED', 'EXTERNALLY_TERMINATED', 'INTERNALLY_TERMINATED'];

/** Four instances per state (k = 0..3) with different attributes, and one instance of another process. */
function dataset(): FakeInstance[] {
  const list: FakeInstance[] = [];
  for (const s of STATES) {
    const finished = FINISHED.includes(s);
    for (let k = 0; k < 4; k++) {
      list.push({
        id: `${s.toLowerCase()}-${k}`,
        businessKey: k === 3 ? `ORD_3-${s}` : k === 1 ? `ORD%3-${s}` : `ORD-${k}-${s}`,
        definitionKey: k % 2 === 0 ? 'procA' : 'procB',
        definitionId: k % 2 === 0 ? 'procA:1' : k === 1 ? 'procB:1' : 'procB:2',
        state: s,
        startTime: `2026-0${k + 1}-01T10:00:00.000+0000`,
        endTime: finished ? `2026-0${k + 1}-11T10:00:00.000+0000` : null,
        superProcessInstanceId: k === 0 ? 'super-1' : null,
        subProcessInstanceIds: k === 1 ? ['sub-1'] : [],
        incidents: k === 0 ? [{ id: `inc-${s}-0`, type: 'failedJob', message: 'Timeout calling billing, Other-failure retry' }]
          : k === 2 ? [{ id: `inc-${s}-2`, type: 'custom', message: 'Other_failure' }] : [],
        jobsRetrying: k === 1,
        variables: { customer: `cust-${k}`, amount: k * 10, due: { type: 'Date', value: `2026-0${k + 1}-15T10:00:00.000+0100` } },
        activities: finished ? [] : [['Task_A'], ['Task_A', 'Task_C'], ['Task_B'], ['Service_Fail']][k]
      });
    }
  }
  list.push({
    id: 'other-0', businessKey: 'OTHER-0', definitionKey: 'procOther', definitionId: 'procOther:1', state: 'ACTIVE',
    startTime: '2026-05-01T10:00:00.000+0000', endTime: null, superProcessInstanceId: null, subProcessInstanceIds: [],
    incidents: [], jobsRetrying: false, variables: {}, activities: ['Task_A']
  });
  return list;
}

interface OpDef {
  id: string;
  /** States of the instances the operation applies to. */
  states: FakeState[];
  narrowing?: 'running' | 'finished';
  stateCriterion?: boolean;
  finishedDates?: boolean;
  activity?: boolean;
  jobsRetrying?: boolean;
  prepare?: (c: BatchOperationsWizardComponent) => void;
}

const OPS: OpDef[] = [
  { id: 'suspend', states: ['ACTIVE'], activity: true, jobsRetrying: true },
  { id: 'activate', states: ['SUSPENDED'], activity: true, jobsRetrying: true },
  { id: 'delete-running', states: UNFINISHED, narrowing: 'running', activity: true, jobsRetrying: true },
  { id: 'delete-finished', states: FINISHED, narrowing: 'finished', finishedDates: true },
  { id: 'set-retries-jobs', states: UNFINISHED, narrowing: 'running', activity: true, jobsRetrying: true },
  { id: 'set-retries-external', states: UNFINISHED, narrowing: 'running', activity: true },
  {
    id: 'set-variables', states: UNFINISHED, narrowing: 'running', activity: true, jobsRetrying: true,
    prepare: c => { c.variableDefinitions = [{ name: 'note', type: 'String', value: 'x' } as any]; }
  },
  {
    id: 'correlate', states: UNFINISHED, narrowing: 'running', activity: true, jobsRetrying: true,
    prepare: c => { c.correlateMessageName = 'msg'; }
  },
  { id: 'removal-time-process', states: STATES, stateCriterion: true, finishedDates: true, activity: true, jobsRetrying: true }
];

interface CriterionDef {
  name: string;
  applies?: (op: OpDef) => boolean;
  criteria: (op: OpDef) => MultiValueFilter[];
  /** Independent definition of the instances the criterion selects. */
  matches: (i: FakeInstance, op: OpDef) => boolean;
}

const lower = (s: FakeState) => s.toLowerCase();

const CRITERIA: CriterionDef[] = [
  { name: 'Business Key', criteria: () => [{ field: 'businessKey', values: ['ORD-0-'] }], matches: i => i.businessKey.includes('ORD-0-') },
  { name: 'Business Key, 2 values', criteria: () => [{ field: 'businessKey', values: ['ORD-0-', 'ORD-2-'] }], matches: i => i.businessKey.includes('ORD-0-') || i.businessKey.includes('ORD-2-') },
  { name: 'Business Key with "_"', criteria: () => [{ field: 'businessKey', values: ['ORD_'] }], matches: i => i.businessKey.includes('ORD_') },
  { name: 'Business Key with "%"', criteria: () => [{ field: 'businessKey', values: ['RD%3'] }], matches: i => i.businessKey.includes('RD%3') },
  { name: 'Instance ID', criteria: op => [{ field: 'instanceId', values: [`${lower(op.states[0])}-1`] }], matches: (i, op) => i.id === `${lower(op.states[0])}-1` },
  { name: 'Instance ID, 2 values', criteria: op => [{ field: 'instanceId', values: [`${lower(op.states[0])}-1`, `${lower(op.states[0])}-2`] }], matches: (i, op) => [`${lower(op.states[0])}-1`, `${lower(op.states[0])}-2`].includes(i.id) },
  { name: 'Process definition (key)', criteria: () => [{ field: 'processDefinition', values: ['procA'] }], matches: i => i.definitionKey === 'procA' },
  { name: 'Process definition (version)', criteria: () => [{ field: 'processDefinition', values: ['procB'], processDefinitionIds: ['procB:2'] }], matches: i => i.definitionId === 'procB:2' },
  { name: 'Started after', criteria: () => [{ field: 'startedAfter', values: ['2026-02-15T00:00:00.000+0000'] }], matches: i => i.startTime >= '2026-02-15' },
  { name: 'Started before', criteria: () => [{ field: 'startedBefore', values: ['2026-02-15T00:00:00.000+0000'] }], matches: i => i.startTime < '2026-02-15' },
  { name: 'Finished after', applies: op => !!op.finishedDates, criteria: () => [{ field: 'finishedAfter', values: ['2026-02-20T00:00:00.000+0000'] }], matches: i => !!i.endTime && i.endTime >= '2026-02-20' },
  { name: 'Finished before', applies: op => !!op.finishedDates, criteria: () => [{ field: 'finishedBefore', values: ['2026-02-20T00:00:00.000+0000'] }], matches: i => !!i.endTime && i.endTime < '2026-02-20' },
  { name: 'Parent instance ID', criteria: () => [{ field: 'superProcessInstanceId', values: ['super-1'] }], matches: i => i.superProcessInstanceId === 'super-1' },
  { name: 'Sub-instance ID', criteria: () => [{ field: 'subProcessInstanceId', values: ['sub-1'] }], matches: i => i.subProcessInstanceIds.includes('sub-1') },
  { name: 'Incident ID', criteria: op => [{ field: 'incidentId', values: [`inc-${op.states[0]}-0`] }], matches: (i, op) => i.incidents.some(x => x.id === `inc-${op.states[0]}-0`) },
  { name: 'Incident ID, 2 values', criteria: op => [{ field: 'incidentId', values: [`inc-${op.states[0]}-0`, `inc-${op.states[0]}-2`] }], matches: (i, op) => i.incidents.some(x => x.id === `inc-${op.states[0]}-0` || x.id === `inc-${op.states[0]}-2`) },
  { name: 'Incident type', criteria: () => [{ field: 'incidentType', values: ['custom'] }], matches: i => i.incidents.some(x => x.type === 'custom') },
  { name: 'Incident message with "_"', criteria: () => [{ field: 'incidentMessage', values: ['Other_f'] }], matches: i => i.incidents.some(x => x.message.includes('Other_f')) },
  { name: 'Incident message', criteria: () => [{ field: 'incidentMessage', values: ['Timeout'] }], matches: i => i.incidents.some(x => x.message.includes('Timeout')) },
  { name: 'Activity ID', applies: op => !!op.activity, criteria: () => [{ field: 'activityId', values: ['Task_A'] }], matches: i => i.activities.includes('Task_A') },
  { name: 'Activity ID, 2 values', applies: op => !!op.activity, criteria: () => [{ field: 'activityId', values: ['Task_B', 'Service_Fail'] }], matches: i => i.activities.includes('Task_B') || i.activities.includes('Service_Fail') },
  {
    name: 'Activity ID + process definition', applies: op => !!op.activity,
    criteria: () => [{ field: 'processDefinition', values: ['procA'] }, { field: 'activityId', values: ['Task_A'] }],
    matches: i => i.definitionKey === 'procA' && i.activities.includes('Task_A')
  },
  { name: 'Variable (text)', criteria: () => [{ field: 'variables', values: [], variableLines: [{ variableName: 'customer', variableOperator: 'eq', values: ['cust-2'] }] as any }], matches: i => i.variables['customer'] === 'cust-2' },
  { name: 'Variable (date)', criteria: () => [{ field: 'variables', values: [], variableLines: [{ variableName: 'due', variableOperator: 'gt', values: ['2026-02-20T00:00:00.000+0000'] }] as any }], matches: i => !!i.variables['due'] && Date.parse((i.variables['due'] as any).value.replace('+0100', '+01:00')) > Date.parse('2026-02-20T00:00:00.000Z') },
  { name: 'Variable (number)', criteria: () => [{ field: 'variables', values: [], variableLines: [{ variableName: 'amount', variableOperator: 'eq', values: ['20'] }] as any }], matches: i => i.variables['amount'] === 20 },
  { name: 'Variable, 2 values', criteria: () => [{ field: 'variables', values: [], variableLines: [{ variableName: 'customer', variableOperator: 'eq', values: ['cust-1', 'cust-2'] }] as any }], matches: i => i.variables['customer'] === 'cust-1' || i.variables['customer'] === 'cust-2' },
  { name: 'With incidents', criteria: () => [{ field: 'withIncidents', values: [] }], matches: i => i.incidents.length > 0 },
  { name: 'With jobs retrying', applies: op => !!op.jobsRetrying, criteria: () => [{ field: 'withJobsRetrying', values: [] }], matches: i => i.jobsRetrying },
  { name: 'Active only', applies: op => op.narrowing === 'running', criteria: () => [{ field: 'stateActive', values: [] }], matches: i => i.state === 'ACTIVE' },
  { name: 'Suspended only', applies: op => op.narrowing === 'running', criteria: () => [{ field: 'stateSuspended', values: [] }], matches: i => i.state === 'SUSPENDED' },
  { name: 'Completed only', applies: op => op.narrowing === 'finished', criteria: () => [{ field: 'stateCompleted' as any, values: [] }], matches: i => i.state === 'COMPLETED' },
  { name: 'Terminated only', applies: op => op.narrowing === 'finished', criteria: () => [{ field: 'stateTerminated' as any, values: [] }], matches: i => i.state === 'EXTERNALLY_TERMINATED' || i.state === 'INTERNALLY_TERMINATED' },
  { name: 'State', applies: op => !!op.stateCriterion, criteria: () => [{ field: 'state', values: ['completed'] }], matches: i => i.state === 'COMPLETED' },
  { name: 'State, 2 values', applies: op => !!op.stateCriterion, criteria: () => [{ field: 'state', values: ['active', 'completed'] }], matches: i => i.state === 'ACTIVE' || i.state === 'COMPLETED' },
  { name: 'State terminated', applies: op => !!op.stateCriterion, criteria: () => [{ field: 'state', values: ['terminated'] }], matches: i => i.state === 'EXTERNALLY_TERMINATED' || i.state === 'INTERNALLY_TERMINATED' }
];

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0));
};

describe('Batch operations, Query mode: the execution selects exactly the listed instances', () => {
  let engine: FakeEngine;
  let component: BatchOperationsWizardComponent;

  beforeEach(async () => {
    initTestEnvironment();
    engine = createFakeEngine(dataset());
    await TestBed.configureTestingModule({
      imports: [BatchOperationsWizardComponent],
      providers: [provideHttpClient(withInterceptors([engine.interceptor])), provideRouter([])]
    }).compileComponents();
    (TestBed.inject(TranslateService) as any).translations = { en: {} };
    try { sessionStorage.clear(); } catch { /* ignore */ }
    const fixture = TestBed.createComponent(BatchOperationsWizardComponent);
    component = fixture.componentInstance;
    component.ngOnInit();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  async function listFor(op: OpDef, criteria: MultiValueFilter[]): Promise<{ ids: string[]; total: number }> {
    component.onOperationSelect(op.id);
    component.setMode('query');
    op.prepare?.(component);
    component.instancesPageSize = 1000;
    component.onFilterChange({ criteria, vnIgnoreCase: false, vvIgnoreCase: false } as any);
    await settle();
    return { ids: component.instances.map(i => i.id).sort(), total: component.instancesTotal };
  }

  /**
   * Continues, executes, and returns the instances the sent requests select (as each endpoint reads
   * them), the requests shown in "Technical details" and the requests sent.
   */
  async function executeQuery(): Promise<{ selected: string[]; shown: unknown[]; sent: unknown[] }> {
    component.continue();
    await settle();
    const shown = component.confirmRequests.map(r => ({ endpoint: r.endpoint.replace(/^POST .*\/engine\/default/, ''), payload: JSON.parse(r.payload) }));
    component.execute();
    await settle();
    const selected = new Set<string>();
    for (const e of engine.executions) selectedByExecution(engine.instances, e.body, e.path).forEach(i => selected.add(i.id));
    return {
      selected: [...selected].sort(),
      shown,
      // As sent on the wire (undefined fields dropped)
      sent: engine.executions.map(e => ({ endpoint: e.path, payload: JSON.parse(JSON.stringify(e.body)) }))
    };
  }

  for (const op of OPS) {
    describe(op.id, () => {
      for (const c of CRITERIA.filter(x => !x.applies || x.applies(op))) {
        it(`${op.id} × ${c.name}`, async () => {
          const expected = engine.instances.filter(i => op.states.includes(i.state) && c.matches(i, op)).map(i => i.id).sort();
          const scope = engine.instances.filter(i => op.states.includes(i.state));
          // The criterion really filters: some instances expected, fewer than without it
          expect(expected.length).toBeGreaterThan(0);
          expect(expected.length).toBeLessThan(scope.length);

          const listed = await listFor(op, c.criteria(op));
          const { selected, shown, sent } = await executeQuery();
          expect(engine.executions.length).toBeGreaterThan(0);
          expect.soft(listed.ids, 'list').toEqual(expected);
          expect.soft(listed.total, 'count').toBe(expected.length);
          expect.soft(selected, 'execution').toEqual(expected);
          // "Technical details" shows exactly what is sent, request by request
          expect.soft(sent, 'preview').toEqual(shown);
          // Native queries: never a list of IDs frozen at Continue (only an Instance ID criterion gives IDs)
          for (const request of sent as Array<{ payload: any }>) {
            const query = request.payload.historicProcessInstanceQuery;
            expect.soft(query, 'native query').toBeDefined();
            if (!c.criteria(op).some(f => f.field === 'instanceId')) expect.soft(query?.processInstanceIds, 'no frozen IDs').toBeUndefined();
          }
        });
      }
    });
  }
});
