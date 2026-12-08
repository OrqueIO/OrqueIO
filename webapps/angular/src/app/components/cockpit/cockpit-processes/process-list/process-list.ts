import { Component, OnInit, OnDestroy, AfterViewChecked, DestroyRef, inject, ChangeDetectionStrategy, ChangeDetectorRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faSpinner,
  faSearch,
  faEye,
  faChevronLeft,
  faChevronRight,
  faChevronUp,
  faChevronDown,
  faExclamationTriangle,
  faCheckCircle,
  faTimesCircle,
  faPauseCircle,
  faPlayCircle,
  faFilter,
  faTimes,
  faSort,
  faSortUp,
  faSortDown,
  faAngleDoubleLeft,
  faAngleDoubleRight,
  faCog,
  faHistory,
  faProjectDiagram,
  faExpand,
  faCompress,
  faPlus,
  faMinus,
  faSync,
  faArrowUp,
  faEnvelope,
  faExchangeAlt
} from '@fortawesome/free-solid-svg-icons';
import { forkJoin } from 'rxjs';

import { CockpitHeaderComponent, BreadcrumbItem } from '../../../../shared/cockpit-header/cockpit-header';
import { COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS } from '../../../../shared/cockpit-menu';
import { CockpitService, ProcessInstance, ProcessDefinition, ProcessQueryParams, ActivityStatistics, Incident, JobDefinition, CalledProcessDefinition, parseVariableValue } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { BpmnViewerComponent, ActivityBadge, BpmnElement, CallActivityClickEvent, ParentBreadcrumb, EXPAND_DIAGRAM_STATE_KEY } from '../../../../shared/bpmn-viewer/bpmn-viewer';
import { ModifyTabComponent, ModifyOverlay } from '../modify-tab/modify-tab';
import { MOVE_INSTANCES_DIALOG_SESSION_KEY, BATCH_OPS_MODIFY_SIGNAL_KEY, SEARCH_PRESELECTION_SESSION_KEY } from '../modify-tab/select-instances-dialog';
import { CorrelateMessageModalComponent } from '../correlate-message-modal/correlate-message-modal';
import { buildMessageNodeMap, extractMessageNames, hasMessageWaitElement } from '../../../../utils/message-names.utils';
import { MultiValueFilter } from '../../../../services/cockpit.service';
import { PermissionService } from '../../../../services/permission.service';
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';

interface SortConfig {
  column: string;
  direction: 'asc' | 'desc';
}

interface VariableFilter {
  name: string;
  value: string;
  operator: 'eq' | 'neq' | 'gt' | 'gteq' | 'lt' | 'lteq' | 'like';
}

interface FilterState {
  businessKey: string;
  businessKeyOperator: 'eq' | 'like';
  activityIds: string;
  startedAfter: string;
  startedBefore: string;
  finishedAfter: string;
  finishedBefore: string;
  state: 'all' | 'active' | 'suspended' | 'completed' | 'terminated';
  withIncidents: boolean;
  variables: VariableFilter[];
}

/** Keys of an instance query without any filter (only the scope and the sorting). */
const UNFILTERED_QUERY_KEYS = ['sorting', 'processDefinitionKey', 'processDefinitionId'];

/** What the page already knows, for the Correlate button: 'unknown' = not known (load failed), the engine judges. */
type CorrelateCheck = 'none' | 'some' | 'checking' | 'unknown';

@Component({
  selector: 'app-process-list',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    FontAwesomeModule,
    CockpitHeaderComponent,
    TranslatePipe,
    BpmnViewerComponent,
    ModifyTabComponent,
    CorrelateMessageModalComponent
  ],
  templateUrl: './process-list.html',
  styleUrls: ['./process-list.css'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProcessListComponent implements OnInit, OnDestroy, AfterViewChecked {
  private destroyRef = inject(DestroyRef);
  private navMenuService = inject(NavMenuService);
  private cockpitService = inject(CockpitService);
  private translateService = inject(TranslateService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private cdr = inject(ChangeDetectorRef);
  private permissionService = inject(PermissionService);

  // Expose Math for template
  Math = Math;

  // Icons
  faSpinner = faSpinner;
  faSearch = faSearch;
  faEye = faEye;
  faChevronLeft = faChevronLeft;
  faChevronRight = faChevronRight;
  faChevronUp = faChevronUp;
  faChevronDown = faChevronDown;
  faExclamationTriangle = faExclamationTriangle;
  faCheckCircle = faCheckCircle;
  faTimesCircle = faTimesCircle;
  faPauseCircle = faPauseCircle;
  faPlayCircle = faPlayCircle;
  faFilter = faFilter;
  faTimes = faTimes;
  faSort = faSort;
  faSortUp = faSortUp;
  faSortDown = faSortDown;
  faAngleDoubleLeft = faAngleDoubleLeft;
  faAngleDoubleRight = faAngleDoubleRight;
  faCog = faCog;
  faHistory = faHistory;
  faProjectDiagram = faProjectDiagram;
  faExpand = faExpand;
  faCompress = faCompress;
  faPlus = faPlus;
  faMinus = faMinus;
  faSync = faSync;
  faArrowUp = faArrowUp;
  faEnvelope = faEnvelope;
  faExchangeAlt = faExchangeAlt;

  // Migration entry point: MIGRATE_INSTANCE permission (undefined while checking, null if the check failed);
  // definition id of the loaded activity statistics
  migratePermission: boolean | null | undefined = undefined;
  private activityStatisticsDefinitionId: string | null = null;

  @ViewChild('bpmnViewer') bpmnViewer!: BpmnViewerComponent;
  @ViewChild('modifyTab') modifyTab?: ModifyTabComponent;

  breadcrumbs: BreadcrumbItem[] = [
    { translateKey: 'cockpit.menu.processes', route: '/cockpit/processes' }
  ];

  // Parent definition context for breadcrumb (set when navigating from a calling definition)
  parentDefinitionKey: string | null = null;
  parentDefinitionName: string | null = null;
  // Full ancestor chain above the parent — used to restore back-navigation context at any depth
  definitionAncestors: Array<{ key: string; name: string }> = [];
  // Parent instance ID for navigation context (set when navigating from a calling instance)
  parentInstanceId: string | null = null;

  // Process definition info
  processDefinitionKey = '';
  processDefinition: ProcessDefinition | null = null;
  processDefinitionVersions: ProcessDefinition[] = [];
  selectedVersion: string = 'all'; // 'all' or specific version ID

  // BPMN diagram
  bpmnXml: string | null = null;
  loadingDiagram = false;
  activityStatistics: ActivityStatistics[] = [];
  diagramMaximized = false;
  tableMaximized = false;

  // Process instances
  processInstances: ProcessInstance[] = [];
  loading = true;
  totalCount = 0;

  // Pagination
  currentPage = 1;
  pageSize = 10;
  pageSizeOptions = [10, 25, 50, 100];

  // Filters (always visible)
  activeFiltersCount = 0;
  filters: FilterState = {
    businessKey: '',
    businessKeyOperator: 'like',
    activityIds: '',
    startedAfter: '',
    startedBefore: '',
    finishedAfter: '',
    finishedBefore: '',
    state: 'all',
    withIncidents: false,
    variables: [{ name: '', value: '', operator: 'eq' }]
  };

  // Sorting
  sortConfig: SortConfig = { column: 'startTime', direction: 'desc' };
  sortableColumns = ['startTime', 'endTime', 'businessKey'];

  // Tabs
  activeTab: 'instances' | 'incidents' | 'called-definitions' | 'job-definitions' | 'modify' = 'instances';

  // Tab data - Incidents
  incidents: Incident[] = [];
  incidentsLoading = false;
  incidentsCount = 0;

  // Tab data - Job Definitions
  jobDefinitions: JobDefinition[] = [];
  jobDefinitionsLoading = false;
  jobDefinitionsCount = 0;
  jobDefinitionsPage = 1;
  jobDefinitionsPageSize = 50;

  // Tab data - Called Process Definitions
  calledProcessDefinitions: CalledProcessDefinition[] = [];
  calledProcessDefinitionsLoading = false;

  private modifyOverlayIds: string[] = [];

  // Correlate Message
  showCorrelateModal = false;
  messageSuggestions: string[] = [];
  correlateInitialMessageName: string | null = null;
  // Correlate entry point: no request of its own, only what the page already loads.
  // Definition of the requested / loaded diagram (null while loading), and of a diagram that could not be loaded
  private diagramRequestedDefinitionId: string | null = null;
  private diagramDefinitionId: string | null = null;
  private diagramFailedDefinitionId: string | null = null;
  // Message detection on the rendered diagram of that definition
  private diagramMessageCheck: { definitionId: string; hasMessageWait: boolean } | null = null;
  // Definition whose activity statistics were requested last, and the one whose statistics could not be loaded
  private activityStatisticsRequestedDefinitionId: string | null = null;
  private activityStatisticsFailedDefinitionId: string | null = null;
  // Scope ('all' or a definition id) of the table count when it was loaded without any filter, else null
  private unfilteredCountScope: string | null = null;

  ngOnInit(): void {
    this.navMenuService.setMenuItems(COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS);
    this.loadSavedPreferences();

    this.route.params
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.diagramMaximized = (window.history.state as any)?.[EXPAND_DIAGRAM_STATE_KEY] === true;
        const newKey = params['key'];
        if (!newKey) return;

        const fromKey: string | null = this.route.snapshot.queryParams['from'] || null;
        const fromName: string | null = this.route.snapshot.queryParams['fromName'] || null;
        const fromInstance: string | null = this.route.snapshot.queryParams['fromInstance'] || null;
        const ancestorsParam: string | null = this.route.snapshot.queryParams['ancestors'] || null;

        this.parentDefinitionKey = fromKey;
        this.parentDefinitionName = fromName;
        this.parentInstanceId = fromInstance;
        try {
          this.definitionAncestors = ancestorsParam ? JSON.parse(ancestorsParam) : [];
        } catch {
          this.definitionAncestors = [];
        }

        if (newKey !== this.processDefinitionKey) {
          this.processDefinitionKey = newKey;
          this.processDefinition = null;
          this.lastLoadedDefinitionId = null;
          this.currentPage = 1;
          this.loadProcessDefinition();
          this.loadProcessDefinitionVersions();
          this.loadProcessInstances();
          this.loadMigratePermission();
        } else if (this.processDefinition) {
          this.buildBreadcrumbs();
        }
      });
  }

  ngOnDestroy(): void {
    this.navMenuService.clearMenuItems();
    this.savePreferences();
  }

  loadSavedPreferences(): void {
    const saved = localStorage.getItem('processListPreferences');
    if (saved) {
      try {
        const prefs = JSON.parse(saved);
        if (prefs.pageSize) this.pageSize = prefs.pageSize;
        if (prefs.sortConfig?.column && prefs.sortConfig?.direction) {
          const validColumns = ['startTime', 'endTime', 'businessKey'];
          if (validColumns.includes(prefs.sortConfig.column)) {
            this.sortConfig = prefs.sortConfig;
          }
        }
      } catch (e) {
      }
    }
  }

  savePreferences(): void {
    localStorage.setItem('processListPreferences', JSON.stringify({
      pageSize: this.pageSize,
      sortConfig: this.sortConfig
    }));
  }

  private lastLoadedDefinitionId: string | null = null;

  loadProcessDefinition(): void {
    const requestedForKey = this.processDefinitionKey;
    const requestedDefinitionId = this.route.snapshot.queryParams['definitionId'] as string | undefined;
    const requestedTab = this.route.snapshot.queryParams['tab'] as string | undefined;

    // Guard: avoid reloading the same definition
    const targetDefinitionId = requestedDefinitionId && requestedDefinitionId.startsWith(this.processDefinitionKey + ':')
      ? requestedDefinitionId
      : this.processDefinitionKey;

    if (this.lastLoadedDefinitionId === targetDefinitionId && this.processDefinition?.id === targetDefinitionId) {
      // Already loaded, just handle post-load logic
      this.handlePostLoadLogic(requestedTab);
      return;
    }

    // If definitionId is provided in query params, load that specific version
    const loadObservable = requestedDefinitionId && requestedDefinitionId.startsWith(this.processDefinitionKey + ':')
      ? this.cockpitService.getProcessDefinitionById(requestedDefinitionId)
      : this.cockpitService.getProcessDefinitionByKey(this.processDefinitionKey);

    loadObservable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (definition) => {
          if (requestedForKey !== this.processDefinitionKey) return;
          this.processDefinition = definition;
          if (definition?.id) {
            this.lastLoadedDefinitionId = definition.id;
            this.selectedVersion = definition.id;
            this.handlePostLoadLogic(requestedTab);
          }
          this.buildBreadcrumbs();
          this.cdr.markForCheck();

          // Load BPMN diagram
          if (definition?.id) {
            this.loadBpmnDiagram(definition.id);
            this.loadActivityStatistics(definition.id);
          }
        }
      });
  }

  private handlePostLoadLogic(requestedTab?: string): void {
    if (!this.processDefinition?.id) return;

    let tabToSwitch: 'instances' | 'incidents' | 'called-definitions' | 'job-definitions' | 'modify' | null = null;
    let shouldCleanQueryParams = false;

    try {
      // Check for batch operation signal
      const batchSignal = sessionStorage.getItem(BATCH_OPS_MODIFY_SIGNAL_KEY);
      const isForThisProcess = batchSignal && (
        batchSignal === this.processDefinition.id ||
        batchSignal.startsWith(this.processDefinitionKey + ':')
      );
      if (isForThisProcess) {
        sessionStorage.removeItem(BATCH_OPS_MODIFY_SIGNAL_KEY);
        if (batchSignal !== this.processDefinition.id) {
          this.selectedVersion = batchSignal;
          this.onVersionChange();
        }
        tabToSwitch = 'modify';
        shouldCleanQueryParams = true;
      }

      // Check for search preselection (Move instances from Search)
      if (!tabToSwitch) {
        const preselectionRaw = sessionStorage.getItem(SEARCH_PRESELECTION_SESSION_KEY);
        if (preselectionRaw) {
          const preselection = JSON.parse(preselectionRaw);
          if (preselection?.processDefinitionId === this.processDefinition.id) {
            // FIX: Do NOT remove the key here. Let modify-tab consume it in ngOnChanges.
            // This fixes the race condition where the key was cleared before modify-tab could read it.
            tabToSwitch = 'modify';
            shouldCleanQueryParams = true;
          }
        }
      }

      // Check for dialogue session (Adjust selection)
      if (!tabToSwitch) {
        const dialogRaw = sessionStorage.getItem(MOVE_INSTANCES_DIALOG_SESSION_KEY);
        if (dialogRaw) {
          const state = JSON.parse(dialogRaw);
          if (state?.processDefinitionId === this.processDefinition.id) {
            tabToSwitch = 'modify';
            shouldCleanQueryParams = true;
          }
        }
      }

      // If a specific tab was requested via queryParams, use it (unless overridden above)
      if (!tabToSwitch && requestedTab && this.isValidTab(requestedTab)) {
        tabToSwitch = requestedTab as 'instances' | 'incidents' | 'called-definitions' | 'job-definitions' | 'modify';
        shouldCleanQueryParams = true;
      }

      // Switch to the determined tab
      if (tabToSwitch) {
        this.switchTab(tabToSwitch);
      }

      // Clean queryParams after consumption to prevent re-triggering
      if (shouldCleanQueryParams) {
        const currentParams = this.route.snapshot.queryParams;
        if (currentParams['definitionId'] || currentParams['tab']) {
          this.router.navigate([], {
            relativeTo: this.route,
            queryParams: {},
            replaceUrl: true
          });
        }
      }
    } catch { }
  }

  private buildBreadcrumbs(): void {
    const name = this.processDefinition?.name || this.processDefinitionKey;
    this.breadcrumbs = [
      { label: 'Processes', translateKey: 'cockpit.menu.processes', route: '/cockpit/processes' },
      { label: name }
    ];
    this.cdr.markForCheck();
  }

  // Query params for instance links — carries definition navigation context into instance view
  get instanceLinkQueryParams(): Record<string, string> | null {
    const params: Record<string, string> = {};
    if (this.parentInstanceId) params['from'] = this.parentInstanceId;
    if (this.parentDefinitionKey) {
      params['fromDef'] = this.parentDefinitionKey;
      if (this.parentDefinitionName) params['fromDefName'] = this.parentDefinitionName;
      if (this.definitionAncestors.length > 0) {
        params['fromDefAncestors'] = JSON.stringify(this.definitionAncestors);
      }
    }
    return Object.keys(params).length > 0 ? params : null;
  }

  // Query params to attach to the breadcrumb parent link so back-navigation restores full context
  get parentBreadcrumbQueryParams(): Record<string, string> | null {
    if (!this.definitionAncestors.length) return null;
    const grandparent = this.definitionAncestors[this.definitionAncestors.length - 1];
    const remainingAncestors = this.definitionAncestors.slice(0, -1);
    const params: Record<string, string> = { from: grandparent.key, fromName: grandparent.name };
    if (remainingAncestors.length > 0) {
      params['ancestors'] = JSON.stringify(remainingAncestors);
    }
    return params;
  }

  get activeParentBreadcrumb(): ParentBreadcrumb | null {
    if (!this.parentDefinitionKey || !this.processDefinition) return null;
    return {
      link: ['/cockpit/processes', this.parentDefinitionKey, 'definition'],
      queryParams: this.parentBreadcrumbQueryParams ?? undefined,
      label: this.parentDefinitionName || this.parentDefinitionKey,
      currentLabel: this.processDefinition.name || this.processDefinition.key
    };
  }

  loadBpmnDiagram(definitionId: string): void {
    this.loadingDiagram = true;
    this.diagramRequestedDefinitionId = definitionId;
    this.diagramDefinitionId = null;
    this.diagramFailedDefinitionId = null;
    this.cdr.markForCheck();

    this.cockpitService.getBpmn20Xml(definitionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          // A diagram requested before the last version change must not replace the current one
          if (this.diagramRequestedDefinitionId !== definitionId) return;
          this.bpmnXml = response?.bpmn20Xml || null;
          this.diagramDefinitionId = definitionId;
          if (!this.bpmnXml) this.diagramFailedDefinitionId = definitionId;
          this.loadingDiagram = false;
          this.cdr.markForCheck();
        },
        error: () => {
          if (this.diagramRequestedDefinitionId !== definitionId) return;
          this.diagramFailedDefinitionId = definitionId;
          this.loadingDiagram = false;
          this.cdr.markForCheck();
        }
      });
  }

  loadActivityStatistics(definitionId: string): void {
    this.activityStatisticsRequestedDefinitionId = definitionId;
    this.cockpitService.getActivityStatisticsOrError(definitionId, true)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (stats) => {
          // Statistics requested before the last version change must not replace the current ones
          if (this.activityStatisticsRequestedDefinitionId !== definitionId) return;
          this.activityStatistics = stats;
          this.activityStatisticsDefinitionId = definitionId;
          if (this.activityStatisticsFailedDefinitionId === definitionId) this.activityStatisticsFailedDefinitionId = null;
          this.cdr.markForCheck();
        },
        error: () => {
          if (this.activityStatisticsRequestedDefinitionId !== definitionId) return;
          // As before for the badges and Migrate (an empty list); Correlate knows the count is missing
          this.activityStatistics = [];
          this.activityStatisticsDefinitionId = definitionId;
          this.activityStatisticsFailedDefinitionId = definitionId;
          this.cdr.markForCheck();
        }
      });
  }

  get activityBadges(): ActivityBadge[] {
    return this.activityStatistics.map(stat => ({
      activityId: stat.id,
      instances: stat.instances,
      incidents: stat.incidents.reduce((sum, inc) => sum + inc.incidentCount, 0)
    }));
  }

  loadProcessDefinitionVersions(): void {
    this.cockpitService.getProcessDefinitionVersions(this.processDefinitionKey)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (versions) => {
          this.processDefinitionVersions = versions;
          this.cdr.markForCheck();
        }
      });
  }

  loadProcessInstances(): void {
    this.loading = true;
    this.cdr.markForCheck();

    const queryBody = this.buildQueryBody();
    // Without any filter, the table count is every instance of the scope (finished ones included)
    const countScope = Object.keys(queryBody).every(k => UNFILTERED_QUERY_KEYS.includes(k)) ? this.selectedVersion : null;
    this.unfilteredCountScope = null;

    if (this.filterErrors.length > 0) {
      this.loading = false;
      this.cdr.markForCheck();
      return;
    }

    const firstResult = (this.currentPage - 1) * this.pageSize;

    // Load count, instances and incidents in parallel
    // Use processDefinitionId when a specific version is selected, otherwise use processDefinitionKey
    const incidentsObservable = this.selectedVersion === 'all'
      ? this.cockpitService.getIncidentsByProcessDefinitionKey(this.processDefinitionKey)
      : this.cockpitService.getIncidentsByProcessDefinitionId(this.selectedVersion);

    const requestedForKey = this.processDefinitionKey;
    forkJoin({
      count: this.cockpitService.queryProcessInstancesCount(queryBody),
      instances: this.cockpitService.queryProcessInstances(queryBody, firstResult, this.pageSize),
      incidents: incidentsObservable
    }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ count, instances, incidents }) => {
          if (requestedForKey !== this.processDefinitionKey) return;
          this.totalCount = count;
          this.unfilteredCountScope = countScope;
          // Associate incidents with process instances
          this.processInstances = instances.map(instance => {
            const instanceIncidents = incidents.filter(inc => inc.processInstanceId === instance.id);
            return { ...instance, incidents: instanceIncidents };
          });
          this.loading = false;
          this.updateActiveFiltersCount();
          this.cdr.markForCheck();
        },
        error: () => {
          this.loading = false;
          this.cdr.markForCheck();
        }
      });
  }

  // Translation keys, displayed with the translate pipe
  filterErrors: string[] = [];

  buildQueryBody(): any {
    this.filterErrors = [];

    const body: any = {
      sorting: [{
        sortBy: this.sortConfig.column,
        sortOrder: this.sortConfig.direction
      }]
    };

    // Process definition filter
    if (this.selectedVersion === 'all') {
      body.processDefinitionKey = this.processDefinitionKey;
    } else {
      body.processDefinitionId = this.selectedVersion;
    }

    // Business key filter — escape SQL wildcard characters before wrapping
    if (this.filters.businessKey.trim()) {
      if (this.filters.businessKeyOperator === 'like') {
        const escaped = this.filters.businessKey.replace(/[%_]/g, '\\$&');
        body.processInstanceBusinessKeyLike = `%${escaped}%`;
      } else {
        body.processInstanceBusinessKey = this.filters.businessKey;
      }
    }

    // Activity ID filter
    if (this.filters.activityIds.trim()) {
      body.activeActivityIdIn = this.filters.activityIds.split(',').map(s => s.trim()).filter(s => s);
    }

    // Date filters — validate coherence and guard against invalid dates
    // Format: yyyy-MM-ddTHH:mm:ss.SSS+0000 (Camunda expected format with timezone offset)
    if (this.filters.startedAfter) {
      const formatted = this.formatDateForApi(this.filters.startedAfter);
      if (formatted) { body.startedAfter = formatted; }
      else { this.filterErrors.push('cockpit.processes.dateValidation.invalidStartedAfter'); }
    }
    if (this.filters.startedBefore) {
      const formatted = this.formatDateForApi(this.filters.startedBefore);
      if (formatted) { body.startedBefore = formatted; }
      else { this.filterErrors.push('cockpit.processes.dateValidation.invalidStartedBefore'); }
    }
    if (this.filters.finishedAfter) {
      const formatted = this.formatDateForApi(this.filters.finishedAfter);
      if (formatted) { body.finishedAfter = formatted; }
      else { this.filterErrors.push('cockpit.processes.dateValidation.invalidFinishedAfter'); }
    }
    if (this.filters.finishedBefore) {
      const formatted = this.formatDateForApi(this.filters.finishedBefore);
      if (formatted) { body.finishedBefore = formatted; }
      else { this.filterErrors.push('cockpit.processes.dateValidation.invalidFinishedBefore'); }
    }

    // Validate date range coherence
    if (body.startedAfter && body.startedBefore && body.startedAfter >= body.startedBefore) {
      this.filterErrors.push('cockpit.processes.dateValidation.startedRange');
    }
    if (body.finishedAfter && body.finishedBefore && body.finishedAfter >= body.finishedBefore) {
      this.filterErrors.push('cockpit.processes.dateValidation.finishedRange');
    }

    // State filter
    switch (this.filters.state) {
      case 'active':
        body.active = true;
        body.unfinished = true;
        break;
      case 'suspended':
        body.suspended = true;
        body.unfinished = true;
        break;
      case 'completed':
        body.completed = true;
        body.finished = true;
        break;
      case 'terminated':
        body.externallyTerminated = true;
        body.finished = true;
        break;
    }

    // Incidents filter
    if (this.filters.withIncidents) {
      body.withIncidents = true;
    }

    // Variable filters — support multiple variables with type coercion
    const variables: any[] = [];
    for (const v of this.filters.variables) {
      if (!v.name.trim() || !v.value.trim()) continue;
      const value = parseVariableValue(v.value, v.operator);
      variables.push({ name: v.name, value, operator: v.operator });
    }
    if (variables.length > 0) {
      body.variables = variables;
    }

    return body;
  }

  /**
   * Format a date string from datetime-local input to Camunda API format.
   * Camunda expects: yyyy-MM-ddTHH:mm:ss.SSS+0000 (with timezone offset)
   * Legacy uses moment.js format 'YYYY-MM-DDTHH:mm:ss.SSSZZ'
   */
  private formatDateForApi(dateStr: string): string | null {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    const offset = -d.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const absOff = Math.abs(offset);
    const hh = String(Math.floor(absOff / 60)).padStart(2, '0');
    const mm = String(absOff % 60).padStart(2, '0');
    const year = d.getFullYear();
    const mon = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hrs = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const sec = String(d.getSeconds()).padStart(2, '0');
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${year}-${mon}-${day}T${hrs}:${min}:${sec}.${ms}${sign}${hh}${mm}`;
  }

  addVariableFilter(): void {
    this.filters.variables.push({ name: '', value: '', operator: 'eq' });
  }

  removeVariableFilter(index: number): void {
    this.filters.variables.splice(index, 1);
    if (this.filters.variables.length === 0) {
      this.filters.variables.push({ name: '', value: '', operator: 'eq' });
    }
  }

  updateActiveFiltersCount(): void {
    let count = 0;
    if (this.filters.businessKey.trim()) count++;
    if (this.filters.activityIds.trim()) count++;
    if (this.filters.startedAfter) count++;
    if (this.filters.startedBefore) count++;
    if (this.filters.finishedAfter) count++;
    if (this.filters.finishedBefore) count++;
    if (this.filters.state !== 'all') count++;
    if (this.filters.withIncidents) count++;
    count += this.filters.variables.filter(v => v.name.trim() && v.value.trim()).length;
    this.activeFiltersCount = count;
  }

  applyFilters(): void {
    this.currentPage = 1;
    this.loadProcessInstances();
  }

  resetFilters(): void {
    this.filters = {
      businessKey: '',
      businessKeyOperator: 'like',
      activityIds: '',
      startedAfter: '',
      startedBefore: '',
      finishedAfter: '',
      finishedBefore: '',
      state: 'all',
      withIncidents: false,
      variables: [{ name: '', value: '', operator: 'eq' }]
    };
    this.currentPage = 1;
    this.loadProcessInstances();
  }

  onVersionChange(): void {
    this.currentPage = 1;

    // Reset tab data so it gets reloaded with new version filter
    this.incidents = [];
    this.incidentsCount = 0;
    this.jobDefinitions = [];
    this.jobDefinitionsCount = 0;
    this.calledProcessDefinitions = [];

    // Reload BPMN diagram for selected version
    const definitionId = this.selectedVersion === 'all'
      ? this.processDefinition?.id
      : this.selectedVersion;

    if (definitionId) {
      this.loadBpmnDiagram(definitionId);
      this.loadActivityStatistics(definitionId);
    }

    this.loadProcessInstances();

    // Reload current tab data if not on instances tab
    if (this.activeTab === 'incidents') {
      this.loadIncidents();
    } else if (this.activeTab === 'job-definitions') {
      this.loadJobDefinitions();
    } else if (this.activeTab === 'called-definitions') {
      this.loadCalledProcessDefinitions();
    }
  }

  onPageChange(page: number): void {
    this.currentPage = page;
    this.loadProcessInstances();
  }

  onPageSizeChange(): void {
    this.currentPage = 1;
    this.savePreferences();
    this.loadProcessInstances();
  }

  onSort(column: string): void {
    if (!this.sortableColumns.includes(column)) return;

    if (this.sortConfig.column === column) {
      this.sortConfig.direction = this.sortConfig.direction === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortConfig = { column, direction: 'desc' };
    }

    this.currentPage = 1;
    this.savePreferences();
    this.loadProcessInstances();
  }

  getSortIcon(column: string): any {
    if (this.sortConfig.column !== column) return this.faSort;
    return this.sortConfig.direction === 'asc' ? this.faSortUp : this.faSortDown;
  }

  isSortActive(column: string): boolean {
    return this.sortConfig.column === column;
  }

  get totalPages(): number {
    return Math.ceil(this.totalCount / this.pageSize);
  }

  get startIndex(): number {
    return (this.currentPage - 1) * this.pageSize + 1;
  }

  get endIndex(): number {
    return Math.min(this.currentPage * this.pageSize, this.totalCount);
  }

  get pageNumbers(): number[] {
    const pages: number[] = [];
    const maxVisiblePages = 5;
    let start = Math.max(1, this.currentPage - Math.floor(maxVisiblePages / 2));
    const end = Math.min(this.totalPages, start + maxVisiblePages - 1);
    start = Math.max(1, end - maxVisiblePages + 1);

    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    return pages;
  }

  /**
   * Compute the visual state of a process instance like AngularJS
   * Priority: incidents > suspended > running/completed based on endTime
   */
  getComputedState(instance: ProcessInstance): 'running' | 'completed' | 'suspended' | 'incidents' | 'terminated' {
    // Check for incidents first (highest priority)
    if (instance.incidents && instance.incidents.length > 0) {
      return 'incidents';
    }

    // Check API state field
    if (instance.state === 'SUSPENDED') {
      return 'suspended';
    }

    if (instance.state === 'EXTERNALLY_TERMINATED' || instance.state === 'INTERNALLY_TERMINATED') {
      return 'terminated';
    }

    // Check if still running (no endTime) or completed (has endTime)
    if (!instance.endTime) {
      return 'running';
    }

    return 'completed';
  }

  getStateIcon(instance: ProcessInstance): any {
    const computedState = this.getComputedState(instance);
    switch (computedState) {
      case 'running':
        return this.faPlayCircle;
      case 'suspended':
        return this.faPauseCircle;
      case 'completed':
        return this.faCheckCircle;
      case 'incidents':
        return this.faExclamationTriangle;
      case 'terminated':
        return this.faTimesCircle;
      default:
        return this.faCheckCircle;
    }
  }

  getStateClass(instance: ProcessInstance): string {
    const computedState = this.getComputedState(instance);
    switch (computedState) {
      case 'running':
        return 'state-active';
      case 'suspended':
        return 'state-suspended';
      case 'completed':
        return 'state-completed';
      case 'incidents':
        return 'state-error';
      case 'terminated':
        return 'state-terminated';
      default:
        return '';
    }
  }

  getStateLabel(instance: ProcessInstance): string {
    const computedState = this.getComputedState(instance);
    switch (computedState) {
      case 'running': return this.translateService.instant('cockpit.processes.globalSearch.instanceStateRunning');
      case 'suspended': return this.translateService.instant('cockpit.processes.filters.stateSuspended');
      case 'completed': return this.translateService.instant('cockpit.processes.filters.stateCompleted');
      case 'incidents': return this.translateService.instant('cockpit.processes.columns.incidents');
      case 'terminated': return this.translateService.instant('cockpit.processes.filters.stateTerminated');
      default: return '';
    }
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    return date.toLocaleString(this.translateService.locale);
  }

  getVersionLabel(def: ProcessDefinition): string {
    return `v${def.version}${def.tenantId ? ` (${def.tenantId})` : ''}`;
  }

  toggleDiagramMaximize(): void {
    this.diagramMaximized = !this.diagramMaximized;
    this.cdr.markForCheck();
    // Resize diagram after CSS transition
    setTimeout(() => {
      this.bpmnViewer?.resize();
    }, 350);
  }

  toggleTableMaximize(): void {
    this.tableMaximized = !this.tableMaximized;
    this.cdr.markForCheck();

    // If showing diagram again, resize it after DOM updates
    if (!this.tableMaximized) {
      setTimeout(() => {
        this.bpmnViewer?.resize();
      }, 100);
    }
  }

  scrollToActivity(activityId: string): void {
    if (this.bpmnViewer && activityId) {
      this.bpmnViewer.scrollToElement(activityId);
    }
  }

  private isValidTab(tab: string): boolean {
    return ['instances', 'incidents', 'called-definitions', 'job-definitions', 'modify'].includes(tab);
  }

  switchTab(tab: 'instances' | 'incidents' | 'called-definitions' | 'job-definitions' | 'modify'): void {
    this.activeTab = tab;

    // Load data for the tab if not already loaded
    switch (tab) {
      case 'incidents':
        if (this.incidents.length === 0 && !this.incidentsLoading) {
          this.loadIncidents();
        }
        break;
      case 'job-definitions':
        if (this.jobDefinitions.length === 0 && !this.jobDefinitionsLoading) {
          this.loadJobDefinitions();
        }
        break;
      case 'called-definitions':
        if (this.calledProcessDefinitions.length === 0 && !this.calledProcessDefinitionsLoading) {
          this.loadCalledProcessDefinitions();
        }
        break;
    }

    if (tab !== 'modify') {
      this.clearModifyOverlays();
    }

    this.cdr.markForCheck();
  }

  private loadIncidents(): void {
    this.incidentsLoading = true;
    this.cdr.markForCheck();

    // Use processDefinitionId when a specific version is selected, otherwise use processDefinitionKey
    const incidentsObservable = this.selectedVersion === 'all'
      ? this.cockpitService.getIncidentsByProcessDefinitionKey(this.processDefinitionKey)
      : this.cockpitService.getIncidentsByProcessDefinitionId(this.selectedVersion);

    incidentsObservable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (incidents) => {
          this.incidents = incidents;
          this.incidentsCount = incidents.length;
          this.incidentsLoading = false;
          this.cdr.markForCheck();
        },
        error: () => {
          this.incidentsLoading = false;
          this.cdr.markForCheck();
        }
      });
  }

  private loadJobDefinitions(): void {
    this.jobDefinitionsLoading = true;
    this.cdr.markForCheck();

    const firstResult = (this.jobDefinitionsPage - 1) * this.jobDefinitionsPageSize;

    // Use processDefinitionId when a specific version is selected, otherwise use processDefinitionKey
    const jobDefinitionsObservable = this.selectedVersion === 'all'
      ? this.cockpitService.getJobDefinitionsByProcessDefinitionKey(
          this.processDefinitionKey,
          firstResult,
          this.jobDefinitionsPageSize
        )
      : this.cockpitService.getJobDefinitionsByProcessDefinitionId(
          this.selectedVersion,
          firstResult,
          this.jobDefinitionsPageSize
        );

    jobDefinitionsObservable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ jobDefinitions, count }) => {
          this.jobDefinitions = jobDefinitions;
          this.jobDefinitionsCount = count;
          this.jobDefinitionsLoading = false;
          this.cdr.markForCheck();
        },
        error: () => {
          this.jobDefinitionsLoading = false;
          this.cdr.markForCheck();
        }
      });
  }

  onJobDefinitionsPageChange(page: number): void {
    this.jobDefinitionsPage = page;
    this.loadJobDefinitions();
  }

  toggleJobDefinitionSuspension(jobDef: JobDefinition): void {
    const newState = !jobDef.suspended;
    this.cockpitService.updateJobDefinitionSuspensionState(jobDef.id, newState)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          jobDef.suspended = newState;
          this.cdr.markForCheck();
        },
        error: () => {
          // Handle error - could show a notification
          this.cdr.markForCheck();
        }
      });
  }

  getCalledDefStateLabel(state?: string): string {
    switch (state) {
      case 'running': return this.translateService.instant('cockpit.calledDefinitions.state.running');
      case 'referenced': return this.translateService.instant('cockpit.calledDefinitions.state.referenced');
      case 'running-and-referenced': return this.translateService.instant('cockpit.calledDefinitions.state.runningAndReferenced');
      default: return '-';
    }
  }

  getCalledDefStateClass(state?: string): string {
    switch (state) {
      case 'running': return 'state-active';
      case 'referenced': return 'state-info';
      case 'running-and-referenced': return 'state-warning';
      default: return '';
    }
  }

  private loadCalledProcessDefinitions(): void {
    // Use selected version or default process definition id
    const processDefinitionId = this.selectedVersion === 'all'
      ? this.processDefinition?.id
      : this.selectedVersion;

    if (!processDefinitionId) return;

    this.calledProcessDefinitionsLoading = true;
    this.cdr.markForCheck();

    this.cockpitService.getCalledProcessDefinitions(processDefinitionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (calledDefs) => {
          this.calledProcessDefinitions = calledDefs;
          this.calledProcessDefinitionsLoading = false;
          this.cdr.markForCheck();
        },
        error: () => {
          this.calledProcessDefinitionsLoading = false;
          this.cdr.markForCheck();
        }
      });
  }

  // Query params for "Called Process Definitions" tab links — same ancestor chain logic as BPMN diagram navigation
  getCalledDefNavParams(): Record<string, string> {
    const fromKey = this.processDefinitionKey;
    const fromName = this.processDefinition?.name || this.processDefinitionKey;
    const newAncestors = this.parentDefinitionKey
      ? [...this.definitionAncestors, { key: this.parentDefinitionKey, name: this.parentDefinitionName || this.parentDefinitionKey }]
      : [...this.definitionAncestors];
    const params: Record<string, string> = { from: fromKey, fromName };
    if (newAncestors.length > 0) {
      params['ancestors'] = JSON.stringify(newAncestors);
    }
    return params;
  }

  get modifyTabEnabled(): boolean {
    return this.selectedVersion !== 'all' && !!this.processDefinition;
  }

  onModifyRefreshRequested(): void {
    const definitionId = this.selectedVersion === 'all'
      ? this.processDefinition?.id
      : this.selectedVersion;
    if (definitionId) {
      this.cockpitService.getActivityStatistics(definitionId, true)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(stats => {
          this.activityStatistics = stats;
          this.cdr.detectChanges();
        });
    }
    this.loadProcessInstances();
  }

  onBpmnElementClick(element: BpmnElement): void {
    if (this.activeTab === 'modify' && this.modifyTab) {
      this.modifyTab.onElementClick(element);
    }
  }

  onModifyOverlaysChanged(overlays: ModifyOverlay[]): void {
    this.clearModifyOverlays();

    if (!this.bpmnViewer) return;

    const viewer = (this.bpmnViewer as any).viewer;
    if (!viewer) return;

    const overlayService = viewer.get('overlays');
    const canvas = viewer.get('canvas');
    const elementRegistry = viewer.get('elementRegistry');

    for (const overlay of overlays) {
      const isSource = overlay.role === 'source';
      const markerCss = isSource ? 'modify-source' : 'modify-target';

      if (canvas) {
        try {
          canvas.addMarker(overlay.activityId, markerCss);
        } catch (_) {}
      }

      this.addModifyOverlayLabel(overlayService, overlay.activityId, isSource);

      if (elementRegistry) {
        const element = elementRegistry.get(overlay.activityId);
        if (element) {
          const collapsed = this.findCollapsedSubprocessAncestor(element);
          if (collapsed) {
            if (canvas) {
              try { canvas.addMarker(collapsed.id, markerCss); } catch (_) {}
            }
            this.addModifyOverlayLabel(overlayService, collapsed.id, isSource);
          }
        }
      }
    }
  }

  private addModifyOverlayLabel(overlayService: any, elementId: string, isSource: boolean): void {
    if (!overlayService) return;
    const marker = document.createElement('div');
    marker.className = isSource
      ? 'bpmn-modify-marker bpmn-modify-marker--source'
      : 'bpmn-modify-marker bpmn-modify-marker--target';
    marker.textContent = isSource
      ? this.translateService.instant('cockpit.modify.overlaySource')
      : this.translateService.instant('cockpit.modify.overlayTarget');

    try {
      const id = overlayService.add(elementId, {
        position: { bottom: 2, left: -4 },
        html: marker
      });
      this.modifyOverlayIds.push(id);
    } catch (_) {}
  }

  private findCollapsedSubprocessAncestor(element: any): any {
    let current = element.parent;
    let result: any = null;
    while (current) {
      if (current.type === 'bpmn:SubProcess' && current.collapsed) {
        result = current;
      }
      current = current.parent;
    }
    return result;
  }

  private clearModifyOverlays(): void {
    if (!this.bpmnViewer) return;

    const viewer = (this.bpmnViewer as any).viewer;
    if (!viewer) return;

    const overlayService = viewer.get('overlays');
    const canvas = viewer.get('canvas');

    if (overlayService) {
      for (const id of this.modifyOverlayIds) {
        try { overlayService.remove(id); } catch (_) {}
      }
    }
    this.modifyOverlayIds = [];

    if (canvas) {
      const elementRegistry = viewer.get('elementRegistry');
      if (elementRegistry) {
        elementRegistry.forEach((element: any) => {
          try {
            canvas.removeMarker(element.id, 'modify-source');
            canvas.removeMarker(element.id, 'modify-target');
          } catch (_) {}
        });
      }
    }
  }

  navigateToCalledDefinition(event: CallActivityClickEvent): void {
    const { callActivityId, calledElement } = event;
    if (!calledElement) return;

    // Capture synchronously at click time — processDefinitionKey must not be read
    // inside the async subscribe callback or it may reflect a later navigation.
    const fromKey = this.processDefinitionKey;
    const fromName = this.processDefinition?.name || this.processDefinitionKey;

    // Build new ancestor chain: all current ancestors + current parent (if any)
    const newAncestors = this.parentDefinitionKey
      ? [...this.definitionAncestors, { key: this.parentDefinitionKey, name: this.parentDefinitionName || this.parentDefinitionKey }]
      : [...this.definitionAncestors];

    this.cockpitService.getProcessDefinitionByKey(calledElement)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(definition => {
        if (definition) {
          const queryParams: Record<string, string> = { from: fromKey, fromName };
          if (newAncestors.length > 0) {
            queryParams['ancestors'] = JSON.stringify(newAncestors);
          }
          this.router.navigate(['/cockpit/processes', calledElement, 'definition'], {
            queryParams,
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

  onBpmnViewerReady(): void {
    const elements = this.bpmnViewer?.getAllElements() ?? [];
    const nodeMap = buildMessageNodeMap(elements);
    this.messageSuggestions = extractMessageNames(elements);
    if (this.diagramDefinitionId) {
      this.diagramMessageCheck = { definitionId: this.diagramDefinitionId, hasMessageWait: hasMessageWaitElement(elements) };
    }
    if (nodeMap.size > 0) {
      this.bpmnViewer?.addCorrelateOverlays(nodeMap, (name) => {
        // The envelopes follow the Correlate button (also checked by the viewer, which shows them disabled)
        if (this.correlateDisabled) return;
        this.correlateInitialMessageName = name;
        this.showCorrelateModal = true;
        this.cdr.markForCheck();
      });
    }
    this.cdr.markForCheck();
  }

  /** After each check: the diagram envelopes take the state of the Correlate button (see syncCorrelateOverlays). */
  ngAfterViewChecked(): void {
    this.syncCorrelateOverlays();
  }

  // Last state handed to the viewer (a new viewer is created for every diagram)
  private correlateOverlaysSynced: { viewer: BpmnViewerComponent; reason: string | null } | null = null;

  /** Disabled button: disabled envelopes with the same tooltip; enabled button: envelopes unchanged. */
  private syncCorrelateOverlays(): void {
    const viewer = this.bpmnViewer;
    if (!viewer) return;
    const reason = this.correlateDisabled ? this.correlateButtonTooltip : null;
    const synced = this.correlateOverlaysSynced;
    if (synced?.viewer === viewer && synced.reason === reason) return;
    this.correlateOverlaysSynced = { viewer, reason };
    viewer.setCorrelateOverlaysDisabled(reason);
  }

  /** The diagram could not be rendered: its message elements are not known, Correlate is not blocked by it. */
  onBpmnViewerError(): void {
    if (this.diagramDefinitionId) this.diagramFailedDefinitionId = this.diagramDefinitionId;
    this.cdr.markForCheck();
  }

  openCorrelateMessage(): void {
    if (this.correlateDisabled) return;
    this.correlateInitialMessageName = null;
    this.showCorrelateModal = true;
    this.cdr.markForCheck();
  }

  onCorrelateOpenBatchOp(messageName: string | null): void {
    this.showCorrelateModal = false;
    if (!this.processDefinition) return;

    const criterion = this.correlateScopeCriterion();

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

  /**
   * Scope of the correlation batch = the version shown by the selector: that version only, or every version
   * of the key for "All versions" (not the definition loaded with the page).
   */
  private correlateScopeCriterion(): MultiValueFilter {
    const criterion: MultiValueFilter = { field: 'processDefinition', values: [this.processDefinitionKey] };
    if (this.selectedVersion !== 'all') {
      criterion.processDefinitionIds = [this.selectedVersion];
    }
    return criterion;
  }

  /**
   * Running instances in the chosen scope, from what the page already loaded:
   * a version: the activity statistics of the diagram; "All versions": the table count, only when no filter is
   * set and it is zero (no instance at all). Any other count of "All versions" may include finished instances.
   */
  private get correlateRunningCheck(): CorrelateCheck {
    if (this.selectedVersion === 'all') {
      if (this.unfilteredCountScope === 'all') return this.totalCount === 0 ? 'none' : 'some';
      return this.loading ? 'checking' : 'unknown';
    }
    const def = this.selectedVersionDefinition;
    if (!def) return 'checking';
    if (this.activityStatisticsDefinitionId === def.id && this.activityStatisticsFailedDefinitionId === def.id) return 'unknown';
    const running = this.selectedVersionRunningCount;
    if (running === null) return 'checking';
    return running === 0 ? 'none' : 'some';
  }

  /** Message elements of the diagram of the chosen version (never asked for "All versions"). */
  private get correlateDiagramCheck(): CorrelateCheck {
    const id = this.selectedVersion;
    if (this.diagramFailedDefinitionId === id) return 'unknown';
    if (this.loadingDiagram || this.diagramDefinitionId !== id) return 'checking';
    if (this.diagramMessageCheck?.definitionId === id) return this.diagramMessageCheck.hasMessageWait ? 'some' : 'none';
    // The diagram is hidden (table maximized), so it is not rendered: not known
    return this.tableMaximized ? 'unknown' : 'checking';
  }

  /**
   * i18n key explaining why Correlate is disabled, or null when it is enabled.
   * Priority: no running instance, then no message element; a failed load never disables it.
   */
  get correlateDisabledReason(): string | null {
    const running = this.correlateRunningCheck;
    if (running === 'none') return 'cockpit.correlateMessage.noRunningInstances';
    if (running === 'checking') return 'cockpit.correlateMessage.checking';
    // "All versions": only the displayed diagram is known, it never disables the button
    if (this.selectedVersion === 'all') return null;
    const diagram = this.correlateDiagramCheck;
    if (diagram === 'none') return 'cockpit.correlateMessage.noMessageElement';
    if (diagram === 'checking') return 'cockpit.correlateMessage.checking';
    return null;
  }

  get correlateDisabled(): boolean {
    return this.correlateDisabledReason !== null;
  }

  /** The reason when disabled, else the scope of the batch. */
  get correlateButtonTooltip(): string {
    const reason = this.correlateDisabledReason;
    return reason ? this.translateService.instant(reason) : this.correlateScopeTooltip;
  }

  /** Tooltip of the enabled button: the scope of the batch (selected version, or all versions). */
  get correlateScopeTooltip(): string {
    if (this.selectedVersion === 'all') {
      return this.translateService.instant('cockpit.correlateMessage.scopeAllVersions');
    }
    const version = this.selectedVersionDefinition?.version;
    return version === undefined
      ? this.translateService.instant('cockpit.batchOps.correlate.label')
      : this.translateService.instant('cockpit.correlateMessage.scopeVersion', { version: String(version) });
  }

  // ==================== Migration entry point ====================

  private loadMigratePermission(): void {
    const key = this.processDefinitionKey;
    this.migratePermission = undefined;
    this.permissionService.checkAuthorization('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(allowed => {
        if (key !== this.processDefinitionKey) return;
        this.migratePermission = allowed;
        this.cdr.markForCheck();
      });
  }

  /** Denied by the engine; a failed check (null) does not block, the engine stays the final judge. */
  get migratePermissionDenied(): boolean {
    return this.migratePermission === false;
  }

  /** Versions of the displayed definition that share its tenant (migration stays within a tenant). */
  private get migrationCandidateVersions(): ProcessDefinition[] {
    const tenantId = this.processDefinition?.tenantId ?? null;
    return this.processDefinitionVersions.filter(v => (v.tenantId ?? null) === tenantId);
  }

  get latestVersionDefinition(): ProcessDefinition | null {
    return this.migrationCandidateVersions.reduce<ProcessDefinition | null>(
      (latest, v) => (!latest || v.version > latest.version ? v : latest), null);
  }

  /**
   * Shown with a single version too (the target can be another process definition), and without the
   * permission (disabled, see migrateButtonTooltip) once the check has answered.
   */
  get showMigrateButton(): boolean {
    return this.migratePermission !== undefined && !!this.processDefinition;
  }

  /** Displayed version; for a single-version process it is that version (no selector is rendered). */
  private get selectedVersionDefinition(): ProcessDefinition | null {
    if (this.selectedVersion === 'all') return null;
    const listed = this.processDefinitionVersions.find(v => v.id === this.selectedVersion);
    if (listed) return listed;
    return this.processDefinition?.id === this.selectedVersion ? this.processDefinition : null;
  }

  /**
   * Running instances of the displayed version, from the activity statistics already loaded for the
   * diagram (no extra call). Returns null while unknown.
   */
  get selectedVersionRunningCount(): number | null {
    const def = this.selectedVersionDefinition;
    if (!def) return null;
    if (this.activityStatisticsDefinitionId !== def.id) return null;
    return this.activityStatistics.reduce((sum, stat) => sum + (stat.instances || 0), 0);
  }

  get migrateButtonDisabled(): boolean {
    return this.migratePermissionDenied || this.selectedVersion === 'all' || this.selectedVersionRunningCount === 0;
  }

  get migrateButtonTooltip(): string {
    // The missing permission comes before the other reasons
    if (this.migratePermissionDenied) {
      return this.translateService.instant('cockpit.processes.migrateEntry.noPermission');
    }
    const def = this.selectedVersionDefinition;
    if (!def) {
      return this.translateService.instant('cockpit.processes.migrateEntry.selectVersion');
    }
    if (this.selectedVersionRunningCount === 0) {
      return this.translateService.instant('cockpit.processes.migrateEntry.noRunningInstances');
    }
    return this.translateService.instant('cockpit.processes.migrateEntry.tooltip', { version: String(def.version) });
  }

  openMigrationWizard(): void {
    const source = this.selectedVersionDefinition;
    const latest = this.latestVersionDefinition;
    if (!source || this.migrateButtonDisabled) return;
    const queryParams: Record<string, string> = { source: source.id, from: 'process' };
    if (latest && latest.id !== source.id) {
      queryParams['target'] = latest.id;
    }
    this.router.navigate(['/cockpit/processes/migration'], { queryParams });
  }
}
