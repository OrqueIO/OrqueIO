import {
  Component, ChangeDetectionStrategy, input, output, signal, computed, effect, untracked, inject, DestroyRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faSpinner, faCheckCircle, faExclamationTriangle, faPencilAlt, faInfoCircle, faCopy, faCheck, faChevronDown
} from '@fortawesome/free-solid-svg-icons';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { ProcessDefinitionService, ProcessDefinition } from '../../../../services/process-definition.service';
import { forkJoin, of, catchError } from 'rxjs';
import { MigrationExecutionResult } from './migration-execution-result.model';
import { formatErrorMessage, FormattedError } from './migration-error-formatter.utils';

export interface QueryCounts {
  matched: number;
  migrated: number;
}

export interface SkippedReason {
  key: string;
  params?: Record<string, string>;
}

export function historicStateReason(state: string | null | undefined): SkippedReason {
  switch (state) {
    case 'COMPLETED': return { key: 'migration.results.skipped.reasonCompleted' };
    case 'EXTERNALLY_TERMINATED': return { key: 'migration.results.skipped.reasonDeleted' };
    case 'INTERNALLY_TERMINATED': return { key: 'migration.results.skipped.reasonTerminated' };
    default: return { key: 'migration.results.skipped.reasonEnded' };
  }
}

export const SKIPPED_TABLE_SCROLL_THRESHOLD = 10;

export const COPIED_FEEDBACK_MS = 2000;

@Component({
  selector: 'app-migration-results-step',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FontAwesomeModule,
    TranslatePipe
  ],
  templateUrl: './migration-results-step.component.html',
  styleUrl: './migration-results-step.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MigrationResultsStepComponent {
  private processInstanceService = inject(ProcessInstanceService);
  private processDefinitionService = inject(ProcessDefinitionService);
  private destroyRef = inject(DestroyRef);

  readonly result = input.required<MigrationExecutionResult>();
  readonly sourceXml = input<string | null>(null);
  readonly targetXml = input<string | null>(null);
  readonly targetKey = input<string | null>(null);
  readonly sourceKey = input<string | null>(null);
  readonly targetVersion = input<number | null>(null);
  readonly sourceVersion = input<number | null>(null);
  readonly isRetrying = input<boolean>(false);
  readonly removedIds = input<string[]>([]);
  readonly sentCount = input<number | null>(null);
  readonly queryCounts = input<QueryCounts | null>(null);
  readonly selectionCheckFailed = input<boolean>(false);

  readonly selectedCount = computed(() => (this.sentCount() ?? 0) + this.removedIds().length);
  readonly queryDecreased = computed(() => {
    const counts = this.queryCounts();
    const kind = this.result().kind;
    return !!counts && counts.migrated < counts.matched && (kind === 'sync-done' || kind === 'async-started');
  });
  readonly isDone = computed(() => {
    const kind = this.result().kind;
    return kind === 'sync-done' || kind === 'async-started';
  });
  readonly isAsync = computed(() => this.result().kind === 'async-started');
  readonly isQueryMode = computed(() => this.queryCounts() !== null);
  readonly skippedCount = computed(() => {
    if (this.isQueryMode()) {
      const counts = this.queryCounts()!;
      return Math.max(counts.matched - counts.migrated, 0);
    }
    return this.removedIds().length;
  });
  readonly showSkippedLayout = computed(() => this.isDone() && this.skippedCount() > 0);
  readonly selectedTile = computed(() =>
    this.isQueryMode() ? this.queryCounts()!.matched : this.selectedCount());
  readonly migratedTile = computed(() => this.migratedCount() ?? 0);
  readonly migratedPercent = computed(() => {
    const total = this.migratedTile() + this.skippedCount();
    return total > 0 ? (this.migratedTile() / total) * 100 : 0;
  });
  readonly skippedPercent = computed(() => 100 - this.migratedPercent());
  readonly skippedTableScrolls = computed(() => this.removedIds().length > SKIPPED_TABLE_SCROLL_THRESHOLD);

  readonly completedAt = signal<Date | null>(null);
  readonly completedTime = computed(() => {
    const at = this.completedAt();
    return at ? at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  });

  readonly skippedReasons = signal<Map<string, SkippedReason>>(new Map());
  private reasonsKey: string | null = null;

  readonly skippedOpen = signal(true);
  readonly copiedId = signal<string | null>(null);
  readonly allCopied = signal(false);
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;
  private allCopiedTimer: ReturnType<typeof setTimeout> | null = null;
  readonly migratedCount = computed<number | null>(() => {
    const result = this.result();
    if (result.kind === 'sync-done') return result.count ?? this.sentCount();
    if (result.kind === 'async-started' && this.queryCounts()) return this.queryCounts()!.migrated;
    if (result.kind === 'async-started') return this.sentCount();
    return null;
  });
  readonly startNewMigration = output<void>();
  readonly backToMapping = output<void>();
  readonly backToInstances = output<void>();
  readonly backToConfirm = output<void>();
  readonly retryExecution = output<void>();

  readonly faSpinner = faSpinner;
  readonly faCheckCircle = faCheckCircle;
  readonly faExclamationTriangle = faExclamationTriangle;
  readonly faPencilAlt = faPencilAlt;
  readonly faInfoCircle = faInfoCircle;
  readonly faCopy = faCopy;
  readonly faCheck = faCheck;
  readonly faChevronDown = faChevronDown;

  constructor() {
    effect(() => {
      const done = this.isDone();
      untracked(() => {
        if (done && !this.completedAt()) this.completedAt.set(new Date());
        if (!done) this.completedAt.set(null);
      });
    });

    effect(() => {
      const ids = this.removedIds();
      const done = this.isDone();
      untracked(() => {
        if (done && ids.length > 0) this.loadSkippedReasons(ids);
      });
    });

    this.destroyRef.onDestroy(() => {
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      if (this.allCopiedTimer) clearTimeout(this.allCopiedTimer);
    });
  }

  private loadSkippedReasons(ids: string[]): void {
    const key = ids.join(',');
    if (key === this.reasonsKey) return;
    this.reasonsKey = key;
    this.processInstanceService.queryRuntimeProcessInstances({ processInstanceIds: ids }, 0, ids.length)
      .subscribe({
        next: instances => {
          const running = new Map<string, string>(
            (instances ?? []).map((instance: { id: string; definitionId: string }) => [instance.id, instance.definitionId]));
          const missing = ids.filter(id => !running.has(id));
          const definitionIds = [...new Set(running.values())];
          forkJoin({
            history: missing.length > 0
              ? this.processInstanceService.queryProcessInstances({ processInstanceIds: missing }, 0, missing.length)
              : of([]),
            definitions: definitionIds.length > 0
              ? this.processDefinitionService.getProcessDefinitionsByIds(definitionIds).pipe(catchError(() => of(null)))
              : of([] as ProcessDefinition[])
          }).subscribe(({ history, definitions }) => {
            const states = new Map<string, string>((history ?? []).map((h: any) => [h.id, h.state]));
            const byId = new Map((definitions ?? []).map(d => [d.id, d] as const));
            this.skippedReasons.set(new Map(ids.map(id => [
              id,
              running.has(id) ? this.movedReason(byId.get(running.get(id)!)) : historicStateReason(states.get(id))
            ] as const)));
          });
        },
        error: () => this.skippedReasons.set(new Map(ids.map(id => [id, { key: 'migration.results.skipped.reasonUnknown' }] as const)))
      });
  }

  private movedReason(definition: ProcessDefinition | undefined): SkippedReason {
    if (!definition) return { key: 'migration.results.skipped.reasonMoved' };
    const sourceKey = this.sourceKey() ?? this.targetKey();
    if (definition.key === sourceKey) {
      return { key: 'migration.results.skipped.reasonMovedVersion', params: { version: '' + definition.version } };
    }
    return {
      key: 'migration.results.skipped.reasonMovedProcess',
      params: { name: definition.name || definition.key, version: '' + definition.version }
    };
  }

  reasonOf(id: string): SkippedReason | null {
    return this.skippedReasons().get(id) ?? null;
  }

  onSkippedToggle(event: Event): void {
    this.skippedOpen.set((event.target as HTMLDetailsElement).open);
  }

  async copyId(id: string): Promise<void> {
    if (await this.writeClipboard(id)) {
      this.copiedId.set(id);
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => this.copiedId.set(null), COPIED_FEEDBACK_MS);
    }
  }

  async copyAllIds(): Promise<void> {
    if (await this.writeClipboard(this.removedIds().join('\n'))) {
      this.allCopied.set(true);
      if (this.allCopiedTimer) clearTimeout(this.allCopiedTimer);
      this.allCopiedTimer = setTimeout(() => this.allCopied.set(false), COPIED_FEEDBACK_MS);
    }
  }

  private async writeClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  showTechnicalDetails = signal(false);

  private activityNamesCache = new Map<string, Map<string, string>>();

  onStartNewMigration(): void {
    this.startNewMigration.emit();
  }

  onBackToMapping(): void {
    this.backToMapping.emit();
  }

  onBackToInstances(): void {
    this.backToInstances.emit();
  }

  onBackToConfirm(): void {
    this.backToConfirm.emit();
  }

  onRetry(): void {
    this.retryExecution.emit();
  }

  toggleTechnicalDetails(): void {
    this.showTechnicalDetails.set(!this.showTechnicalDetails());
  }

  getBatchId(): string {
    const r = this.result();
    return r.kind === 'async-started' ? r.batchId : '';
  }

  getPlanInvalidRows(): Array<{ sourceActivityId: string; targetActivityIds: string[]; errors: string[] }> {
    const r = this.result();
    return r.kind === 'plan-invalid' ? r.rows : [];
  }

  getPlanInvalidVariableErrors(): Array<{ name: string; errors: string[] }> {
    const r = this.result();
    return r.kind === 'plan-invalid' ? r.variableErrors : [];
  }

  getSyncDoneCount(): number | null {
    const r = this.result();
    return r.kind === 'sync-done' ? r.count : null;
  }

  getTargetInstancesLink(): string {
    const key = this.targetKey();
    return key ? `/cockpit/processes/${key}/instances` : '/cockpit/processes';
  }

  getInstanceFailedProcessInstanceId(): string | null {
    const r = this.result();
    return r.kind === 'instance-failed' ? r.processInstanceId : null;
  }

  getInstanceFailedCauses(): string[] {
    const r = this.result();
    return r.kind === 'instance-failed' ? r.causes : [];
  }

  getInstanceFailedActivityReports(): Array<{ activityId: string | null; scopeId: string | null; errors: string[] }> {
    const r = this.result();
    return r.kind === 'instance-failed' ? r.activityReports : [];
  }

  formatError(rawMessage: string): FormattedError {
    return formatErrorMessage(rawMessage);
  }

  getInstanceLink(): string | null {
    const id = this.getInstanceFailedProcessInstanceId();
    return id ? `/cockpit/processes/instance/${id}` : null;
  }

  getFailedMessage(): string {
    const r = this.result();
    if (r.kind !== 'failed') return '';

    if (r.status === 0) {
      return 'Cannot reach the server. Check your connection and try again.';
    }
    if (r.status === 401 || r.status === 403) {
      return 'You are not allowed to migrate process instances.';
    }
    if (r.message && r.message.trim()) {
      return r.message;
    }
    return 'An unexpected error occurred. No migration was reported as completed.';
  }

  getFailedStatus(): number {
    const r = this.result();
    return r.kind === 'failed' ? r.status : 0;
  }

  getFailedType(): string | null {
    const r = this.result();
    return r.kind === 'failed' ? (r.type || null) : null;
  }

  getFailedRawMessage(): string {
    const r = this.result();
    return r.kind === 'failed' ? r.message : '';
  }

  getActivityName(activityId: string, isSource: boolean): string {
    const xml = isSource ? this.sourceXml() : this.targetXml();
    if (!xml) return activityId;

    const cacheKey = isSource ? 'source' : 'target';
    if (!this.activityNamesCache.has(cacheKey)) {
      this.activityNamesCache.set(cacheKey, this.parseActivityNames(xml));
    }

    const namesMap = this.activityNamesCache.get(cacheKey)!;
    return namesMap.get(activityId) || activityId;
  }

  private parseActivityNames(xml: string): Map<string, string> {
    const namesMap = new Map<string, string>();
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, 'text/xml');

    // Parse all elements with id and name attributes
    const elements = doc.querySelectorAll('[id][name]');
    elements.forEach(el => {
      const id = el.getAttribute('id');
      const name = el.getAttribute('name');
      if (id && name) {
        namesMap.set(id, name);
      }
    });

    return namesMap;
  }
}