import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { MigrationInstancesStepComponent, InstancesStepState } from './migration-instances-step.component';
import { MigrationConfirmStepComponent } from './migration-confirm-step.component';
import { buildRuntimeProcessInstanceQuery } from './migration-query-converter.utils';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { ProcessDefinitionService } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { MigrationService } from '../../../../services/migration.service';
import { PermissionService } from '../../../../services/permission.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const en: Record<string, string> = JSON.parse(
  readFileSync(join(__dirname, '../../../../../assets/i18n/en.json'), 'utf-8')
);

/** Names of the REST parameters of POST /process-instance (engine-rest ProcessInstanceQueryDto). */
const ENGINE_PARAMETERS: Set<string> = (() => {
  const dto = readFileSync(join(__dirname,
    '../../../../../../../../engine-rest/engine-rest/src/main/java/io/orqueio/bpm/engine/rest/dto/runtime/ProcessInstanceQueryDto.java'
  ), 'utf-8');
  return new Set([...dto.matchAll(/@OrqueioQueryParam\((?:value\s*=\s*)?"([^"]+)"/g)].map(m => m[1]));
})();

interface FakeInstance {
  id: string;
  definitionId: string;
  businessKey: string;
  suspended: boolean;
  superProcessInstance?: string;
  subProcessInstance?: string;
  incidents: { id: string; type: string; message: string }[];
  activities: string[];
  variables: Record<string, unknown>;
}

const SOURCE = 'invoice:1:abc';

const INSTANCES: FakeInstance[] = Array.from({ length: 35 }, (_, i) => ({
  id: `pi-${i + 1}`,
  definitionId: SOURCE,
  businessKey: `BK-${i + 1}`,
  suspended: i >= 30,
  superProcessInstance: i === 0 ? 'parent-1' : undefined,
  subProcessInstance: i === 1 ? 'child-1' : undefined,
  incidents: i < 20 ? [{ id: `inc-${i + 1}`, type: 'failedJob', message: `boom ${i + 1}` }] : [],
  activities: [i % 2 === 0 ? 'Task_A' : 'Task_B'],
  variables: { amount: (i + 1) * 10, status: i % 3 === 0 ? 'Open' : 'closed' }
}));

function like(value: string, pattern: string, ignoreCase: boolean): boolean {
  const unescaped = pattern.replace(/\\([%_])/g, '\u0000$1');
  const regex = '^' + unescaped
    .split('')
    .map((c, i, all) => {
      if (c === '\u0000') return '';
      if (all[i - 1] === '\u0000') return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (c === '%') return '.*';
      if (c === '_') return '.';
      return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('') + '$';
  return new RegExp(regex, ignoreCase ? 'i' : '').test(value);
}

function matchesVariable(inst: FakeInstance, v: { name: string; operator: string; value: any }, valuesIgnoreCase: boolean): boolean {
  if (!(v.name in inst.variables)) return false;
  const actual = inst.variables[v.name] as any;
  const sameType = typeof actual === typeof v.value;
  const text = (x: any) => (valuesIgnoreCase && typeof x === 'string' ? x.toLowerCase() : x);
  switch (v.operator) {
    case 'eq': return sameType && text(actual) === text(v.value);
    case 'neq': return sameType && text(actual) !== text(v.value);
    case 'gt': return sameType && actual > v.value;
    case 'gteq': return sameType && actual >= v.value;
    case 'lt': return sameType && actual < v.value;
    case 'lteq': return sameType && actual <= v.value;
    case 'like': return typeof actual === 'string' && like(actual, String(v.value), valuesIgnoreCase);
    default: throw new Error(`invalid operator ${v.operator}`);
  }
}

function matches(inst: FakeInstance, q: any): boolean {
  const vic = q.variableValuesIgnoreCase === true;
  if (q.processDefinitionId && inst.definitionId !== q.processDefinitionId) return false;
  if (q.processInstanceIds && !q.processInstanceIds.includes(inst.id)) return false;
  if (q.businessKeyLike && !like(inst.businessKey, q.businessKeyLike, false)) return false;
  if (q.active && inst.suspended) return false;
  if (q.suspended && !inst.suspended) return false;
  if (q.withIncident && inst.incidents.length === 0) return false;
  if (q.incidentId && !inst.incidents.some(x => x.id === q.incidentId)) return false;
  if (q.incidentType && !inst.incidents.some(x => x.type === q.incidentType)) return false;
  if (q.incidentMessageLike && !inst.incidents.some(x => like(x.message, q.incidentMessageLike, false))) return false;
  if (q.activityIdIn && !inst.activities.some(a => q.activityIdIn.includes(a))) return false;
  if (q.superProcessInstance && inst.superProcessInstance !== q.superProcessInstance) return false;
  if (q.subProcessInstance && inst.subProcessInstance !== q.subProcessInstance) return false;
  for (const v of q.variables ?? []) {
    if (!matchesVariable(inst, v, vic)) return false;
  }
  for (const group of q.orQueries ?? []) {
    const groupIc = group.variableValuesIgnoreCase === true;
    if (!(group.variables ?? []).some((v: any) => matchesVariable(inst, v, groupIc))) return false;
  }
  return true;
}

const engine = {
  list: (q: any) => INSTANCES.filter(i => matches(i, q)),
  count: (q: any) => INSTANCES.filter(i => matches(i, q)).length
};

// ---------------------------------------------------------------------------------------------
// Every criterion of the "Add criteria" menu of step 3, with the REST parameter it must set
// ---------------------------------------------------------------------------------------------

interface CriterionCase {
  field: string;
  label: string;
  pill: MultiValueFilter;
  expected: Record<string, unknown>;
  /** A value that matches no instance. */
  nonExisting?: MultiValueFilter;
  /** Number of the 35 instances the pill keeps. */
  matching: number;
}

const CASES: CriterionCase[] = [
  {
    field: 'instanceId', label: en['cockpit.processes.filters.instanceId'],
    pill: { field: 'instanceId', values: ['pi-3', 'pi-4'] },
    expected: { processInstanceIds: ['pi-3', 'pi-4'] },
    nonExisting: { field: 'instanceId', values: ['does-not-exist'] }, matching: 2
  },
  {
    field: 'businessKey', label: en['cockpit.processes.filters.businessKey'],
    pill: { field: 'businessKey', values: ['BK-1'] },
    expected: { businessKeyLike: '%BK-1%' },
    nonExisting: { field: 'businessKey', values: ['nope'] }, matching: 11
  },
  {
    field: 'superProcessInstanceId', label: en['cockpit.processes.filters.superProcessInstanceId'],
    pill: { field: 'superProcessInstanceId', values: ['parent-1'] },
    expected: { superProcessInstance: 'parent-1' },
    nonExisting: { field: 'superProcessInstanceId', values: ['dsdsdsd'] }, matching: 1
  },
  {
    field: 'subProcessInstanceId', label: en['cockpit.processes.filters.subProcessInstanceId'],
    pill: { field: 'subProcessInstanceId', values: ['child-1'] },
    expected: { subProcessInstance: 'child-1' },
    nonExisting: { field: 'subProcessInstanceId', values: ['sdd'] }, matching: 1
  },
  {
    field: 'stateActive', label: en['cockpit.processes.filters.stateActive'],
    pill: { field: 'stateActive', values: [] }, expected: { active: true }, matching: 30
  },
  {
    field: 'stateSuspended', label: en['cockpit.processes.filters.stateSuspended'],
    pill: { field: 'stateSuspended', values: [] }, expected: { suspended: true }, matching: 5
  },
  {
    field: 'withIncidents', label: en['cockpit.processes.filters.withIncidents'],
    pill: { field: 'withIncidents', values: [] }, expected: { withIncident: true }, matching: 20
  },
  {
    field: 'incidentId', label: en['cockpit.processes.filters.incidentId'],
    pill: { field: 'incidentId', values: ['inc-7'] }, expected: { incidentId: 'inc-7' },
    nonExisting: { field: 'incidentId', values: ['inc-404'] }, matching: 1
  },
  {
    field: 'incidentType', label: en['cockpit.processes.filters.incidentType'],
    pill: { field: 'incidentType', values: ['failedJob'] }, expected: { incidentType: 'failedJob' },
    nonExisting: { field: 'incidentType', values: ['failedExternalTask'] }, matching: 20
  },
  {
    field: 'incidentMessage', label: en['cockpit.processes.filters.incidentMessage'],
    pill: { field: 'incidentMessage', values: ['boom 1'] }, expected: { incidentMessageLike: '%boom 1%' },
    nonExisting: { field: 'incidentMessage', values: ['no such message'] }, matching: 11
  },
  {
    field: 'activityId', label: en['cockpit.processes.filters.activityId'],
    pill: { field: 'activityId', values: ['Task_B'] }, expected: { activityIdIn: ['Task_B'] },
    nonExisting: { field: 'activityId', values: ['Task_Z'] }, matching: 17
  },
  {
    field: 'variables', label: en['cockpit.processes.filters.variable'],
    pill: { field: 'variables', values: [], variableLines: [{ variableName: 'amount', variableOperator: 'gt', values: ['300'] }] },
    expected: { variables: [{ name: 'amount', operator: 'gt', value: 300 }] },
    nonExisting: { field: 'variables', values: [], variableLines: [{ variableName: 'amount', variableOperator: 'gt', values: ['100000'] }] },
    matching: 5
  }
];

describe('Migration step 3: every criterion filters the table, the Query mode and the execution', () => {
  beforeAll(() => { initTestEnvironment(); });

  let instancesService: {
    queryRuntimeProcessInstances: ReturnType<typeof vi.fn>;
    queryRuntimeProcessInstancesCount: ReturnType<typeof vi.fn>;
    queryProcessInstances: ReturnType<typeof vi.fn>;
  };
  let step: ComponentFixture<MigrationInstancesStepComponent>;

  beforeEach(async () => {
    instancesService = {
      queryRuntimeProcessInstances: vi.fn((q: any, first = 0, max = 100) =>
        of(engine.list(q).slice(first, first + max).map(i => ({ id: i.id, definitionId: i.definitionId, businessKey: i.businessKey, suspended: i.suspended })))),
      queryRuntimeProcessInstancesCount: vi.fn((q: any) => of(engine.count(q))),
      queryProcessInstances: vi.fn().mockReturnValue(of([]))
    };

    await TestBed.configureTestingModule({
      imports: [MigrationInstancesStepComponent, MigrationConfirmStepComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ProcessInstanceService, useValue: instancesService },
        { provide: ProcessDefinitionService, useValue: { getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })) } },
        { provide: CockpitService, useValue: { getProcessDefinitions: vi.fn().mockReturnValue(of([])) } },
        { provide: MigrationService, useValue: { validateMigrationPlan: vi.fn().mockReturnValue(of({ instructionReports: [] })) } },
        { provide: PermissionService, useValue: { checkAuthorization: vi.fn().mockReturnValue(of(true)) } },
        {
          provide: TranslateService,
          useValue: {
            currentLang: 'en', currentLang$: new BehaviorSubject('en'), locale: 'en',
            instant: (k: string, params?: Record<string, string>) =>
              Object.entries(params ?? {}).reduce((t, [n, v]) => t.replace(`{{${n}}}`, v), en[k] ?? k)
          }
        }
      ]
    }).compileComponents();

    step = TestBed.createComponent(MigrationInstancesStepComponent);
    step.componentRef.setInput('sourceDefinitionId', SOURCE);
    step.componentRef.setInput('sourceVersion', 1);
    step.componentRef.setInput('targetDefinitionId', 'invoice:2:def');
    step.detectChanges();
  });

  afterEach(() => {
    step.destroy();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  // ---------- helpers ----------

  function applyFilter(criteria: MultiValueFilter[], vnIgnoreCase = false, vvIgnoreCase = false): void {
    step.componentInstance.onFilterChange({ criteria, vnIgnoreCase, vvIgnoreCase });
    step.detectChanges();
  }

  const lastTableQuery = () => instancesService.queryRuntimeProcessInstances.mock.calls.at(-1)![0];
  const lastCountQuery = () => instancesService.queryRuntimeProcessInstancesCount.mock.calls.at(-1)![0];

  /**
   * Query mode: the state handed to the confirm step by "Next". With 0 instances "Next" is
   * disabled; the state is then read from "Back", which emits the same object.
   */
  function queryModeState(): InstancesStepState {
    let emitted: InstancesStepState | null = null;
    step.componentInstance.onModeChange('query');
    if (step.componentInstance.totalCount() > 0) {
      step.componentInstance.next.subscribe(s => emitted = s);
      step.componentInstance.onNextClick();
    } else {
      expect(step.componentInstance.isPrimaryButtonDisabled()).toBe(true);
      step.componentInstance.back.subscribe(s => emitted = s);
      step.componentInstance.onBackClick();
    }
    expect(emitted).not.toBeNull();
    return emitted!;
  }

  /** Confirm step fed with that state: verified count and payload of /migration/executeAsync. */
  function confirmStep(state: InstancesStepState): MigrationConfirmStepComponent {
    const confirm = TestBed.createComponent(MigrationConfirmStepComponent);
    confirm.componentRef.setInput('migrationPlan', {
      sourceProcessDefinitionId: SOURCE,
      targetProcessDefinitionId: 'invoice:2:def',
      instructions: [{ sourceActivityIds: ['Task_A'], targetActivityIds: ['Task_A'] }]
    });
    confirm.componentRef.setInput('instancesState', state);
    confirm.detectChanges();
    return confirm.componentInstance;
  }

  // ---------- tests ----------

  it('the test covers exactly the criteria of the "Add criteria" menu of step 3', () => {
    const toggle = step.nativeElement.querySelector('.btn-add-criteria') as HTMLButtonElement;
    toggle.click();
    step.detectChanges();
    const offered = Array.from(step.nativeElement.querySelectorAll('.criteria-dropdown .criteria-option-name') as NodeListOf<HTMLElement>)
      .map(el => el.textContent!.trim());

    expect(offered.sort()).toEqual(CASES.map(c => c.label).sort());
  });

  it('the converter only sends parameters the engine knows (an unknown one is silently ignored)', () => {
    expect(ENGINE_PARAMETERS.has('superProcessInstance')).toBe(true);
    const all = buildRuntimeProcessInstanceQuery(CASES.map(c => c.pill), SOURCE, {
      variableNamesIgnoreCase: true, variableValuesIgnoreCase: true
    });
    for (const key of Object.keys(all)) {
      expect(ENGINE_PARAMETERS, `unknown REST parameter "${key}"`).toContain(key);
    }
  });

  describe.each(CASES)('$field', (c) => {
    it(`(a) table, (b) Query mode and (c) execution all send ${Object.keys(c.expected).join(', ')}`, () => {
      applyFilter([c.pill]);

      // (a) Instances mode: list and count of the table
      expect(lastTableQuery()).toEqual(expect.objectContaining({ processDefinitionId: SOURCE, ...c.expected }));
      expect(lastCountQuery()).toEqual(expect.objectContaining(c.expected));
      expect(step.componentInstance.totalCount()).toBe(c.matching);

      // (b) Query mode: the count shown and the query handed to the confirm step
      const state = queryModeState();
      expect(state.mode).toBe('query');
      expect(state.totalCount).toBe(c.matching);
      expect(state.processInstanceQuery).toEqual(lastTableQuery());

      // (c) Execution: same query, and the confirm step counts the same instances
      const confirm = confirmStep(state);
      const payload = confirm.executionPayload();
      expect(payload.processInstanceIds).toBeUndefined();
      expect(payload.processInstanceQuery).toEqual(state.processInstanceQuery);
      expect(payload.processInstanceQuery).toEqual(expect.objectContaining({ processDefinitionId: SOURCE, ...c.expected }));
      expect(lastCountQuery()).toEqual(payload.processInstanceQuery);
      expect(confirm.verifiedCount()).toBe(state.totalCount);
      expect(confirm.countMismatch()).toBe(false);
    });

    if (c.nonExisting) {
      it('a value that does not exist gives 0 instances (table, Query mode and execution)', () => {
        applyFilter([c.nonExisting!]);
        expect(step.componentInstance.totalCount()).toBe(0);
        expect(step.componentInstance.instances()).toEqual([]);

        const state = queryModeState();
        expect(state.totalCount).toBe(0);
        expect(engine.count(confirmStep(state).executionPayload().processInstanceQuery)).toBe(0);
      });
    }
  });

  it('reported case: Active instances + Incident Type failedJob + Parent ID dsdsdsd + Sub-Instance ID sdd -> 0 instances', () => {
    applyFilter([
      { field: 'stateActive', values: [] },
      { field: 'incidentType', values: ['failedJob'] },
      { field: 'superProcessInstanceId', values: ['dsdsdsd'] },
      { field: 'subProcessInstanceId', values: ['sdd'] }
    ]);

    expect(lastTableQuery()).toEqual({
      processDefinitionId: SOURCE,
      active: true,
      incidentType: 'failedJob',
      superProcessInstance: 'dsdsdsd',
      subProcessInstance: 'sdd'
    });
    expect(step.componentInstance.totalCount()).toBe(0);
    expect(step.componentInstance.instances()).toEqual([]);

    const state = queryModeState();
    expect(state.totalCount).toBe(0);
    const payload = confirmStep(state).executionPayload();
    expect(payload.processInstanceQuery).toEqual(lastTableQuery());
    expect(engine.count(payload.processInstanceQuery)).toBe(0);
  });

  it('several values of a variable line are alternatives (OR group), like in Search Instances', () => {
    applyFilter([{
      field: 'variables', values: [],
      variableLines: [{ variableName: 'amount', variableOperator: 'eq', values: ['10', '350'] }]
    }]);

    expect(lastTableQuery().orQueries).toEqual([{
      variables: [{ name: 'amount', operator: 'eq', value: 10 }, { name: 'amount', operator: 'eq', value: 350 }]
    }]);
    expect(step.componentInstance.totalCount()).toBe(2);
    expect(confirmStep(queryModeState()).executionPayload().processInstanceQuery).toEqual(lastTableQuery());
  });

  it('the "ignore case" options are sent in the three paths', () => {
    applyFilter([{
      field: 'variables', values: [],
      variableLines: [{ variableName: 'status', variableOperator: 'eq', values: ['OPEN'] }]
    }], true, true);

    expect(lastTableQuery()).toEqual(expect.objectContaining({ variableNamesIgnoreCase: true, variableValuesIgnoreCase: true }));
    expect(step.componentInstance.totalCount()).toBe(12);
    const state = queryModeState();
    expect(state.vvIgnoreCase).toBe(true);
    const confirm = confirmStep(state);
    expect(confirm.executionPayload().processInstanceQuery).toEqual(lastTableQuery());
    expect(confirm.verifiedCount()).toBe(12);
  });

  it('business key: the step offers a single value (text field, no multi-value chips)', () => {
    const toggle = step.nativeElement.querySelector('.btn-add-criteria') as HTMLButtonElement;
    toggle.click();
    step.detectChanges();
    const option = Array.from(step.nativeElement.querySelectorAll('.criteria-option') as NodeListOf<HTMLButtonElement>)
      .find(b => b.textContent!.includes(en['cockpit.processes.filters.businessKey']))!;
    option.click();
    step.detectChanges();

    expect(step.nativeElement.querySelector('[data-testid="single-value-input"]')).not.toBeNull();
    expect(step.nativeElement.querySelector('app-multi-value-chip-input')).toBeNull();
  });

  it('a link with several business keys keeps the first one and says the others were ignored', () => {
    const fixture = TestBed.createComponent(MigrationInstancesStepComponent);
    fixture.componentRef.setInput('sourceDefinitionId', SOURCE);
    fixture.componentRef.setInput('sourceVersion', 1);
    fixture.componentRef.setInput('targetDefinitionId', 'invoice:2:def');
    fixture.componentRef.setInput('initialCriteria', [{ field: 'businessKey', values: ['BK-2', 'BK-3'] }]);
    fixture.detectChanges();

    expect(fixture.componentInstance.filterCriteria()).toEqual([{ field: 'businessKey', values: ['BK-2'] }]);
    expect(fixture.componentInstance.statusMessage()?.text).toContain('Business Key (BK-3)');
    expect(fixture.componentInstance.totalCount()).toBe(11); // BK-2 and BK-20..BK-29 (contains)
    fixture.destroy();
  });
});
