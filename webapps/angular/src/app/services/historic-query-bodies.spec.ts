import { describe, it, expect, vi } from 'vitest';
import { HttpClient } from '@angular/common/http';
import { lastValueFrom, of } from 'rxjs';
import { CockpitService, MultiValueFilter } from './cockpit.service';
import { DashboardService } from './dashboard.service';
import { ProcessDefinitionService } from './process-definition.service';
import { ProcessInstanceService } from './process-instance.service';
import { DecisionService } from './decision.service';
import { DeploymentService } from './deployment.service';
import { historicQueryPlan, intersectionBody, withoutSorting } from './historic-query-bodies';

/**
 * historicQueryPlan must return exactly the bodies the instance list (global search) sends:
 * the batch operations execute these bodies, so any difference would act on other instances.
 */

function bodiesSentBySearch(filters: MultiValueFilter[], vn = false, vv = false): Promise<Record<string, unknown>[]> {
  const sent: Record<string, unknown>[] = [];
  const service = new CockpitService(
    {} as HttpClient, {} as DashboardService, {} as ProcessDefinitionService,
    {
      queryProcessInstances: vi.fn((body: Record<string, unknown>) => { sent.push(body); return of([]); })
    } as unknown as ProcessInstanceService,
    {} as DecisionService, {} as DeploymentService
  );
  return lastValueFrom(service.searchProcessInstancesGlobal(filters, vn, vv, 0, 10)).then(() => sent);
}

const variables = (name: string, values: string[], operator: 'eq' | 'like' = 'eq'): MultiValueFilter =>
  ({ field: 'variables', values: [], variableLines: [{ variableName: name, variableOperator: operator, values }] } as any);

const CASES: Array<[string, MultiValueFilter[], boolean?, boolean?]> = [
  ['no criteria', []],
  ['one business key', [{ field: 'businessKey', values: ['ORD-1'] }]],
  ['two business keys', [{ field: 'businessKey', values: ['ORD-1', 'ORD_2'] }]],
  ['two instance IDs', [{ field: 'instanceId', values: ['a', 'b'] }]],
  ['one state', [{ field: 'state', values: ['completed'] }]],
  ['active and suspended (one native flag)', [{ field: 'state', values: ['active', 'suspended'] }]],
  ['completed and terminated (one native flag)', [{ field: 'state', values: ['completed', 'terminated'] }]],
  ['terminated (two bodies)', [{ field: 'state', values: ['terminated'] }]],
  ['active and completed (one body per state)', [{ field: 'state', values: ['active', 'completed'] }]],
  ['every state (no state filter)', [{ field: 'state', values: ['active', 'suspended', 'completed', 'terminated'] }]],
  ['definition key and version', [{ field: 'processDefinition', values: ['p'], processDefinitionIds: ['p:2'] }]],
  ['dates', [{ field: 'startedAfter', values: ['2026-01-01T00:00:00.000+0000'] }, { field: 'finishedBefore', values: ['2026-02-01T00:00:00.000+0000'] }]],
  ['parent and sub-instance', [{ field: 'superProcessInstanceId', values: ['s'] }, { field: 'subProcessInstanceId', values: ['c'] }]],
  ['incidents', [{ field: 'withIncidents', values: [] }, { field: 'incidentType', values: ['failedJob'] }, { field: 'incidentMessage', values: ['boom'] }]],
  ['jobs retrying', [{ field: 'withJobsRetrying', values: [] }]],
  ['typed variable', [variables('amount', ['20'])]],
  ['variable with two values', [variables('customer', ['a', 'b'])]],
  ['variable like, ignore case', [variables('customer', ['abc'], 'like')], true, true],
  ['two business keys, two states', [{ field: 'businessKey', values: ['A', 'B'] }, { field: 'state', values: ['active', 'completed'] }]],
];

describe('historicQueryPlan: the bodies of the instance list', () => {
  for (const [name, filters, vn, vv] of CASES) {
    it(name, async () => {
      const sent = await bodiesSentBySearch(filters, vn, vv);
      const plan = historicQueryPlan(filters, vn, vv);
      expect(plan.bodies).toEqual(sent);
    });
  }

  it('one native query, except several business keys (one query each)', () => {
    expect(historicQueryPlan([{ field: 'state', values: ['terminated'] }]).bodies).toHaveLength(1);
    expect(historicQueryPlan([{ field: 'state', values: ['active', 'completed'] }, variables('c', ['a', 'b'])]).bodies).toHaveLength(1);
    expect(historicQueryPlan([{ field: 'businessKey', values: ['A', 'B'] }, { field: 'state', values: ['active', 'completed'] }]).bodies).toHaveLength(2);
  });

  it('Activity ID and Incident ID are native (activityIdIn, incidentIdIn), with every value', () => {
    const [body] = historicQueryPlan([{ field: 'activityId', values: ['Task_A', 'Task_B'] }, { field: 'incidentId', values: ['i1', 'i2'] }]).bodies;
    expect(withoutSorting(body)).toEqual({ activityIdIn: ['Task_A', 'Task_B'], incidentIdIn: ['i1', 'i2'] });
  });

  it('several states and several values of a variable: OR groups, the state kept in the query', () => {
    const [body] = historicQueryPlan([
      { field: 'state', values: ['active', 'terminated'] }, variables('customer', ['a', 'b']), variables('amount', ['20'])
    ]).bodies;
    expect(withoutSorting(body)).toEqual({
      variables: [{ name: 'amount', operator: 'eq', value: 20 }],
      orQueries: [
        { variables: [{ name: 'customer', operator: 'eq', value: 'a' }, { name: 'customer', operator: 'eq', value: 'b' }] },
        { active: true, externallyTerminated: true, internallyTerminated: true }
      ]
    });
  });

  it('the incident message is escaped for LIKE (% and _ are literal)', () => {
    const [body] = historicQueryPlan([{ field: 'incidentMessage', values: ['50%_done'] }]).bodies;
    expect(body['incidentMessageLike']).toBe('%50\\%\\_done%');
  });

  it('intersection of business keys: the other keys as extra AND groups', () => {
    const { bodies } = historicQueryPlan([{ field: 'businessKey', values: ['A', 'B', 'C'] }, { field: 'state', values: ['active', 'completed'] }]);
    expect(intersectionBody(bodies, [0, 2])).toEqual({
      processInstanceBusinessKeyLike: '%A%',
      orQueries: [{ active: true, completed: true }, { processInstanceBusinessKeyLike: '%C%' }]
    });
  });

  it('a business key is escaped for LIKE (% and _ are literal)', () => {
    const [body] = historicQueryPlan([{ field: 'businessKey', values: ['ORD_1%'] }]).bodies;
    expect(body['processInstanceBusinessKeyLike']).toBe('%ORD\\_1\\%%');
  });
});
