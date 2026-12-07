import {
  Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef,
  DestroyRef, inject, signal, computed, effect, untracked, HostListener, ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faArrowRight, faExchangeAlt, faExclamationTriangle, faProjectDiagram } from '@fortawesome/free-solid-svg-icons';
import { forkJoin, switchMap, of, Subject, debounceTime, catchError, filter, tap } from 'rxjs';

import { CockpitHeaderComponent, BreadcrumbItem } from '../../../../shared/cockpit-header/cockpit-header';
import { COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS } from '../../../../shared/cockpit-menu';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { CockpitService, ActivityStatistics, MultiValueFilter } from '../../../../services/cockpit.service';
import { ProcessDefinitionService, ProcessDefinition, ProcessDefinitionStatistics } from '../../../../services/process-definition.service';
import { MigrationService } from '../../../../services/migration.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { PermissionService } from '../../../../services/permission.service';
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';
import { MigrationPlanDto, MigrationPlanReportDto, MigrationInstructionDto } from '../../../../services/migration.model';
import { calculateMigrationBadges } from '../../../../services/migration-badge.utils';
import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { BatchWizardStepperComponent, WizardStep } from '../../cockpit-batch/batch-wizard-stepper/batch-wizard-stepper';
import { BpmnViewerComponent, ActivityBadge } from '../../../../shared/bpmn-viewer/bpmn-viewer';
import { MigrationArrowsComponent, RouteParams } from './migration-arrows.component';
import { MigrationVariablesStepComponent } from './migration-variables-step.component';
import {
  MigrationInstancesStepComponent, InstancesStepState, SHARED_LINK_PARAM, SHARED_LINK_VALUE
} from './migration-instances-step.component';
import { MigrationVariableModalComponent } from './migration-variable-modal.component';
import { MigrationConfirmStepComponent, MigrationExecutionResult as ConfirmResult, MigrationExecutionPayload, ConfirmStepState, SelectionChange, QueryCount, queryKey } from './migration-confirm-step.component';
import { QueryCounts } from './migration-results-step.component';
import { MigrationResultsStepComponent } from './migration-results-step.component';
import { MigrationDefinitionPickerComponent } from './migration-definition-picker.component';
import { buildProcessOptions } from './migration-definition-picker.utils';
import { MigrationExecutionResult } from './migration-execution-result.model';
import { getEventTriggerState } from '../../../../shared/event-trigger-rules';
import { classifyMigrationError } from './migration-error-classifier.utils';
import { checkSelectedInstances } from './migration-selection.utils';
import { Anchor, getAnchorKey } from './migration-arrow-anchors';
import { MigrationUndoToastService } from './migration-undo-toast.service';
import { snapshotMapping, restoreMapping, MigrationState } from './migration-undo-utils';
import { PlanVariable } from './migration-variables.utils';
import { MigrationValidationService } from './migration-validation.service';
import { parseInstructionReports, findInstructionFailuresWithBody } from '../../../../services/migration-validation.utils';

type LoadingState = 'idle' | 'loading' | 'loaded' | 'error';

interface MigrationEntryContext {
  from: 'process' | 'instance';
  name: string;
  sourceDefinitionId: string;
  sourceVersion: number;
  targetDefinitionId: string | null;
  latestVersion: number;
  instanceId: string | null;
  instanceCriteria: MultiValueFilter[] | null;
}

interface MigrationEntryBackLink {
  from: 'process' | 'instance';
  commands: string[];
  queryParams?: Record<string, string>;
}

interface MigratePermissionState {
  sourceId: string;
  targetId: string;
  missing: ProcessDefinition[];
  /** Definitions whose check failed (null): not blocking, the engine checks at execution. */
  unverified: ProcessDefinition[];
}

const ENABLE_CONNECTION_EDITOR_SPIKE = false;

/** localStorage key prefix of the wizard snapshots written by older versions of "Copy filter link". */
const LEGACY_LINK_SNAPSHOT_PREFIX = 'migration-wizard-link:';

@Component({
  selector: 'app-process-migration-wizard',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    FontAwesomeModule,
    CockpitHeaderComponent,
    TranslatePipe,
    BatchWizardStepperComponent,
    BpmnViewerComponent,
    MigrationArrowsComponent,
    MigrationVariablesStepComponent,
    MigrationInstancesStepComponent,
    MigrationVariableModalComponent,
    MigrationConfirmStepComponent,
    MigrationResultsStepComponent,
    MigrationDefinitionPickerComponent
  ],
  templateUrl: './process-migration-wizard.component.html',
  styleUrl: './process-migration-wizard.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [MigrationUndoToastService, MigrationValidationService]
})
export class ProcessMigrationWizardComponent implements OnInit, OnDestroy {
  @ViewChild(MigrationArrowsComponent) migrationArrowsComponent?: MigrationArrowsComponent;
  @ViewChild('sourceViewer') sourceViewerComponent?: BpmnViewerComponent;
  @ViewChild('targetViewer') targetViewerComponent?: BpmnViewerComponent;

  private destroyRef = inject(DestroyRef);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private navMenuService = inject(NavMenuService);
  private cockpitService = inject(CockpitService);
  private processDefinitionService = inject(ProcessDefinitionService);
  private migrationService = inject(MigrationService);
  private processInstanceService = inject(ProcessInstanceService);
  private cdr = inject(ChangeDetectorRef);
  private permissionService = inject(PermissionService);
  private translateService = inject(TranslateService);
  undoToastService = inject(MigrationUndoToastService);
  validationService = inject(MigrationValidationService);

  faExchangeAlt = faExchangeAlt;
  faArrowRight = faArrowRight;
  faProjectDiagram = faProjectDiagram;
  faExclamationTriangle = faExclamationTriangle;

  breadcrumbs: BreadcrumbItem[] = [
    { label: 'Processes', translateKey: 'cockpit.menu.processes', route: '/cockpit/processes/definitions' },
    { label: 'Migration', translateKey: 'cockpit.processes.tabs.migration' }
  ];

  wizardSteps: WizardStep[] = [
    { number: 1, labelKey: 'migration.steps.defineMapping' },
    { number: 2, labelKey: 'migration.steps.setVariables' },
    { number: 3, labelKey: 'migration.steps.selectInstances' },
    { number: 4, labelKey: 'migration.steps.confirm' },
    { number: 5, labelKey: 'migration.steps.results' }
  ];

  currentStep = signal(1);
  loadingState = signal<LoadingState>('loading');
  errorMessage = signal<string | null>(null);

  linkSourceDefId = signal<string | null>(null);
  linkTargetDefId = signal<string | null>(null);
  /** True when the URL is a link copied by "Copy filter link" (?shared=1). */
  linkShared = signal(false);
  linkFilterCriteria = signal<MultiValueFilter[] | null>(null);
  linkVnIgnoreCase = signal(false);
  linkVvIgnoreCase = signal(false);

  showFallbackBanner = signal(false);

  entryFrom = signal<'process' | 'instance' | null>(null);
  entryInstanceId = signal<string | null>(null);
  entryContext = signal<MigrationEntryContext | null>(null);
  entryBackLink = signal<MigrationEntryBackLink | null>(null);
  entryWarning = signal<string | null>(null);
  /** Source definition prefilled although its MIGRATE_INSTANCE check failed (null). */
  private readonly entryUnverifiedSourceId = signal<string | null>(null);

  showEntryBanner = computed(() => {
    const ctx = this.entryContext();
    return !!ctx
      && this.currentStep() === 1
      && this.sourceDefinitionId() === ctx.sourceDefinitionId
      && this.targetDefinitionId() === ctx.targetDefinitionId;
  });

  private readonly entryInstanceFilterReset = effect(() => {
    const ctx = this.entryContext();
    const sourceId = this.sourceDefinitionId();
    if (ctx?.instanceCriteria && sourceId !== ctx.sourceDefinitionId) {
      untracked(() => {
        if (this.linkFilterCriteria() === ctx.instanceCriteria) {
          this.linkFilterCriteria.set(null);
        }
      });
    }
  });

  private allDefinitions = signal<ProcessDefinition[]>([]);

  /** Statistics loaded with the definitions: versions and running instances per process, no extra request. */
  private definitionStatistics = signal<ProcessDefinitionStatistics[]>([]);

  readonly processOptions = computed(() => buildProcessOptions(this.definitionStatistics()));

  readonly migratePermission = signal<MigratePermissionState | null>(null);

  private readonly migratePermissionCheck = effect(() => {
    const sourceId = this.sourceDefinitionId();
    const targetId = this.targetDefinitionId();
    untracked(() => this.checkMigratePermission(sourceId, targetId));
  });

  readonly migratePermissionMessage = computed<string | null>(() => {
    const state = this.migratePermission();
    if (!state || state.missing.length === 0
      || state.sourceId !== this.sourceDefinitionId() || state.targetId !== this.targetDefinitionId()) {
      return null;
    }
    const defs = this.allDefinitions();
    const label = (id: string): string => {
      const def = defs.find(d => d.id === id);
      return def ? `${def.name || def.key} v${def.version}` : id;
    };
    const definitions = [...new Set(state.missing.map(d => d.name || d.key))].join(', ');
    return this.translateService.instant('migration.permission.missing', {
      source: label(state.sourceId),
      target: label(state.targetId),
      definitions
    });
  });

  /**
   * Step 1 warning when MIGRATE_INSTANCE could not be checked (network or server error): the
   * migration is not blocked, the engine checks the permission when it runs. A real denial is
   * reported by migratePermissionMessage instead.
   */
  readonly permissionUnverified = computed<boolean>(() => {
    if (this.currentStep() !== 1 || this.migratePermissionMessage()) return false;
    const sourceId = this.sourceDefinitionId();
    const targetId = this.targetDefinitionId();
    const state = this.migratePermission();
    if (state && state.sourceId === sourceId && state.targetId === targetId) {
      return state.unverified.length > 0;
    }
    return !!sourceId && this.entryUnverifiedSourceId() === sourceId;
  });

  // Available unique keys sorted
  availableKeys = computed(() => {
    const defs = this.allDefinitions();
    const keys = [...new Set(defs.map(d => d.key))];
    return keys.sort();
  });

  // Source selectors
  sourceKey = signal('');
  sourceVersion = signal<number | null>(null);
  sourceDefinitionId = signal<string | null>(null);

  sourceVersions = computed(() => {
    const key = this.sourceKey();
    if (!key) return [];
    const defs = this.allDefinitions().filter(d => d.key === key);
    return defs.sort((a, b) => b.version - a.version);
  });

  // Target selectors
  targetKey = signal('');
  targetVersion = signal<number | null>(null);
  targetDefinitionId = signal<string | null>(null);

  targetVersions = computed(() => {
    const key = this.targetKey();
    if (!key) return [];
    const defs = this.allDefinitions().filter(d => d.key === key);
    return defs.sort((a, b) => b.version - a.version);
  });

  // BPMN XML
  sourceXml = signal<string | null>(null);
  targetXml = signal<string | null>(null);
  sourceXmlLoading = signal(false);
  targetXmlLoading = signal(false);

  private cachedTargetXmlForNames: string | null = null;
  private cachedTargetElementNames: Map<string, string> = new Map();

  sourceActivityStats = signal<ActivityStatistics[]>([]);

  sourceActivityBadges = computed<ActivityBadge[]>(() => {
    const stats = this.sourceActivityStats();
    const plan = this.migrationPlan();
    const report = this.migrationReport();

    // Calculate instance badges (blue - hide when 0)
    const instanceBadges = stats
      .filter(stat => stat.instances > 0)
      .map(stat => ({
        activityId: stat.id,
        instances: stat.instances
      }));

    // Calculate migration status badges
    const migrationBadges = calculateMigrationBadges(plan, report, stats);
    const migrationBadgeMap = new Map(
      migrationBadges.sourceBadges.map(b => [b.activityId, b])
    );

    // Merge badges by activity ID
    const badgeMap = new Map<string, ActivityBadge>();

    // Add instance badges
    instanceBadges.forEach(badge => {
      badgeMap.set(badge.activityId, { ...badge });
    });

    // Add/merge migration badges
    migrationBadgeMap.forEach((migBadge, activityId) => {
      const existing = badgeMap.get(activityId);
      if (existing) {
        existing.migrationStatus = migBadge.type;
        existing.tooltip = migBadge.tooltip;
      } else {
        badgeMap.set(activityId, {
          activityId,
          migrationStatus: migBadge.type,
          tooltip: migBadge.tooltip
        });
      }
    });

    return Array.from(badgeMap.values());
  });

  targetActivityBadges = computed<ActivityBadge[]>(() => {
    const plan = this.migrationPlan();
    const report = this.migrationReport();
    const stats = this.sourceActivityStats();

    const migrationBadges = calculateMigrationBadges(plan, report, stats);

    return migrationBadges.targetBadges.map(b => ({
      activityId: b.activityId,
      migrationStatus: b.type,
      tooltip: b.tooltip
    }));
  });

  targetMultiInstanceDependencies = computed<Map<string, { parentActivityId: string; parentSourceActivityId: string; parentHasError: boolean; parentName: string }>>(() => {
    const targetXml = this.targetXml();
    const instructions = this.editableInstructions();
    const report = this.migrationReport();

    const result = new Map<string, { parentActivityId: string; parentSourceActivityId: string; parentHasError: boolean; parentName: string }>();

    if (!targetXml || !instructions || !report) {
      return result;
    }

    const elementMap = this.buildElementMap(targetXml);
    const validationStates = parseInstructionReports(report, instructions);

    const findMultiInstanceParent = (elementId: string): string | null => {
      const element = elementMap.get(elementId);
      if (!element) return null;

      let current = element.parentElement;
      while (current) {
        const id = current.getAttribute('id');
        if (id && current.querySelector(':scope > multiInstanceLoopCharacteristics')) {
          return id;
        }
        current = current.parentElement;
      }
      return null;
    };

    elementMap.forEach((element, elementId) => {
      const parentId = findMultiInstanceParent(elementId);
      if (!parentId || parentId === elementId) return;

      const parentInstruction = instructions.find(instr =>
        !instr.sourceActivityIds[0].endsWith('#multiInstanceBody') &&
        instr.targetActivityIds[0] === parentId
      );

      if (parentInstruction) {
        const parentSourceId = parentInstruction.sourceActivityIds[0];
        const failures = findInstructionFailuresWithBody(validationStates, parentSourceId, parentId);
        const parentHasError = failures.length > 0;

        const parentElement = elementMap.get(parentId);
        const parentName = parentElement?.getAttribute('name')?.trim() || parentId;

        result.set(elementId, {
          parentActivityId: parentId,
          parentSourceActivityId: parentSourceId,
          parentHasError,
          parentName
        });
      }
    });

    return result;
  });

  // Migration plan
  migrationPlan = signal<MigrationPlanDto | null>(null);
  migrationReport = signal<MigrationPlanReportDto | null>(null);
  planLoading = signal(false);

  // Editable instructions for manual mapping
  editableInstructions = signal<MigrationInstructionDto[]>([]);

  customAnchors = signal<Map<string, RouteParams>>(new Map());

  hoveredSourceActivityId = signal<string | null>(null);
  hoveredTargetActivityId = signal<string | null>(null);

  hoveredRemoveButtonSource = signal<Set<string>>(new Set());

  // Mapping mode state
  mappingMode = signal(false);
  mappingSourceActivityId = signal<string | null>(null);

  // Debounced validation subject
  private validateSubject = new Subject<MigrationPlanDto>();
  private updateEventTriggerSubject = new Subject<{ sourceActivityId: string; value: boolean }>();

  // Reactive subjects for definition changes
  private sourceDefinitionChangeSubject = new Subject<string | null>();
  private targetDefinitionChangeSubject = new Subject<string | null>();
  private planGenerationSubject = new Subject<{ sourceId: string; targetId: string }>();

  // Plan generation error
  planGenerationError = signal<string | null>(null);

  // Escape key listener for mapping mode
  private escapeKeyListener: ((event: KeyboardEvent) => void) | null = null;

  // Check if source and target are identical
  isSourceTargetIdentical = computed(() => {
    const sourceId = this.sourceDefinitionId();
    const targetId = this.targetDefinitionId();
    return sourceId !== null && targetId !== null && sourceId === targetId;
  });

  // Plan is valid if report has no failures and source !== target
  isPlanValid = computed(() => {
    if (this.isSourceTargetIdentical()) return false;
    const report = this.migrationReport();
    if (!report) return false;
    return !report.instructionReports || report.instructionReports.every(r => !r.failures || r.failures.length === 0);
  });

  variables = signal<PlanVariable[]>([]);

  isVariableModalOpen = signal(false);
  editingVariableIndex = signal<number | null>(null);

  instancesStepState = signal<InstancesStepState | null>(null);
  confirmStepState = signal<ConfirmStepState | null>(null);

  // Execution state for step 5
  executionResult = signal<MigrationExecutionResult>({ kind: 'running' });
  executing = signal(false);
  lastConfirmData = signal<ConfirmResult | null>(null);
  /**
   * Selected instances removed by a check against the engine (step 3 on return, arrival on Confirm,
   * click on Execute, Retry) because they no longer existed or were no longer on the source version.
   * Shown in Confirm and Results whatever the moment of the removal.
   */
  removedInstanceIds = signal<string[]>([]);
  /** Query mode: instances matching the query on the first arrival on Confirm for this query. */
  private queryBaseline = signal<QueryCount | null>(null);
  /** Query mode: matching instances when confirmed, and at the click (sent to the engine). */
  queryCounts = signal<QueryCounts | null>(null);
  /** The selection check made by Retry (step 5) failed: nothing was sent. */
  retrySelectionCheckFailed = signal(false);

  setVariablesDisabledReason = computed<string | null>(() => {
    const sourceId = this.sourceDefinitionId();
    const targetId = this.targetDefinitionId();
    const loadingState = this.loadingState();
    const planLoading = this.planLoading();
    const plan = this.migrationPlan();

    if (!sourceId || !targetId) {
      return 'migration.selectSourceAndTarget';
    }

    if (this.isSourceTargetIdentical()) {
      return 'migration.sourceDifferentFromTarget';
    }

    if (this.migratePermissionMessage()) {
      return 'migration.permission.missing';
    }

    if (loadingState === 'loading' || planLoading) {
      return 'migration.loading';
    }

    if (loadingState === 'error') {
      return 'migration.errorLoadingDefinitions';
    }

    if (!plan || plan.instructions.length === 0) {
      return 'migration.addAtLeastOneMapping';
    }

    if (!this.isPlanValid()) {
      return 'migration.fixInvalidMappings';
    }

    const unmappedWithInstances = this.unmappedActivitiesWithInstances();
    if (unmappedWithInstances.length > 0) {
      return 'migration.unmappedActivitiesWithInstances';
    }

    return null;
  });

  canGoToSetVariables = computed(() => this.setVariablesDisabledReason() === null);

  detailedDisabledReason = computed<string | null>(() => {
    const reason = this.setVariablesDisabledReason();

    if (reason === 'migration.permission.missing') {
      return this.migratePermissionMessage();
    }

    if (reason !== 'migration.fixInvalidMappings' && reason !== 'migration.unmappedActivitiesWithInstances') {
      return null;
    }

    let mappingsWithErrors = 0;
    if (reason === 'migration.fixInvalidMappings' || reason === 'migration.unmappedActivitiesWithInstances') {
      const report = this.migrationReport();
      const instructions = this.editableInstructions();

      if (report && instructions) {
        const validationStates = parseInstructionReports(report, instructions);

        for (const instruction of instructions) {
          const sourceId = instruction.sourceActivityIds[0];
          const targetId = instruction.targetActivityIds[0];

          if (sourceId.endsWith('#multiInstanceBody')) {
            continue;
          }

          const failures = findInstructionFailuresWithBody(validationStates, sourceId, targetId);
          if (failures.length > 0) {
            mappingsWithErrors++;
          }
        }
      }
    }

    const unmappedCount = this.unmappedActivitiesWithInstances().length;
    const parts: string[] = [];

    if (mappingsWithErrors > 0) {
      const mappingText = mappingsWithErrors === 1
        ? '1 mapping has errors'
        : `${mappingsWithErrors} mappings have errors`;
      parts.push(mappingText);
    }

    if (unmappedCount > 0) {
      const unmappedText = unmappedCount === 1
        ? '1 activity with running instances is not mapped'
        : `${unmappedCount} activities with running instances are not mapped`;
      parts.push(unmappedText);
    }

    if (parts.length === 0) {
      return null;
    }

    return `Cannot continue: ${parts.join('; ')}.`;
  });

  canProceedFromVariables = computed(() => {
    return this.validationService.areAllVariablesValid() &&
           !this.validationService.isValidationPending() &&
           !this.validationService.hasValidationErrors();
  });

  variablesDisabledReason = computed<string | null>(() => {
    if (this.validationService.isValidationPending()) {
      return 'migration.variables.validating';
    }
    if (this.validationService.hasValidationErrors()) {
      return 'migration.variables.couldNotValidateRetry';
    }
    if (!this.validationService.areAllVariablesValid()) {
      return 'migration.variables.fixInvalidVariables';
    }
    return null;
  });

  showMigrationPlan = true;
  linkDiagramsNavigation = signal(false);

  private isApplyingSync = false;
  private applyingLinkedNavigation = false;
  private sourceViewboxListener: (() => void) | null = null;
  private targetViewboxListener: (() => void) | null = null;
  private sourceViewerReady = signal(false);
  private targetViewerReady = signal(false);

  private cachedSourceXml: string | null = null;
  private cachedSourceElementMap: Map<string, Element> | null = null;
  private cachedTargetXmlForElements: string | null = null;
  private cachedTargetElementMap: Map<string, Element> | null = null;

  enableMappingButtons = computed(() => !!(this.sourceDefinitionId() && this.targetDefinitionId()));

  private dismissToastOnContextChange = effect(() => {
    this.sourceDefinitionId();
    this.targetDefinitionId();
    this.currentStep();

    untracked(() => {
      if (this.undoToastService.toastState().visible) {
        this.undoToastService.dismiss();
      }
    });
  });

  private validateVariablesEffect = effect(() => {
    const step = this.currentStep();
    const vars = this.variables();
    const plan = this.migrationPlan();

    if (step >= 2) {
      untracked(() => {
        this.validationService.validateVariables(plan, vars);
      });
    }
  });

  private linkedNavigationEffect = effect(() => {
    const linked = this.linkDiagramsNavigation();
    const sourceReady = this.sourceViewerReady();
    const targetReady = this.targetViewerReady();

    untracked(() => {
      if (linked && sourceReady && targetReady) {
        this.setupLinkedNavigation();
      } else {
        this.teardownLinkedNavigation();
      }
    });
  });

  ngOnInit(): void {
    this.navMenuService.setMenuItems(COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS);

    this.loadFilterFromUrl();
    this.purgeLegacyLinkSnapshots();

    this.loadProcessDefinitions();

    this.validateSubject
      .pipe(
        debounceTime(250),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(plan => {
        this.validateMigrationPlan(plan);
      });

    this.updateEventTriggerSubject
      .pipe(
        debounceTime(250),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.applyUpdateEventTriggerValidation();
      });

    this.sourceDefinitionChangeSubject
      .pipe(
        tap(() => {
          this.sourceXmlLoading.set(true);
          this.sourceXml.set(null);
          this.sourceActivityStats.set([]);
          this.sourceViewerReady.set(false);
        }),
        switchMap(defId =>
          defId
            ? forkJoin({
                xml: this.processDefinitionService.getBpmn20Xml(defId),
                stats: this.processDefinitionService.getActivityStatistics(defId, true),
                defId: of(defId)
              }).pipe(
                catchError(() => of(null)),
                filter(result => result !== null && result.defId === this.sourceDefinitionId())
              )
            : of(null)
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(result => {
        if (result) {
          this.sourceXml.set(result.xml?.bpmn20Xml || null);
          this.sourceActivityStats.set(result.stats);
        }
        this.sourceXmlLoading.set(false);
        this.cdr.markForCheck();
      });

    this.targetDefinitionChangeSubject
      .pipe(
        tap(() => {
          this.targetXmlLoading.set(true);
          this.targetXml.set(null);
          this.targetViewerReady.set(false);
        }),
        switchMap(defId =>
          defId
            ? this.processDefinitionService.getBpmn20Xml(defId).pipe(
                catchError(() => of(null)),
                filter(() => defId === this.targetDefinitionId())
              )
            : of(null)
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(xml => {
        if (xml) {
          this.targetXml.set(xml.bpmn20Xml || null);
        }
        this.targetXmlLoading.set(false);
        this.cdr.markForCheck();
      });

    this.planGenerationSubject
      .pipe(
        tap(() => {
          this.planLoading.set(true);
          this.planGenerationError.set(null);
        }),
        switchMap(({ sourceId, targetId }) =>
          this.migrationService.generateMigrationPlan({
            sourceProcessDefinitionId: sourceId,
            targetProcessDefinitionId: targetId
          }).pipe(
            catchError(() => {
              this.planGenerationError.set('migration.errorGeneratingPlan');
              this.migrationPlan.set(null);
              this.migrationReport.set(null);
              this.editableInstructions.set([]);
              this.planLoading.set(false);
              this.cdr.markForCheck();
              return of(null);
            }),
            tap(plan => {
              const currentSource = this.sourceDefinitionId();
              const currentTarget = this.targetDefinitionId();
              if (plan && currentSource === sourceId && currentTarget === targetId) {
              } else if (currentSource !== sourceId || currentTarget !== targetId) {
                return;
              }
            })
          )
        ),
        filter(plan => {
          const currentSource = this.sourceDefinitionId();
          const currentTarget = this.targetDefinitionId();
          return plan !== null && plan.sourceProcessDefinitionId === currentSource && plan.targetProcessDefinitionId === currentTarget;
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(plan => {
        if (plan && plan.instructions) {
          const instructionsWithFlags = this.applyUpdateEventTriggerFlags(plan.instructions);
          this.editableInstructions.set(instructionsWithFlags);

          // Store plan with the SAME instructions array as editableInstructions
          // so that viewer mutations propagate to execution payload
          const planWithFlags = { ...plan, instructions: instructionsWithFlags };
          this.migrationPlan.set(planWithFlags);

          this.validateMigrationPlan(planWithFlags);
        } else {
          this.migrationPlan.set(plan);
          this.editableInstructions.set([]);
          this.planLoading.set(false);
        }
        this.cdr.markForCheck();
      });
  }

  ngOnDestroy(): void {
    this.navMenuService.clearMenuItems();
    this.removeEscapeKeyListener();
    this.teardownLinkedNavigation();
  }

  private loadFilterFromUrl(): void {
    try {
      const params = this.route.snapshot.queryParams;

      const sourceParam = params['source'];
      const targetParam = params['target'];
      if (sourceParam && typeof sourceParam === 'string') {
        this.linkSourceDefId.set(sourceParam);
      }
      if (targetParam && typeof targetParam === 'string') {
        this.linkTargetDefId.set(targetParam);
      }

      const criteriaJson = params['criteria'];
      if (criteriaJson) {
        const criteria = JSON.parse(criteriaJson) as MultiValueFilter[];
        if (Array.isArray(criteria)) {
          const filtered = criteria.filter(c => c.field !== 'processDefinition' && c.field !== 'state');
          this.linkFilterCriteria.set(filtered);
        }
      }

      this.linkVnIgnoreCase.set(params['vnIgnoreCase'] === 'true');
      this.linkVvIgnoreCase.set(params['vvIgnoreCase'] === 'true');
      this.linkShared.set(params[SHARED_LINK_PARAM] === SHARED_LINK_VALUE);

      const fromParam = params['from'];
      if (fromParam === 'process' || fromParam === 'instance') {
        this.entryFrom.set(fromParam);
        const instanceIdParam = params['instanceId'];
        if (instanceIdParam && typeof instanceIdParam === 'string') {
          this.entryInstanceId.set(instanceIdParam);
        }
      }
    } catch (error) {
      console.warn('Failed to parse URL params, ignoring:', error);
    }
  }


  private purgeLegacyLinkSnapshots(): void {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(LEGACY_LINK_SNAPSHOT_PREFIX)) {
          keys.push(key);
        }
      }
      keys.forEach(key => localStorage.removeItem(key));
    } catch {
    }
  }

  private loadProcessDefinitions(): void {
    this.loadingState.set('loading');
    this.processDefinitionService.getProcessDefinitionsStatisticsRaw()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (stats) => {
          const defs = stats.map(s => s.definition);
          this.allDefinitions.set(defs);
          this.definitionStatistics.set(stats);
          this.loadingState.set('loaded');

          this.applyUrlPreFill();

          this.cdr.markForCheck();
        },
        error: (err) => {
          this.loadingState.set('error');
          this.errorMessage.set(err.message || 'Failed to load process definitions');
          this.cdr.markForCheck();
        }
      });
  }

  private applyUrlPreFill(): void {
    if (this.entryFrom()) {
      this.applyEntryPointPreFill();
      return;
    }

    const sourceDefId = this.linkSourceDefId();
    const targetDefId = this.linkTargetDefId();

    if (!sourceDefId && !targetDefId) {
      return;
    }

    this.showFallbackBanner.set(this.linkShared());

    const allDefs = this.allDefinitions();

    let sourceKey: string | null = null;
    let sourceVersion: number | null = null;
    if (sourceDefId) {
      const sourceDef = allDefs.find(d => d.id === sourceDefId);
      if (sourceDef) {
        sourceKey = sourceDef.key;
        sourceVersion = sourceDef.version;
      } else {
        console.warn('Source definition ID from URL not found:', sourceDefId);
      }
    }

    let targetKey: string | null = null;
    let targetVersion: number | null = null;
    if (targetDefId) {
      const targetDef = allDefs.find(d => d.id === targetDefId);
      if (targetDef) {
        targetKey = targetDef.key;
        targetVersion = targetDef.version;
      } else {
        console.warn('Target definition ID from URL not found:', targetDefId);
      }
    }

    if (sourceKey && sourceVersion !== null) {
      this.sourceKey.set(sourceKey);
      this.onSourceVersionChange(sourceVersion);
    }

    if (targetKey && targetVersion !== null) {
      this.targetKey.set(targetKey);
      this.onTargetVersionChange(targetVersion);
    }

    this.cdr.markForCheck();
  }


  private applyEntryPointPreFill(): void {
    const from = this.entryFrom()!;
    const allDefs = this.allDefinitions();
    const sourceId = this.linkSourceDefId();
    const targetId = this.linkTargetDefId();
    const instanceId = from === 'instance' ? this.entryInstanceId() : null;

    const sourceDef = sourceId ? allDefs.find(d => d.id === sourceId) ?? null : null;
    const fallbackKey = sourceDef?.key ?? (sourceId ? sourceId.split(':')[0] : '');
    this.entryBackLink.set(this.buildEntryBackLink(from, fallbackKey, sourceDef?.id ?? null, instanceId));

    if (!sourceDef) {
      this.entryWarning.set('migration.entryPoint.warning.source');
      return;
    }

    const targetDef = targetId
      ? allDefs.find(d => d.id === targetId && d.key === sourceDef.key) ?? null
      : null;
    if (targetId && !targetDef) {
      this.entryWarning.set('migration.entryPoint.warning.target');
      return;
    }

    if (from === 'instance' && !instanceId) {
      this.entryWarning.set('migration.entryPoint.warning.instance');
      return;
    }

    // Same check as the Migrate buttons: only a real denial (false) blocks; a failed check (null)
    // lets the prefill go on with a warning, the engine checks the permission at execution
    forkJoin({
      allowed: this.permissionService.checkAuthorization('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, sourceDef.key),
      instance: instanceId ? this.cockpitService.getProcessInstance(instanceId) : of(null)
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ allowed, instance }) => {
        if (allowed === false) {
          this.entryWarning.set('migration.entryPoint.warning.forbidden');
          this.cdr.markForCheck();
          return;
        }
        if (allowed === null) {
          this.entryUnverifiedSourceId.set(sourceDef.id);
        }
        if (instanceId) {
          const running = instance?.state === 'ACTIVE' || instance?.state === 'SUSPENDED';
          if (!instance || !running || instance.processDefinitionId !== sourceDef.id) {
            this.entryWarning.set('migration.entryPoint.warning.instance');
            this.cdr.markForCheck();
            return;
          }
        }
        if (this.sourceKey() || this.targetKey()) {
          return;
        }

        this.sourceKey.set(sourceDef.key);
        this.onSourceVersionChange(sourceDef.version);
        if (targetDef) {
          this.targetKey.set(targetDef.key);
          this.onTargetVersionChange(targetDef.version);
        }

        let instanceCriteria: MultiValueFilter[] | null = null;
        if (instanceId) {
          instanceCriteria = [{ field: 'instanceId', values: [instanceId] }];
          this.linkFilterCriteria.set(instanceCriteria);
          this.instancesStepState.set({
            mode: 'instance',
            processInstanceIds: [instanceId],
            totalCount: 1,
            label: ''
          });
        }

        const tenantId = sourceDef.tenantId ?? null;
        const latestVersion = allDefs
          .filter(d => d.key === sourceDef.key && (d.tenantId ?? null) === tenantId)
          .reduce((max, d) => Math.max(max, d.version), sourceDef.version);

        this.entryContext.set({
          from,
          name: sourceDef.name || sourceDef.key,
          sourceDefinitionId: sourceDef.id,
          sourceVersion: sourceDef.version,
          targetDefinitionId: targetDef?.id ?? null,
          latestVersion,
          instanceId,
          instanceCriteria
        });
        this.cdr.markForCheck();
      });
  }

  private buildEntryBackLink(
    from: 'process' | 'instance',
    key: string,
    sourceDefinitionId: string | null,
    instanceId: string | null
  ): MigrationEntryBackLink | null {
    if (from === 'instance') {
      return instanceId ? { from, commands: ['/cockpit/processes/instance', instanceId] } : null;
    }
    if (!key) return null;
    return {
      from,
      commands: ['/cockpit/processes', key, 'instances'],
      queryParams: sourceDefinitionId ? { definitionId: sourceDefinitionId } : undefined
    };
  }

  dismissEntryWarning(): void {
    this.entryWarning.set(null);
  }

  focusEntrySelectors(): void {
    const select = (typeof document !== 'undefined')
      ? document.getElementById(this.entryContext()?.targetDefinitionId ? 'sourceKey' : 'targetKey')
      : null;
    select?.focus();
  }

  /**
   * @param xml
   * @param activityId
   * @returns
   */
  private getElementFromXml(xml: string | null, activityId: string): Element | null {
    if (!xml) return null;

    const elementMap = this.buildElementMap(xml);
    return elementMap.get(activityId) || null;
  }

  /**
   * @param xml
   * @param activityId
   * @returns
   */
  private getMultiInstanceType(xml: string | null, activityId: string): 'parallel' | 'sequential' | null {
    const element = this.getElementFromXml(xml, activityId);
    if (!element) return null;

    const loopChar = element.querySelector('multiInstanceLoopCharacteristics');
    if (!loopChar) return null;

    const isSequential = loopChar.getAttribute('isSequential');
    return isSequential === 'true' ? 'sequential' : 'parallel';
  }


  private resetDerivedState(): void {
    this.mappingMode.set(false);
    this.mappingSourceActivityId.set(null);
    this.removeEscapeKeyListener();
    this.editableInstructions.set([]);
    this.customAnchors.set(new Map());
    this.migrationPlan.set(null);
    this.migrationReport.set(null);
    this.planGenerationError.set(null);

    // Reset hover state (prevents leaks when changing versions)
    this.hoveredSourceActivityId.set(null);
    this.hoveredTargetActivityId.set(null);
    this.hoveredRemoveButtonSource.set(new Set());

    // Reset navigation to root for both viewers when changing definitions
    this.resetViewersNavigation();

    // Reset downstream wizard steps
    this.resetDownstream();
  }

  private resetViewersNavigation(): void {
    this.applyingLinkedNavigation = true;
    try {
      if (this.sourceViewerComponent) {
        this.sourceViewerComponent.navigateToRoot();
      }
      if (this.targetViewerComponent) {
        this.targetViewerComponent.navigateToRoot();
      }
    } finally {
      this.applyingLinkedNavigation = false;
    }
  }

  /**
   * Reset all downstream wizard state (steps 2-5).
   * Called whenever the source or target definition changes.
   * This ensures that instance selection, variables, confirmation options,
   * and execution results are cleared when the migration plan changes.
   */
  private clearSelectionTracking(): void {
    this.removedInstanceIds.set([]);
    this.queryBaseline.set(null);
    this.queryCounts.set(null);
  }

  private resetDownstream(): void {
    this.clearSelectionTracking();
    this.currentStep.set(1);
    this.variables.set([]);
    this.instancesStepState.set(null);
    this.confirmStepState.set(null);
    this.restoreEntryInstancePreselection();
  }

  private checkMigratePermission(sourceId: string | null, targetId: string | null): void {
    this.migratePermission.set(null);
    if (!sourceId || !targetId) return;
    const defs = this.allDefinitions();
    const source = defs.find(d => d.id === sourceId);
    const target = defs.find(d => d.id === targetId);
    if (!source || !target) return;

    const check = (def: ProcessDefinition) =>
      this.permissionService.checkAuthorization('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, def.key);
    forkJoin([check(source), check(target)])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([sourceAllowed, targetAllowed]) => {
        if (this.sourceDefinitionId() !== sourceId || this.targetDefinitionId() !== targetId) return;
        const missing: ProcessDefinition[] = [];
        const unverified: ProcessDefinition[] = [];
        if (sourceAllowed === false) missing.push(source);
        if (targetAllowed === false) missing.push(target);
        if (sourceAllowed === null) unverified.push(source);
        if (targetAllowed === null) unverified.push(target);
        this.migratePermission.set({ sourceId, targetId, missing, unverified });
      });
  }


  private restoreEntryInstancePreselection(): void {
    const ctx = this.entryContext();
    if (!ctx?.instanceId || !ctx.instanceCriteria) return;
    if (this.sourceDefinitionId() !== ctx.sourceDefinitionId) return;
    if (this.linkFilterCriteria() !== ctx.instanceCriteria) return;
    this.instancesStepState.set({
      mode: 'instance',
      processInstanceIds: [ctx.instanceId],
      totalCount: 1,
      label: ''
    });
  }



  /**
   * Parse BPMN XML and build a Map of element IDs to DOM elements.
   * Uses separate caches for source and target XML to avoid cache collision.
   * @param xml The BPMN XML string to parse
   * @returns Map of element id -> Element, or empty Map if parsing fails
   */
  private buildElementMap(xml: string): Map<string, Element> {
    if (!xml) return new Map<string, Element>();

    // Check source cache first
    if (this.cachedSourceXml === xml && this.cachedSourceElementMap) {
      return this.cachedSourceElementMap;
    }

    // Check target cache
    if (this.cachedTargetXmlForElements === xml && this.cachedTargetElementMap) {
      return this.cachedTargetElementMap;
    }

    const elementMap = new Map<string, Element>();

    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xml, 'text/xml');

      const allElements = doc.querySelectorAll('[id]');
      allElements.forEach((element) => {
        const id = element.getAttribute('id');
        if (id) {
          elementMap.set(id, element);
        }
      });

      const currentSourceXml = this.sourceXml();
      const currentTargetXml = this.targetXml();

      if (xml === currentSourceXml) {
        this.cachedSourceXml = xml;
        this.cachedSourceElementMap = elementMap;
      } else if (xml === currentTargetXml) {
        this.cachedTargetXmlForElements = xml;
        this.cachedTargetElementMap = elementMap;
      } else {
        this.cachedSourceXml = xml;
        this.cachedSourceElementMap = elementMap;
      }
    } catch (e) {
    }

    return elementMap;
  }

  /**
   * @param xml
   * @returns
   */
  private buildElementNameMap(xml: string): Map<string, string> {
    if (!xml) return new Map<string, string>();

    const elementMap = this.buildElementMap(xml);
    const nameMap = new Map<string, string>();

    elementMap.forEach((element, id) => {
      const name = element.getAttribute('name');
      if (name && name.trim()) {
        nameMap.set(id, name.trim());
      }
    });

    return nameMap;
  }

  targetElementNames(): Map<string, string> {
    const xml = this.targetXml();
    if (!xml) return new Map<string, string>();

    if (this.cachedTargetXmlForNames === xml && this.cachedTargetElementNames) {
      return this.cachedTargetElementNames;
    }

    this.cachedTargetElementNames = this.buildElementNameMap(xml);
    this.cachedTargetXmlForNames = xml;
    return this.cachedTargetElementNames;
  }

  private applyUpdateEventTriggerFlags(instructions: MigrationInstructionDto[]): MigrationInstructionDto[] {
    const sourceXml = this.sourceXml();
    if (!sourceXml) return instructions;

    const elementMap = this.buildElementMap(sourceXml);
    const existingChoices = this.editableInstructions();

    const userChoicesMap = new Map<string, boolean>();
    existingChoices.forEach(existing => {
      const key = this.getInstructionKey(existing);
      if (existing.updateEventTrigger !== undefined && existing.updateEventTrigger !== null) {
        userChoicesMap.set(key, existing.updateEventTrigger);
      }
    });

    return instructions.map(instr => {
      const instrKey = this.getInstructionKey(instr);
      let finalFlag: boolean | undefined = undefined;

      for (const activityId of instr.sourceActivityIds) {
        const element = elementMap.get(activityId);
        if (element) {
          const state = getEventTriggerState(element);
          if (state.forced) {
            finalFlag = true;
            break;
          }
        }
      }

      if (finalFlag === undefined && userChoicesMap.has(instrKey)) {
        finalFlag = userChoicesMap.get(instrKey)!;
      }

      if (finalFlag === undefined) {
        for (const activityId of instr.sourceActivityIds) {
          const element = elementMap.get(activityId);
          if (element) {
            const state = getEventTriggerState(element);
            if (state.available && state.checkedByDefault) {
              finalFlag = true;
              break;
            }
          }
        }
      }

      if (finalFlag === undefined) {
        finalFlag = instr.updateEventTrigger || false;
      }

      return {
        ...instr,
        updateEventTrigger: finalFlag
      };
    });
  }

  onSourceKeyChange(key: string): void {
    const prevKey = this.sourceKey();

    if (key === prevKey) {
      return;
    }

    this.showFallbackBanner.set(false);

    this.sourceKey.set(key);
    this.sourceVersion.set(null);
    const prevDefId = this.sourceDefinitionId();
    this.sourceDefinitionId.set(null);

    this.resetDerivedState();

    this.sourceDefinitionChangeSubject.next(null);

    if (key) {
      const versions = this.sourceVersions();
      if (versions.length > 0) {
        const mostRecent = versions[0];
        this.onSourceVersionChange(mostRecent.version);
      }
    }
  }

  onSourceVersionChange(version: number): void {
    this.sourceVersion.set(version);
    const def = this.sourceVersions().find(d => d.version === version);
    const defId = def?.id || null;
    const prevDefId = this.sourceDefinitionId();

    if (defId === prevDefId) {
      return;
    }

    this.sourceDefinitionId.set(defId);
    this.resetDerivedState();
    this.sourceDefinitionChangeSubject.next(defId);
    this.triggerPlanGeneration();
  }


  onTargetKeyChange(key: string): void {
    const prevKey = this.targetKey();

    if (key === prevKey) {
      return;
    }

    this.showFallbackBanner.set(false);

    this.targetKey.set(key);
    this.targetVersion.set(null);
    const prevDefId = this.targetDefinitionId();
    this.targetDefinitionId.set(null);

    this.resetDerivedState();

    this.targetDefinitionChangeSubject.next(null);

    if (key) {
      const versions = this.targetVersions();
      if (versions.length > 0) {
        const mostRecent = versions[0];
        this.onTargetVersionChange(mostRecent.version);
      }
    }
  }

  onTargetVersionChange(version: number): void {
    this.targetVersion.set(version);
    const def = this.targetVersions().find(d => d.version === version);
    const defId = def?.id || null;
    const prevDefId = this.targetDefinitionId();

    if (defId === prevDefId) {
      return;
    }

    this.targetDefinitionId.set(defId);
    this.resetDerivedState();
    this.targetDefinitionChangeSubject.next(defId);
    this.triggerPlanGeneration();
  }

  dismissFallbackBanner(): void {
    this.showFallbackBanner.set(false);
  }

  private triggerPlanGeneration(): void {
    const sourceId = this.sourceDefinitionId();
    const targetId = this.targetDefinitionId();

    if (!sourceId || !targetId) {
      return;
    }

    if (sourceId === targetId) {
      this.planGenerationError.set('migration.identicalSourceTarget');
      this.migrationPlan.set(null);
      this.migrationReport.set(null);
      this.editableInstructions.set([]);
      return;
    }
    this.planGenerationSubject.next({ sourceId, targetId });
  }


  private validateMigrationPlan(plan: MigrationPlanDto): void {
    this.migrationService.validateMigrationPlan(plan)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (report) => {
          this.migrationReport.set(report);
          this.planLoading.set(false);
          this.cdr.markForCheck();
        },
        error: () => {
          this.planLoading.set(false);
          this.cdr.markForCheck();
        }
      });
  }

  mappedSourceActivityIds = computed(() => {
    const mapped = new Set<string>();
    this.editableInstructions().forEach(instr => {
      instr.sourceActivityIds.forEach(id => {
        if (!id.endsWith('#multiInstanceBody')) {
          mapped.add(id);
        }
      });
    });
    return mapped;
  });

  unmappedActivitiesWithInstances = computed<Array<{ activityId: string; instances: number }>>(() => {
    const stats = this.sourceActivityStats();
    const mapped = this.mappedSourceActivityIds();

    return stats
      .filter(stat => stat.instances > 0 && !mapped.has(stat.id))
      .map(stat => ({
        activityId: stat.id,
        instances: stat.instances
      }));
  });

  shouldShowUnmappedWarning = computed(() => {
    if (!this.sourceDefinitionId() || !this.targetDefinitionId()) {
      return false;
    }

    if (!this.migrationPlan()) {
      return false;
    }

    return this.unmappedActivitiesWithInstances().length > 0;
  });

  visibleUnmappedActivities = computed(() => {
    const all = this.unmappedActivitiesWithInstances();
    return all.length <= 3 ? all : all.slice(0, 3);
  });

  remainingUnmappedCount = computed(() => {
    const all = this.unmappedActivitiesWithInstances();
    return all.length > 3 ? all.length - 3 : 0;
  });

  remainingActivitiesTitle = computed(() => {
    const all = this.unmappedActivitiesWithInstances();
    if (all.length <= 3) return '';
    return all.slice(3).map(a => `${a.activityId} (${a.instances})`).join(', ');
  });

  mappedTargetActivityIds = computed(() => {
    const mapped = new Set<string>();
    this.editableInstructions().forEach(instr => {
      instr.targetActivityIds.forEach(id => {
        if (!id.endsWith('#multiInstanceBody')) {
          mapped.add(id);
        }
      });
    });
    return mapped;
  });

  onCreateMapping(sourceActivityId: string): void {
    this.mappingMode.set(true);
    this.mappingSourceActivityId.set(sourceActivityId);

    this.setupEscapeKeyListener();
  }

  onCancelMapping(): void {
    this.mappingMode.set(false);
    this.mappingSourceActivityId.set(null);

    this.removeEscapeKeyListener();
  }

  private setupEscapeKeyListener(): void {
    this.removeEscapeKeyListener();
    this.escapeKeyListener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.onCancelMapping();
        this.cdr.markForCheck();
      }
    };

    document.addEventListener('keydown', this.escapeKeyListener, true);
  }

  private removeEscapeKeyListener(): void {
    if (this.escapeKeyListener) {
      document.removeEventListener('keydown', this.escapeKeyListener, true);
      this.escapeKeyListener = null;
    }
  }

  onSelectTarget(targetActivityId: string): void {
    const sourceId = this.mappingSourceActivityId();
    if (!sourceId) return;

    let updateEventTrigger = false;
    const sourceXml = this.sourceXml();
    if (sourceXml) {
      const elementMap = this.buildElementMap(sourceXml);
      const element = elementMap.get(sourceId);
      if (element) {
        const state = getEventTriggerState(element);
        updateEventTrigger = state.checkedByDefault || state.forced;
      }
    }

    const newInstruction: MigrationInstructionDto = {
      sourceActivityIds: [sourceId],
      targetActivityIds: [targetActivityId],
      updateEventTrigger
    };

    const instructionsToAdd: MigrationInstructionDto[] = [newInstruction];

    const sourceMiType = this.getMultiInstanceType(sourceXml, sourceId);
    const targetXml = this.targetXml();
    const targetMiType = this.getMultiInstanceType(targetXml, targetActivityId);

    if (sourceMiType && targetMiType) {
      const sourceBodyId = `${sourceId}#multiInstanceBody`;
      const targetBodyId = `${targetActivityId}#multiInstanceBody`;

      const current = this.editableInstructions();
      const bodyInstructionExists = current.some(instr =>
        instr.sourceActivityIds.includes(sourceBodyId) &&
        instr.targetActivityIds.includes(targetBodyId)
      );

      if (!bodyInstructionExists) {
        const bodyInstruction: MigrationInstructionDto = {
          sourceActivityIds: [sourceBodyId],
          targetActivityIds: [targetBodyId],
          updateEventTrigger
        };
        instructionsToAdd.push(bodyInstruction);
      }
    }

    const current = this.editableInstructions();
    this.editableInstructions.set([...current, ...instructionsToAdd]);

    const plan = this.migrationPlan();
    if (plan) {
      const updatedPlan = {
        ...plan,
        instructions: this.editableInstructions()
      };
      this.migrationPlan.set(updatedPlan);
      this.validateSubject.next(updatedPlan);
    }

    this.mappingMode.set(false);
    this.mappingSourceActivityId.set(null);
    this.removeEscapeKeyListener();
  }

  onDeleteMapping(sourceActivityId: string): void {
    const current = this.editableInstructions();
    const instruction = current.find(instr => instr.sourceActivityIds.includes(sourceActivityId));

    if (!instruction) {
      return;
    }

    // Create snapshot before deletion for undo
    const key = this.getInstructionKey(instruction);
    const state: MigrationState = {
      editableInstructions: current,
      customAnchors: this.customAnchors()
    };
    const snapshot = snapshotMapping(state, key);

    if (!snapshot) {
      return;
    }

    let filtered = current.filter(instr => !instr.sourceActivityIds.includes(sourceActivityId));

    const sourceMiType = this.getMultiInstanceType(this.sourceXml(), sourceActivityId);
    if (sourceMiType) {
      const sourceBodyId = `${sourceActivityId}#multiInstanceBody`;
      filtered = filtered.filter(instr => !instr.sourceActivityIds.includes(sourceBodyId));
    }

    this.editableInstructions.set(filtered);

    const anchors = this.customAnchors();
    if (anchors.has(key)) {
      const newAnchors = new Map(anchors);
      newAnchors.delete(key);
      this.customAnchors.set(newAnchors);
    }

    const plan = this.migrationPlan();
    if (plan) {
      const updatedPlan = {
        ...plan,
        instructions: filtered
      };
      this.migrationPlan.set(updatedPlan);
      this.validateSubject.next(updatedPlan);
    }
    this.hoveredSourceActivityId.set(null);
    this.hoveredTargetActivityId.set(null);
    this.hoveredRemoveButtonSource.set(new Set());

    this.undoToastService.show(snapshot);
  }

  onUndoDeleteMapping(): void {
    const snapshot = this.undoToastService.getCurrentSnapshot();
    if (!snapshot || snapshot.type === 'variable-delete') {
      return;
    }

    const state: MigrationState = {
      editableInstructions: [...this.editableInstructions()],
      customAnchors: new Map(this.customAnchors())
    };

    restoreMapping(state, snapshot);

    this.editableInstructions.set(state.editableInstructions);
    this.customAnchors.set(state.customAnchors);

    const plan = this.migrationPlan();
    if (plan) {
      const updatedPlan = {
        ...plan,
        instructions: state.editableInstructions
      };
      this.migrationPlan.set(updatedPlan);
      this.validateSubject.next(updatedPlan);
    }

    this.hoveredSourceActivityId.set(null);
    this.hoveredTargetActivityId.set(null);
    this.hoveredRemoveButtonSource.set(new Set());

    this.undoToastService.dismiss();
  }

  onUpdateEventTriggerChange(change: { sourceActivityId: string; value: boolean }): void {
    const current = this.editableInstructions();
    const instructionIndex = current.findIndex(instr => instr.sourceActivityIds.includes(change.sourceActivityId));

    if (instructionIndex === -1) return;

    const updatedInstructions = current.map((instr, idx) =>
      idx === instructionIndex
        ? { ...instr, updateEventTrigger: change.value }
        : instr
    );

    this.editableInstructions.set(updatedInstructions);

    const plan = this.migrationPlan();
    if (plan) {
      const updatedPlan = {
        ...plan,
        instructions: updatedInstructions
      };
      this.migrationPlan.set(updatedPlan);
    }

    this.updateEventTriggerSubject.next(change);
  }

  private applyUpdateEventTriggerValidation(): void {
    const plan = this.migrationPlan();
    if (plan) {
      this.validateSubject.next(plan);
    }
  }

  /**
   * Gets a unique key for an instruction based on its source and target activities.
   */
  private getInstructionKey(instruction: MigrationInstructionDto): string {
    return getAnchorKey(instruction.sourceActivityIds[0], instruction.targetActivityIds[0]);
  }

  /**
   * Handles anchor changes from migration arrows component.
   * Updates customAnchors signal with new Map to trigger change detection.
   */
  onAnchorsChanged(newMap: Map<string, RouteParams>): void {
    this.customAnchors.set(newMap);
  }

  onSelectMappedActivity(sourceActivityId: string): void {
    if (this.migrationArrowsComponent) {
      this.migrationArrowsComponent.selectArrowBySourceActivity(sourceActivityId);
    }
  }

  onUnmappedActivityClick(activityId: string): void {
    this.onSelectMappedActivity(activityId);
  }

  onArrowHover(event: string | null): void {
    if (event) {
      // When hovering arrow, show remove button on SOURCE only (never on target)
      const instruction = this.editableInstructions().find((instr: any) => {
        return instr.sourceActivityIds?.[0] === event;
      });

      if (instruction) {
        const sourceId = instruction.sourceActivityIds?.[0];
        const targetId = instruction.targetActivityIds?.[0];

        // Set hovered activity IDs for both sides (for visual feedback - blue halo)
        this.hoveredSourceActivityId.set(sourceId || null);
        this.hoveredTargetActivityId.set(targetId || null);

        // Show remove button on SOURCE only
        const sourceSet = new Set<string>();
        if (sourceId) sourceSet.add(sourceId);
        this.hoveredRemoveButtonSource.set(sourceSet);
      } else {
        this.hoveredSourceActivityId.set(null);
        this.hoveredTargetActivityId.set(null);
        this.hoveredRemoveButtonSource.set(new Set());
      }
    } else {
      this.hoveredSourceActivityId.set(null);
      this.hoveredTargetActivityId.set(null);
      this.hoveredRemoveButtonSource.set(new Set());
    }
  }

  onElementHover(event: any): void {
    // Handle both old format (BpmnElement | null) and new format ({side, element})
    // Migration wizard receives new format, but we need to handle backward compatibility
    if (!event || typeof event !== 'object') {
      return;
    }

    // Check if event has 'side' property (new format from migration context)
    const isNewFormat = 'side' in event && 'element' in event;
    if (!isNewFormat) {
      // Old format: event is BpmnElement directly - shouldn't happen in wizard but be defensive
      return;
    }

    const { side, element } = event as { side: 'source' | 'target'; element: { id: string; type: string; name?: string } | null };

    if (!element || this.mappingMode()) {
      // Clear hover state for the relevant side
      if (side === 'source') {
        this.hoveredSourceActivityId.set(null);
        this.hoveredRemoveButtonSource.set(new Set());
      } else {
        // Target side: clear halo, no remove button ever
        this.hoveredTargetActivityId.set(null);
      }
      return;
    }

    // Find if this element is part of a mapping (either source or target)
    const instruction = this.editableInstructions().find((instr: any) => {
      return instr.sourceActivityIds?.includes(element.id) ||
             instr.targetActivityIds?.includes(element.id);
    });

    if (instruction) {
      const sourceId = instruction.sourceActivityIds?.[0];
      const targetId = instruction.targetActivityIds?.[0];

      // Set hovered activity ID for visual feedback (blue halo)
      // Remove button appears ONLY on SOURCE, never on TARGET
      if (side === 'source') {
        this.hoveredSourceActivityId.set(sourceId || null);
        this.hoveredRemoveButtonSource.set(new Set([element.id]));
        // Don't modify target side
      } else {
        // Target side: show blue halo on linked source, but NO remove button
        this.hoveredTargetActivityId.set(targetId || null);
        // hoveredRemoveButtonSource stays unchanged (no button on target)
      }
    } else {
      // Not mapped - clear hover state for this side only
      if (side === 'source') {
        this.hoveredSourceActivityId.set(null);
        this.hoveredRemoveButtonSource.set(new Set());
      } else {
        // Target side: just clear halo, no remove button to clear
        this.hoveredTargetActivityId.set(null);
      }
    }
  }

  onGoToSetVariables(): void {
    this.currentStep.set(2);
  }

  onVariablesBack(): void {
    this.currentStep.set(1);
  }

  onVariablesNext(): void {
    this.currentStep.set(3);
  }

  onSelectInstancesBack(state: InstancesStepState): void {
    this.instancesStepState.set(state);
    if (this.canGoToSetVariables()) {
      this.currentStep.set(2);
    } else {
      this.currentStep.set(1);
    }
  }

  onSelectInstancesNext(state: InstancesStepState): void {
    this.instancesStepState.set(state);
    this.currentStep.set(4);
  }

  onInstancesSelectionRemoved(removed: string[]): void {
    this.addRemovedInstances(removed);
  }

  onConfirmQueryCounted(count: QueryCount): void {
    const baseline = this.queryBaseline();
    if (!baseline || baseline.key !== count.key) {
      this.queryBaseline.set(count);
    }
  }

  private addRemovedInstances(removed: string[]): void {
    if (removed.length === 0) return;
    this.removedInstanceIds.set([...new Set([...this.removedInstanceIds(), ...removed])]);
  }

  onConfirmSelectionChanged(change: SelectionChange): void {
    const processInstanceIds = change.existing;
    this.addRemovedInstances(change.removed);
    const state = this.instancesStepState();
    if (!state || state.mode !== 'instance') return;
    this.instancesStepState.set({
      ...state,
      processInstanceIds,
      totalCount: processInstanceIds.length,
      label: this.translateService.instant('migration.instances.selectedLabel', {
        count: processInstanceIds.length.toString()
      })
    });
  }

  onConfirmBack(state: ConfirmStepState): void {
    this.confirmStepState.set(state);
    this.currentStep.set(3);
  }

  onConfirmNext(confirmData: ConfirmResult): void {
    const state: ConfirmStepState = {
      asyncMode: confirmData.mode === 'async',
      skipCustomListeners: confirmData.payload.skipCustomListeners,
      skipIoMappings: confirmData.payload.skipIoMappings
    };
    this.confirmStepState.set(state);

    this.lastConfirmData.set(confirmData);
    this.recordQueryCounts(confirmData);
    this.executeMigration(confirmData.payload, confirmData.mode, confirmData.totalCount);
  }

  private recordQueryCounts(confirmData: ConfirmResult): void {
    const query = confirmData.payload.processInstanceQuery;
    if (!query || confirmData.queryCountAtClick === undefined) {
      this.queryCounts.set(null);
      return;
    }
    const baseline = this.queryBaseline();
    const matched = baseline && baseline.key === queryKey(query) ? baseline.count : confirmData.queryCountAtClick;
    this.queryCounts.set({ matched, migrated: confirmData.queryCountAtClick });
  }

  /**
   * @param payload
   * @param mode
   * @param totalCount
   */
  private executeMigration(
    payload: MigrationExecutionPayload,
    mode: 'sync' | 'async',
    totalCount: number
  ): void {
    if (this.executing()) {
      return;
    }

    this.executionResult.set({ kind: 'running' });
    this.currentStep.set(5);
    this.executing.set(true);

    const isAsync = mode === 'async';
    const executeObservable = isAsync
      ? this.migrationService.executeMigrationAsync(payload)
      : this.migrationService.executeMigration(payload);

    executeObservable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.executing.set(false);

          if (isAsync) {
            const batchId = response?.id || '';
            this.executionResult.set({ kind: 'async-started', batchId });
          } else {
            const state = this.instancesStepState();
            const count =
              state?.mode === 'instance'
                ? (state.processInstanceIds?.length ?? totalCount)
                : (totalCount ?? null);
            this.executionResult.set({ kind: 'sync-done', count });
          }
        },
        error: (httpError) => {
          this.executing.set(false);
          const result = classifyMigrationError(httpError);
          this.executionResult.set(result);
        }
      });
  }

  onStartNewMigration(): void {
    this.clearSelectionTracking();
    this.retrySelectionCheckFailed.set(false);
    this.sourceKey.set('');
    this.sourceVersion.set(null);
    this.sourceDefinitionId.set(null);
    this.sourceXml.set(null);
    this.sourceActivityStats.set([]);
    this.targetKey.set('');
    this.targetVersion.set(null);
    this.targetDefinitionId.set(null);
    this.targetXml.set(null);

    this.linkFilterCriteria.set(null);
    this.linkVnIgnoreCase.set(false);
    this.linkVvIgnoreCase.set(false);
    this.linkSourceDefId.set(null);
    this.linkTargetDefId.set(null);
    this.linkShared.set(false);

    this.executionResult.set({ kind: 'running' });
    this.executing.set(false);
    this.lastConfirmData.set(null);

    this.showFallbackBanner.set(false);
    this.resetDerivedState();
  }

  onBackToMapping(): void {
    this.currentStep.set(1);
  }

  onBackToInstances(): void {
    this.currentStep.set(3);
  }

  onBackToConfirm(): void {
    this.currentStep.set(4);
  }

  onRetryExecution(): void {
    const confirmData = this.lastConfirmData();
    if (!confirmData) {
      console.error('Cannot retry: no previous execution data');
      return;
    }
    const ids = confirmData.payload.processInstanceIds;
    if (this.executing()) return;
    if (!ids) {
      this.retryQueryExecution(confirmData);
      return;
    }

    // Same check as the Execute button, made before anything is sent: removed instances are
    // dropped and the migration runs at once on the remaining ones; when none is left, the Confirm
    // step shows it; when the check fails, nothing is sent and Retry stays available.
    this.retrySelectionCheckFailed.set(false);
    checkSelectedInstances(this.processInstanceService, ids, confirmData.payload.migrationPlan.sourceProcessDefinitionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ existing, removed }) => {
          if (existing.length === 0) {
            this.currentStep.set(4);
            return;
          }
          let data = confirmData;
          if (removed.length > 0) {
            this.onConfirmSelectionChanged({ existing, removed });
            data = {
              ...confirmData,
              totalCount: existing.length,
              payload: { ...confirmData.payload, processInstanceIds: existing }
            };
            this.lastConfirmData.set(data);
          }
          this.executeMigration(data.payload, data.mode, data.totalCount);
        },
        error: () => this.retrySelectionCheckFailed.set(true)
      });
  }

  /** Retry in Query mode: the matching instances are counted again before sending. */
  private retryQueryExecution(confirmData: ConfirmResult): void {
    const query = confirmData.payload.processInstanceQuery;
    if (!query) {
      this.executeMigration(confirmData.payload, confirmData.mode, confirmData.totalCount);
      return;
    }
    this.retrySelectionCheckFailed.set(false);
    this.processInstanceService.queryRuntimeProcessInstancesCount(query)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: count => {
          if (count === 0) {
            this.currentStep.set(4);
            return;
          }
          const data: ConfirmResult = { ...confirmData, totalCount: count, queryCountAtClick: count };
          this.lastConfirmData.set(data);
          this.recordQueryCounts(data);
          this.executeMigration(data.payload, data.mode, data.totalCount);
        },
        error: () => this.retrySelectionCheckFailed.set(true)
      });
  }

  onAddVariable(): void {
    this.editingVariableIndex.set(null);
    this.isVariableModalOpen.set(true);
  }

  onEditVariable(index: number): void {
    this.editingVariableIndex.set(index);
    this.isVariableModalOpen.set(true);
  }

  onDeleteVariable(index: number): void {
    const deletedVariable = this.variables()[index];
    const newVariables = this.variables().filter((_, i) => i !== index);
    this.variables.set(newVariables);

    this.undoToastService.show(
      {
        type: 'variable-delete',
        variable: deletedVariable,
        index
      },
      6000
    );
  }

  onSaveVariable(variable: PlanVariable): void {
    const editingIndex = this.editingVariableIndex();

    if (editingIndex !== null) {
      const updated = [...this.variables()];
      updated[editingIndex] = variable;
      this.variables.set(updated);
    } else {
      this.variables.set([...this.variables(), variable]);
    }

    this.isVariableModalOpen.set(false);
    this.editingVariableIndex.set(null);
  }

  onRetryValidation(): void {
    const plan = this.migrationPlan();
    const vars = this.variables();
    this.validationService.validateVariables(plan, vars);
  }

  onCloseVariableModal(): void {
    this.isVariableModalOpen.set(false);
    this.editingVariableIndex.set(null);
  }

  onUndoVariableDelete(): void {
    const snapshot = this.undoToastService.getCurrentSnapshot();
    if (!snapshot || snapshot.type !== 'variable-delete') return;

    const newVariables = [...this.variables()];
    newVariables.splice(snapshot.index, 0, snapshot.variable);
    this.variables.set(newVariables);

    this.undoToastService.dismiss();
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Delete' && event.key !== 'Suppr') return;

    const activeElement = document.activeElement;
    if (activeElement && (
      activeElement.tagName === 'INPUT' ||
      activeElement.tagName === 'TEXTAREA' ||
      activeElement.tagName === 'SELECT' ||
      activeElement.getAttribute('contenteditable') === 'true'
    )) {
      return;
    }

    // Check if an arrow is selected via migration arrows component
    const selectedIndex = this.migrationArrowsComponent?.selectedArrowIndex();
    if (selectedIndex !== null && selectedIndex !== undefined && selectedIndex >= 0) {
      const instructions = this.editableInstructions();
      if (instructions && instructions[selectedIndex]) {
        const instruction = instructions[selectedIndex];
        const sourceActivityId = instruction.sourceActivityIds[0];
        if (sourceActivityId) {
          event.preventDefault();
          this.onDeleteMapping(sourceActivityId);
        }
      }
    }
  }

  onSourceViewerReady(): void {
    this.sourceViewerReady.set(true);
  }

  onTargetViewerReady(): void {
    this.targetViewerReady.set(true);
  }

  onSourceNavigationChange(event: { path: string[]; depth: number; breadcrumb: string[] }): void {
    if (!this.linkDiagramsNavigation() || this.applyingLinkedNavigation) {
      return;
    }

    this.syncNavigationToTarget(event);
  }

  onTargetNavigationChange(event: { path: string[]; depth: number; breadcrumb: string[] }): void {
    if (!this.linkDiagramsNavigation() || this.applyingLinkedNavigation) {
      return;
    }

    this.syncNavigationToSource(event);
  }

  private syncNavigationToTarget(sourceNav: { path: string[]; depth: number; breadcrumb: string[] }): void {
    if (!this.targetViewerComponent) return;

    this.applyingLinkedNavigation = true;
    try {
      this.targetViewerComponent.navigateToPath(sourceNav.path);
    } finally {
      this.applyingLinkedNavigation = false;
    }
  }

  private syncNavigationToSource(targetNav: { path: string[]; depth: number; breadcrumb: string[] }): void {
    if (!this.sourceViewerComponent) return;

    this.applyingLinkedNavigation = true;
    try {
      this.sourceViewerComponent.navigateToPath(targetNav.path);
    } finally {
      this.applyingLinkedNavigation = false;
    }
  }

  private tryFallbackNavigation(viewer: any, nav: { subprocessStack: Array<{ id: string; name: string }> }, currentDepth: number): void {
    // Try to navigate to remaining levels using name matching
    for (let i = currentDepth; i < nav.subprocessStack.length; i++) {
      const item = nav.subprocessStack[i];
      const matchedId = viewer.findSubprocessByName(item.name);

      if (matchedId) {
        const success = viewer.navigateToSubprocessById(matchedId);
        if (!success) break;
      } else {
        // No match found, stop here
        break;
      }
    }
  }

  private setupLinkedNavigation(): void {
    this.teardownLinkedNavigation();

    const sourceViewer = this.sourceViewerComponent?.getViewerInstance();
    const targetViewer = this.targetViewerComponent?.getViewerInstance();

    if (!sourceViewer || !targetViewer) {
      return;
    }

    try {
      const sourceEventBus = sourceViewer.get('eventBus');
      const targetEventBus = targetViewer.get('eventBus');

      const onSourceViewboxChanged = () => {
        if (this.isApplyingSync) return;

        this.isApplyingSync = true;
        try {
          const sourceCanvas = sourceViewer.get('canvas');
          const targetCanvas = targetViewer.get('canvas');
          const sourceViewbox = sourceCanvas.viewbox();

          targetCanvas.viewbox(sourceViewbox);
        } catch (e) {
          console.error('Error syncing source to target viewbox:', e);
        } finally {
          this.isApplyingSync = false;
        }
      };

      const onTargetViewboxChanged = () => {
        if (this.isApplyingSync) return;

        this.isApplyingSync = true;
        try {
          const sourceCanvas = sourceViewer.get('canvas');
          const targetCanvas = targetViewer.get('canvas');
          const targetViewbox = targetCanvas.viewbox();

          sourceCanvas.viewbox(targetViewbox);
        } catch (e) {
          console.error('Error syncing target to source viewbox:', e);
        } finally {
          this.isApplyingSync = false;
        }
      };

      sourceEventBus.on('canvas.viewbox.changed', onSourceViewboxChanged);
      targetEventBus.on('canvas.viewbox.changed', onTargetViewboxChanged);

      this.sourceViewboxListener = () => {
        sourceEventBus.off('canvas.viewbox.changed', onSourceViewboxChanged);
      };
      this.targetViewboxListener = () => {
        targetEventBus.off('canvas.viewbox.changed', onTargetViewboxChanged);
      };
    } catch (e) {
      console.error('Error setting up linked navigation:', e);
    }
  }

  private teardownLinkedNavigation(): void {
    if (this.sourceViewboxListener) {
      this.sourceViewboxListener();
      this.sourceViewboxListener = null;
    }
    if (this.targetViewboxListener) {
      this.targetViewboxListener();
      this.targetViewboxListener = null;
    }
    this.isApplyingSync = false;
  }
}