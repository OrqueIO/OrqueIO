import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { of, Subject } from 'rxjs';
import { ProcessListComponent } from './process-list';
import { CockpitService } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { initTestEnvironment } from '../../../../testing/test-utils';
import { evaluateHistoricQuery, FakeInstance } from '../../../../testing/fake-engine';

/**
 * "Activity IDs" filter of the instance list of a definition: the instances currently waiting in the
 * activity, the same as the runtime activityIdIn (measured on the engine for the cases a to h).
 */

function instance(c: string, state: FakeInstance['state'], activities: string[]): FakeInstance {
  return {
    id: `pi-${c}`, businessKey: `ACT-${c}`, definitionKey: 'actCriteriaTest', definitionId: 'actCriteriaTest:1', state,
    startTime: '2026-01-01T10:00:00.000+0000', endTime: state === 'COMPLETED' ? '2026-01-02T10:00:00.000+0000' : null,
    superProcessInstanceId: null, subProcessInstanceIds: [], incidents: c === 'c' ? [{ id: 'inc-c', type: 'failedJob', message: 'boom' }] : [],
    jobsRetrying: false, variables: {}, activities
  };
}

// Running executions of each case (ACT_RU_EXECUTION), as on the engine
const CASES: FakeInstance[] = [
  instance('a', 'ACTIVE', ['Task_B']),              // went through A, now waits in B
  instance('b', 'ACTIVE', ['Task_A']),              // waits in A
  instance('c', 'ACTIVE', ['Service_Fail']),        // asynchronous service task, failed job (incident)
  instance('d', 'ACTIVE', ['Task_A', 'Task_C']),    // two parallel branches
  instance('e', 'ACTIVE', ['Task_S1']),             // inside the embedded subprocess
  instance('f', 'ACTIVE', ['Task_M']),              // multi-instance activity
  instance('g', 'COMPLETED', []),                   // ended after going through A
  instance('h', 'SUSPENDED', ['Task_A'])            // suspended in A
];

// Runtime POST /process-instance with activityIdIn on the engine (ground truth of the report)
const RUNTIME_TRUTH: Array<[string, string]> = [
  ['Task_A', 'b,d,h'],
  ['Task_B', 'a'],
  ['Task_C', 'd'],
  ['Task_S1', 'e'],
  ['Sub_Embedded', ''],
  ['Task_M', 'f'],
  ['Task_M#multiInstanceBody', ''],
  ['Service_Fail', 'c'],
  ['Task_DoesNotExist', ''],
  ['Approve order', ''],
  ['Task_B, Service_Fail', 'a,c']
];

describe('Instance list of a definition: Activity IDs filter', () => {
  let component: ProcessListComponent;

  beforeEach(async () => {
    initTestEnvironment();
    await TestBed.configureTestingModule({
      imports: [ProcessListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: CockpitService, useValue: { queryProcessInstances: vi.fn(() => of([])), queryProcessInstancesCount: vi.fn(() => of(0)) } },
        { provide: NavMenuService, useValue: { setMenuItems: vi.fn(), clearMenuItems: vi.fn() } },
        { provide: ActivatedRoute, useValue: { params: new Subject().asObservable(), snapshot: { queryParams: {} } } }
      ]
    }).compileComponents();
    component = TestBed.createComponent(ProcessListComponent).componentInstance;
    component.processDefinitionKey = 'actCriteriaTest';
    component.selectedVersion = 'all';
  });

  it('sends activityIdIn (running executions), not activeActivityIdIn', () => {
    component.filters.activityIds = 'Service_Fail';
    const body = component.buildQueryBody();
    expect(body.activityIdIn).toEqual(['Service_Fail']);
    expect(body).not.toHaveProperty('activeActivityIdIn');
  });

  for (const [activityIds, expected] of RUNTIME_TRUTH) {
    it(`"${activityIds}" → ${expected || 'no instance'} (same as the runtime activityIdIn)`, () => {
      component.filters.activityIds = activityIds;
      const found = evaluateHistoricQuery(CASES, component.buildQueryBody())
        .map(i => i.businessKey.replace('ACT-', '')).sort().join(',');
      expect(found).toBe(expected);
    });
  }

  it('the ended instance g is never returned, whatever the activity', () => {
    for (const [activityIds] of RUNTIME_TRUTH) {
      component.filters.activityIds = activityIds;
      expect(evaluateHistoricQuery(CASES, component.buildQueryBody()).some(i => i.id === 'pi-g')).toBe(false);
    }
  });
});
