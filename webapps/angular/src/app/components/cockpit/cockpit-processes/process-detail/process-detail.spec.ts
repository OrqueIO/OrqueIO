import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { ActivatedRoute, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { ProcessDetailComponent } from './process-detail';
import {
  CockpitService,
  ProcessInstanceDetail,
  ProcessDefinition,
  Variable,
  Activity,
  Incident,
  Job,
  UserTask,
  ExternalTask,
  ActivityInstanceTree,
} from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

describe('ProcessDetailComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let component: ProcessDetailComponent;
  let fixture: ComponentFixture<ProcessDetailComponent>;
  let cockpitService: any;
  let navMenuService: any;
  let routeParams$: Subject<any>;
  let router: Router;

  const mockVariables: Variable[] = [
    { name: 'amount', type: 'Double', value: 300.0, processInstanceId: 'pi-1' },
    { name: 'approved', type: 'Boolean', value: true, processInstanceId: 'pi-1' },
    { name: 'customer', type: 'String', value: 'Acme', processInstanceId: 'pi-1' },
  ];

  const mockActivities: Activity[] = [
    {
      id: 'ai-1', activityId: 'UserTask_1', activityName: 'Approve Invoice',
      activityType: 'userTask', startTime: '2026-01-01T00:00:01.000+0000',
    },
    {
      id: 'ai-2', activityId: 'StartEvent_1', activityName: 'Start',
      activityType: 'startEvent', startTime: '2026-01-01T00:00:00.000+0000',
      endTime: '2026-01-01T00:00:00.500+0000',
    },
  ];

  const mockInstance: ProcessInstanceDetail = {
    id: 'pi-1', processDefinitionId: 'pd-1', processDefinitionKey: 'invoice',
    startTime: '2026-01-01T00:00:00.000+0000', state: 'ACTIVE',
    variables: mockVariables, activities: mockActivities,
  };

  const mockDefinition: ProcessDefinition = {
    id: 'pd-1', key: 'invoice', name: 'Invoice Process', version: 1, deploymentId: 'd1', suspended: false,
  };

  const mockIncidents: Incident[] = [
    {
      id: 'inc-1', processInstanceId: 'pi-1', activityId: 'ServiceTask_1',
      incidentType: 'failedJob', incidentMessage: 'Delegate exception',
      createTime: '2026-01-01T00:00:02.000+0000', configuration: 'job-1',
    },
  ];

  const mockJobs: Job[] = [
    {
      id: 'job-1', processInstanceId: 'pi-1', processDefinitionId: 'pd-1',
      processDefinitionKey: 'invoice', executionId: 'ex-1', retries: 0,
      exceptionMessage: 'Error', createTime: '2026-01-01', suspended: false, priority: 0,
    },
  ];

  const mockUserTasks: UserTask[] = [
    {
      id: 'task-1', taskDefinitionKey: 'UserTask_1', name: 'Approve Invoice',
      created: '2026-01-01', priority: 50, processDefinitionId: 'pd-1',
      processInstanceId: 'pi-1', executionId: 'ex-1', assignee: 'john',
    },
  ];

  const mockActivityTree: ActivityInstanceTree = {
    id: 'pi-1:1', activityId: 'invoice:1', activityType: 'processDefinition',
    processInstanceId: 'pi-1', processDefinitionId: 'pd-1',
    childActivityInstances: [
      {
        id: 'ai-1', activityId: 'UserTask_1', activityName: 'Approve Invoice',
        activityType: 'userTask', processInstanceId: 'pi-1', processDefinitionId: 'pd-1',
        childActivityInstances: [], childTransitionInstances: [], executionIds: ['ex-1'],
      },
    ],
    childTransitionInstances: [],
    executionIds: ['pi-1'],
  };

  beforeEach(async () => {
    routeParams$ = new Subject();

    cockpitService = {
      getProcessInstance: vi.fn().mockReturnValue(of(mockInstance)),
      getProcessDefinition: vi.fn().mockReturnValue(of(mockDefinition)),
      getProcessDefinitionVersions: vi.fn().mockReturnValue(of([mockDefinition])),
      getProcessInstanceVariables: vi.fn().mockReturnValue(of(mockVariables)),
      getProcessInstanceActivities: vi.fn().mockReturnValue(of(mockActivities)),
      getProcessInstanceIncidents: vi.fn().mockReturnValue(of(mockIncidents)),
      getHistoryIncidents: vi.fn().mockReturnValue(of([])),
      getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: '<bpmn></bpmn>' })),
      getActivityStatistics: vi.fn().mockReturnValue(of([])),
      getActivityInstanceTree: vi.fn().mockReturnValue(of(mockActivityTree)),
      getJobsByProcessInstance: vi.fn().mockReturnValue(of(mockJobs)),
      getUserTasksByProcessInstance: vi.fn().mockReturnValue(of(mockUserTasks)),
      getHistoryUserTasksByProcessInstance: vi.fn().mockReturnValue(of([])),
      getExternalTasksByProcessInstance: vi.fn().mockReturnValue(of([])),
      getCalledProcessInstances: vi.fn().mockReturnValue(of([])),
      getCallActivityMapping: vi.fn().mockReturnValue(of(new Map<string, string[]>())),
      getProcessInstanceMessageSubscriptions: vi.fn().mockReturnValue(of([])),
      suspendProcessInstance: vi.fn().mockReturnValue(of(undefined)),
      resumeProcessInstance: vi.fn().mockReturnValue(of(undefined)),
      cancelProcessInstance: vi.fn().mockReturnValue(of(undefined)),
      setProcessInstanceVariable: vi.fn().mockReturnValue(of(undefined)),
      deleteProcessInstanceVariable: vi.fn().mockReturnValue(of(undefined)),
      retryJob: vi.fn().mockReturnValue(of(undefined)),
      setJobRetriesByProcessInstance: vi.fn().mockReturnValue(of(undefined)),
      suspendJob: vi.fn().mockReturnValue(of(undefined)),
      resumeJob: vi.fn().mockReturnValue(of(undefined)),
      recalculateJobDueDate: vi.fn().mockReturnValue(of(undefined)),
      setTaskAssignee: vi.fn().mockReturnValue(of(undefined)),
    } as any;

    navMenuService = {
      setMenuItems: vi.fn(),
      clearMenuItems: vi.fn(),
    } as any;

    await TestBed.configureTestingModule({
      imports: [ProcessDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: CockpitService, useValue: cockpitService },
        { provide: NavMenuService, useValue: navMenuService },
        {
          provide: ActivatedRoute,
          useValue: { params: routeParams$.asObservable(), snapshot: { queryParams: {} } },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProcessDetailComponent);
    component = fixture.componentInstance;
    router = TestBed.inject(Router);
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('initialization', () => {
    it('should load process data when route params change', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(component.processId).toBe('pi-1');
      expect(cockpitService.getProcessInstance).toHaveBeenCalledWith('pi-1');
      expect(component.processInstance).toEqual(mockInstance);
      expect(component.loading).toBe(false);
    });

    it('should load variables', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(component.variables.length).toBe(3);
    });

    it('should load activities', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(component.activities.length).toBe(2);
    });

    it('should load BPMN diagram for active process', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(cockpitService.getBpmn20Xml).toHaveBeenCalledWith('pd-1');
    });

    it('should load activity instance tree for active process', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(cockpitService.getActivityInstanceTree).toHaveBeenCalledWith('pi-1');
      expect(component.activityTree).toEqual(mockActivityTree);
    });

    it('should load incidents', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(component.incidents.length).toBe(1);
    });

    it('should fallback to history incidents when runtime returns empty', async () => {
      cockpitService.getProcessInstanceIncidents!.mockReturnValue(of([]));
      cockpitService.getHistoryIncidents!.mockReturnValue(of([{
        id: 'hinc-1', processInstanceId: 'pi-1', activityId: 'a1',
        incidentType: 'failedJob', incidentMessage: 'err', createTime: '2026-01-01',
      }]));

      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(cockpitService.getHistoryIncidents).toHaveBeenCalledWith('pi-1');
      expect(component.incidents.length).toBe(1);
    });
  });

  // =============================================
  // Incident dates and states (#308)
  // =============================================

  describe('incident dates and states', () => {
    // As GET /incident returns them: open, creation date in incidentTimestamp
    const runtimeIncident: Incident = {
      id: 'inc-1', processInstanceId: 'pi-1', activityId: 'ServiceTask_1',
      incidentType: 'failedJob', incidentMessage: 'Delegate exception',
      incidentTimestamp: '2026-11-08T10:15:00.000+0000', configuration: 'job-1',
    } as Incident;

    // As GET /history/incident returns them: creation date in createTime, with open, resolved, deleted and endTime
    const history = (id: string, state: { open: boolean; resolved: boolean; deleted: boolean }, endTime?: string): Incident => ({
      id, processInstanceId: 'pi-1', activityId: 'ServiceTask_1',
      incidentType: 'failedJob', incidentMessage: 'Delegate exception',
      createTime: '2026-11-08T10:15:00.000+0000', endTime, configuration: 'job-1', ...state,
    });
    const resolved = history('h-resolved', { open: false, resolved: true, deleted: false }, '2026-11-08T11:00:00.000+0000');
    const deleted = history('h-deleted', { open: false, resolved: false, deleted: true }, '2026-11-08T12:00:00.000+0000');
    const stillOpen = history('h-open', { open: true, resolved: false, deleted: false });

    it('should read the creation date of runtime and historic incidents', () => {
      expect(component.incidentCreateTime(runtimeIncident)).toBe('2026-11-08T10:15:00.000+0000');
      expect(component.incidentCreateTime(resolved)).toBe('2026-11-08T10:15:00.000+0000');
      expect(component.formatDate(component.incidentCreateTime(runtimeIncident))).not.toBe('-');
    });

    it('should tell open, resolved and deleted incidents apart', () => {
      expect(component.incidentState(runtimeIncident)).toBe('open');
      expect(component.incidentState(stillOpen)).toBe('open');
      expect(component.incidentState(resolved)).toBe('resolved');
      expect(component.incidentState(deleted)).toBe('deleted');
      // A historic incident without flags but with an end date is no longer open
      expect(component.incidentState({ ...runtimeIncident, endTime: '2026-11-08T11:00:00.000+0000' })).toBe('resolved');
    });

    it('should count only open incidents in the tab badge', () => {
      component.incidents = [resolved, deleted, stillOpen];

      const incidentsTab = component.tabs.find(tab => tab.id === 'incidents')!;

      expect(incidentsTab.badgeCount!()).toBe(1);
    });

    it('should show no incident count after all incidents were resolved', async () => {
      cockpitService.getProcessInstanceIncidents!.mockReturnValue(of([]));
      cockpitService.getHistoryIncidents!.mockReturnValue(of([resolved]));

      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

      expect(component.incidents).toEqual([resolved]);
      expect(component.tabs.find(tab => tab.id === 'incidents')!.badgeCount!()).toBe(0);
    });

    it('should not retry a resolved or deleted incident', () => {
      component.retryIncident(resolved);
      component.retryIncident(deleted);

      expect(cockpitService.retryJob).not.toHaveBeenCalled();

      component.retryIncident(stillOpen);

      expect(cockpitService.retryJob).toHaveBeenCalledWith('job-1');
    });

    it('should count a runtime incident as open', () => {
      component.incidents = [runtimeIncident];

      expect(component.tabs.find(tab => tab.id === 'incidents')!.badgeCount!()).toBe(1);
    });

    it('should render the dates, the state and Retry only for open incidents', () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      component.incidents = [runtimeIncident, resolved, deleted];
      component.setActiveTab('incidents');
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();

      const rows = Array.from(fixture.nativeElement.querySelectorAll('.incidents-tab tbody tr')) as HTMLElement[];
      const cell = (row: HTMLElement, name: string) => row.querySelector(name)!.textContent!.trim();

      expect(rows.length).toBe(3);
      // A runtime incident: open, created at incidentTimestamp, no end, Retry offered
      expect(cell(rows[0], '.incident-time')).toBe(new Date(runtimeIncident.incidentTimestamp!).toLocaleString(component['translateService'].locale));
      expect(cell(rows[0], '.incident-state')).toBe('cockpit.processDetail.incidents.state.open');
      expect(cell(rows[0], '.incident-end-time')).toBe('-');
      expect(rows[0].classList.contains('incident-closed')).toBe(false);
      expect(rows[0].querySelector('.actions button')).not.toBeNull();
      // Resolved and deleted: their end date, shown as history, no Retry
      expect(cell(rows[1], '.incident-state')).toBe('cockpit.processDetail.incidents.state.resolved');
      expect(cell(rows[1], '.incident-end-time')).toBe(new Date(resolved.endTime!).toLocaleString(component['translateService'].locale));
      expect(cell(rows[2], '.incident-state')).toBe('cockpit.processDetail.incidents.state.deleted');
      expect(cell(rows[2], '.incident-end-time')).toBe(new Date(deleted.endTime!).toLocaleString(component['translateService'].locale));
      for (const closed of [rows[1], rows[2]]) {
        expect(closed.classList.contains('incident-closed')).toBe(true);
        expect(closed.querySelector('.actions button')).toBeNull();
      }
    });

    it('should not offer Retry once the instance has ended', () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      vi.spyOn(component, 'isProcessRunning').mockReturnValue(false);
      component.incidents = [stillOpen];
      component.setActiveTab('incidents');
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.incidents-tab tbody tr .actions')).toBeNull();
    });
  });

  // =============================================
  // Tabs
  // =============================================

  describe('tabs', () => {
    it('should initialize with variables tab', () => {
      expect(component.activeTab).toBe('variables');
    });

    it('should have all 7 tabs', () => {
      expect(component.tabs.length).toBe(7);
      expect(component.tabs.map((t) => t.id)).toEqual([
        'variables', 'llmCalls', 'incidents', 'calledInstances', 'userTasks', 'jobs', 'externalTasks',
      ]);
    });

    it('should switch tabs', () => {
      component.setActiveTab('incidents');
      expect(component.activeTab).toBe('incidents');
    });

    it('should return badge count for tabs', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      const variablesTab = component.tabs.find((t) => t.id === 'variables')!;
      expect(component.getTabBadgeCount(variablesTab)).toBe(3);
    });

    it('should return null for zero badge count', () => {
      component.variables = [];
      const variablesTab = component.tabs.find((t) => t.id === 'variables')!;
      expect(component.getTabBadgeCount(variablesTab)).toBeNull();
    });
  });

  // =============================================
  // LLM calls
  // =============================================

  describe('LLM calls', () => {
    const record = (activityId: string, fields: Record<string, unknown>): Variable => ({
      name: 'orqueioLlm_' + activityId, type: 'String', processInstanceId: 'pi-1',
      value: JSON.stringify({
        provider: 'openai', model: 'gpt-4o-mini', promptVersion: '3f2a9c1e0b7d4a6f9e8d',
        inputTokens: 412, outputTokens: 27, latencyMs: 930, fromCache: false,
        outcome: 'VALID', recordedAt: '2026-11-18T09:30:00Z', ...fields
      })
    });
    const triage = record('Task_Triage', {});
    const reused = record('Task_Check', {
      outcome: 'BPMN_ERROR', inputTokens: 0, outputTokens: 0, fromCache: true, recordedAt: '2026-11-18T09:31:00Z',
      prompt: 'Check <claimText>', answer: '{"valid":false}', truncated: true
    });
    const broken: Variable = { name: 'orqueioLlm_Task_Broken', type: 'String', value: 'not json', processInstanceId: 'pi-1' };

    // The component is OnPush: mark its own view, as its handlers do
    const refresh = () => (component as any).cdr.markForCheck();

    function render(variables: Variable[]): HTMLElement {
      cockpitService.getProcessInstanceVariables.mockReturnValue(of([...mockVariables, ...variables]));
      cockpitService.getProcessInstanceActivities.mockReturnValue(of([...mockActivities, {
        id: 'ai-3', activityId: 'Task_Triage', activityName: 'Triage the claim',
        activityType: 'serviceTask', startTime: '2026-11-18T09:29:59.000+0000'
      }]));
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      refresh();
      fixture.detectChanges();
      return fixture.nativeElement;
    }

    const tabLabels = (root: HTMLElement) =>
      Array.from(root.querySelectorAll('.tabs-header li a')).map(a => a.childNodes[0].textContent!.trim());

    const open = (root: HTMLElement) => {
      component.setActiveTab('llmCalls');
      refresh();
      fixture.detectChanges();
      return Array.from(root.querySelectorAll('.llm-calls-tab tbody tr.llm-record')) as HTMLElement[];
    };

    it('should hide the tab when no LLM task has run', () => {
      const root = render([]);

      expect(component.llmRecords).toEqual([]);
      expect(tabLabels(root)).not.toContain('cockpit.processDetail.tabs.llmCalls');
    });

    it('should show the tab, with the number of records, next to the variables', () => {
      const root = render([triage, reused]);

      expect(tabLabels(root)[1]).toBe('cockpit.processDetail.tabs.llmCalls');
      expect(component.getTabBadgeCount(component.tabs.find(tab => tab.id === 'llmCalls')!)).toBe(2);
    });

    it('should show one row per LLM task with what its call used and cost', () => {
      const rows = open(render([reused, triage]));
      const cells = (row: HTMLElement) => Array.from(row.querySelectorAll('td')).map(td => td.textContent!.replace(/\s+/g, ' ').trim());

      expect(rows.length).toBe(2);
      // In the order they were written; the task name from the history, else the activity id
      expect(cells(rows[0])).toEqual([
        'Triage the claim', 'cockpit.processDetail.llmCalls.outcomeValid', 'gpt-4o-mini openai',
        '412', '27', '930 ms', '3f2a9c1e0b7d', new Date('2026-11-18T09:30:00Z').toLocaleString(component['translateService'].locale), ''
      ]);
      expect(cells(rows[1])[0]).toBe('Task_Check cockpit.processDetail.llmCalls.reused');
      expect(cells(rows[1])[1]).toBe('cockpit.processDetail.llmCalls.outcomeBpmnError');
      expect(rows[1].querySelector('.llm-outcome-error')).not.toBeNull();
      expect(cells(rows[1]).slice(3, 5)).toEqual(['0', '0']);
    });

    it('should show the prompt and the answer only when they were recorded', () => {
      const root = render([triage, reused]);
      const rows = open(root);

      expect(rows[0].querySelector('button')).toBeNull();
      (rows[1].querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();

      const content = root.querySelector('.llm-calls-tab .llm-content')!;
      expect(Array.from(content.querySelectorAll('pre')).map(pre => pre.textContent)).toEqual(['Check <claimText>', '{"valid":false}']);
      expect(content.querySelector('.llm-truncated')).not.toBeNull();
      // Showing the content does not select the task
      expect(component.selectedActivityId).toBeNull();

      (rows[1].querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(root.querySelector('.llm-calls-tab .llm-content')).toBeNull();
    });

    it('should show the instructions from the deployed process above the data sent', () => {
      cockpitService.getBpmn20Xml.mockReturnValue(of({ bpmn20Xml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:camunda="http://camunda.org/schema/1.0/bpmn" id="D">
  <bpmn:process id="invoice">
    <bpmn:serviceTask id="Task_Check">
      <bpmn:extensionElements>
        <camunda:inputOutput>
          <camunda:inputParameter name="orqueio.llm.prompt">Check the claim.
{{claimText}}</camunda:inputParameter>
        </camunda:inputOutput>
      </bpmn:extensionElements>
    </bpmn:serviceTask>
  </bpmn:process>
</bpmn:definitions>` }));
      const root = render([reused]);
      const rows = open(root);

      (rows[0].querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();

      const blocks = Array.from(root.querySelectorAll('.llm-calls-tab .llm-content .llm-content-block'))
        .map(block => [block.querySelector('strong')!.textContent!.trim(), block.querySelector('pre')!.textContent]);
      expect(blocks).toEqual([
        ['cockpit.processDetail.llmCalls.instructions', 'Check the claim.\n{{claimText}}'],
        ['cockpit.processDetail.llmCalls.sentData', 'Check <claimText>'],
        ['cockpit.processDetail.llmCalls.answer', '{"valid":false}']
      ]);
    });

    it('should show the raw value of a record that cannot be read', () => {
      const rows = open(render([broken]));

      expect(rows.length).toBe(1);
      expect(rows[0].querySelector('.llm-unreadable code')!.textContent).toBe('not json');
    });

    it('should leave the tab, and close the content, when the next instance has no LLM call', () => {
      const root = render([triage, reused]);
      open(root);
      component.expandedLlmRecord = reused.name;

      cockpitService.getProcessInstanceVariables.mockReturnValue(of(mockVariables));
      routeParams$.next({ id: 'pi-2' });
      refresh();
      fixture.detectChanges();

      expect(component.activeTab).toBe('variables');
      expect(component.expandedLlmRecord).toBeNull();
      expect(tabLabels(root)).not.toContain('cockpit.processDetail.tabs.llmCalls');
    });

    it('should mark a shortened record in the table, and say whether its content is shown', () => {
      const root = render([triage, reused]);
      const rows = open(root);

      expect(rows[0].querySelector('.llm-truncated-badge')).toBeNull();
      expect(rows[1].querySelector('.llm-truncated-badge')).not.toBeNull();
      const button = rows[1].querySelector('button') as HTMLButtonElement;
      expect(button.getAttribute('aria-expanded')).toBe('false');
      button.click();
      fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe('true');
    });

    it('should select a task from its row with the keyboard', () => {
      const rows = open(render([triage, reused]));

      expect(rows[0].getAttribute('tabindex')).toBe('0');
      rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();

      expect(component.selectedActivityId).toBe('Task_Triage');
    });

    it('should select the task in the diagram from its row, and its row from the diagram', () => {
      const root = render([triage, reused]);
      let rows = open(root);

      rows[1].click();
      fixture.detectChanges();
      expect(component.selectedActivityId).toBe('Task_Check');

      component.handleBpmnElementSelection({ id: 'Task_Triage', type: 'bpmn:ServiceTask' });
      refresh();
      fixture.detectChanges();
      rows = Array.from(root.querySelectorAll('.llm-calls-tab tbody tr.llm-record')) as HTMLElement[];
      expect(rows.map(row => row.classList.contains('selected'))).toEqual([true, false]);
    });
  });

  // =============================================
  // Breadcrumbs
  // =============================================

  describe('breadcrumbs', () => {
    it('should update breadcrumbs after loading', async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });


      expect(component.breadcrumbs.length).toBe(3);
      expect(component.breadcrumbs[0].route).toBe('/cockpit/processes');
      expect(component.breadcrumbs[2].label).toBe('pi-1');
    });

    it('should show empty breadcrumbs when no process', () => {
      component.processInstance = null;
      component['updateBreadcrumbs']();
      expect(component.breadcrumbs).toEqual([]);
    });
  });

  // =============================================
  // Variable Management
  // =============================================

  describe('variable management', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should start add variable mode', () => {
      component.startAddVariable();
      expect(component.showAddVariable).toBe(true);
      expect(component.newVariable.isNew).toBe(true);
    });

    it('should cancel add variable', () => {
      component.startAddVariable();
      component.cancelAddVariable();
      expect(component.showAddVariable).toBe(false);
    });

    it('should save new variable', async () => {
      component.newVariable = { name: 'newVar', type: 'String', value: 'hello', isNew: true };
      component.saveNewVariable();


      expect(cockpitService.setProcessInstanceVariable).toHaveBeenCalledWith('pi-1', 'newVar', 'hello', 'String');
    });

    it('should not save variable with empty name', () => {
      component.newVariable = { name: '', type: 'String', value: 'hello', isNew: true };
      component.saveNewVariable();
      expect(cockpitService.setProcessInstanceVariable).not.toHaveBeenCalled();
    });

    it('should start editing a variable', () => {
      component.startEditVariable(mockVariables[0]);
      expect(component.editingVariable).toBeDefined();
      expect(component.editingVariable!.name).toBe('amount');
    });

    it('should cancel edit', () => {
      component.startEditVariable(mockVariables[0]);
      component.cancelEditVariable();
      expect(component.editingVariable).toBeNull();
    });

    it('should delete a variable', async () => {
      component.deleteVariable('amount');


      expect(cockpitService.deleteProcessInstanceVariable).toHaveBeenCalledWith('pi-1', 'amount');
      expect(component.variables.find((v) => v.name === 'amount')).toBeUndefined();
    });

    it('should not allow editing on completed process', () => {
      component.processInstance = { ...mockInstance, state: 'COMPLETED' };
      component.startEditVariable(mockVariables[0]);
      expect(component.editingVariable).toBeNull();
    });
  });

  // =============================================
  // Variable Filtering & Sorting
  // =============================================

  describe('variable filtering and sorting', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should sort variables by name ascending by default', () => {
      component.applyVariableFilter();
      expect(component.filteredVariables[0].name).toBe('amount');
      expect(component.filteredVariables[1].name).toBe('approved');
      expect(component.filteredVariables[2].name).toBe('customer');
    });

    it('should toggle sort order', () => {
      component.sortVariables('name');
      expect(component.variableSortOrder).toBe('desc');
      expect(component.filteredVariables[0].name).toBe('customer');
    });

    it('should sort by type', () => {
      component.sortVariables('type');
      expect(component.variableSortBy).toBe('type');
      expect(component.variableSortOrder).toBe('asc');
    });

    it('should apply search criteria', () => {
      component.onVariableSearchChange([
        {
          type: { key: 'variableName', label: 'Name', operators: [{ key: 'eq', label: '=' }] },
          operator: { key: 'eq', label: '=' },
          value: 'amount',
        },
      ]);
      expect(component.filteredVariables.length).toBe(1);
      expect(component.filteredVariables[0].name).toBe('amount');
    });

    it('should apply like operator for variable name', () => {
      component.onVariableSearchChange([
        {
          type: { key: 'variableName', label: 'Name', operators: [{ key: 'like', label: 'like' }] },
          operator: { key: 'like', label: 'like' },
          value: 'app',
        },
      ]);
      expect(component.filteredVariables.length).toBe(1);
      expect(component.filteredVariables[0].name).toBe('approved');
    });
  });

  // =============================================
  // parseVariableValue
  // =============================================

  describe('parseVariableValue (private, tested via saveNewVariable)', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should parse Integer', async () => {
      component.newVariable = { name: 'count', type: 'Integer', value: '42', isNew: true };
      component.saveNewVariable();

      expect(cockpitService.setProcessInstanceVariable).toHaveBeenCalledWith('pi-1', 'count', 42, 'Integer');
    });

    it('should parse Double', async () => {
      component.newVariable = { name: 'price', type: 'Double', value: '19.99', isNew: true };
      component.saveNewVariable();

      expect(cockpitService.setProcessInstanceVariable).toHaveBeenCalledWith('pi-1', 'price', 19.99, 'Double');
    });

    it('should parse Boolean', async () => {
      component.newVariable = { name: 'flag', type: 'Boolean', value: 'true', isNew: true };
      component.saveNewVariable();

      expect(cockpitService.setProcessInstanceVariable).toHaveBeenCalledWith('pi-1', 'flag', true, 'Boolean');
    });

    it('should parse Json', async () => {
      component.newVariable = { name: 'data', type: 'Json', value: '{"key":"val"}', isNew: true };
      component.saveNewVariable();

      expect(cockpitService.setProcessInstanceVariable).toHaveBeenCalledWith(
        'pi-1', 'data', { key: 'val' }, 'Json'
      );
    });
  });

  // =============================================
  // Activity Selection (like AngularJS)
  // =============================================

  describe('activity selection', () => {
    it('should select an activity', () => {
      component.selectActivity('UserTask_1');
      expect(component.selectedActivityId).toBe('UserTask_1');
      expect(component.selectedActivityIds).toEqual(['UserTask_1']);
    });

    it('should toggle activity selection (single click)', () => {
      component.handleActivityInstanceSelection('ai-1', 'UserTask_1', null);
      expect(component.selectedActivityId).toBe('UserTask_1');

      component.handleActivityInstanceSelection('ai-1', 'UserTask_1', null);
      expect(component.selectedActivityId).toBeNull();
      expect(component.selectedActivityIds).toEqual([]);
    });

    it('should support multi-select with ctrl key', () => {
      const ctrlEvent = { ctrlKey: true } as MouseEvent;
      component.handleActivityInstanceSelection('ai-1', 'UserTask_1', ctrlEvent);
      component.handleActivityInstanceSelection('ai-2', 'ServiceTask_1', ctrlEvent);

      expect(component.selectedActivityIds).toContain('UserTask_1');
      expect(component.selectedActivityIds).toContain('ServiceTask_1');
    });

    it('should deselect in multi-select with ctrl key', () => {
      const ctrlEvent = { ctrlKey: true } as MouseEvent;
      component.handleActivityInstanceSelection('ai-1', 'UserTask_1', ctrlEvent);
      component.handleActivityInstanceSelection('ai-2', 'ServiceTask_1', ctrlEvent);
      component.handleActivityInstanceSelection('ai-1', 'UserTask_1', ctrlEvent);

      expect(component.selectedActivityIds).not.toContain('UserTask_1');
      expect(component.selectedActivityIds).toContain('ServiceTask_1');
    });

    it('should clear selection', () => {
      component.selectActivity('UserTask_1');
      component.clearActivitySelection();
      expect(component.selectedActivityId).toBeNull();
      expect(component.selectedActivityIds).toEqual([]);
    });
  });

  // =============================================
  // Process Actions (suspend, resume, cancel)
  // =============================================

  describe('suspendInstance', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should call suspendProcessInstance', async () => {
      component.suspendInstance();


      expect(cockpitService.suspendProcessInstance).toHaveBeenCalledWith('pi-1');
    });

    it('should not suspend when no process instance', () => {
      component.processInstance = null;
      component.suspendInstance();
      expect(cockpitService.suspendProcessInstance).not.toHaveBeenCalled();
    });

    it('should not suspend when action in progress', () => {
      component.actionInProgress = true;
      component.suspendInstance();
      expect(cockpitService.suspendProcessInstance).not.toHaveBeenCalled();
    });
  });

  describe('resumeInstance', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should call resumeProcessInstance', async () => {
      component.resumeInstance();


      expect(cockpitService.resumeProcessInstance).toHaveBeenCalledWith('pi-1');
    });
  });

  describe('cancelInstance', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should call cancelProcessInstance and navigate', async () => {
      const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      component.cancelInstance();


      expect(cockpitService.cancelProcessInstance).toHaveBeenCalledWith('pi-1', undefined);
      expect(navigateSpy).toHaveBeenCalledWith(['/cockpit/processes']);
    });

    it('should pass cancel reason if provided', async () => {
      vi.spyOn(router, 'navigate').mockResolvedValue(true);
      component.cancelReason = 'No longer needed';
      component.cancelInstance();


      expect(cockpitService.cancelProcessInstance).toHaveBeenCalledWith('pi-1', 'No longer needed');
    });
  });

  // =============================================
  // Job Actions
  // =============================================

  describe('job actions', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should retry a job', async () => {
      component.retryJob('job-1');

      expect(cockpitService.retryJob).toHaveBeenCalledWith('job-1');
    });

    it('should retry all jobs', async () => {
      component.retryAllJobs();

      expect(cockpitService.setJobRetriesByProcessInstance).toHaveBeenCalledWith('pi-1', 1);
    });

    it('should retry incident via job configuration', async () => {
      component.retryIncident(mockIncidents[0]);

      expect(cockpitService.retryJob).toHaveBeenCalledWith('job-1');
    });
  });

  // =============================================
  // Computed Properties
  // =============================================

  describe('computed properties', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });

    });

    it('should extract running activity ids from tree', () => {
      const ids = component.runningActivityIds;
      expect(ids).toContain('UserTask_1');
    });

    it('isProcessRunning should return true for ACTIVE', () => {
      expect(component.isProcessRunning()).toBe(true);
    });

    it('isProcessRunning should return true for SUSPENDED', () => {
      component.processInstance = { ...mockInstance, state: 'SUSPENDED' };
      expect(component.isProcessRunning()).toBe(true);
    });

    it('isProcessRunning should return false for COMPLETED', () => {
      component.processInstance = { ...mockInstance, state: 'COMPLETED' };
      expect(component.isProcessRunning()).toBe(false);
    });

    it('hasFailedJobs should return true when jobs have 0 retries', () => {
      expect(component.hasFailedJobs()).toBe(true);
    });

    it('getFailedJobsCount should count jobs with 0 retries', () => {
      expect(component.getFailedJobsCount()).toBe(1);
    });
  });

  // =============================================
  // State Helpers
  // =============================================

  describe('getStateIcon', () => {
    it('should return correct icon for each state', () => {
      expect(component.getStateIcon('ACTIVE')).toBe(component.faCheckCircle);
      expect(component.getStateIcon('SUSPENDED')).toBe(component.faPauseCircle);
      expect(component.getStateIcon('COMPLETED')).toBe(component.faCheckCircle);
      expect(component.getStateIcon('EXTERNALLY_TERMINATED')).toBe(component.faTimesCircle);
      expect(component.getStateIcon('INTERNALLY_TERMINATED')).toBe(component.faTimesCircle);
    });
  });

  describe('getStateClass', () => {
    it('should return correct class for each state', () => {
      expect(component.getStateClass('ACTIVE')).toBe('state-active');
      expect(component.getStateClass('SUSPENDED')).toBe('state-suspended');
      expect(component.getStateClass('COMPLETED')).toBe('state-completed');
      expect(component.getStateClass('EXTERNALLY_TERMINATED')).toBe('state-terminated');
    });
  });

  // =============================================
  // Utility Methods
  // =============================================

  describe('formatDate', () => {
    it('should format valid date', () => {
      const result = component.formatDate('2026-01-15T10:30:00.000+0000');
      expect(result).not.toBe('-');
    });

    it('should return dash for undefined', () => {
      expect(component.formatDate(undefined)).toBe('-');
    });
  });

  describe('formatValue', () => {
    it('should format null', () => {
      expect(component.formatValue(null)).toBe('null');
    });

    it('should stringify objects', () => {
      expect(component.formatValue({ key: 'val' })).toBe('{"key":"val"}');
    });

    it('should stringify primitives', () => {
      expect(component.formatValue(42)).toBe('42');
      expect(component.formatValue('hello')).toBe('hello');
    });
  });

  // =============================================
  // Diagram Controls
  // =============================================

  describe('diagram controls', () => {
    it('should toggle collapse', () => {
      expect(component.diagramCollapsed).toBe(false);
      component.toggleDiagramCollapse();
      expect(component.diagramCollapsed).toBe(true);
    });

    it('should reset maximize when collapsing', () => {
      component.diagramMaximized = true;
      component.toggleDiagramCollapse();
      expect(component.diagramMaximized).toBe(false);
    });

    it('should toggle maximize', () => {
      expect(component.diagramMaximized).toBe(false);
      component.toggleDiagramMaximize();
      expect(component.diagramMaximized).toBe(true);
    });
  });

  // =============================================
  // Task Assignee Editing
  // =============================================

  describe('task assignee editing', () => {
    it('should start editing task assignee', () => {
      component.startEditTaskAssignee(mockUserTasks[0]);
      expect(component.editingTaskAssignee).toBe('task-1');
      expect(component.editingTaskAssigneeValue).toBe('john');
    });

    it('should cancel editing task assignee', () => {
      component.startEditTaskAssignee(mockUserTasks[0]);
      component.cancelEditTaskAssignee();
      expect(component.editingTaskAssignee).toBeNull();
      expect(component.editingTaskAssigneeValue).toBe('');
    });

    it('should return tasklist URL', () => {
      const url = component.getTasklistUrl(mockUserTasks[0]);
      expect(url).toBe('/orqueio/app/tasklist?task=task-1');
    });
  });

  describe('removal time field', () => {
    it('should display removal time when present', async () => {
      const instanceWithRemovalTime = {
        ...mockInstance,
        removalTime: '2027-01-01T00:00:00.000+0000',
      };
      cockpitService.getProcessInstance.mockReturnValue(of(instanceWithRemovalTime));

      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      await fixture.whenStable();
      fixture.detectChanges();

      const compiled = fixture.nativeElement as HTMLElement;
      const removalTimeDd = compiled.querySelector('.removal-time');
      expect(removalTimeDd).toBeTruthy();
      expect(removalTimeDd?.textContent?.trim()).not.toBe('null');
      expect(removalTimeDd?.textContent?.trim()).not.toBe('-');
    });

    it('should display null when removal time is absent', async () => {
      const instanceWithoutRemovalTime = {
        ...mockInstance,
        removalTime: undefined,
      };
      cockpitService.getProcessInstance.mockReturnValue(of(instanceWithoutRemovalTime));

      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      await fixture.whenStable();
      fixture.detectChanges();

      const compiled = fixture.nativeElement as HTMLElement;
      const removalTimeDd = compiled.querySelector('.removal-time');
      expect(removalTimeDd).toBeTruthy();
      const nullValue = removalTimeDd?.querySelector('.null-value');
      expect(nullValue).toBeTruthy();
      expect(nullValue?.textContent?.trim()).toBe('null');
    });

    it('should not affect other fields', async () => {
      const instanceWithRemovalTime = {
        ...mockInstance,
        removalTime: '2027-01-01T00:00:00.000+0000',
      };
      cockpitService.getProcessInstance.mockReturnValue(of(instanceWithRemovalTime));

      fixture.detectChanges();
      routeParams$.next({ id: 'pi-1' });
      await fixture.whenStable();
      fixture.detectChanges();

      const compiled = fixture.nativeElement as HTMLElement;
      expect(compiled.querySelector('.instance-id')?.textContent?.trim()).toBe('pi-1');
      expect(compiled.querySelector('.definition-key')?.textContent?.trim()).toBe('invoice');
    });
  });
});
