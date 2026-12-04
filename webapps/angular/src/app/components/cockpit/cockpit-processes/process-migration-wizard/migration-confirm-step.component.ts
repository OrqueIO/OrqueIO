import {
  Component, ChangeDetectionStrategy, input, output, signal, computed,
  inject, DestroyRef, effect, untracked
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, of } from 'rxjs';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faSpinner, faCheck, faTimes, faExclamationTriangle, faArrowRight, faArrowDown, faChevronDown, faChevronUp } from '@fortawesome/free-solid-svg-icons';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { MigrationService } from '../../../../services/migration.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { MigrationPlanDto, MigrationPlanReportDto, MigrationInstructionDto } from '../../../../services/migration.model';
import { PlanVariable } from './migration-variables.utils';
import { buildValidationPayload } from './migration-engine-validation.utils';
import { InstancesStepState } from './migration-instances-step.component';
import { buildRuntimeProcessInstanceQuery, type ProcessInstanceQueryDto } from './migration-query-converter.utils';
import { PermissionService } from '../../../../services/permission.service';
import { RESOURCE_TYPE } from '../../../../models/admin/authorization.model';

export interface MigrationExecutionResult {
  mode: 'sync' | 'async';
  batchId?: string;
  totalCount: number;
  payload: MigrationExecutionPayload;
}

export interface MigrationExecutionPayload {
  migrationPlan: MigrationPlanDto;
  processInstanceIds?: string[];
  processInstanceQuery?: Record<string, unknown>;
  skipCustomListeners: boolean;
  skipIoMappings: boolean;
}

export interface ConfirmStepState {
  asyncMode: boolean;
  skipCustomListeners: boolean;
  skipIoMappings: boolean;
}

type ValidationState = 'idle' | 'validating' | 'valid' | 'invalid' | 'error';


@Component({
  selector: 'app-migration-confirm-step',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    FontAwesomeModule,
    TranslatePipe
  ],
  templateUrl: './migration-confirm-step.component.html',
  styleUrl: './migration-confirm-step.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MigrationConfirmStepComponent {
  private migrationService = inject(MigrationService);
  private processInstanceService = inject(ProcessInstanceService);
  private translateService = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private permissionService = inject(PermissionService);

  readonly back = output<ConfirmStepState>();
  readonly next = output<MigrationExecutionResult>();

  readonly migrationPlan = input.required<MigrationPlanDto>();
  readonly variables = input<PlanVariable[]>([]);
  readonly instancesState = input.required<InstancesStepState>();
  readonly sourceXml = input<string | null>(null);
  readonly targetXml = input<string | null>(null);
  readonly initialState = input<ConfirmStepState | null>(null);

  readonly faSpinner = faSpinner;
  readonly faCheck = faCheck;
  readonly faTimes = faTimes;
  readonly faExclamationTriangle = faExclamationTriangle;
  readonly faArrowRight = faArrowRight;
  readonly faArrowDown = faArrowDown;
  readonly faChevronDown = faChevronDown;
  readonly faChevronUp = faChevronUp;

  readonly validationState = signal<ValidationState>('idle');
  readonly validationErrors = signal<{ activity?: string; variable?: string; message: string }[]>([]);

  readonly asyncMode = signal(true);
  readonly skipCustomListeners = signal(false);
  readonly skipIoMappings = signal(false);

  readonly asyncAllowed = signal<boolean | null>(null);
  readonly asyncDenied = computed(() => this.asyncAllowed() === false);
  readonly switchedToSync = signal(false);

  readonly executing = signal(false);
  readonly executionError = signal<string | null>(null);

  readonly showTechnicalDetails = signal(false);

  readonly countVerifying = signal(false);
  readonly verifiedCount = signal<number | null>(null);
  readonly countMismatch = computed(() => {
    const state = this.instancesState();
    const verified = this.verifiedCount();
    if (state.mode !== 'query' || verified === null) return false;
    return verified !== state.totalCount;
  });

  private readonly activityNamesCache = signal<Map<string, { source: string; target: string }>>(new Map());
  private restorationApplied = signal(false);

  readonly canExecute = computed(() => {
    const validationState = this.validationState();
    const executing = this.executing();
    return validationState === 'valid' && !executing;
  });

  readonly executionPayload = computed<MigrationExecutionPayload>(() => {
    return this.buildExecutionPayload();
  });

  readonly payloadJson = computed(() => {
    return JSON.stringify(this.executionPayload(), null, 2);
  });

  // Unsupported criteria are now excluded from the filter menu in step 3,
  // so no need to track them here anymore

  constructor() {
    effect(() => {
      const plan = this.migrationPlan();
      const vars = this.variables();

      untracked(() => {
        this.validatePlan(plan, vars);
      });
    });

    effect(() => {
      const sourceXml = this.sourceXml();
      const targetXml = this.targetXml();

      untracked(() => {
        if (sourceXml && targetXml) {
          this.parseActivityNames(sourceXml, targetXml);
        }
      });
    });

    effect(() => {
      const state = this.instancesState();
      const plan = this.migrationPlan();

      untracked(() => {
        if (state.mode === 'query') {
          this.verifyCount(this.instanceQuery(state, plan.sourceProcessDefinitionId));
        }
      });
    });

    effect(() => {
      const state = this.initialState();

      if (state && !this.restorationApplied()) {
        untracked(() => {
          this.asyncMode.set(state.asyncMode);
          this.skipCustomListeners.set(state.skipCustomListeners);
          this.skipIoMappings.set(state.skipIoMappings);
          this.restorationApplied.set(true);
        });
      }
    });

    effect(() => {
      if (this.asyncDenied() && this.asyncMode()) {
        untracked(() => {
          this.asyncMode.set(false);
          this.switchedToSync.set(true);
        });
      }
    });

    this.checkBatchPermission();
  }

  private checkBatchPermission(): void {
    forkJoin([
      this.permissionService.checkAuthorization('CREATE', RESOURCE_TYPE.BATCH),
      this.permissionService.checkAuthorization('CREATE_BATCH_MIGRATE_PROCESS_INSTANCES', RESOURCE_TYPE.BATCH)
    ])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([create, createBatchMigrate]) => {
        if (create === true || createBatchMigrate === true) {
          this.asyncAllowed.set(true);
        } else if (create === false && createBatchMigrate === false) {
          this.asyncAllowed.set(false);
        } else {
          this.asyncAllowed.set(null);
        }
      });
  }

  onBack(): void {
    const state: ConfirmStepState = {
      asyncMode: this.asyncMode(),
      skipCustomListeners: this.skipCustomListeners(),
      skipIoMappings: this.skipIoMappings()
    };
    this.back.emit(state);
  }

  onExecute(): void {
    if (!this.canExecute()) return;

    const payload = this.executionPayload();
    const asyncMode = this.asyncMode();

    const result: MigrationExecutionResult = {
      mode: asyncMode ? 'async' : 'sync',
      totalCount: this.instancesState().totalCount,
      payload
    };

    this.next.emit(result);
  }

  onToggleTechnicalDetails(): void {
    this.showTechnicalDetails.set(!this.showTechnicalDetails());
  }

  getProcessName(side: 'source' | 'target'): string {
    const defId = side === 'source'
      ? this.migrationPlan().sourceProcessDefinitionId
      : this.migrationPlan().targetProcessDefinitionId;

    const parts = defId.split(':');
    return parts[0] || defId;
  }

  getProcessVersion(side: 'source' | 'target'): string {
    const defId = side === 'source'
      ? this.migrationPlan().sourceProcessDefinitionId
      : this.migrationPlan().targetProcessDefinitionId;

    const parts = defId.split(':');
    return parts[1] || '1';
  }

  getEndpoint(): string {
    const baseUrl = '/engine-rest/engine/default';
    return this.asyncMode()
      ? `POST ${baseUrl}/migration/executeAsync`
      : `POST ${baseUrl}/migration/execute`;
  }

  getActivityName(activityId: string, side: 'source' | 'target'): string {
    const cached = this.activityNamesCache().get(activityId);
    if (cached) {
      return side === 'source' ? cached.source : cached.target;
    }
    return activityId;
  }

  getVariableValueString(variable: PlanVariable): string {
    return String(variable.value);
  }

  private validatePlan(plan: MigrationPlanDto, vars: PlanVariable[]): void {
    this.validationState.set('validating');
    this.validationErrors.set([]);

    const payload = buildValidationPayload(plan, vars);

    this.migrationService.validateMigrationPlan(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (report: MigrationPlanReportDto) => {
          const errors = this.parseValidationErrors(report);

          if (errors.length > 0) {
            this.validationState.set('invalid');
            this.validationErrors.set(errors);
          } else {
            this.validationState.set('valid');
            this.validationErrors.set([]);
          }
        },
        error: (error) => {
          this.validationState.set('error');
          const errorMessage = error?.error?.message || error?.message || 'Validation request failed';
          this.validationErrors.set([{ message: errorMessage }]);
        }
      });
  }

  private parseValidationErrors(report: MigrationPlanReportDto): { activity?: string; variable?: string; message: string }[] {
    const errors: { activity?: string; variable?: string; message: string }[] = [];

    if (report.instructionReports) {
      for (const instrReport of report.instructionReports) {
        if (instrReport.failures && instrReport.failures.length > 0) {
          const sourceActivity = instrReport.instruction.sourceActivityIds[0];
          for (const failure of instrReport.failures) {
            errors.push({
              activity: sourceActivity,
              message: failure
            });
          }
        }
      }
    }

    if (report.variableReports) {
      for (const [varName, varReport] of Object.entries(report.variableReports)) {
        if (varReport.failures && varReport.failures.length > 0) {
          for (const failure of varReport.failures) {
            errors.push({
              variable: varName,
              message: failure
            });
          }
        }
      }
    }

    return errors;
  }

  private buildExecutionPayload(): MigrationExecutionPayload {
    const plan = this.migrationPlan();
    const vars = this.variables();
    const state = this.instancesState();

    const migrationPlan = buildValidationPayload(plan, vars);

    const payload: MigrationExecutionPayload = {
      migrationPlan,
      skipCustomListeners: this.skipCustomListeners(),
      skipIoMappings: this.skipIoMappings()
    };

    if (state.mode === 'instance') {
      payload.processInstanceIds = state.processInstanceIds;
    } else {
      payload.processInstanceQuery = this.instanceQuery(state, plan.sourceProcessDefinitionId);
    }

    return payload;
  }


  private instanceQuery(state: InstancesStepState, sourceDefinitionId: string): ProcessInstanceQueryDto {
    return buildRuntimeProcessInstanceQuery(state.filterCriteria || [], sourceDefinitionId, {
      variableNamesIgnoreCase: state.vnIgnoreCase === true,
      variableValuesIgnoreCase: state.vvIgnoreCase === true
    });
  }

  private parseActivityNames(sourceXml: string, targetXml: string): void {
    const plan = this.migrationPlan();
    const cache = new Map<string, { source: string; target: string }>();

    const sourceIdToName = this.buildActivityNameMap(sourceXml);
    const targetIdToName = this.buildActivityNameMap(targetXml);

    for (const instruction of plan.instructions) {
      const sourceId = instruction.sourceActivityIds[0];
      const targetId = instruction.targetActivityIds[0];

      const sourceName = sourceIdToName.get(sourceId) || sourceId;
      const targetName = targetIdToName.get(targetId) || targetId;

      cache.set(sourceId, { source: sourceName, target: sourceName });
      cache.set(targetId, { source: targetName, target: targetName });
    }

    this.activityNamesCache.set(cache);
  }

  private buildActivityNameMap(xml: string): Map<string, string> {
    const map = new Map<string, string>();
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xml, 'text/xml');

      const allElements = doc.getElementsByTagName('*');
      for (let i = 0; i < allElements.length; i++) {
        const element = allElements[i];
        const id = element.getAttribute('id');
        const name = element.getAttribute('name');
        if (id && name) {
          map.set(id, name);
        }
      }
    } catch {
    }
    return map;
  }

  private verifyCount(query: ProcessInstanceQueryDto): void {
    this.countVerifying.set(true);
    this.verifiedCount.set(null);

    this.processInstanceService.queryRuntimeProcessInstancesCount(query)
      .pipe(catchError(() => of(0)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (count) => {
          this.verifiedCount.set(count);
          this.countVerifying.set(false);
        },
        error: () => {
          this.verifiedCount.set(null);
          this.countVerifying.set(false);
        }
      });
  }
}