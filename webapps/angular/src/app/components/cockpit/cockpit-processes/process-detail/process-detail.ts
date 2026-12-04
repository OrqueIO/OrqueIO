import { Component, OnInit, OnDestroy, DestroyRef, inject, ViewChild, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faSpinner,
  faExclamationTriangle,
  faCheckCircle,
  faTimesCircle,
  faPauseCircle,
  faClock,
  faPlay,
  faPause,
  faPlus,
  faEdit,
  faTrash,
  faRedo,
  faUser,
  faUsers,
  faTimes,
  faCheck,
  faHome,
  faInfoCircle,
  faChevronUp,
  faChevronDown,
  faExpand,
  faCompress,
  faSitemap,
  faArrowUp,
  faEnvelope,
  faExchangeAlt
} from '@fortawesome/free-solid-svg-icons';
import { forkJoin, of, timeout, catchError } from 'rxjs';
import { map } from 'rxjs/operators';

import { NavMenuService } from '../../../../services/nav-menu.service';
import { COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS } from '../../../../shared/cockpit-menu';
import {
  CockpitService,
  ProcessInstanceDetail,
  ProcessInstance,
  ProcessDefinition,
  Variable,
  Activity,
  Incident,
  ActivityInstanceTree,
  ActivityStatistics,
  Job,
  UserTask,
  ExternalTask,
  MultiValueFilter,
  EventSubscription
} from '../../../../services/cockpit.service';
import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { BetaBadgeComponent } from '../../../../shared/beta-badge/beta-badge';
import { CamDatePipe } from '../../../../pipes/cam-date.pipe';
import { BpmnViewerComponent, ActivityBadge, BpmnElement, CallActivityClickEvent, ParentBreadcrumb, EXPAND_DIAGRAM_STATE_KEY } from '../../../../shared/bpmn-viewer/bpmn-viewer';
import { CorrelateMessageModalComponent } from '../correlate-message-modal/correlate-message-modal';
import { PermissionService } from '../../../../services/permission.service';
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';
import { buildMessageNodeMap, extractMessageNames } from '../../../../utils/message-names.utils';
import { ActivityInstanceTreeComponent } from '../../../../shared/activity-instance-tree/activity-instance-tree';
import { ConfirmDialogComponent } from '../../../../shared/confirm-dialog/confirm-dialog';
import { ClipboardDirective } from '../../../../shared/clipboard-directive/clipboard.directive';
import { CockpitHeaderComponent, BreadcrumbItem } from '../../../../shared/cockpit-header/cockpit-header';
import { SearchWidgetComponent, SearchType, SearchCriteria } from '../../../../shared/search-widget/search-widget';
import { UserAutocompleteComponent } from '../../../../shared/user-autocomplete/user-autocomplete';
import { User } from '../../../../models/admin/user.model';
import { LlmTaskRecord, llmTaskRecords } from '../../../../shared/llm-task/llm-task-records';
import { llmTaskInstructions } from '../../../../shared/llm-task/llm-task-instructions';
import { TranslateService } from '../../../../i18n/translate.service';

type TabType = 'variables' | 'llmCalls' | 'incidents' | 'calledInstances' | 'userTasks' | 'jobs' | 'externalTasks';
type SidebarTab = 'info' | 'filter';

interface VariableEdit {
  name: string;
  type: string;
  value: any;
  isNew: boolean;
}

@Component({
  selector: 'app-process-detail',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    FontAwesomeModule,
    TranslatePipe,
    BetaBadgeComponent,
    CamDatePipe,
    BpmnViewerComponent,
    ActivityInstanceTreeComponent,
    ConfirmDialogComponent,
    ClipboardDirective,
    CockpitHeaderComponent,
    SearchWidgetComponent,
    UserAutocompleteComponent,
    CorrelateMessageModalComponent
  ],
  templateUrl: './process-detail.html',
  styleUrls: ['./process-detail.css'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProcessDetailComponent implements OnInit, OnDestroy {
  private translateService = inject(TranslateService);

  @ViewChild(BpmnViewerComponent) bpmnViewer?: BpmnViewerComponent;

  private destroyRef = inject(DestroyRef);
  private navMenuService = inject(NavMenuService);
  private cdr = inject(ChangeDetectorRef);
  private router = inject(Router);
  private permissionService = inject(PermissionService);

  // Icons
  faSpinner = faSpinner;
  faExclamationTriangle = faExclamationTriangle;
  faCheckCircle = faCheckCircle;
  faTimesCircle = faTimesCircle;
  faPauseCircle = faPauseCircle;
  faClock = faClock;
  faPlay = faPlay;
  faPause = faPause;
  faPlus = faPlus;
  faEdit = faEdit;
  faTrash = faTrash;
  faRedo = faRedo;
  faUser = faUser;
  faUsers = faUsers;
  faTimes = faTimes;
  faCheck = faCheck;
  faHome = faHome;
  faInfoCircle = faInfoCircle;
  faChevronUp = faChevronUp;
  faChevronDown = faChevronDown;
  faExpand = faExpand;
  faCompress = faCompress;
  faSitemap = faSitemap;
  faArrowUp = faArrowUp;
  faEnvelope = faEnvelope;
  faExchangeAlt = faExchangeAlt;

  // Migration entry point: MIGRATE_INSTANCE permission (undefined while loading, null if the check failed)
  // and versions of the instance's definition
  migrateInstancePermission: boolean | null | undefined = undefined;
  migrationVersions: ProcessDefinition[] = [];

  processId = '';
  loading = true;
  transitioning = false;
  loadingDiagram = false;
  actionInProgress = false;

  // Breadcrumbs for header
  breadcrumbs: BreadcrumbItem[] = [];

  // Data
  processInstance: ProcessInstanceDetail | null = null;
  processDefinition: ProcessDefinition | null = null;
  superProcessInstance: ProcessInstance | null = null;
  fromProcess: ProcessInstance | null = null;

  /** Navigation context takes priority; API parent is the fallback for direct URL access. */
  get parentInstance(): ProcessInstance | null {
    return this.fromProcess ?? this.superProcessInstance;
  }

  get activeParentBreadcrumb(): ParentBreadcrumb | null {
    if (this.parentInstance && (!this.fromDefKey || this.fromProcessId) && this.processDefinition) {
      return {
        link: ['/cockpit/processes/instance', this.parentInstance.id],
        label: this.parentInstance.processDefinitionName || this.parentInstance.processDefinitionKey || this.parentInstance.id,
        currentLabel: this.processDefinition.name || this.processDefinition.key
      };
    }
    if (this.fromDefKey && this.processDefinition && !this.fromProcessId) {
      return {
        link: ['/cockpit/processes', this.fromDefKey, 'definition'],
        queryParams: this.parentDefinitionBreadcrumbQueryParams ?? undefined,
        label: this.fromDefName || this.fromDefKey,
        currentLabel: this.processDefinition.name || this.processDefinition.key
      };
    }
    return null;
  }

  fromProcessId: string | null = null;
  // Definition navigation context — set when arriving from a definition view via call activity navigation
  fromDefKey: string | null = null;
  fromDefName: string | null = null;
  fromDefAncestors: Array<{ key: string; name: string }> = [];
  variables: Variable[] = [];
  activities: Activity[] = [];
  incidents: Incident[] = [];
  jobs: Job[] = [];
  userTasks: UserTask[] = [];
  externalTasks: ExternalTask[] = [];
  calledInstances: ProcessInstance[] = [];
  callActivityMapping: Map<string, string[]> = new Map(); // activityId -> calledProcessInstanceIds[]
  filteredCallActivityId: string | null = null;
  bpmnXml: string | null = null;

  // Correlate Message
  showCorrelateModal = false;
  messageSuggestions: string[] = [];
  correlateInitialMessageName: string | null = null;

  // Computed property for Call Activities with instances
  get callActivityIdsWithInstances(): Set<string> {
    return new Set(this.callActivityMapping.keys());
  }

  // Filtered called instances for display
  get displayedCalledInstances(): ProcessInstance[] {
    if (!this.filteredCallActivityId) {
      return this.calledInstances;
    }
    const filteredIds = new Set(this.callActivityMapping.get(this.filteredCallActivityId) ?? []);
    return this.calledInstances.filter(instance => filteredIds.has(instance.id));
  }
  activityTree: ActivityInstanceTree | null = null;
  activityStatistics: ActivityStatistics[] = [];

  // Variable editing
  editingVariable: VariableEdit | null = null;
  showAddVariable = false;
  newVariable: VariableEdit = { name: '', type: 'String', value: '', isNew: true };
  variableTypes = ['String', 'Integer', 'Long', 'Double', 'Boolean', 'Date', 'Object', 'Json'];

  // Variable filtering and sorting
  filteredVariables: Variable[] = [];
  variableFilter = '';
  variableSortBy: 'name' | 'type' = 'name';
  variableSortOrder: 'asc' | 'desc' = 'asc';
  variableSearchCriteria: SearchCriteria[] = [];

  // Variable search types configuration (like AngularJS)
  variableSearchTypes: SearchType[] = [
    {
      key: 'variableName',
      label: 'cockpit.processDetail.variables.name',
      operators: [
        { key: 'eq', label: '=' },
        { key: 'like', label: 'like' }
      ],
      placeholder: 'cockpit.processes.filters.variableName'
    },
    {
      key: 'variableValue',
      label: 'cockpit.processDetail.variables.value',
      operators: [
        { key: 'eq', label: '=' },
        { key: 'neq', label: '!=' },
        { key: 'gt', label: '>' },
        { key: 'gteq', label: '>=' },
        { key: 'lt', label: '<' },
        { key: 'lteq', label: '<=' },
        { key: 'like', label: 'like' }
      ],
      allowName: true,
      placeholder: 'cockpit.processDetail.variables.value'
    },
    {
      key: 'activityInstanceIdIn',
      label: 'cockpit.processDetail.variables.activityInstanceId',
      operators: [
        { key: 'eq', label: '=' }
      ],
      placeholder: 'cockpit.processDetail.variables.activityInstanceIdPlaceholder'
    }
  ];

  // Task editing
  editingTaskAssignee: string | null = null;
  editingTaskAssigneeValue = '';

  // Dialogs
  showCancelDialog = false;
  showSuspendDialog = false;
  cancelReason = '';

  // UI State - Sidebar
  sidebarTab: SidebarTab = 'info';

  // UI State - Diagram
  diagramCollapsed = false;
  diagramMaximized = false;

  // UI State - Tabs
  activeTab: TabType = 'variables';
  tabs: { id: TabType; labelKey: string; badgeCount?: () => number; visible?: () => boolean }[] = [];

  // LLM task records, read from the variables (cached per variables array)
  private llmRecordsSource: Variable[] | null = null;
  private llmRecordsCache: LlmTaskRecord[] = [];
  // The instructions of the LLM tasks, read from the definition's XML (cached per XML)
  private llmInstructionsSource: string | null = null;
  private llmInstructionsCache = new Map<string, string>();
  expandedLlmRecord: string | null = null;

  // UI State - Activity selection (supports multi-select like AngularJS)
  selectedActivityId: string | null = null;
  selectedActivityIds: string[] = [];
  activityFilter = '';
  activityStateFilter: 'all' | 'running' | 'completed' | 'canceled' = 'all';

  constructor(
    private route: ActivatedRoute,
    private cockpitService: CockpitService
  ) {
    this.initTabs();
  }

  private initTabs(): void {
    // Tabs ordered like AngularJS: Variables, Incidents, Called Process Instances, User Tasks, Jobs, External Tasks
    this.tabs = [
      { id: 'variables', labelKey: 'cockpit.processDetail.tabs.variables', badgeCount: () => this.variables.length },
      {
        id: 'llmCalls',
        labelKey: 'cockpit.processDetail.tabs.llmCalls',
        badgeCount: () => this.llmRecords.length,
        visible: () => this.llmRecords.length > 0
      },
      { id: 'incidents', labelKey: 'cockpit.processDetail.tabs.incidents', badgeCount: () => this.openIncidentCount },
      { id: 'calledInstances', labelKey: 'cockpit.processDetail.tabs.calledInstances', badgeCount: () => this.displayedCalledInstances.length },
      { id: 'userTasks', labelKey: 'cockpit.processDetail.tabs.userTasks', badgeCount: () => this.userTasks.length },
      { id: 'jobs', labelKey: 'cockpit.processDetail.tabs.jobs', badgeCount: () => this.jobs.length },
      { id: 'externalTasks', labelKey: 'cockpit.processDetail.tabs.externalTasks', badgeCount: () => this.externalTasks.length }
    ];
  }

  ngOnInit(): void {
    this.navMenuService.setMenuItems(COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS);

    // route.params emits only when THIS component's route params change.
    // snapshot.queryParams is atomically updated before params fires, so reading
    // it here always gives the current ?from= value without a separate subscription
    // that would race against loadProcessData().
    this.route.params
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        // Restore expand state on every navigation — must be here, not ngOnInit,
        // because Angular reuses the same component instance for the same route
        // and ngOnInit only runs once.
        this.diagramMaximized = (window.history.state as any)?.[EXPAND_DIAGRAM_STATE_KEY] === true;
        const fromId: string | null = this.route.snapshot.queryParams['from'] || null;
        this.processId = params['id'];
        this.fromProcessId = fromId;
        this.fromProcess = null;
        this.fromDefKey = this.route.snapshot.queryParams['fromDef'] || null;
        this.fromDefName = this.route.snapshot.queryParams['fromDefName'] || null;
        try {
          this.fromDefAncestors = JSON.parse(this.route.snapshot.queryParams['fromDefAncestors'] || '[]');
        } catch {
          this.fromDefAncestors = [];
        }
        if (fromId) {
          this.loadFromProcess(fromId);
        }
        this.loadProcessData();
      });
  }

  ngOnDestroy(): void {
    this.navMenuService.clearMenuItems();
  }

  // Query params for the parent definition breadcrumb link — restores full ancestor context
  get parentDefinitionBreadcrumbQueryParams(): Record<string, string> | null {
    if (!this.fromDefAncestors.length) return null;
    const grandparent = this.fromDefAncestors[this.fromDefAncestors.length - 1];
    const remaining = this.fromDefAncestors.slice(0, -1);
    const params: Record<string, string> = { from: grandparent.key, fromName: grandparent.name };
    if (remaining.length > 0) params['ancestors'] = JSON.stringify(remaining);
    return params;
  }

  loadProcessData(): void {
    const isInitialLoad = this.processInstance === null;
    this.loading = isInitialLoad;
    this.transitioning = !isInitialLoad;
    this.expandedLlmRecord = null;
    // Reset navigation-specific state on every load
    this.superProcessInstance = null;
    this.calledInstances = [];
    this.callActivityMapping = new Map();
    this.filteredCallActivityId = null;
    // Keep bpmnXml, activityTree, activityStatistics in place during transition
    // so the existing diagram remains visible while new data loads
    if (isInitialLoad) {
      this.bpmnXml = null;
      this.activityTree = null;
      this.activityStatistics = [];
    }
    this.cdr.markForCheck();

    // Load process instance
    this.cockpitService.getProcessInstance(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (instance) => {
          this.processInstance = instance;
          this.loading = false;
          this.transitioning = false;
          this.updateBreadcrumbs();
          this.cdr.markForCheck();

          if (instance?.processDefinitionId) {
            this.loadBpmnDiagram(instance.processDefinitionId);
            this.loadActivityStatistics(instance.processDefinitionId);
            this.loadProcessDefinition(instance.processDefinitionId);
          }
          this.loadMigrationEntry(instance);

          // Load runtime activity tree for running processes
          if (instance?.state === 'ACTIVE' || instance?.state === 'SUSPENDED') {
            this.loadActivityInstanceTree();
            this.loadJobs();
            this.loadUserTasks();
            this.loadExternalTasks();
          }

          // Load super process instance if this is a sub-process
          if (instance?.superProcessInstanceId) {
            this.loadSuperProcessInstance(instance.superProcessInstanceId, this.processId);
          } else if (this.fromProcessId) {
            // Fallback: API didn't return superProcessInstanceId but user navigated
            // from a parent via ?from=parentId — use that ID to load the parent instance
            this.loadSuperProcessInstance(this.fromProcessId, this.processId);
          }

        },
        error: () => {
          this.loading = false;
          this.transitioning = false;
          this.cdr.markForCheck();
        }
      });

    // Load called instances and call activity mapping in parallel with other data
    this.loadCalledInstances();
    this.loadCallActivityMapping();

    // Load variables
    this.cockpitService.getProcessInstanceVariables(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (variables) => {
          this.variables = variables;
          this.leaveHiddenTab();
          this.applyVariableFilter();
          this.cdr.markForCheck();
        }
      });

    // Load activities (history)
    this.cockpitService.getProcessInstanceActivities(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (activities) => {
          this.activities = activities;
          this.cdr.markForCheck();
        }
      });

    // Load incidents
    this.loadIncidents();
  }

  private loadIncidents(): void {
    // Try runtime incidents first, then history
    this.cockpitService.getProcessInstanceIncidents(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (incidents) => {
          if (incidents.length === 0) {
            // Fallback to history incidents
            this.cockpitService.getHistoryIncidents(this.processId)
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe({
                next: (historyIncidents) => {
                  this.incidents = historyIncidents;
                  this.cdr.markForCheck();
                }
              });
          } else {
            this.incidents = incidents;
            this.cdr.markForCheck();
          }
        }
      });
  }

  private loadBpmnDiagram(definitionId: string): void {
    this.loadingDiagram = true;
    this.cdr.markForCheck();
    this.cockpitService.getBpmn20Xml(definitionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.bpmnXml = response?.bpmn20Xml || null;
          this.loadingDiagram = false;
          this.cdr.markForCheck();
        },
        error: () => {
          this.loadingDiagram = false;
          this.cdr.markForCheck();
        }
      });
  }

  private loadActivityStatistics(definitionId: string): void {
    this.cockpitService.getActivityStatistics(definitionId, true)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (stats) => {
          this.activityStatistics = stats;
          this.cdr.markForCheck();
        }
      });
  }

  private loadProcessDefinition(definitionId: string): void {
    this.cockpitService.getProcessDefinition(definitionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (definition) => {
          this.processDefinition = definition;
          this.updateBreadcrumbs();
          this.cdr.markForCheck();
        }
      });
  }

  private updateBreadcrumbs(): void {
    if (!this.processInstance) {
      this.breadcrumbs = [];
      return;
    }

    const processName = this.processDefinition?.name || this.processInstance.processDefinitionKey;

    this.breadcrumbs = [
      {
        translateKey: 'cockpit.menu.processes',
        route: '/cockpit/processes'
      },
      {
        label: processName,
        route: `/cockpit/processes/${this.processInstance.processDefinitionKey}/instances`
      },
      {
        label: this.processInstance.id
      }
    ];
  }

  private loadActivityInstanceTree(): void {
    this.cockpitService.getActivityInstanceTree(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tree) => {
          this.activityTree = tree;
          this.cdr.markForCheck();
        }
      });
  }

  private loadJobs(): void {
    this.cockpitService.getJobsByProcessInstance(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (jobs) => {
          this.jobs = jobs;
          this.cdr.markForCheck();
        }
      });
  }

  private loadUserTasks(): void {
    // Load both runtime and history tasks
    forkJoin({
      runtime: this.cockpitService.getUserTasksByProcessInstance(this.processId),
      history: this.cockpitService.getHistoryUserTasksByProcessInstance(this.processId)
    }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ runtime, history }) => {
          // Merge and deduplicate
          const taskMap = new Map<string, UserTask>();
          [...runtime, ...history].forEach(t => taskMap.set(t.id, t));
          this.userTasks = Array.from(taskMap.values());
          this.cdr.markForCheck();
        }
      });
  }

  private loadExternalTasks(): void {
    this.cockpitService.getExternalTasksByProcessInstance(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tasks) => {
          this.externalTasks = tasks;
          this.cdr.markForCheck();
        }
      });
  }

  private loadCalledInstances(): void {
    this.cockpitService.getCalledProcessInstances(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (instances) => {
          this.calledInstances = instances;
          this.cdr.markForCheck();
        }
      });
  }


  private loadCallActivityMapping(): void {
    this.cockpitService.getCallActivityMapping(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (mapping) => {
          this.callActivityMapping = mapping;
          this.cdr.markForCheck();
        }
      });
  }

  private loadFromProcess(fromProcessId: string): void {
    this.cockpitService.getProcessInstance(fromProcessId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (instance) => {
          if (this.fromProcessId === fromProcessId) {
            this.fromProcess = instance;
            this.cdr.markForCheck();
          }
        }
      });
  }

  private loadSuperProcessInstance(superProcessInstanceId: string, forProcessId: string): void {
    this.cockpitService.getProcessInstance(superProcessInstanceId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (instance) => {
          // Guard: processId is updated synchronously on route change, so this
          // correctly rejects stale responses from a previous child page navigation
          if (this.processId === forProcessId) {
            this.superProcessInstance = instance;
            this.cdr.markForCheck();
          }
        }
      });
  }

  // Diagram controls
  toggleDiagramCollapse(): void {
    this.diagramCollapsed = !this.diagramCollapsed;
    if (this.diagramCollapsed) {
      this.diagramMaximized = false;
    }
    this.cdr.markForCheck();
    // Resize diagram after transition completes
    if (!this.diagramCollapsed) {
      this.resizeDiagramAfterTransition();
    }
  }

  toggleDiagramMaximize(): void {
    this.diagramMaximized = !this.diagramMaximized;
    this.cdr.markForCheck();
    // Resize diagram after transition completes
    this.resizeDiagramAfterTransition();
  }

  onBpmnViewerReady(): void {
    setTimeout(() => {
      this.bpmnViewer?.resize();
      const elements = this.bpmnViewer?.getAllElements() ?? [];
      const nodeMap = buildMessageNodeMap(elements);
      this.messageSuggestions = extractMessageNames(elements);
      if (nodeMap.size > 0) {
        this.bpmnViewer?.addCorrelateOverlays(nodeMap, (name, activityId) => {
          if (activityId && this.processInstance?.id) {
            this.cockpitService.getEventSubscriptions({
              processInstanceId: this.processInstance.id,
              activityId: activityId,
              eventType: 'message',
              firstResult: 0,
              maxResults: 50
            })
              .pipe(
                timeout(3000),
                map(subscriptions => subscriptions.length > 0 ? subscriptions[0].eventName : name),
                catchError(() => of(name)),
                takeUntilDestroyed(this.destroyRef)
              )
              .subscribe(messageName => {
                this.correlateInitialMessageName = messageName;
                this.showCorrelateModal = true;
                this.cdr.markForCheck();
              });
          } else {
            this.correlateInitialMessageName = name;
            this.showCorrelateModal = true;
            this.cdr.markForCheck();
          }
        });
      }
      this.cdr.markForCheck();
    });
  }

  openCorrelateMessage(): void {
    this.correlateInitialMessageName = null;
    this.showCorrelateModal = true;
    this.cdr.markForCheck();
  }

  onCorrelateOpenBatchOp(messageName: string | null): void {
    this.showCorrelateModal = false;

    const criterion: MultiValueFilter = {
      field: 'instanceId',
      values: [this.processId]
    };

    const state = {
      operationId: 'correlate',
      mode: 'query',
      step: 1,
      filterCriteria: [criterion],
      messageName: messageName ?? undefined,
      vnIgnoreCase: false,
      vvIgnoreCase: false,
      selectedIds: [],
      correlateVariableDefs: []
    };

    sessionStorage.setItem('batchOpsWizardState', JSON.stringify(state));
    this.router.navigate(['/cockpit/batch/operations']);
  }

  private resizeDiagramAfterTransition(): void {
    // Wait for CSS transition (0.3s) to complete before resizing
    setTimeout(() => {
      this.bpmnViewer?.resize();
    }, 350);
  }

  // Activity selection (AngularJS style with multi-select support)
  handleBpmnElementSelection(element: BpmnElement, event?: MouseEvent): void {
    this.handleActivityInstanceSelection(element.id, element.id, event || null);
  }

  handleActivityInstanceSelection(_instanceId: string, activityId: string, event: MouseEvent | null): void {
    const ctrlKey = event?.ctrlKey || event?.metaKey || false;

    if (ctrlKey) {
      // Multi-select mode
      const index = this.selectedActivityIds.indexOf(activityId);
      if (index > -1) {
        this.selectedActivityIds.splice(index, 1);
      } else {
        this.selectedActivityIds.push(activityId);
      }
      this.selectedActivityId = this.selectedActivityIds.length > 0
        ? this.selectedActivityIds[this.selectedActivityIds.length - 1]
        : null;
    } else {
      // Single select mode
      if (this.selectedActivityId === activityId) {
        this.selectedActivityId = null;
        this.selectedActivityIds = [];
      } else {
        this.selectedActivityId = activityId;
        this.selectedActivityIds = [activityId];
      }
    }

    // Scroll to element in diagram
    if (this.selectedActivityId && this.bpmnViewer) {
      this.bpmnViewer.scrollToElement(this.selectedActivityId);
    }

    this.cdr.markForCheck();
  }

  clearActivitySelection(): void {
    this.selectedActivityId = null;
    this.selectedActivityIds = [];
    this.cdr.markForCheck();
  }

  selectActivity(activityId: string): void {
    this.selectedActivityId = activityId;
    this.selectedActivityIds = [activityId];
    if (this.bpmnViewer) {
      this.bpmnViewer.scrollToElement(activityId);
    }
    this.cdr.markForCheck();
  }

  onActivityHover(_activityId: string | null): void {
    // Could add hover highlight here if needed
  }

  onDiagramElementHover(event: any): void {
    if (!event || typeof event !== 'object') {
      return;
    }

    const isNewFormat = 'side' in event && 'element' in event;
    if (isNewFormat) {
      return;
    }

  }

  // Call Activity Navigation
  navigateToCalledInstance(event: CallActivityClickEvent): void {
    const { callActivityId, calledElement } = event;
    const calledInstanceIds = this.callActivityMapping.get(callActivityId);

    if (calledInstanceIds && calledInstanceIds.length > 0) {
      if (calledInstanceIds.length === 1) {
        this.router.navigate(['/cockpit/processes/instance', calledInstanceIds[0]], {
          queryParams: { from: this.processId },
          state: { [EXPAND_DIAGRAM_STATE_KEY]: this.diagramMaximized }
        });
      } else {
        // Multiple instances: show filtered called instances tab
        this.filteredCallActivityId = callActivityId;
        this.activeTab = 'calledInstances';
        this.cdr.markForCheck();
        setTimeout(() => {
          const tabsElement = document.querySelector('.ctn-content-bottom');
          tabsElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 100);
      }
    } else if (calledElement) {
      // No instances yet: navigate to the called process definition.
      // Capture synchronously so the async HTTP response gets the correct parent context.
      const fromKey = this.processDefinition?.key || this.processInstance?.processDefinitionKey || '';
      const fromName = this.processDefinition?.name || fromKey;
      // Pass fromInstance so the definition page can propagate the navigation
      // context to its instance links — users clicking an instance from there
      // will land with ?from=<this instance id> and see the correct breadcrumb.
      const fromInstance = this.processId;
      this.cockpitService.getProcessDefinitionByKey(calledElement)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(definition => {
          if (definition) {
            this.router.navigate(['/cockpit/processes', calledElement, 'definition'], {
              queryParams: { from: fromKey, fromName, fromInstance },
              state: { [EXPAND_DIAGRAM_STATE_KEY]: this.diagramMaximized }
            });
          } else {
            this.bpmnViewer?.showCallActivityError(
              callActivityId,
              `Process definition '${calledElement}' not found`
            );
          }
        });
    }
  }

  // Actions
  suspendInstance(): void {
    if (!this.processInstance || this.actionInProgress) return;
    this.actionInProgress = true;
    this.cdr.markForCheck();

    this.cockpitService.suspendProcessInstance(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.loadProcessData();
          this.actionInProgress = false;
          this.showSuspendDialog = false;
        },
        error: () => {
          this.actionInProgress = false;
          this.cdr.markForCheck();
        }
      });
  }

  resumeInstance(): void {
    if (!this.processInstance || this.actionInProgress) return;
    this.actionInProgress = true;
    this.cdr.markForCheck();

    this.cockpitService.resumeProcessInstance(this.processId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.loadProcessData();
          this.actionInProgress = false;
        },
        error: () => {
          this.actionInProgress = false;
          this.cdr.markForCheck();
        }
      });
  }

  cancelInstance(): void {
    if (!this.processInstance || this.actionInProgress) return;
    this.actionInProgress = true;
    this.cdr.markForCheck();

    this.cockpitService.cancelProcessInstance(this.processId, this.cancelReason || undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.showCancelDialog = false;
          this.cancelReason = '';
          this.router.navigate(['/cockpit/processes']);
        },
        error: () => {
          this.actionInProgress = false;
          this.cdr.markForCheck();
        }
      });
  }

  // Job actions
  retryJob(jobId: string): void {
    this.cockpitService.retryJob(jobId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.loadJobs();
          this.loadIncidents();
        }
      });
  }

  retryAllJobs(): void {
    this.cockpitService.setJobRetriesByProcessInstance(this.processId, 1)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.loadJobs();
          this.loadIncidents();
        }
      });
  }

  suspendJob(job: Job): void {
    this.cockpitService.suspendJob(job.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.loadJobs()
      });
  }

  resumeJob(job: Job): void {
    this.cockpitService.resumeJob(job.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.loadJobs()
      });
  }

  recalculateJobDueDate(job: Job): void {
    this.cockpitService.recalculateJobDueDate(job.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.loadJobs()
      });
  }

  // Incident actions
  retryIncident(incident: Incident): void {
    if (incident.configuration && this.isIncidentOpen(incident)) {
      this.retryJob(incident.configuration);
    }
  }

  /**
   * Runtime incidents (GET /incident) are always open and carry their creation date as incidentTimestamp;
   * historic ones (GET /history/incident) carry it as createTime, with open, resolved, deleted and endTime.
   */
  incidentCreateTime(incident: Incident): string | undefined {
    return incident.incidentTimestamp || incident.createTime;
  }

  incidentState(incident: Incident): 'open' | 'resolved' | 'deleted' {
    if (incident.deleted) {
      return 'deleted';
    }
    if (incident.resolved || (incident.open === false) || (incident.open === undefined && !!incident.endTime)) {
      return 'resolved';
    }
    return 'open';
  }

  isIncidentOpen(incident: Incident): boolean {
    return this.incidentState(incident) === 'open';
  }

  get openIncidentCount(): number {
    return this.incidents.filter(incident => this.isIncidentOpen(incident)).length;
  }

  incidentIcon(incident: Incident) {
    switch (this.incidentState(incident)) {
      case 'resolved':
        return this.faCheckCircle;
      case 'deleted':
        return this.faTimesCircle;
      default:
        return this.faExclamationTriangle;
    }
  }

  // Variable management
  startAddVariable(): void {
    this.newVariable = { name: '', type: 'String', value: '', isNew: true };
    this.showAddVariable = true;
  }

  cancelAddVariable(): void {
    this.showAddVariable = false;
    this.newVariable = { name: '', type: 'String', value: '', isNew: true };
  }

  saveNewVariable(): void {
    if (!this.newVariable.name.trim() || !this.isProcessRunning()) return;

    const value = this.parseVariableValue(this.newVariable.value, this.newVariable.type);
    this.cockpitService.setProcessInstanceVariable(
      this.processId,
      this.newVariable.name,
      value,
      this.newVariable.type
    ).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.showAddVariable = false;
          this.cockpitService.getProcessInstanceVariables(this.processId)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(variables => {
              this.variables = variables;
              this.leaveHiddenTab();
              this.applyVariableFilter();
              this.cdr.markForCheck();
            });
        }
      });
  }

  startEditVariable(variable: Variable): void {
    if (!this.isProcessRunning()) return;
    this.editingVariable = {
      name: variable.name,
      type: variable.type,
      value: this.formatVariableForEdit(variable.value, variable.type),
      isNew: false
    };
  }

  cancelEditVariable(): void {
    this.editingVariable = null;
  }

  saveEditVariable(): void {
    if (!this.editingVariable || !this.isProcessRunning()) return;

    const value = this.parseVariableValue(this.editingVariable.value, this.editingVariable.type);
    this.cockpitService.setProcessInstanceVariable(
      this.processId,
      this.editingVariable.name,
      value,
      this.editingVariable.type
    ).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.editingVariable = null;
          this.cockpitService.getProcessInstanceVariables(this.processId)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(variables => {
              this.variables = variables;
              this.leaveHiddenTab();
              this.applyVariableFilter();
              this.cdr.markForCheck();
            });
        }
      });
  }

  deleteVariable(variableName: string): void {
    if (!this.isProcessRunning()) return;

    this.cockpitService.deleteProcessInstanceVariable(this.processId, variableName)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.variables = this.variables.filter(v => v.name !== variableName);
          this.leaveHiddenTab();
          this.applyVariableFilter();
          this.cdr.markForCheck();
        }
      });
  }

  navigateToScope(variable: Variable): void {
    if (variable.activityInstanceId) {
      this.selectActivity(variable.activityInstanceId);
    }
  }

  private parseVariableValue(value: string, type: string): any {
    switch (type) {
      case 'Integer':
      case 'Long':
        return parseInt(value, 10);
      case 'Double':
        return parseFloat(value);
      case 'Boolean':
        return value.toLowerCase() === 'true';
      case 'Json':
      case 'Object':
        try {
          return JSON.parse(value);
        } catch {
          return value;
        }
      default:
        return value;
    }
  }

  private formatVariableForEdit(value: any, type: string): string {
    if (value === null || value === undefined) return '';
    if (type === 'Json' || type === 'Object') {
      return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
    }
    return String(value);
  }

  // Variable filtering and sorting
  applyVariableFilter(): void {
    let filtered = [...this.variables];

    // Apply search criteria filters
    if (this.variableSearchCriteria.length > 0) {
      filtered = filtered.filter(v => this.matchesSearchCriteria(v));
    }

    // Apply sorting
    filtered.sort((a, b) => {
      const aVal = this.variableSortBy === 'name' ? a.name : a.type;
      const bVal = this.variableSortBy === 'name' ? b.name : b.type;
      const comparison = aVal.localeCompare(bVal);
      return this.variableSortOrder === 'asc' ? comparison : -comparison;
    });

    this.filteredVariables = filtered;
  }

  private matchesSearchCriteria(variable: Variable): boolean {
    // All criteria must match (AND logic)
    return this.variableSearchCriteria.every(criteria => {
      switch (criteria.type.key) {
        case 'variableName':
          return this.matchOperator(variable.name, criteria.operator.key, criteria.value);
        case 'variableValue':
          // If criteria has a name, it must match the variable name
          if (criteria.name && variable.name !== criteria.name) {
            return false;
          }
          return this.matchOperator(String(variable.value), criteria.operator.key, criteria.value);
        case 'activityInstanceIdIn':
          return variable.activityInstanceId === criteria.value;
        default:
          return true;
      }
    });
  }

  private matchOperator(actual: string, operator: string, expected: string): boolean {
    const actualLower = actual.toLowerCase();
    const expectedLower = expected.toLowerCase();

    switch (operator) {
      case 'eq':
        return actualLower === expectedLower;
      case 'neq':
        return actualLower !== expectedLower;
      case 'like':
        return actualLower.includes(expectedLower);
      case 'gt':
        return parseFloat(actual) > parseFloat(expected);
      case 'gteq':
        return parseFloat(actual) >= parseFloat(expected);
      case 'lt':
        return parseFloat(actual) < parseFloat(expected);
      case 'lteq':
        return parseFloat(actual) <= parseFloat(expected);
      default:
        return true;
    }
  }

  onVariableSearchChange(criteria: SearchCriteria[]): void {
    this.variableSearchCriteria = criteria;
    this.applyVariableFilter();
    this.cdr.markForCheck();
  }

  sortVariables(column: 'name' | 'type'): void {
    if (this.variableSortBy === column) {
      this.variableSortOrder = this.variableSortOrder === 'asc' ? 'desc' : 'asc';
    } else {
      this.variableSortBy = column;
      this.variableSortOrder = 'asc';
    }
    this.applyVariableFilter();
  }

  getVariableScope(variable: Variable): string | null {
    if (!variable.activityInstanceId) return null;

    // Find the activity that matches this variable's activityInstanceId
    const activity = this.activities.find(a => a.id === variable.activityInstanceId);
    if (activity) {
      return activity.activityName || activity.activityType || activity.activityId;
    }

    // Check in activity tree for running activities
    if (this.activityTree) {
      const scopeName = this.findActivityNameInTree(this.activityTree, variable.activityInstanceId);
      if (scopeName) return scopeName;
    }

    return null;
  }

  getVariableScopeTooltip(variable: Variable): string {
    const scopeName = this.getVariableScope(variable);
    if (!scopeName) return '';

    // Find activity details for more context
    const activity = this.activities.find(a => a.id === variable.activityInstanceId);
    if (activity) {
      const parts = [];
      if (activity.activityName) parts.push(activity.activityName);
      if (activity.activityType) parts.push(`(${activity.activityType})`);
      if (activity.activityId && activity.activityId !== activity.activityName) {
        parts.push(`ID: ${activity.activityId}`);
      }
      return parts.join(' ');
    }

    return `Scope: ${scopeName}`;
  }

  private findActivityNameInTree(tree: ActivityInstanceTree, activityInstanceId: string): string | null {
    if (tree.id === activityInstanceId) {
      return tree.activityName || tree.activityType || tree.activityId || null;
    }

    if (tree.childActivityInstances) {
      for (const child of tree.childActivityInstances) {
        const result = this.findActivityNameInTree(child, activityInstanceId);
        if (result) return result;
      }
    }

    return null;
  }

  // Task assignee editing
  startEditTaskAssignee(task: UserTask): void {
    this.editingTaskAssignee = task.id;
    this.editingTaskAssigneeValue = task.assignee || '';
  }

  cancelEditTaskAssignee(): void {
    this.editingTaskAssignee = null;
    this.editingTaskAssigneeValue = '';
    this.cdr.markForCheck();
  }

  onTaskAssigneeSelected(task: UserTask, user: User | null): void {
    if (user) {
      this.cockpitService.setTaskAssignee(task.id, user.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.editingTaskAssignee = null;
            this.editingTaskAssigneeValue = '';
            this.loadUserTasks();
            this.cdr.markForCheck();
          }
        });
    } else {
      // Clear assignee
      this.cockpitService.setTaskAssignee(task.id, null)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.editingTaskAssignee = null;
            this.editingTaskAssigneeValue = '';
            this.loadUserTasks();
            this.cdr.markForCheck();
          }
        });
    }
  }

getTasklistUrl(task: UserTask): string {
  const base = (window as any).__ORQUEIO_BASE__ || '/orqueio';
  return `${base}/app/tasklist?task=${task.id}`;
}

  openIdentityLinksModal(task: UserTask, type: 'user' | 'group'): void {
    // TODO: Implement identity links modal
  }

  // Computed properties for BPMN viewer
  get activityBadges(): ActivityBadge[] {
    return this.activityStatistics.map(stat => ({
      activityId: stat.id,
      instances: stat.instances,
      incidents: stat.incidents.reduce((sum, inc) => sum + inc.incidentCount, 0)
    }));
  }

  get runningActivityIds(): string[] {
    if (!this.activityTree) return [];
    return this.extractRunningActivityIds(this.activityTree);
  }

  private extractRunningActivityIds(tree: ActivityInstanceTree): string[] {
    const ids: string[] = [];

    if (tree.activityId && tree.activityId !== tree.processDefinitionId) {
      ids.push(tree.activityId);
    }

    if (tree.childActivityInstances) {
      tree.childActivityInstances.forEach(child => {
        ids.push(...this.extractRunningActivityIds(child));
      });
    }

    if (tree.childTransitionInstances) {
      tree.childTransitionInstances.forEach(transition => {
        ids.push(transition.activityId);
      });
    }

    return ids;
  }

  // UI Actions
  setActiveTab(tab: TabType): void {
    this.activeTab = tab;
  }

  // Helper methods
  getStateIcon(state: string): any {
    switch (state) {
      case 'ACTIVE':
        return this.faCheckCircle;
      case 'SUSPENDED':
        return this.faPauseCircle;
      case 'COMPLETED':
        return this.faCheckCircle;
      case 'EXTERNALLY_TERMINATED':
      case 'INTERNALLY_TERMINATED':
        return this.faTimesCircle;
      default:
        return this.faCheckCircle;
    }
  }

  getStateClass(state: string): string {
    switch (state) {
      case 'ACTIVE':
        return 'state-active';
      case 'SUSPENDED':
        return 'state-suspended';
      case 'COMPLETED':
        return 'state-completed';
      case 'EXTERNALLY_TERMINATED':
      case 'INTERNALLY_TERMINATED':
        return 'state-terminated';
      default:
        return '';
    }
  }

  formatDate(dateStr: string | undefined): string {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    return date.toLocaleString(this.translateService.locale);
  }

  formatValue(value: any): string {
    if (value === null || value === undefined) return 'null';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  isProcessRunning(): boolean {
    return this.processInstance?.state === 'ACTIVE' || this.processInstance?.state === 'SUSPENDED';
  }

  // ==================== Migration entry point ====================

  /**
   * Checks MIGRATE_INSTANCE on the definition and loads its versions, in parallel (only for running instances).
   * Both are loaded with or without the permission: without it, the entry point is shown disabled.
   */
  private loadMigrationEntry(instance: ProcessInstanceDetail | null): void {
    this.migrateInstancePermission = undefined;
    this.migrationVersions = [];
    const key = instance?.processDefinitionKey;
    const instanceId = instance?.id;
    if (!key || !this.isProcessRunning()) return;

    forkJoin({
      allowed: this.permissionService.checkAuthorization('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, key),
      versions: this.cockpitService.getProcessDefinitionVersions(key).pipe(catchError(() => of([] as ProcessDefinition[])))
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ allowed, versions }) => {
        if (this.processInstance?.id !== instanceId) return;
        this.migrationVersions = versions || [];
        this.migrateInstancePermission = allowed;
        this.cdr.markForCheck();
      });
  }

  /** Denied by the engine; a failed check (null) does not block, the engine stays the final judge. */
  get migrateInstanceDenied(): boolean {
    return this.migrateInstancePermission === false;
  }

  /** Versions in the same tenant as the instance's definition (migration stays within a tenant). */
  private get migrationCandidateVersions(): ProcessDefinition[] {
    const tenantId = this.processInstance?.tenantId ?? null;
    return this.migrationVersions.filter(v => (v.tenantId ?? null) === tenantId);
  }

  get migrationCurrentVersion(): number | null {
    const id = this.processInstance?.processDefinitionId;
    return this.migrationVersions.find(v => v.id === id)?.version ?? this.processDefinition?.version ?? null;
  }

  get migrationLatestDefinition(): ProcessDefinition | null {
    return this.migrationCandidateVersions.reduce<ProcessDefinition | null>(
      (latest, v) => (!latest || v.version > latest.version ? v : latest), null);
  }

  /**
   * Any running instance, whatever the number of versions (the target can be another process definition),
   * once the permission check has answered; disabled without the permission.
   */
  get showMigrateInstance(): boolean {
    return this.isProcessRunning() && this.migrateInstancePermission !== undefined;
  }

  get isOnLatestVersion(): boolean {
    const latest = this.migrationLatestDefinition;
    return !latest || latest.id === this.processInstance?.processDefinitionId;
  }

  get migrateInstanceTooltip(): string {
    if (this.migrateInstanceDenied) {
      return this.translateService.instant('cockpit.processes.migrateEntry.noPermission');
    }
    const title = this.translateService.instant('cockpit.processDetail.migrateEntry.tooltip');
    const detail = this.translateService.instant('cockpit.processDetail.migrateEntry.tooltipVersions', {
      current: String(this.migrationCurrentVersion ?? '-'),
      latest: String(this.migrationLatestDefinition?.version ?? '-')
    });
    return `${title}\n${detail}`;
  }

  openMigrationWizard(): void {
    const instance = this.processInstance;
    if (!instance?.id || !instance.processDefinitionId || !this.showMigrateInstance || this.migrateInstanceDenied) return;
    const latest = this.migrationLatestDefinition;
    const queryParams: Record<string, string> = {
      source: instance.processDefinitionId,
      instanceId: instance.id,
      from: 'instance'
    };
    if (latest && latest.id !== instance.processDefinitionId) {
      queryParams['target'] = latest.id;
    }
    this.router.navigate(['/cockpit/processes/migration'], { queryParams });
  }

  hasFailedJobs(): boolean {
    return this.jobs.some(j => j.retries === 0);
  }

  getFailedJobsCount(): number {
    return this.jobs.filter(j => j.retries === 0).length;
  }

  isTabVisible(tab: { visible?: () => boolean }): boolean {
    return !tab.visible || tab.visible();
  }

  // A tab that is no longer shown (another instance, a record deleted) cannot stay active
  private leaveHiddenTab(): void {
    const active = this.tabs.find(tab => tab.id === this.activeTab);
    if (active && !this.isTabVisible(active)) {
      this.activeTab = 'variables';
    }
  }

  // LLM task records
  get llmRecords(): LlmTaskRecord[] {
    if (this.llmRecordsSource !== this.variables) {
      this.llmRecordsSource = this.variables;
      this.llmRecordsCache = llmTaskRecords(this.variables);
    }
    return this.llmRecordsCache;
  }

  llmTaskName(record: LlmTaskRecord): string {
    const activity = this.activities.find(a => a.activityId === record.activityId);
    return activity?.activityName
      || this.bpmnViewer?.getElement(record.activityId)?.name
      || record.activityId;
  }

  formatTokens(value: number | null | undefined): string {
    return value === null || value === undefined ? '-' : String(value);
  }

  /**
   * The instructions the LLM task sent with the recorded data: its prompt in the deployed
   * definition, the same for every call of that version.
   */
  llmInstructions(record: LlmTaskRecord): string | null {
    if (this.llmInstructionsSource !== this.bpmnXml) {
      this.llmInstructionsSource = this.bpmnXml;
      this.llmInstructionsCache = llmTaskInstructions(this.bpmnXml);
    }
    return this.llmInstructionsCache.get(record.activityId) ?? null;
  }

  hasLlmContent(record: LlmTaskRecord): boolean {
    return record.prompt !== undefined || record.answer !== undefined;
  }

  toggleLlmContent(record: LlmTaskRecord, event: Event): void {
    event.stopPropagation();
    this.expandedLlmRecord = this.expandedLlmRecord === record.variableName ? null : record.variableName;
  }

  getTabBadgeCount(tab: { badgeCount?: () => number }): number | null {
    if (!tab.badgeCount) return null;
    const count = tab.badgeCount();
    return count > 0 ? count : null;
  }
}
