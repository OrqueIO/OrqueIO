import 'zone.js';
import 'zone.js/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { lastValueFrom } from 'rxjs';
import { CockpitService, MultiValueFilter } from './cockpit.service';
import { initTestEnvironment } from '../testing/test-utils';
import { createFakeEngine, FakeEngine, FakeInstance, FakeState } from '../testing/fake-engine';

/**
 * Instance list and count of the global search (used by Search Instances and the batch operations):
 * one native query (OR groups for several states and several values of a variable), one /count,
 * and an exact count of distinct instances in every case, also above 2000 instances and with
 * several business keys that overlap.
 */

function instance(id: string, overrides: Partial<FakeInstance> = {}): FakeInstance {
  return {
    id, businessKey: `BK-${id}`, definitionKey: 'proc', definitionId: 'proc:1', state: 'ACTIVE',
    startTime: '2026-01-01T10:00:00.000+0100', endTime: null, superProcessInstanceId: null,
    subProcessInstanceIds: [], incidents: [], jobsRetrying: false, variables: {}, activities: [],
    ...overrides
  };
}

const variables = (name: string, values: string[]): MultiValueFilter =>
  ({ field: 'variables', values: [], variableLines: [{ variableName: name, variableOperator: 'eq', values }] } as any);

describe('CockpitService: native queries of the instance list', () => {
  let engine: FakeEngine;
  let service: CockpitService;

  function setUp(instances: FakeInstance[]): void {
    initTestEnvironment();
    engine = createFakeEngine(instances);
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([engine.interceptor]))] });
    service = TestBed.inject(CockpitService);
  }

  afterEach(() => TestBed.resetTestingModule());

  const listRequests = () => engine.requests.filter(r => r.path === '/history/process-instance');
  const countRequests = () => engine.requests.filter(r => r.path === '/history/process-instance/count');

  describe('several states and several values of a variable', () => {
    beforeEach(() => {
      const states: FakeState[] = ['ACTIVE', 'SUSPENDED', 'COMPLETED', 'EXTERNALLY_TERMINATED', 'INTERNALLY_TERMINATED'];
      setUp(states.flatMap((state, s) => [0, 1, 2].map(k => instance(`${state}-${k}`, {
        state, endTime: s >= 2 ? '2026-02-01T10:00:00.000+0100' : null,
        startTime: `2026-01-0${k + 1}T10:00:00.000+0100`, variables: { customer: `c${k}` }
      }))));
    });

    it('active + completed, two customers: one list request, one /count, the distinct instances', async () => {
      const filters: MultiValueFilter[] = [{ field: 'state', values: ['active', 'completed'] }, variables('customer', ['c0', 'c2'])];
      const list = await lastValueFrom(service.searchProcessInstancesGlobal(filters, false, false, 0, 50));
      const count = await lastValueFrom(service.searchProcessInstancesGlobalCount(filters));

      expect(list.map(i => i.id).sort()).toEqual(['ACTIVE-0', 'ACTIVE-2', 'COMPLETED-0', 'COMPLETED-2']);
      expect(count).toBe(4);
      expect(listRequests()).toHaveLength(1);
      expect(countRequests()).toHaveLength(1);
      expect(countRequests()[0].body).toEqual({
        orQueries: [
          { variables: [{ name: 'customer', operator: 'eq', value: 'c0' }, { name: 'customer', operator: 'eq', value: 'c2' }] },
          { active: true, completed: true }
        ]
      });
    });

    it('terminated: one OR group, externally or internally', async () => {
      const count = await lastValueFrom(service.searchProcessInstancesGlobalCount([{ field: 'state', values: ['terminated'] }]));
      expect(count).toBe(6);
      expect(countRequests()).toHaveLength(1);
      expect(countRequests()[0].body).toEqual({ orQueries: [{ externallyTerminated: true, internallyTerminated: true }] });
    });

    it('active + suspended keeps the native unfinished flag; every state: no state criterion', async () => {
      expect(await lastValueFrom(service.searchProcessInstancesGlobalCount([{ field: 'state', values: ['active', 'suspended'] }]))).toBe(6);
      expect(countRequests()[0].body).toEqual({ unfinished: true });
      expect(await lastValueFrom(service.searchProcessInstancesGlobalCount([{ field: 'state', values: ['active', 'suspended', 'completed', 'terminated'] }]))).toBe(15);
      expect(countRequests()[1].body).toEqual({});
    });
  });

  it('more than 2000 instances: one /count, exact', async () => {
    setUp(Array.from({ length: 2500 }, (_, i) => instance(`p${i}`, { variables: { customer: i % 2 ? 'odd' : 'even' } })));
    const count = await lastValueFrom(service.searchProcessInstancesGlobalCount([
      { field: 'state', values: ['active', 'completed'] }, variables('customer', ['odd', 'even'])
    ]));
    expect(count).toBe(2500);
    expect(countRequests()).toHaveLength(1);
  });

  describe('several business keys (one query each)', () => {
    it('overlapping keys: distinct count by intersections counted natively, overlap reported', async () => {
      // "ORD" matches the three instances, "ORD-1" only the first one
      setUp([instance('a', { businessKey: 'ORD-1' }), instance('b', { businessKey: 'ORD-2' }), instance('c', { businessKey: 'ORD-3', state: 'COMPLETED', endTime: '2026-02-01T10:00:00.000+0100' })]);
      const filters: MultiValueFilter[] = [{ field: 'businessKey', values: ['ORD', 'ORD-1'] }, { field: 'state', values: ['active', 'completed'] }];
      const selection = await lastValueFrom(service.countSelection(filters));

      expect(selection).toEqual({ count: 3, overlapping: true });
      // 2 keys + their intersection: no instance list is fetched to count
      expect(countRequests()).toHaveLength(3);
      expect(listRequests()).toHaveLength(0);
      expect(countRequests()[2].body).toEqual({
        processInstanceBusinessKeyLike: '%ORD%',
        orQueries: [{ active: true, completed: true }, { processInstanceBusinessKeyLike: '%ORD-1%' }]
      });
    });

    it('3 keys that do not overlap, 3000 instances: exact count (sum), no overlap, 3 + 3 count requests', async () => {
      setUp(Array.from({ length: 3000 }, (_, i) => instance(`p${i}`, { businessKey: ['AA', 'BB', 'CC'][i % 3] + `-${i}` })));
      const selection = await lastValueFrom(service.countSelection([{ field: 'businessKey', values: ['AA-', 'BB-', 'CC-'] }]));

      expect(selection).toEqual({ count: 3000, overlapping: false });
      expect(countRequests()).toHaveLength(6);
    });

    it('a version filter is kept in every query; page 2 is the right slice of the merged list', async () => {
      setUp(Array.from({ length: 6 }, (_, i) => instance(`p${i}`, {
        businessKey: i % 2 ? `X-${i}` : `Y-${i}`, startTime: `2026-01-0${i + 1}T10:00:00.000+0100`,
        definitionId: i === 5 ? 'proc:2' : 'proc:1'
      })));
      const filters: MultiValueFilter[] = [{ field: 'businessKey', values: ['X-', 'Y-'] }, { field: 'processDefinition', values: ['proc'], processDefinitionIds: ['proc:1'] }];
      const page2 = await lastValueFrom(service.searchProcessInstancesGlobal(filters, false, false, 2, 2));

      expect(listRequests().every(r => JSON.stringify(r.body.processDefinitionIdIn) === '["proc:1"]')).toBe(true);
      // proc:1 instances by start time desc: p4, p3, p2, p1, p0 → page 2 (size 2) = p2, p1
      expect(page2.map(i => i.id)).toEqual(['p2', 'p1']);
    });
  });
});
