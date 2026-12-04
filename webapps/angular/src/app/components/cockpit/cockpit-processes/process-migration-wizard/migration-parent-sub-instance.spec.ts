import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { MigrationInstancesStepComponent, InstancesStepState } from './migration-instances-step.component';
import { MigrationConfirmStepComponent } from './migration-confirm-step.component';
import { InstanceFilterPanelComponent } from '../../../../shared/instance-filter-panel/instance-filter-panel';
import { CockpitService } from '../../../../services/cockpit.service';
import { ProcessDefinitionService } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { MigrationService } from '../../../../services/migration.service';
import { PermissionService } from '../../../../services/permission.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const I18N_DIR = join(__dirname, '../../../../../assets/i18n');
const load = (lang: string): Record<string, string> => JSON.parse(readFileSync(join(I18N_DIR, `${lang}.json`), 'utf-8'));
const en = load('en');

// Real instances of the dev server (CallingCallActivity v3 calls CallActivity v2)
const PARENT = '6027b1a9-ef42-11f1-baff-d49390563542';
const CHILD = '6027ffcd-ef42-11f1-baff-d49390563542';
const PARENT_DEF = 'CallingCallActivity:3:600e8409-ef42-11f1-baff-d49390563542';
const CHILD_DEF = 'CallActivity:2:60116a3c-ef42-11f1-baff-d49390563542';
const TRUNCATED = '6027b1a9-ef42-11f1-baff-d493905635';

/** Runtime instances of the dev server, as returned by POST /process-instance. */
const RUNTIME = [
  { id: PARENT, definitionId: PARENT_DEF, businessKey: 'CallingCallActivity-v3-instance-1', suspended: false, superProcessInstance: null as string | null, subProcessInstance: CHILD as string | null },
  { id: CHILD, definitionId: CHILD_DEF, businessKey: null, suspended: false, superProcessInstance: PARENT, subProcessInstance: null }
];

/** Same filtering as the engine for the parameters used here (unknown ones are ignored). */
function engineQuery(q: any) {
  return RUNTIME.filter(i =>
    (!q.processDefinitionId || i.definitionId === q.processDefinitionId) &&
    (!q.superProcessInstance || i.superProcessInstance === q.superProcessInstance) &&
    (!q.subProcessInstance || i.subProcessInstance === q.subProcessInstance)
  );
}

function translate(key: string, params?: Record<string, string>): string {
  return Object.entries(params ?? {}).reduce((t, [n, v]) => t.replace(`{{${n}}}`, v), en[key] ?? key);
}

/**
 * "Parent instance ID" / "Sub-instance ID" of step 3, checked with the real IDs of the dev
 * server: the whole 36-character ID is kept, the request is the one the engine answers with
 * the child (parent -> child) or the parent (child -> parent), in the table, the Query mode,
 * the verification of Confirm and the execution; an ID that matches nothing shows the empty state.
 */
describe('Migration step 3 - Parent instance ID / Sub-instance ID', () => {
  beforeAll(() => { initTestEnvironment(); });

  let instancesService: {
    queryRuntimeProcessInstances: ReturnType<typeof vi.fn>;
    queryRuntimeProcessInstancesCount: ReturnType<typeof vi.fn>;
    queryProcessInstances: ReturnType<typeof vi.fn>;
  };
  const fixtures: ComponentFixture<unknown>[] = [];

  beforeEach(async () => {
    instancesService = {
      queryRuntimeProcessInstances: vi.fn((q: any) => of(engineQuery(q))),
      queryRuntimeProcessInstancesCount: vi.fn((q: any) => of(engineQuery(q).length)),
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
        { provide: TranslateService, useValue: { currentLang: 'en', currentLang$: new BehaviorSubject('en'), locale: 'en', instant: translate } }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    fixtures.splice(0).forEach(f => f.destroy());
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  // ---------- helpers ----------

  function createStep(sourceDefinitionId: string): ComponentFixture<MigrationInstancesStepComponent> {
    const fixture = TestBed.createComponent(MigrationInstancesStepComponent);
    fixtures.push(fixture);
    fixture.componentRef.setInput('sourceDefinitionId', sourceDefinitionId);
    fixture.componentRef.setInput('sourceVersion', 1);
    fixture.componentRef.setInput('targetDefinitionId', 'Target:1:x');
    fixture.detectChanges();
    return fixture;
  }

  function chooseCriterion(fixture: ComponentFixture<unknown>, labelKey: string): void {
    (fixture.nativeElement.querySelector('.btn-add-criteria') as HTMLButtonElement).click();
    fixture.detectChanges();
    const option = Array.from(fixture.nativeElement.querySelectorAll('.criteria-option') as NodeListOf<HTMLButtonElement>)
      .find(b => b.querySelector('.criteria-option-name')?.textContent?.trim() === en[labelKey]);
    expect(option, `menu option ${en[labelKey]}`).toBeDefined();
    option!.click();
    fixture.detectChanges();
  }

  /** Pastes a value in the text field of the criterion editor and presses Enter. */
  function pasteAndConfirm(fixture: ComponentFixture<unknown>, value: string): void {
    const input = fixture.nativeElement.querySelector('.criterion-editor-popover input.editor-input') as HTMLInputElement;
    expect(input).not.toBeNull();
    input.dispatchEvent(new Event('paste'));
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
  }

  const pillTexts = (fixture: ComponentFixture<unknown>) =>
    Array.from(fixture.nativeElement.querySelectorAll('.pill-text-btn') as NodeListOf<HTMLButtonElement>);
  const lastTableQuery = () => instancesService.queryRuntimeProcessInstances.mock.calls.at(-1)![0];
  const lastCountQuery = () => instancesService.queryRuntimeProcessInstancesCount.mock.calls.at(-1)![0];
  const rowIds = (fixture: ComponentFixture<unknown>) =>
    Array.from(fixture.nativeElement.querySelectorAll('.instances-table tbody tr') as NodeListOf<HTMLElement>)
      .map(tr => (tr.textContent ?? '').match(/[0-9a-f]{8}-[0-9a-f-]{27}/)?.[0]);

  function queryModeState(fixture: ComponentFixture<MigrationInstancesStepComponent>): InstancesStepState {
    let state: InstancesStepState | null = null;
    fixture.componentInstance.onModeChange('query');
    fixture.componentInstance.next.subscribe(s => state = s);
    fixture.componentInstance.onNextClick();
    expect(state).not.toBeNull();
    return state!;
  }

  function confirm(state: InstancesStepState, sourceDefinitionId: string): MigrationConfirmStepComponent {
    const fixture = TestBed.createComponent(MigrationConfirmStepComponent);
    fixtures.push(fixture);
    fixture.componentRef.setInput('migrationPlan', {
      sourceProcessDefinitionId: sourceDefinitionId,
      targetProcessDefinitionId: 'Target:1:x',
      instructions: [{ sourceActivityIds: ['Task'], targetActivityIds: ['Task'] }]
    });
    fixture.componentRef.setInput('instancesState', state);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  // ---------- 1. input ----------

  describe('a pasted 36-character ID is kept whole', () => {
    it.each([
      ['cockpit.processes.filters.superProcessInstanceId', 'superProcessInstanceId'],
      ['cockpit.processes.filters.subProcessInstanceId', 'subProcessInstanceId'],
      ['cockpit.processes.filters.incidentId', 'incidentId']
    ])('%s', (labelKey, field) => {
      const step = createStep(CHILD_DEF);
      chooseCriterion(step, labelKey);
      pasteAndConfirm(step, `  ${PARENT}\n`);

      expect(PARENT).toHaveLength(36);
      expect(step.componentInstance.filterCriteria()).toEqual([{ field, values: [PARENT] }]);
      const pill = pillTexts(step)[0];
      expect(pill.textContent).toContain(PARENT);
      // The pill may be shortened on screen (ellipsis): the whole label is in its tooltip
      expect(pill.getAttribute('title')).toContain(PARENT);
    });

    it('Instance ID (chips): a pasted ID is kept whole', () => {
      const step = createStep(CHILD_DEF);
      chooseCriterion(step, 'cockpit.processes.filters.instanceId');
      const input = step.nativeElement.querySelector('app-multi-value-chip-input input') as HTMLInputElement;
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(paste, 'clipboardData', { value: { getData: () => `${CHILD}\n` } });
      input.dispatchEvent(paste);
      step.detectChanges();
      step.debugElement.query(By.directive(InstanceFilterPanelComponent)).componentInstance.confirmCriterion();
      step.detectChanges();

      expect(step.componentInstance.filterCriteria()).toEqual([{ field: 'instanceId', values: [CHILD] }]);
      expect(lastTableQuery().processInstanceIds).toEqual([CHILD]);
    });
  });

  // ---------- 2/3. request and result, the four paths ----------

  it('parent -> child: source CallActivity v2, Parent instance ID = parent shows the child (table, Query mode, Confirm, execution)', () => {
    const step = createStep(CHILD_DEF);
    chooseCriterion(step, 'cockpit.processes.filters.superProcessInstanceId');
    pasteAndConfirm(step, PARENT);

    // Body sent to the engine on the dev server, which returned the child
    const expected = { processDefinitionId: CHILD_DEF, superProcessInstance: PARENT };
    expect(lastTableQuery()).toEqual(expected);
    expect(lastCountQuery()).toEqual(expected);
    expect(step.componentInstance.totalCount()).toBe(1);
    expect(rowIds(step)).toEqual([CHILD]);

    const state = queryModeState(step);
    expect(state.processInstanceQuery).toEqual(expected);
    expect(state.totalCount).toBe(1);

    const confirmStep = confirm(state, CHILD_DEF);
    expect(confirmStep.executionPayload().processInstanceQuery).toEqual(expected);
    expect(lastCountQuery()).toEqual(expected);
    expect(confirmStep.verifiedCount()).toBe(1);
  });

  it('child -> parent: source CallingCallActivity v3, Sub-instance ID = child shows the parent (table, Query mode, Confirm, execution)', () => {
    const step = createStep(PARENT_DEF);
    chooseCriterion(step, 'cockpit.processes.filters.subProcessInstanceId');
    pasteAndConfirm(step, CHILD);

    const expected = { processDefinitionId: PARENT_DEF, subProcessInstance: CHILD };
    expect(lastTableQuery()).toEqual(expected);
    expect(rowIds(step)).toEqual([PARENT]);

    const state = queryModeState(step);
    expect(state.processInstanceQuery).toEqual(expected);
    const confirmStep = confirm(state, PARENT_DEF);
    expect(confirmStep.executionPayload().processInstanceQuery).toEqual(expected);
    expect(confirmStep.verifiedCount()).toBe(1);
  });

  // ---------- 4. empty state ----------

  it.each([
    ['the parent definition itself as source (its instances have no parent)', PARENT_DEF, PARENT],
    ['a truncated ID (34 characters)', CHILD_DEF, TRUNCATED],
    ['an ID that does not exist', CHILD_DEF, '00000000-0000-0000-0000-000000000000']
  ])('Parent instance ID with %s: 0 instance, "Showing 0 of 0" and the message', (_label, source, id) => {
    const step = createStep(source);
    chooseCriterion(step, 'cockpit.processes.filters.superProcessInstanceId');
    pasteAndConfirm(step, id);

    expect(lastTableQuery()).toEqual({ processDefinitionId: source, superProcessInstance: id });
    expect(step.componentInstance.totalCount()).toBe(0);
    expect(step.nativeElement.querySelector('[data-testid="instances-empty-summary"]').textContent.replace(/\s+/g, ' ').trim())
      .toBe('Showing 0 of 0');
    expect(step.nativeElement.querySelector('[data-testid="instances-empty-state"]').textContent.trim())
      .toBe('No running instances match these criteria.');
    expect(step.nativeElement.querySelector('app-pagination')).toBeNull();
  });

  it('without criteria and without instances, the general message is kept', () => {
    instancesService.queryRuntimeProcessInstances.mockReturnValue(of([]));
    instancesService.queryRuntimeProcessInstancesCount.mockReturnValue(of(0));
    const step = createStep('Empty:1:x');
    expect(step.nativeElement.querySelector('[data-testid="instances-empty-state"]').textContent.trim())
      .toBe(en['migration.instances.noRunningInstancesFound']);
  });

  // ---------- 5. labels ----------

  it('labels, pills and tooltips in the menu', () => {
    const step = createStep(CHILD_DEF);
    (step.nativeElement.querySelector('.btn-add-criteria') as HTMLButtonElement).click();
    step.detectChanges();
    const option = (name: string) => Array.from(step.nativeElement.querySelectorAll('.criteria-option') as NodeListOf<HTMLButtonElement>)
      .find(b => b.querySelector('.criteria-option-name')?.textContent?.trim() === name)!;

    expect(option('Parent instance ID').getAttribute('title')).toBe('Shows the sub-instances started by this instance.');
    expect(option('Sub-instance ID').getAttribute('title')).toBe('Shows the parent instance of this sub-instance.');
  });

  it.each([
    ['en', 'Parent instance ID', 'Sub-instance ID', 'No running instances match these criteria.'],
    ['fr', "ID de l'instance parente", 'ID de la sous-instance', 'Aucune instance en cours ne correspond à ces critères.'],
    ['de', 'ID der übergeordneten Instanz', 'ID der Unterinstanz', 'Keine laufenden Instanzen entsprechen diesen Kriterien.'],
    ['zh-CN', '父实例 ID', '子实例 ID', '没有符合这些条件的运行中实例。'],
    ['zh-TW', '父實例 ID', '子實例 ID', '沒有符合這些條件的執行中實例。']
  ])('%s: labels, pills, tooltips and empty message', (lang, parent, sub, empty) => {
    const t = load(lang);
    expect(t['cockpit.processes.filters.superProcessInstanceId']).toBe(parent);
    expect(t['cockpit.processes.filters.subProcessInstanceId']).toBe(sub);
    expect(t['cockpit.processes.globalSearch.pill.superProcessInstanceId']).toContain(parent);
    expect(t['cockpit.processes.globalSearch.pill.superProcessInstanceId']).toContain('{{value}}');
    expect(t['cockpit.processes.globalSearch.pill.subProcessInstanceId']).toContain(sub);
    expect(t['cockpit.processes.globalSearch.desc.superProcessInstanceId']).toBeTruthy();
    expect(t['cockpit.processes.globalSearch.desc.subProcessInstanceId']).toBeTruthy();
    expect(t['migration.instances.noMatchingInstances']).toBe(empty);
    if (lang !== 'en') {
      expect(t['cockpit.processes.globalSearch.desc.superProcessInstanceId']).not.toBe(en['cockpit.processes.globalSearch.desc.superProcessInstanceId']);
    }
  });
});

/** Search Instances / batch operations use the historic API, whose parameters end with "Id". */
describe('Parent / sub-instance in the historic query (Search Instances, batch operations)', () => {
  it('superProcessInstanceId and subProcessInstanceId with the whole IDs', () => {
    const build = (CockpitService.prototype as any).buildPayloadVariants;
    const [toChild] = build.call({}, [{ field: 'superProcessInstanceId', values: [PARENT] }], false, false);
    const [toParent] = build.call({}, [{ field: 'subProcessInstanceId', values: [CHILD] }], false, false);
    expect(toChild.superProcessInstanceId).toBe(PARENT);
    expect(toParent.subProcessInstanceId).toBe(CHILD);
  });
});
