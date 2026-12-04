import {
  Component, Input, Output, EventEmitter, OnInit, OnChanges, SimpleChanges,
  ChangeDetectionStrategy, ChangeDetectorRef, HostListener, inject, DestroyRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faPlus, faTimes, faFilter, faChevronDown, faChevronRight,
  faKey, faHashtag, faCalendarAlt, faCode,
  faExclamationTriangle, faCheck, faCircleDot,
  faSitemap, faCodeBranch, faSquareMinus, faSquareCheck,
  faPlay, faPauseCircle, faCircleStop, faCheckCircle, faTimesCircle, faUser, faGear, faTable, faPaperPlane,
  faInbox, faHand, faArrowUpRightFromSquare, faLayerGroup, faXmark, faServer, faSync,
  faLevelUpAlt, faLevelDownAlt, faList,
  faPen, faTrash, faPause,
  faBoxArchive, faTrashCan, faRotateRight, faArrowsRotate, faSliders, faEnvelope,
  faCalendarXmark, faSyncAlt, faTag, faArrowRight, faClock, faDatabase, faPlayCircle
} from '@fortawesome/free-solid-svg-icons';
import { faSquare } from '@fortawesome/free-regular-svg-icons';
import { CockpitService, MultiValueFilter, GlobalSearchField, VariableLine } from '../../services/cockpit.service';
import { BpmnElement } from '../bpmn-viewer/bpmn-viewer';
import { DecisionService } from '../../services/decision.service';
import { TranslatePipe } from '../../i18n/translate.pipe';
import { TranslateService } from '../../i18n/translate.service';
import { MultiValueChipInputComponent } from '../multi-value-chip-input/multi-value-chip-input';
import { dateRangeConflicts } from '../../utils/search-validation';
import { BATCH_TYPE_LABELS } from '../../models/cockpit/batch.model';

// Batch types excluded from filter options (no corresponding batch operation in wizard)
const BATCH_TYPES_EXCLUDED_FROM_FILTER = ['instance-migration', 'instance-restart'];

export interface FilterPanelChange {
  criteria: MultiValueFilter[];
  vnIgnoreCase: boolean;
  vvIgnoreCase: boolean;
}

type VariableOperator = 'eq' | 'neq' | 'gt' | 'gteq' | 'lt' | 'lteq' | 'like';

interface PendingVariableLine {
  name: string;
  operator: VariableOperator;
  values: string[];
}

interface VariableConflictInfo {
  name: string;
  type: 'generic' | 'impossible';
  detail: string;
}

interface ProcessDefinitionVersion {
  id: string;
  version: number;
  isLatest: boolean;
}

interface ProcessDefinitionGroup {
  key: string;
  name: string;
  versions: ProcessDefinitionVersion[];
}

@Component({
  selector: 'app-instance-filter-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, FontAwesomeModule, TranslatePipe, MultiValueChipInputComponent],
  templateUrl: './instance-filter-panel.html',
  styleUrl: './instance-filter-panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class InstanceFilterPanelComponent implements OnInit, OnChanges {
  @Input() lockedState: string | null = null;
  @Input() criteriaSet: 'process' | 'decision' | 'batch' = 'process';
  @Input() initialPills: MultiValueFilter[] = [];
  @Input() showExtendedCriteria = false;
  @Input() showStateNarrowing = false;
  @Input() showFinishedNarrowing = false;
  @Input() finishedScope = false;
  @Input() showWithJobsRetrying = true;
  @Input() availableActivities: BpmnElement[] = [];
  @Input() excludedCriteria: string[] = [];
  @Input() syncNonEmptyInitialPills = false;
  @Input() initialVariableNamesIgnoreCase = false;
  @Input() initialVariableValuesIgnoreCase = false;
  @Input() singleValueCriteria: readonly string[] = [];
  @Output() criteriaChange = new EventEmitter<FilterPanelChange>();

  isCriterionAvailable(field: GlobalSearchField): boolean {
    return this.availableCriteria.some(c => c.field === field);
  }

  private cdr = inject(ChangeDetectorRef);
  private translateService = inject(TranslateService);
  private cockpitService = inject(CockpitService);
  private decisionService = inject(DecisionService);
  private destroyRef = inject(DestroyRef);

  faPlus = faPlus;
  faTimes = faTimes;
  faFilter = faFilter;
  faChevronDown = faChevronDown;
  faKey = faKey;
  faHashtag = faHashtag;
  faCalendarAlt = faCalendarAlt;
  faCode = faCode;
  faExclamationTriangle = faExclamationTriangle;
  faCheck = faCheck;
  faCircleDot = faCircleDot;
  faSitemap = faSitemap;
  faChevronRight = faChevronRight;
  faCodeBranch = faCodeBranch;
  faSquare = faSquare;
  faSquareMinus = faSquareMinus;
  faSquareCheck = faSquareCheck;
  faGear = faGear;
  faServer = faServer;
  faSync = faSync;
  faPlay = faPlay;
  faPauseCircle = faPauseCircle;
  faCheckCircle = faCheckCircle;
  faTimesCircle = faTimesCircle;
  faLevelUpAlt = faLevelUpAlt;
  faLevelDownAlt = faLevelDownAlt;
  faList = faList;

  get bothStateNarrowingActive(): boolean {
    return this.activePills.some(p => p.field === 'stateActive') &&
           this.activePills.some(p => p.field === 'stateSuspended');
  }

  get bothFinishedNarrowingActive(): boolean {
    return this.activePills.some(p => p.field === 'stateCompleted') &&
           this.activePills.some(p => p.field === 'stateTerminated');
  }

  private readonly ACTIVITY_ICON_MAP: Record<string, { icon: any; color: string }> = {
    'bpmn:StartEvent':             { icon: faPlay,                   color: 'var(--color-success)' },
    'bpmn:EndEvent':               { icon: faCircleStop,             color: 'var(--color-danger)' },
    'bpmn:UserTask':               { icon: faUser,                   color: 'var(--color-primary)' },
    'bpmn:ServiceTask':            { icon: faGear,                   color: 'var(--color-primary)' },
    'bpmn:ScriptTask':             { icon: faCode,                   color: 'var(--color-primary)' },
    'bpmn:BusinessRuleTask':       { icon: faTable,                  color: 'var(--color-primary)' },
    'bpmn:SendTask':               { icon: faPaperPlane,             color: 'var(--color-primary)' },
    'bpmn:ReceiveTask':            { icon: faInbox,                  color: 'var(--color-primary)' },
    'bpmn:ManualTask':             { icon: faHand,                   color: 'var(--color-primary)' },
    'bpmn:CallActivity':           { icon: faArrowUpRightFromSquare, color: 'var(--color-primary)' },
    'bpmn:SubProcess':             { icon: faLayerGroup,             color: 'var(--color-primary)' },
    'bpmn:ExclusiveGateway':       { icon: faXmark,                  color: 'var(--color-warning)' },
    'bpmn:ParallelGateway':        { icon: faPlus,                   color: 'var(--color-warning)' },
    'bpmn:InclusiveGateway':       { icon: faPlus,                   color: 'var(--color-warning)' },
    'bpmn:IntermediateCatchEvent': { icon: faCircleDot,              color: 'var(--text-secondary)' },
    'bpmn:IntermediateThrowEvent': { icon: faCircleDot,              color: 'var(--text-secondary)' },
    'bpmn:BoundaryEvent':          { icon: faCircleDot,              color: 'var(--text-secondary)' },
  };

  readonly BATCH_TYPE_OPTIONS = [
    { value: 'instance-modification', i18nKey: BATCH_TYPE_LABELS['instance-modification'], icon: faArrowRight, iconColor: 'blue' },
    { value: 'instance-deletion', i18nKey: BATCH_TYPE_LABELS['instance-deletion'], icon: faTrash, iconColor: 'red' },
    { value: 'instance-update-suspension-state', i18nKey: BATCH_TYPE_LABELS['instance-update-suspension-state'], icon: faPauseCircle, iconColor: 'amber' },
    { value: 'historic-instance-deletion', i18nKey: BATCH_TYPE_LABELS['historic-instance-deletion'], icon: faTrash, iconColor: 'red' },
    { value: 'historic-decision-instance-deletion', i18nKey: BATCH_TYPE_LABELS['historic-decision-instance-deletion'], icon: faDatabase, iconColor: 'red' },
    { value: 'set-job-retries', i18nKey: BATCH_TYPE_LABELS['set-job-retries'], icon: faSyncAlt, iconColor: 'blue' },
    { value: 'set-external-task-retries', i18nKey: BATCH_TYPE_LABELS['set-external-task-retries'], icon: faSyncAlt, iconColor: 'blue' },
    { value: 'set-variables', i18nKey: BATCH_TYPE_LABELS['set-variables'], icon: faTag, iconColor: 'purple' },
    { value: 'correlate-message', i18nKey: BATCH_TYPE_LABELS['correlate-message'], icon: faEnvelope, iconColor: 'blue' },
    { value: 'process-set-removal-time', i18nKey: BATCH_TYPE_LABELS['process-set-removal-time'], icon: faClock, iconColor: 'gray' },
    { value: 'decision-set-removal-time', i18nKey: BATCH_TYPE_LABELS['decision-set-removal-time'], icon: faClock, iconColor: 'gray' },
    { value: 'batch-set-removal-time', i18nKey: BATCH_TYPE_LABELS['batch-set-removal-time'], icon: faClock, iconColor: 'gray' }
  ];

  getActivityIcon(type: string): any {
    return (this.ACTIVITY_ICON_MAP[type] ?? { icon: faCircleDot }).icon;
  }

  getActivityIconColor(type: string): string {
    return (this.ACTIVITY_ICON_MAP[type] ?? { color: 'var(--text-muted)' }).color;
  }

  showCriteriaDropdown = false;
  activeEditorType: GlobalSearchField | null = null;
  activePills: MultiValueFilter[] = [];
  availableCriteria: Array<{ field: GlobalSearchField }> = [];

  pendingValues: string[] = [];
  pendingTextValue = '';
  pendingStateValues: string[] = [];
  activityHighlightIndex: number | null = null;
  hoveredActivityId: string | null = null;
  pendingProcessDefinitionKeys: string[] = [];
  pendingProcessDefinitionIds: string[] = [];
  availableProcessDefinitionGroups: ProcessDefinitionGroup[] = [];
  expandedProcessDefinitionKeys = new Set<string>();
  processDefinitionSearchText = '';
  pendingDecisionDefinitionKeys: string[] = [];
  availableDecisionDefinitions: Array<{key: string; name: string}> = [];
  decisionDefinitionSearchText = '';
  pendingVariableOperator: VariableOperator = 'eq';
  pendingDateValue = '';
  pendingVariableLines: PendingVariableLine[] = [];
  editingPillIndex: number | null = null;
  openOperatorMenuIndex: number | null = null;
  opMenuPosition: { top: number; left: number; minWidth: number } | null = null;

  variableNamesIgnoreCase = false;
  variableValuesIgnoreCase = false;
  popoverFlipped = false;

  readonly variableOperators: { value: VariableOperator; label: string; name: string }[] = [
    { value: 'eq',   label: '=',  name: 'equals' },
    { value: 'neq',  label: '≠',  name: 'not equals' },
    { value: 'gt',   label: '>',  name: 'greater than' },
    { value: 'gteq', label: '≥',  name: 'greater or equal' },
    { value: 'lt',   label: '<',  name: 'less than' },
    { value: 'lteq', label: '≤',  name: 'less or equal' },
    { value: 'like', label: '~',  name: 'like' },
  ];

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    const target = event.target as HTMLElement;
    if (this.openOperatorMenuIndex !== null && !target.closest('.op-dropdown-wrapper')) {
      this.openOperatorMenuIndex = null;
      this.opMenuPosition = null;
      this.cdr.markForCheck();
    }
    if (this.editingPillIndex !== null) {
      if (!target.closest('.pill-wrapper') && !target.closest('.criteria-dropdown-wrapper')) {
        this.confirmCriterion();
        if (this.activeEditorType) this.cancelCriterion();
      }
    } else {
      if (!target.closest('.criteria-dropdown-wrapper')) {
        if (this.showCriteriaDropdown) {
          this.showCriteriaDropdown = false;
          this.cdr.markForCheck();
        }
        if (this.activeEditorType) {
          this.confirmCriterion();
          if (this.activeEditorType) this.cancelCriterion();
        }
      }
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (this.activeEditorType !== 'activityId' || this.availableActivities.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activityHighlightIndex = this.activityHighlightIndex === null
        ? 0
        : Math.min(this.activityHighlightIndex + 1, this.availableActivities.length - 1);
      this.cdr.markForCheck();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activityHighlightIndex = this.activityHighlightIndex === null
        ? this.availableActivities.length - 1
        : Math.max(this.activityHighlightIndex - 1, 0);
      this.cdr.markForCheck();
    } else if (event.key === 'Enter' && this.activityHighlightIndex !== null) {
      event.preventDefault();
      const activity = this.availableActivities[this.activityHighlightIndex];
      if (activity) {
        this.pendingTextValue = activity.id;
        this.activityHighlightIndex = null;
        this.cdr.markForCheck();
      }
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    let changed = false;
    if (this.openOperatorMenuIndex !== null) {
      this.openOperatorMenuIndex = null;
      this.opMenuPosition = null;
      changed = true;
    } else if (this.activeEditorType) {
      this.activeEditorType = null;
      this.pendingValues = [];
      this.editingPillIndex = null;
      changed = true;
    } else if (this.showCriteriaDropdown) {
      this.showCriteriaDropdown = false;
      changed = true;
    }
    if (changed) this.cdr.markForCheck();
  }

  isSingleValue(field: string | null): boolean {
    return field !== null && this.singleValueCriteria.includes(field);
  }

  onSingleValueInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value.trim();
    this.pendingValues = value ? [value] : [];
  }

  ngOnInit(): void {
    this.variableNamesIgnoreCase = this.initialVariableNamesIgnoreCase;
    this.variableValuesIgnoreCase = this.initialVariableValuesIgnoreCase;
    if (this.initialPills.length > 0) {
      const pills = this.initialPills.map(p => ({ ...p, values: [...p.values] }));
      this.activePills = this.lockedState && this.lockedState !== 'finished'
        ? pills.filter(p => p.field !== 'finishedAfter' && p.field !== 'finishedBefore')
        : pills;
    }

    if (this.criteriaSet === 'batch') {
      this.availableCriteria = [
        { field: 'batchId' as const },
        { field: 'type' as const },
        { field: 'completed' as const }
      ];
    } else if (this.criteriaSet === 'decision') {
      this.availableCriteria = [
        { field: 'decisionInstanceId' as const },
        { field: 'decisionDefinition' as const },
        { field: 'processInstanceId' as const },
        { field: 'evaluatedAfter' as const },
        { field: 'evaluatedBefore' as const }
      ];
    } else {
      const processCriteria: Array<{ field: GlobalSearchField }> = [
        { field: 'businessKey' as const },
        { field: 'instanceId' as const }
      ];
      if (!this.lockedState) {
        processCriteria.push({ field: 'state' as const });
      }
      processCriteria.push(
        { field: 'processDefinition' as const },
        { field: 'startedAfter' as const },
        { field: 'startedBefore' as const }
      );
      if (this.lockedState === null || this.lockedState === 'finished') {
        processCriteria.push(
          { field: 'finishedAfter' as const },
          { field: 'finishedBefore' as const }
        );
      }
      if (this.showExtendedCriteria) {
        processCriteria.push(
          { field: 'superProcessInstanceId' as const },
          { field: 'subProcessInstanceId' as const },
          { field: 'incidentId' as const },
          { field: 'incidentType' as const },
          { field: 'incidentMessage' as const },
          { field: 'activityId' as const },
          { field: 'variables' as const }
        );
      }
      this.availableCriteria = processCriteria.filter(c => !this.excludedCriteria.includes(c.field));
    }

    if (this.criteriaSet === 'decision') {
      this.decisionService.getDecisionDefinitions(1000)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(defs => {
          this.availableDecisionDefinitions = defs
            .map(d => ({ key: d.key, name: d.name || d.key }))
            .filter((d, i, arr) => arr.findIndex(x => x.key === d.key) === i)
            .sort((a, b) => a.name.localeCompare(b.name));
          this.cdr.markForCheck();
        });
    } else if (this.criteriaSet === 'process') {
      this.cockpitService.getProcessDefinitions(1000, false)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(defs => {
          const groupMap = new Map<string, ProcessDefinitionGroup>();
          for (const d of defs.filter(d => d.key)) {
            if (!groupMap.has(d.key)) {
              groupMap.set(d.key, { key: d.key, name: d.name || d.key, versions: [] });
            }
            groupMap.get(d.key)!.versions.push({ id: d.id, version: d.version, isLatest: false });
          }
          for (const g of groupMap.values()) {
            g.versions.sort((a, b) => b.version - a.version);
            if (g.versions.length > 0) g.versions[0].isLatest = true;
          }
          this.availableProcessDefinitionGroups = [...groupMap.values()]
            .sort((a, b) => a.name.localeCompare(b.name));
          this.cdr.markForCheck();
        });
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    const namesIgnoreCase = changes['initialVariableNamesIgnoreCase'];
    if (namesIgnoreCase && !namesIgnoreCase.firstChange) {
      this.variableNamesIgnoreCase = namesIgnoreCase.currentValue === true;
      this.cdr.markForCheck();
    }
    const valuesIgnoreCase = changes['initialVariableValuesIgnoreCase'];
    if (valuesIgnoreCase && !valuesIgnoreCase.firstChange) {
      this.variableValuesIgnoreCase = valuesIgnoreCase.currentValue === true;
      this.cdr.markForCheck();
    }
    const pills = changes['initialPills'];
    if (pills && !pills.firstChange) {
      if (pills.currentValue?.length === 0) {
        this.activePills = [];
        this.cancelCriterion();
        this.cdr.markForCheck();
      } else if (this.syncNonEmptyInitialPills && pills.currentValue?.length > 0) {
        const newPills = pills.currentValue.map((p: MultiValueFilter) => ({ ...p, values: [...p.values] }));
        this.activePills = this.lockedState && this.lockedState !== 'finished'
          ? newPills.filter((p: MultiValueFilter) => p.field !== 'finishedAfter' && p.field !== 'finishedBefore')
          : newPills;
        this.cdr.markForCheck();
      }
    }
  }

  toggleCriteriaDropdown(event: Event): void {
    event.stopPropagation();
    if (this.activeEditorType || this.editingPillIndex !== null) {
      this.cancelCriterion();
    }
    this.showCriteriaDropdown = !this.showCriteriaDropdown;
    this.cdr.markForCheck();
  }

  selectCriteriaType(type: GlobalSearchField): void {
    this.showCriteriaDropdown = false;

    if (type === 'withIncidents') {
      if (!this.activePills.some(p => p.field === 'withIncidents')) {
        this.activePills = [...this.activePills, { field: 'withIncidents', values: [] }];
        this.cdr.markForCheck();
        this.emit();
      }
      return;
    }

    if (type === 'withJobsRetrying') {
      if (!this.activePills.some(p => p.field === 'withJobsRetrying')) {
        this.activePills = [...this.activePills, { field: 'withJobsRetrying', values: [] }];
        this.cdr.markForCheck();
        this.emit();
      }
      return;
    }

    if (type === 'stateActive') {
      if (!this.activePills.some(p => p.field === 'stateActive')) {
        this.activePills = [...this.activePills, { field: 'stateActive', values: [] }];
        this.cdr.markForCheck();
        this.emit();
      }
      return;
    }

    if (type === 'stateSuspended') {
      if (!this.activePills.some(p => p.field === 'stateSuspended')) {
        this.activePills = [...this.activePills, { field: 'stateSuspended', values: [] }];
        this.cdr.markForCheck();
        this.emit();
      }
      return;
    }

    if (type === 'stateCompleted') {
      if (!this.activePills.some(p => p.field === 'stateCompleted')) {
        this.activePills = [...this.activePills, { field: 'stateCompleted', values: [] }];
        this.cdr.markForCheck();
        this.emit();
      }
      return;
    }

    if (type === 'stateTerminated') {
      if (!this.activePills.some(p => p.field === 'stateTerminated')) {
        this.activePills = [...this.activePills, { field: 'stateTerminated', values: [] }];
        this.cdr.markForCheck();
        this.emit();
      }
      return;
    }

    if (type === 'batchCompleted') {
      this.activePills = this.activePills.filter(p => p.field !== 'batchRunning');
      if (!this.activePills.some(p => p.field === 'batchCompleted')) {
        this.activePills = [...this.activePills, { field: 'batchCompleted', values: [] }];
      }
      this.cdr.markForCheck();
      this.emit();
      return;
    }

    if (type === 'batchRunning') {
      this.activePills = this.activePills.filter(p => p.field !== 'batchCompleted');

      if (!this.activePills.some(p => p.field === 'batchRunning')) {
        this.activePills = [...this.activePills, { field: 'batchRunning', values: [] }];
      }
      this.cdr.markForCheck();
      this.emit();
      return;
    }

    const existingIndex = this.activePills.findIndex(p => p.field === type);
    if (existingIndex !== -1) {
      this.editingPillIndex = existingIndex;
      this.activeEditorType = this.activePills[existingIndex].field as GlobalSearchField;
      this.populatePendingFromPill(this.activePills[existingIndex]);
      this.cdr.markForCheck();
      this.schedulePositionCheck();
      return;
    }

    this.activeEditorType = type;
    this.pendingValues = [];
    this.pendingTextValue = '';
    this.pendingProcessDefinitionKeys = [];
    this.pendingProcessDefinitionIds = [];
    this.processDefinitionSearchText = '';
    this.pendingDecisionDefinitionKeys = [];
    this.decisionDefinitionSearchText = '';
    this.pendingVariableOperator = 'eq';
    this.pendingDateValue = '';
    this.activityHighlightIndex = null;
    this.pendingStateValues = [];
    this.pendingVariableLines = type === 'variables'
      ? [{ name: '', operator: 'eq', values: [] }]
      : [];
    this.cdr.markForCheck();
    this.schedulePositionCheck();

    // Scroll selected batch type option into view
    if (type === 'type' && this.criteriaSet === 'batch' && this.pendingValues.length > 0) {
      setTimeout(() => this.scrollSelectedBatchTypeIntoView(), 0);
    }
  }

  private scrollSelectedBatchTypeIntoView(): void {
    const selectedButton = document.querySelector('.batch-type-row--selected');
    if (selectedButton) {
      selectedButton.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }

  startEditPill(index: number, event: Event): void {
    event.stopPropagation();
    this.showCriteriaDropdown = false;
    const field = this.activePills[index].field;
    if (field === 'withIncidents'  || field === 'withJobsRetrying' ||
        field === 'stateActive'    || field === 'stateSuspended' ||
        field === 'stateCompleted' || field === 'stateTerminated' ||
        field === 'batchCompleted' || field === 'batchRunning') {
      this.removePill(index);
      return;
    }
    this.editingPillIndex = index;
    this.activeEditorType = field as GlobalSearchField;
    if (this.activeEditorType === 'processDefinition') {
      this.processDefinitionSearchText = '';
    }
    if (this.activeEditorType === 'decisionDefinition') {
      this.decisionDefinitionSearchText = '';
    }
    this.populatePendingFromPill(this.activePills[index]);
    this.cdr.markForCheck();
    this.schedulePositionCheck();
  }

  toggleStateValue(v: string): void {
    const idx = this.pendingStateValues.indexOf(v);
    this.pendingStateValues = idx === -1
      ? [...this.pendingStateValues, v]
      : this.pendingStateValues.filter(s => s !== v);
    this.cdr.markForCheck();
  }

  toggleBatchType(value: string): void {
    const idx = this.pendingValues.indexOf(value);
    this.pendingValues = idx === -1
      ? [...this.pendingValues, value]
      : this.pendingValues.filter(v => v !== value);
    this.cdr.markForCheck();
  }

  toggleProcessDefinitionKey(key: string): void {
    const group = this.availableProcessDefinitionGroups.find(g => g.key === key);
    if (this.pendingProcessDefinitionKeys.includes(key)) {
      this.pendingProcessDefinitionKeys = this.pendingProcessDefinitionKeys.filter(k => k !== key);
    } else {
      // Selecting whole group by key: remove any individual version IDs for this group
      if (group) {
        const groupVersionIds = group.versions.map(v => v.id);
        this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !groupVersionIds.includes(id));
      }
      this.pendingProcessDefinitionKeys = [...this.pendingProcessDefinitionKeys, key];
    }
    this.cdr.markForCheck();
  }

  toggleProcessDefinitionExpand(key: string): void {
    if (this.expandedProcessDefinitionKeys.has(key)) {
      this.expandedProcessDefinitionKeys.delete(key);
    } else {
      this.expandedProcessDefinitionKeys.add(key);
    }
    this.cdr.markForCheck();
  }

  toggleProcessDefinitionVersion(groupKey: string, versionId: string): void {
    const group = this.availableProcessDefinitionGroups.find(g => g.key === groupKey);
    if (!group) return;
    // Selecting a version: remove the group-level key if present
    this.pendingProcessDefinitionKeys = this.pendingProcessDefinitionKeys.filter(k => k !== groupKey);
    if (this.pendingProcessDefinitionIds.includes(versionId)) {
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => id !== versionId);
    } else {
      // If all versions of the group are now selected, switch back to key-level
      const newIds = [...this.pendingProcessDefinitionIds, versionId];
      const allVersionIds = group.versions.map(v => v.id);
      if (allVersionIds.every(id => newIds.includes(id))) {
        this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !allVersionIds.includes(id));
        this.pendingProcessDefinitionKeys = [...this.pendingProcessDefinitionKeys, groupKey];
      } else {
        this.pendingProcessDefinitionIds = newIds;
      }
    }
    this.cdr.markForCheck();
  }

  isProcessGroupSelected(group: ProcessDefinitionGroup): boolean {
    return this.pendingProcessDefinitionKeys.includes(group.key) ||
      group.versions.some(v => this.pendingProcessDefinitionIds.includes(v.id));
  }

  isVersionSelected(groupKey: string, versionId: string): boolean {
    return this.pendingProcessDefinitionKeys.includes(groupKey) ||
      this.pendingProcessDefinitionIds.includes(versionId);
  }

  trackVersion(_index: number, version: ProcessDefinitionVersion): string {
    return version.id;
  }

  get filteredProcessDefinitionGroups(): ProcessDefinitionGroup[] {
    const q = this.processDefinitionSearchText.trim().toLowerCase();
    if (!q) return this.availableProcessDefinitionGroups;
    return this.availableProcessDefinitionGroups.filter(g =>
      g.name.toLowerCase().includes(q) || g.key.toLowerCase().includes(q)
    );
  }

  get pdVisibleSelectedCount(): number {
    return this.filteredProcessDefinitionGroups.filter(g =>
      this.pendingProcessDefinitionKeys.includes(g.key) ||
      g.versions.some(v => this.pendingProcessDefinitionIds.includes(v.id))
    ).length;
  }

  get pdAllSelected(): boolean {
    const groups = this.filteredProcessDefinitionGroups;
    if (!groups.length) return false;
    return groups.every(g =>
      this.pendingProcessDefinitionKeys.includes(g.key) ||
      g.versions.every(v => this.pendingProcessDefinitionIds.includes(v.id))
    );
  }

  get pdSomeSelected(): boolean {
    return this.filteredProcessDefinitionGroups.some(g =>
      this.pendingProcessDefinitionKeys.includes(g.key) ||
      g.versions.some(v => this.pendingProcessDefinitionIds.includes(v.id))
    ) && !this.pdAllSelected;
  }

  toggleSelectAllProcessDefinitions(): void {
    const visible = this.filteredProcessDefinitionGroups;
    if (this.pdAllSelected) {
      const visibleKeys = visible.map(g => g.key);
      const visibleVersionIds = visible.flatMap(g => g.versions.map(v => v.id));
      this.pendingProcessDefinitionKeys = this.pendingProcessDefinitionKeys.filter(k => !visibleKeys.includes(k));
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !visibleVersionIds.includes(id));
    } else {
      // Select all visible groups by key, removing any individual version IDs for them
      const visibleKeys = visible.map(g => g.key);
      const visibleVersionIds = visible.flatMap(g => g.versions.map(v => v.id));
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !visibleVersionIds.includes(id));
      const combined = new Set([...this.pendingProcessDefinitionKeys, ...visibleKeys]);
      this.pendingProcessDefinitionKeys = [...combined];
    }
    this.cdr.markForCheck();
  }

  toggleDecisionDefinitionKey(key: string): void {
    if (this.pendingDecisionDefinitionKeys.includes(key)) {
      this.pendingDecisionDefinitionKeys = this.pendingDecisionDefinitionKeys.filter(k => k !== key);
    } else {
      this.pendingDecisionDefinitionKeys = [...this.pendingDecisionDefinitionKeys, key];
    }
    this.cdr.markForCheck();
  }

  get filteredDecisionDefinitions(): Array<{key: string; name: string}> {
    const q = this.decisionDefinitionSearchText.trim().toLowerCase();
    if (!q) return this.availableDecisionDefinitions;
    return this.availableDecisionDefinitions.filter(d =>
      d.name.toLowerCase().includes(q) || d.key.toLowerCase().includes(q)
    );
  }

  get ddVisibleSelectedCount(): number {
    return this.filteredDecisionDefinitions.filter(d => this.pendingDecisionDefinitionKeys.includes(d.key)).length;
  }

  get ddAllSelected(): boolean {
    const visible = this.filteredDecisionDefinitions;
    return visible.length > 0 && visible.every(d => this.pendingDecisionDefinitionKeys.includes(d.key));
  }

  get ddSomeSelected(): boolean {
    const visible = this.filteredDecisionDefinitions;
    return visible.some(d => this.pendingDecisionDefinitionKeys.includes(d.key)) && !this.ddAllSelected;
  }

  toggleSelectAllDecisionDefinitions(): void {
    const visibleKeys = this.filteredDecisionDefinitions.map(d => d.key);
    if (this.ddAllSelected) {
      this.pendingDecisionDefinitionKeys = this.pendingDecisionDefinitionKeys.filter(k => !visibleKeys.includes(k));
    } else {
      const combined = new Set([...this.pendingDecisionDefinitionKeys, ...visibleKeys]);
      this.pendingDecisionDefinitionKeys = [...combined];
    }
    this.cdr.markForCheck();
  }

  get btSelectedCount(): number {
    return this.BATCH_TYPE_OPTIONS.filter(opt => this.pendingValues.includes(opt.value)).length;
  }

  get btAllSelected(): boolean {
    return this.BATCH_TYPE_OPTIONS.length > 0 && this.BATCH_TYPE_OPTIONS.every(opt => this.pendingValues.includes(opt.value));
  }

  get btSomeSelected(): boolean {
    return this.btSelectedCount > 0 && !this.btAllSelected;
  }

  toggleSelectAllBatchTypes(): void {
    if (this.btAllSelected) {
      this.pendingValues = [];
    } else {
      this.pendingValues = this.BATCH_TYPE_OPTIONS.map(opt => opt.value);
    }
    this.cdr.markForCheck();
  }

  private populatePendingFromPill(pill: MultiValueFilter): void {
    this.pendingValues = [];
    this.pendingTextValue = '';
    this.pendingStateValues = [];
    this.pendingProcessDefinitionKeys = [];
    this.pendingProcessDefinitionIds = [];
    this.pendingVariableLines = [];
    this.activityHighlightIndex = null;
    switch (pill.field) {
      case 'businessKey':
      case 'instanceId':
      case 'decisionInstanceId':
      case 'processInstanceId':
      case 'type':
        this.pendingValues = [...pill.values];
        break;
      case 'batchId':
        this.pendingTextValue = pill.values[0] ?? '';
        break;
      case 'superProcessInstanceId':
      case 'subProcessInstanceId':
      case 'incidentId':
      case 'incidentType':
      case 'incidentMessage':
      case 'activityId':
        this.pendingTextValue = pill.values[0] ?? '';
        break;
      case 'state':
        this.pendingStateValues = [...pill.values];
        break;
      case 'processDefinition':
        this.pendingProcessDefinitionKeys = [...pill.values];
        this.pendingProcessDefinitionIds = pill.processDefinitionIds ? [...pill.processDefinitionIds] : [];
        break;
      case 'decisionDefinition':
        this.pendingDecisionDefinitionKeys = [...pill.values];
        break;
      case 'variable':
        this.pendingValues = [...pill.values];
        this.pendingVariableOperator = pill.variableOperator || 'eq';
        break;
      case 'variables':
        this.pendingVariableLines = (pill.variableLines ?? []).map(l => ({
          name: l.variableName,
          operator: (l.variableOperator || 'eq') as VariableOperator,
          values: [...l.values]
        }));
        break;
      case 'startedAfter':
      case 'startedBefore':
      case 'finishedAfter':
      case 'finishedBefore':
      case 'evaluatedAfter':
      case 'evaluatedBefore':
        this.pendingDateValue = this.extractDateOnly(pill.values[0] || '');
        break;
    }
  }

  confirmCriterion(): void {
    if (!this.activeEditorType) return;
    const type = this.activeEditorType;
    let pill: MultiValueFilter | null = null;

    switch (type) {
      case 'businessKey':
      case 'instanceId':
      case 'decisionInstanceId':
      case 'processInstanceId':
        if (this.pendingValues.length === 0) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: type, values: [...this.pendingValues] };
        break;
      case 'state':
        if (this.pendingStateValues.length === 0) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: 'state', values: [...this.pendingStateValues] };
        break;
      case 'processDefinition': {
        if (this.pendingProcessDefinitionKeys.length === 0 && this.pendingProcessDefinitionIds.length === 0) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        const hasKeys = this.pendingProcessDefinitionKeys.length > 0;
        const hasIds = this.pendingProcessDefinitionIds.length > 0;
        let pillValues: string[];
        let pillIds: string[] | undefined;
        if (hasKeys && hasIds) {
          const resolvedIds = this.pendingProcessDefinitionKeys.flatMap(k => {
            const g = this.availableProcessDefinitionGroups.find(g => g.key === k);
            return g ? g.versions.map(v => v.id) : [];
          });
          pillValues = [];
          pillIds = [...resolvedIds, ...this.pendingProcessDefinitionIds];
        } else if (hasIds) {
          pillValues = [];
          pillIds = [...this.pendingProcessDefinitionIds];
        } else {
          pillValues = [...this.pendingProcessDefinitionKeys];
          pillIds = undefined;
        }
        pill = { field: 'processDefinition', values: pillValues, ...(pillIds ? { processDefinitionIds: pillIds } : {}) };
        break;
      }
      case 'superProcessInstanceId':
      case 'subProcessInstanceId':
      case 'incidentId':
      case 'incidentType':
      case 'incidentMessage':
      case 'activityId': {
        const v = this.pendingTextValue.trim();
        if (!v) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: type, values: [v] };
        break;
      }
      case 'startedAfter':
      case 'startedBefore':
      case 'finishedAfter':
      case 'finishedBefore':
      case 'evaluatedAfter':
      case 'evaluatedBefore': {
        if (!this.pendingDateValue) return;
        const endOfDay = type === 'startedBefore' || type === 'finishedBefore' || type === 'evaluatedBefore';
        const formatted = this.formatDateForApi(this.pendingDateValue, endOfDay);
        if (!formatted) return;
        pill = { field: type, values: [formatted] };
        break;
      }
      case 'decisionDefinition':
        if (this.pendingDecisionDefinitionKeys.length === 0) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: 'decisionDefinition', values: [...this.pendingDecisionDefinitionKeys] };
        break;
      case 'batchId': {
        const v = this.pendingTextValue.trim();
        if (!v) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: 'batchId', values: [v] };
        break;
      }
      case 'type':
        if (this.pendingValues.length === 0) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: type, values: [...this.pendingValues] };
        break;
      case 'variables': {
        const validLines: VariableLine[] = this.pendingVariableLines
          .filter(l => l.name.trim() && l.values.length > 0)
          .map(l => ({ variableName: l.name.trim(), variableOperator: l.operator, values: [...l.values] }));
        if (validLines.length === 0) {
          if (this.editingPillIndex !== null) {
            const idx = this.editingPillIndex;
            this.activePills = this.activePills.filter((_, i) => i !== idx);
            this.editingPillIndex = null;
            this.activeEditorType = null;
            this.popoverFlipped = false;
            this.cdr.markForCheck();
            this.emit();
          }
          return;
        }
        pill = { field: 'variables', values: [], variableLines: validLines };
        break;
      }
    }

    if (pill) {
      const prevPdPill = type === 'processDefinition'
        ? this.activePills.find(p => p.field === 'processDefinition')
        : undefined;
      if (this.editingPillIndex !== null) {
        const idx = this.editingPillIndex;
        this.activePills = this.activePills.map((p, i) => i === idx ? pill! : p);
        this.editingPillIndex = null;
      } else {
        this.activePills = [...this.activePills, pill];
      }
      if (type === 'processDefinition' && prevPdPill && !this.samePdPill(prevPdPill, pill)) {
        this.activePills = this.activePills.filter(p => p.field !== 'activityId');
      }
      this.activeEditorType = null;
      this.pendingValues = [];
      this.popoverFlipped = false;
      this.cdr.markForCheck();
      this.emit();
    }
  }

  cancelCriterion(): void {
    this.activeEditorType = null;
    this.pendingValues = [];
    this.pendingTextValue = '';
    this.pendingStateValues = [];
    this.pendingProcessDefinitionKeys = [];
    this.pendingProcessDefinitionIds = [];
    this.processDefinitionSearchText = '';
    this.pendingDecisionDefinitionKeys = [];
    this.decisionDefinitionSearchText = '';
    this.pendingVariableLines = [];
    this.activityHighlightIndex = null;
    this.hoveredActivityId = null;
    this.editingPillIndex = null;
    this.openOperatorMenuIndex = null;
    this.opMenuPosition = null;
    this.popoverFlipped = false;
    this.cdr.markForCheck();
  }

  checkPopoverPosition(el?: HTMLElement): void {
    const popover = el ?? (document.querySelector('.criterion-editor-popover') as HTMLElement);
    if (!popover) { this.popoverFlipped = false; return; }
    const rect = popover.getBoundingClientRect();
    const overflows = rect.right > window.innerWidth - 8;
    if (overflows !== this.popoverFlipped) {
      this.popoverFlipped = overflows;
      this.cdr.markForCheck();
    }
  }

  private schedulePositionCheck(): void {
    setTimeout(() => this.checkPopoverPosition(), 0);
  }

  addVariableLine(): void {
    this.pendingVariableLines = [...this.pendingVariableLines, { name: '', operator: 'eq', values: [] }];
    this.cdr.markForCheck();
  }

  removeVariableLine(index: number): void {
    this.pendingVariableLines = this.pendingVariableLines.filter((_, i) => i !== index);
    this.cdr.markForCheck();
  }

  onVariableLineValuesChange(index: number, values: string[]): void {
    this.pendingVariableLines[index].values = values;
    this.cdr.markForCheck();
  }

  trackVariableLine(index: number): number {
    return index;
  }

  isMultiValueOperator(op: VariableOperator): boolean {
    return op === 'eq' || op === 'neq' || op === 'like';
  }

  isComparisonValueInvalid(line: PendingVariableLine): boolean {
    if (this.isMultiValueOperator(line.operator)) return false;
    if (line.values.length === 0 || line.values[0].trim() === '') return false;
    return isNaN(Number(line.values[0].trim()));
  }

  get hasInvalidVariableValues(): boolean {
    return this.pendingVariableLines.some(l => this.isComparisonValueInvalid(l));
  }

  toggleOperatorMenu(index: number, trigger: HTMLElement): void {
    if (this.openOperatorMenuIndex === index) {
      this.openOperatorMenuIndex = null;
      this.opMenuPosition = null;
      this.cdr.markForCheck();
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const estimatedMenuHeight = 7 * 34 + 12;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow >= estimatedMenuHeight
      ? rect.bottom + 4
      : Math.max(4, rect.top - estimatedMenuHeight - 4);
    this.opMenuPosition = { top, left: rect.left, minWidth: Math.max(rect.width, 170) };
    this.openOperatorMenuIndex = index;
    this.cdr.markForCheck();
  }

  closeOperatorMenu(): void {
    if (this.openOperatorMenuIndex !== null) {
      this.openOperatorMenuIndex = null;
      this.opMenuPosition = null;
      this.cdr.markForCheck();
    }
  }

  closeActivePillEditor(): void {
    if (this.editingPillIndex !== null) {
      this.cancelCriterion();
    }
  }

  selectOperator(index: number, op: VariableOperator): void {
    const line = this.pendingVariableLines[index];
    const wasMulti = this.isMultiValueOperator(line.operator);
    const willBeMulti = this.isMultiValueOperator(op);
    const values = (wasMulti && !willBeMulti && line.values.length > 1) ? [line.values[0]] : line.values;
    this.pendingVariableLines[index] = { ...line, operator: op, values };
    this.openOperatorMenuIndex = null;
    this.opMenuPosition = null;
    this.cdr.markForCheck();
  }

  onVariableLineSingleValueChange(index: number, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.pendingVariableLines[index].values = value.trim() ? [value] : [];
    this.cdr.markForCheck();
  }

  get validVariableLineCount(): number {
    return this.pendingVariableLines.filter(l => l.name.trim() && l.values.length > 0).length;
  }

  get startedDateConflict(): boolean {
    const after  = this.activePills.find(p => p.field === 'startedAfter')?.values[0];
    const before = this.activePills.find(p => p.field === 'startedBefore')?.values[0];
    return dateRangeConflicts(after, before);
  }

  get finishedDateConflict(): boolean {
    const after  = this.activePills.find(p => p.field === 'finishedAfter')?.values[0];
    const before = this.activePills.find(p => p.field === 'finishedBefore')?.values[0];
    return dateRangeConflicts(after, before);
  }

  get variableConflicts(): VariableConflictInfo[] {
    const nameLines = new Map<string, PendingVariableLine[]>();
    for (const line of this.pendingVariableLines) {
      const name = line.name.trim().toLowerCase();
      if (!name) continue;
      if (!nameLines.has(name)) nameLines.set(name, []);
      nameLines.get(name)!.push(line);
    }
    const conflicts: VariableConflictInfo[] = [];
    for (const [name, lines] of nameLines) {
      const ops = new Set(lines.map(l => l.operator));
      if (ops.size <= 1) continue;
      const numericOps = new Set<VariableOperator>(['eq', 'neq', 'gt', 'gteq', 'lt', 'lteq']);
      const allNumericOps = lines.every(l => numericOps.has(l.operator));
      const allNumericValues = lines.every(l => {
        if (l.values.length !== 1) return false;
        const n = Number(l.values[0].trim());
        return l.values[0].trim() !== '' && !isNaN(n);
      });
      if (allNumericOps && allNumericValues) {
        const conditions = lines.map(l => ({ op: l.operator, val: Number(l.values[0].trim()) }));
        if (!this.conditionsIntersect(conditions)) {
          const detail = conditions.map(c => `${this.getOperatorLabel(c.op as VariableOperator)} ${c.val}`).join(' and ');
          conflicts.push({ name, type: 'impossible', detail });
        }
      } else {
        conflicts.push({ name, type: 'generic', detail: '' });
      }
    }
    return conflicts;
  }

  private conditionsIntersect(conditions: Array<{ op: string; val: number }>): boolean {
    let lo = -Infinity, hi = Infinity;
    let loStrict = false, hiStrict = false;
    const eqs: number[] = [], neqs: number[] = [];
    for (const { op, val } of conditions) {
      if (op === 'gt')        { if (val > lo || (val === lo && !loStrict)) { lo = val; loStrict = true; } }
      else if (op === 'gteq') { if (val > lo) { lo = val; loStrict = false; } }
      else if (op === 'lt')   { if (val < hi || (val === hi && !hiStrict)) { hi = val; hiStrict = true; } }
      else if (op === 'lteq') { if (val < hi) { hi = val; hiStrict = false; } }
      else if (op === 'eq')   { eqs.push(val); }
      else if (op === 'neq')  { neqs.push(val); }
    }
    if (lo > hi) return false;
    if (lo === hi && (loStrict || hiStrict)) return false;
    if (eqs.length > 0) {
      const firstEq = eqs[0];
      if (eqs.some(v => v !== firstEq)) return false;
      if (firstEq < lo || (firstEq === lo && loStrict)) return false;
      if (firstEq > hi || (firstEq === hi && hiStrict)) return false;
      if (neqs.includes(firstEq)) return false;
    }
    if (lo === hi && !loStrict && !hiStrict && neqs.includes(lo)) return false;
    return true;
  }

  removePill(index: number): void {
    const removedField = this.activePills[index]?.field;
    this.activePills = this.activePills.filter((_, i) => i !== index);
    if (removedField === 'processDefinition') {
      this.activePills = this.activePills.filter(p => p.field !== 'activityId');
    }
    this.cdr.markForCheck();
    this.emit();
  }

  private samePdPill(a: MultiValueFilter, b: MultiValueFilter): boolean {
    return JSON.stringify([...(a.values ?? [])].sort()) === JSON.stringify([...(b.values ?? [])].sort())
        && JSON.stringify([...(a.processDefinitionIds ?? [])].sort()) === JSON.stringify([...(b.processDefinitionIds ?? [])].sort());
  }

  onCaseOptionChange(): void {
    this.emit();
  }

  private emit(): void {
    this.criteriaChange.emit({
      criteria: this.activePills,
      vnIgnoreCase: this.variableNamesIgnoreCase,
      vvIgnoreCase: this.variableValuesIgnoreCase
    });
  }

  getPillLabel(pill: MultiValueFilter): string {
    const t = (key: string, p?: Record<string, string>) => this.translateService.instant(key, p);
    switch (pill.field) {
      case 'state': {
        const stateLabels = pill.values.map(v => {
          switch (v) {
            case 'active':     return t('cockpit.processes.filters.stateActive');
            case 'suspended':  return t('cockpit.processes.filters.stateSuspended');
            case 'completed':  return t('cockpit.processes.filters.stateCompleted');
            case 'terminated': return t('cockpit.processes.filters.stateTerminated');
            case 'unfinished': return 'Unfinished';
            case 'finished':   return 'Finished';
            default: return v;
          }
        });
        return t('cockpit.processes.globalSearch.pill.state', { value: stateLabels.join(', ') });
      }
      case 'businessKey':    return t('cockpit.processes.globalSearch.pill.businessKey',  { value: pill.values.join(', ') });
      case 'instanceId':     return t('cockpit.processes.globalSearch.pill.instanceId',   { value: pill.values.join(', ') });
      case 'withIncidents':     return t('cockpit.processes.globalSearch.pill.withIncidents');
      case 'withJobsRetrying':  return t('cockpit.processes.globalSearch.pill.withJobsRetrying');
      case 'stateActive':       return t('cockpit.processes.globalSearch.pill.stateActive');
      case 'stateSuspended':    return t('cockpit.processes.globalSearch.pill.stateSuspended');
      case 'stateCompleted':    return t('cockpit.processes.globalSearch.pill.stateCompleted');
      case 'stateTerminated':   return t('cockpit.processes.globalSearch.pill.stateTerminated');
      case 'processDefinition': {
        let labels: string[];
        if (pill.processDefinitionIds?.length) {
          labels = pill.processDefinitionIds.map(id => {
            for (const g of this.availableProcessDefinitionGroups) {
              const v = g.versions.find(v => v.id === id);
              if (v) return `${g.name} v${v.version}`;
            }
            return id;
          });
        } else {
          labels = pill.values.map(k => {
            const g = this.availableProcessDefinitionGroups.find(g => g.key === k);
            return g ? g.name : k;
          });
        }
        return t('cockpit.processes.globalSearch.pill.processDefinition', { value: labels.join(', ') });
      }
      case 'startedAfter':   return t('cockpit.processes.globalSearch.pill.startedAfter',  { value: this.formatDisplayDate(pill.values[0]) });
      case 'startedBefore':  return t('cockpit.processes.globalSearch.pill.startedBefore', { value: this.formatDisplayDate(pill.values[0]) });
      case 'finishedAfter':  return t('cockpit.processes.globalSearch.pill.finishedAfter', { value: this.formatDisplayDate(pill.values[0]) });
      case 'finishedBefore': return t('cockpit.processes.globalSearch.pill.finishedBefore',{ value: this.formatDisplayDate(pill.values[0]) });
      case 'decisionDefinition': {
        const names = pill.values.map(k => {
          const d = this.availableDecisionDefinitions.find(x => x.key === k);
          return d ? d.name : k;
        });
        return t('cockpit.processes.globalSearch.pill.decisionDefinition', { value: names.join(', ') });
      }
      case 'evaluatedAfter':  return t('cockpit.processes.globalSearch.pill.evaluatedAfter',  { value: this.formatDisplayDate(pill.values[0]) });
      case 'evaluatedBefore': return t('cockpit.processes.globalSearch.pill.evaluatedBefore', { value: this.formatDisplayDate(pill.values[0]) });
      case 'decisionInstanceId': return t('cockpit.processes.globalSearch.pill.decisionInstanceId', { value: pill.values.join(', ') });
      case 'processInstanceId':  return t('cockpit.processes.globalSearch.pill.processInstanceId',  { value: pill.values.join(', ') });
      case 'variables': {
        const n = pill.variableLines?.filter(l => l.variableName).length ?? 0;
        return t('cockpit.processes.globalSearch.pill.variables', { count: String(n) });
      }
      case 'superProcessInstanceId': return t('cockpit.processes.globalSearch.pill.superProcessInstanceId', { value: pill.values[0] ?? '' });
      case 'subProcessInstanceId':   return t('cockpit.processes.globalSearch.pill.subProcessInstanceId',   { value: pill.values[0] ?? '' });
      case 'incidentId':             return t('cockpit.processes.globalSearch.pill.incidentId',             { value: pill.values[0] ?? '' });
      case 'incidentType':           return t('cockpit.processes.globalSearch.pill.incidentType',           { value: pill.values[0] ?? '' });
      case 'incidentMessage':        return t('cockpit.processes.globalSearch.pill.incidentMessage',        { value: pill.values[0] ?? '' });
      case 'activityId': {
        const activityIds = pill.values.map(id => {
          const activity = this.availableActivities.find(a => a.id === id);
          return activity?.name || id;
        });
        return t('cockpit.processes.globalSearch.pill.activityId', { value: activityIds.join(', ') });
      }
      case 'batchId':                return t('cockpit.batchOps.removalTimeBatch.pills.batchId',            { value: pill.values.join(', ') });
      case 'type': {
        const typeLabels = pill.values.map(v => {
          const i18nKey = BATCH_TYPE_LABELS[v];
          return i18nKey ? t(i18nKey) : v;
        });
        return t('cockpit.batchOps.removalTimeBatch.pills.type', { value: typeLabels.join(', ') });
      }
      case 'completed': {
        const statusLabel = pill.values[0] === 'true'
          ? t('cockpit.batchOps.removalTimeBatch.filters.statusCompleted')
          : t('cockpit.batchOps.removalTimeBatch.filters.statusRunning');
        return t('cockpit.batchOps.removalTimeBatch.pills.status', { value: statusLabel });
      }
      case 'batchCompleted':  return t('cockpit.batchOps.globalSearch.pill.batchCompleted');
      case 'batchRunning':    return t('cockpit.batchOps.globalSearch.pill.batchRunning');
      default: return '';
    }
  }

  getPillIcon(pill: MultiValueFilter): any {
    switch (pill.field) {
      case 'state':                                          return this.faCircleDot; // Generic state icon
      case 'businessKey':                                    return this.faKey;
      case 'instanceId':
      case 'decisionInstanceId':                             return this.faHashtag;
      case 'processInstanceId':                              return this.faKey;
      case 'withIncidents':                                  return this.faExclamationTriangle;
      case 'withJobsRetrying':                               return this.faSync;
      case 'stateActive':                                    return this.faPlay;
      case 'stateSuspended':                                 return this.faPauseCircle;
      case 'stateCompleted':                                 return this.faCheckCircle;
      case 'stateTerminated':                                return this.faTimesCircle;
      case 'processDefinition':
      case 'decisionDefinition':                             return this.faSitemap;
      case 'startedAfter': case 'startedBefore':
      case 'finishedAfter': case 'finishedBefore':
      case 'evaluatedAfter': case 'evaluatedBefore':         return this.faCalendarAlt;
      case 'variables': case 'variable':                     return this.faCode;
      case 'superProcessInstanceId':                         return this.faLevelUpAlt;
      case 'subProcessInstanceId':                           return this.faLevelDownAlt;
      case 'incidentId':
      case 'incidentType':
      case 'incidentMessage':                                return this.faExclamationTriangle;
      case 'activityId':                                     return this.faCircleDot;
      case 'batchCompleted':                                 return this.faCheckCircle;
      case 'batchRunning':                                   return this.faPlay;
      default:                                               return this.faFilter;
    }
  }

  getEditorIcon(): any {
    return this.activeEditorType
      ? this.getPillIcon({ field: this.activeEditorType, values: [] })
      : this.faFilter;
  }

  hasVariableFilter(): boolean {
    return this.activePills.some(p => p.field === 'variable' || p.field === 'variables');
  }

  getOperatorLabel(op: VariableOperator): string {
    const ops: Record<VariableOperator, string> = {
      eq: '=', neq: '≠', gt: '>', gteq: '≥', lt: '<', lteq: '≤', like: '~'
    };
    return ops[op] || '=';
  }

  formatDateForApi(dateStr: string, endOfDay = false): string | null {
    const withTime = dateStr.length === 10
      ? `${dateStr}${endOfDay ? 'T23:59:59' : 'T00:00:00'}`
      : dateStr;
    const d = new Date(withTime);
    if (isNaN(d.getTime())) return null;
    const offset = -d.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const absOff = Math.abs(offset);
    const hh = String(Math.floor(absOff / 60)).padStart(2, '0');
    const mm = String(absOff % 60).padStart(2, '0');
    const year = d.getFullYear();
    const mon  = String(d.getMonth() + 1).padStart(2, '0');
    const day  = String(d.getDate()).padStart(2, '0');
    const hrs  = String(d.getHours()).padStart(2, '0');
    const min  = String(d.getMinutes()).padStart(2, '0');
    const sec  = String(d.getSeconds()).padStart(2, '0');
    return `${year}-${mon}-${day}T${hrs}:${min}:${sec}.000${sign}${hh}${mm}`;
  }

  private extractDateOnly(isoStr: string): string {
    const match = isoStr.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }

  private formatDisplayDate(isoStr: string): string {
    if (!isoStr) return '';
    try { return new Date(isoStr).toLocaleDateString(this.translateService.locale); }
    catch { return isoStr; }
  }
}
