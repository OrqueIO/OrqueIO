import {
  Component, ChangeDetectionStrategy, output, input, signal, computed,
  inject, DestroyRef, effect, untracked, HostListener, OnDestroy,
  ViewChild, ElementRef, afterNextRender, Injector
} from '@angular/core';
import { CommonModule, DOCUMENT, Location } from '@angular/common';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faQuestionCircle, faSpinner, faSearch, faLink, faSave, faChevronDown, faTimes,
  faKey, faHashtag, faExclamationTriangle, faSync, faPlay, faPauseCircle, faPlayCircle,
  faCheckCircle, faTimesCircle, faSitemap, faCalendarAlt, faCode, faCircleDot, faFilter
} from '@fortawesome/free-solid-svg-icons';
import { Subject, switchMap, catchError, of, forkJoin, map } from 'rxjs';

import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { CockpitService, MultiValueFilter, ProcessInstance } from '../../../../services/cockpit.service';
import { ProcessDefinitionService } from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { InstanceFilterPanelComponent, FilterPanelChange } from '../../../../shared/instance-filter-panel/instance-filter-panel';
import { PaginationComponent, PageChangeEvent } from '../../../../shared/pagination/pagination';
import {
  SavedFiltersMenuComponent, SavedFilter, AppliedSavedFilter
} from '../../../../shared/saved-filters/saved-filters-menu.component';
import { BpmnElement } from '../../../../shared/bpmn-viewer/bpmn-viewer';
import { CamDatePipe } from '../../../../pipes/cam-date.pipe';
import { buildRuntimeProcessInstanceQuery, firstBusinessKeyOnly } from './migration-query-converter.utils';
import { checkSelectedInstances } from './migration-selection.utils';

export type SelectionMode = 'instance' | 'query';

export const MIGRATION_WIZARD_PATH = '/cockpit/processes/migration';

export const SHARED_LINK_PARAM = 'shared';
export const SHARED_LINK_VALUE = '1';

export interface InstancesStepState {
  mode: SelectionMode;
  processInstanceIds?: string[];
  processInstanceQuery?: Record<string, unknown>;
  totalCount: number;
  label: string;
  filterCriteria?: MultiValueFilter[];
  vnIgnoreCase?: boolean;
  vvIgnoreCase?: boolean;
  pageSize?: number;
}

export const INSTANCES_PAGE_SIZES: readonly number[] = [10, 25, 50, 100];
export const DEFAULT_INSTANCES_PAGE_SIZE = 10;


@Component({
  selector: 'app-migration-instances-step',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    FontAwesomeModule,
    TranslatePipe,
    CamDatePipe,
    InstanceFilterPanelComponent,
    PaginationComponent,
    SavedFiltersMenuComponent
  ],
  templateUrl: './migration-instances-step.component.html',
  styleUrl: './migration-instances-step.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MigrationInstancesStepComponent implements OnDestroy {
  private cockpitService = inject(CockpitService);
  private translateService = inject(TranslateService);
  private processDefinitionService = inject(ProcessDefinitionService);
  private processInstanceService = inject(ProcessInstanceService);
  private destroyRef = inject(DestroyRef);
  private injector = inject(Injector);
  private router = inject(Router);
  private location = inject(Location);
  private document = inject(DOCUMENT);

  @ViewChild('saveMenuButton', { read: ElementRef }) saveMenuButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('savedFiltersMenuContainer', { read: ElementRef }) savedFiltersMenuContainer?: ElementRef<HTMLDivElement>;

  readonly back = output<InstancesStepState>();
  readonly next = output<InstancesStepState>();
  readonly selectionRemoved = output<string[]>();

  readonly sourceDefinitionId = input.required<string>();
  readonly sourceVersion = input.required<number>();
  readonly targetDefinitionId = input.required<string>();

  readonly instructions = input<any[]>([]);
  readonly variables = input<any[]>([]);

  readonly initialCriteria = input<MultiValueFilter[] | null>(null);
  readonly initialVnIgnoreCase = input<boolean>(false);
  readonly initialVvIgnoreCase = input<boolean>(false);
  readonly initialState = input<InstancesStepState | null>(null);

  readonly faQuestionCircle = faQuestionCircle;
  readonly faSpinner = faSpinner;
  readonly faSearch = faSearch;
  readonly faLink = faLink;
  readonly faSave = faSave;
  readonly faChevronDown = faChevronDown;
  readonly faTimes = faTimes;
  readonly faKey = faKey;
  readonly faHashtag = faHashtag;
  readonly faExclamationTriangle = faExclamationTriangle;
  readonly faSync = faSync;
  readonly faPlay = faPlay;
  readonly faPauseCircle = faPauseCircle;
  readonly faPlayCircle = faPlayCircle;
  readonly faCheckCircle = faCheckCircle;
  readonly faTimesCircle = faTimesCircle;
  readonly faSitemap = faSitemap;
  readonly faCalendarAlt = faCalendarAlt;
  readonly faCode = faCode;
  readonly faCircleDot = faCircleDot;
  readonly faFilter = faFilter;

  readonly mode = signal<SelectionMode>('instance');

  readonly filterCriteria = signal<MultiValueFilter[]>([]);
  readonly vnIgnoreCase = signal(false);
  readonly vvIgnoreCase = signal(false);

  readonly instances = signal<ProcessInstance[]>([]);
  readonly totalCount = signal(0);
  readonly loading = signal(false);
  readonly error = signal(false);

  readonly availableActivities = signal<BpmnElement[]>([]);

  readonly currentPage = signal(1);
  readonly pageSizes: number[] = [...INSTANCES_PAGE_SIZES];
  readonly pageSize = signal(DEFAULT_INSTANCES_PAGE_SIZE);
  private pageSizeRestored = false;

  readonly Math = Math;

  readonly selectedIds = signal<Set<string>>(new Set());
  private restorationApplied = signal(false);
  private readonly instancesLoadedOnce = signal(false);

  readonly selectionVerifying = signal(false);
  readonly removedSelectionCount = signal(0);
  readonly allOnPageSelected = computed(() => {
    const instances = this.instances();
    const selectedIds = this.selectedIds();
    return instances.length > 0 && instances.every(inst => selectedIds.has(inst.id));
  });

  readonly isIndeterminate = computed(() => {
    const instances = this.instances();
    const selectedIds = this.selectedIds();
    const selectedOnPage = instances.filter(inst => selectedIds.has(inst.id)).length;
    return selectedOnPage > 0 && selectedOnPage < instances.length;
  });

  readonly showSaveDropdown = signal(false);
  readonly showNewSaveMenu = signal(false);
  readonly saveMenuPosition = signal<{ top: number; left: number; maxHeight?: number | null } | null>(null);
  readonly statusMessage = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  private readonly loadInstances$ = new Subject<void>();
  private readonly loadActivities$ = new Subject<string>();
  private statusMessageTimeout: ReturnType<typeof setTimeout> | null = null;

  private scrollListener?: () => void;
  private resizeListener?: () => void;

  readonly showExtendedCriteria = true;

  constructor() {

    this.loadInstances$.pipe(
      switchMap(() => {
        this.loading.set(true);
        this.error.set(false);

        const runtimeQuery = this.buildQueryParamsForApi();

        this.restorePageSizeOnce();
        const pageSize = this.pageSize();
        const firstResult = (this.currentPage() - 1) * pageSize;

        return forkJoin({
          results: this.processInstanceService.queryRuntimeProcessInstances(
            runtimeQuery,
            firstResult,
            pageSize
          ),
          count: this.processInstanceService.queryRuntimeProcessInstancesCount(
            runtimeQuery
          )
        }).pipe(
          catchError(() => {
            this.loading.set(false);
            this.error.set(true);
            return of({ results: [], count: 0 });
          })
        );
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(({ results, count }) => {
      const instances: ProcessInstance[] = results.map((r: any) => ({
        id: r.id,
        processDefinitionId: r.definitionId,
        processDefinitionKey: r.definitionId ? r.definitionId.split(':')[0] : '',
        businessKey: r.businessKey,
        startTime: '',
        state: r.suspended ? 'SUSPENDED' : 'ACTIVE',
        tenantId: r.tenantId
      }));

      this.instances.set(instances);
      this.totalCount.set(count);
      this.loading.set(false);
      this.instancesLoadedOnce.set(true);

      if (instances.length > 0) {
        this.loadStartTimesForPage(instances);
      }
    });

    effect(() => {
      const defId = this.sourceDefinitionId();
      const initialCriteria = this.initialCriteria();

      if (defId && (!initialCriteria || initialCriteria.length === 0)) {
        untracked(() => {
          this.loadInstances$.next();
        });
      }
    });

    effect(() => {
      const criteria = this.initialCriteria();
      const defId = this.sourceDefinitionId();

      if (criteria && criteria.length > 0 && defId) {
        untracked(() => {
          const restored = this.initialState()?.filterCriteria;
          if (restored !== undefined) {
            this.filterCriteria.set(restored);
            this.vnIgnoreCase.set(this.initialState()?.vnIgnoreCase ?? false);
            this.vvIgnoreCase.set(this.initialState()?.vvIgnoreCase ?? false);
            this.loadInstances$.next();
            return;
          }
          const hadProcessDefinition = criteria.some(c => c.field === 'processDefinition');
          const { criteria: filtered, dropped } = firstBusinessKeyOnly(
            criteria.filter(c => c.field !== 'processDefinition' && c.field !== 'state')
          );
          this.filterCriteria.set(filtered);
          this.vnIgnoreCase.set(this.initialVnIgnoreCase());
          this.vvIgnoreCase.set(this.initialVvIgnoreCase());

          const ignored: string[] = [];
          if (hadProcessDefinition) {
            ignored.push(this.translateService.instant('cockpit.processes.filters.processDefinition'));
          }
          if (dropped.length > 0) {
            // The runtime API filters on one business key: the other values cannot be applied
            ignored.push(`${this.translateService.instant('cockpit.processes.filters.businessKey')} (${dropped.join(', ')})`);
          }
          if (ignored.length > 0) {
            this.showStatusMessage(
              'success',
              this.translateService.instant('migration.instances.filterLoadedWithIgnored', { fields: ignored.join(', ') })
            );
          }

          this.loadInstances$.next();
        });
      }
    });

    this.loadActivities$.pipe(
      switchMap(defId => {
        if (!defId) return of([]);
        return this.processDefinitionService.getBpmn20Xml(defId).pipe(
          map(res => res ? this.parseBpmnActivities(res.bpmn20Xml) : []),
          catchError(() => of([]))
        );
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(activities => {
      this.availableActivities.set(activities);
    });

    effect(() => {
      const defId = this.sourceDefinitionId();
      if (defId) {
        untracked(() => {
          this.loadActivities$.next(defId);
        });
      }
    });

    effect(() => {
      const state = this.initialState();

      if (state && !this.restorationApplied()) {
        untracked(() => {
          if (state.mode && state.mode !== this.mode()) {
            this.mode.set(state.mode);
          }

          if (state.filterCriteria && state.filterCriteria.length > 0) {
            const currentCriteria = this.filterCriteria();
            if (JSON.stringify(currentCriteria) !== JSON.stringify(state.filterCriteria)) {
              this.filterCriteria.set(state.filterCriteria);
            }
          }
          if (state.vnIgnoreCase !== undefined) this.vnIgnoreCase.set(state.vnIgnoreCase);
          if (state.vvIgnoreCase !== undefined) this.vvIgnoreCase.set(state.vvIgnoreCase);
        });
      }
    });

    effect(() => {
      const state = this.initialState();
      const loaded = this.instancesLoadedOnce();

      if (state && !this.restorationApplied() && loaded) {
        if (state.mode === 'instance' && state.processInstanceIds && state.processInstanceIds.length > 0) {
          const restoredIds = [...state.processInstanceIds];
          untracked(() => {
            this.selectedIds.set(new Set(restoredIds));
            this.restorationApplied.set(true);
            this.verifyRestoredSelection(restoredIds);
          });
        } else if (state.mode === 'query') {
          this.restorationApplied.set(true);
        }
      }
    });
  }


  private verifyRestoredSelection(ids: string[]): void {
    this.selectionVerifying.set(true);
    checkSelectedInstances(this.processInstanceService, ids, this.sourceDefinitionId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ removed }) => {
          this.selectionVerifying.set(false);
          if (removed.length === 0) return;
          const selected = new Set(this.selectedIds());
          removed.forEach(id => selected.delete(id));
          this.selectedIds.set(selected);
          this.removedSelectionCount.set(removed.length);
          this.selectionRemoved.emit(removed);
        },
        error: () => {
          this.selectionVerifying.set(false);
        }
      });
  }

  dismissRemovedSelectionMessage(): void {
    this.removedSelectionCount.set(0);
  }

  onModeChange(newMode: SelectionMode): void {
    if (newMode === this.mode()) return;

    this.mode.set(newMode);

    if (newMode === 'query') {
      this.selectedIds.set(new Set());
    }
  }

  onFilterChange(change: FilterPanelChange): void {
    this.filterCriteria.set(change.criteria);
    this.vnIgnoreCase.set(change.vnIgnoreCase);
    this.vvIgnoreCase.set(change.vvIgnoreCase);
    this.currentPage.set(1); // Reset to first page
    this.loadInstances$.next();
  }

  toggleInstanceSelection(instanceId: string): void {
    const selected = new Set(this.selectedIds());
    if (selected.has(instanceId)) {
      selected.delete(instanceId);
    } else {
      selected.add(instanceId);
    }
    this.selectedIds.set(selected);
  }

  toggleSelectAll(): void {
    const instances = this.instances();
    const selected = new Set(this.selectedIds());

    if (this.allOnPageSelected()) {
      instances.forEach(inst => selected.delete(inst.id));
    } else {
      instances.forEach(inst => selected.add(inst.id));
    }

    this.selectedIds.set(selected);
  }

  onPageChange(page: number): void {
    this.currentPage.set(page);
    this.loadInstances$.next();
  }

  onPaginationChange(event: PageChangeEvent): void {
    if (event.size !== this.pageSize() && INSTANCES_PAGE_SIZES.includes(event.size)) {
      // New page size: back to page 1; the selection, the filter and the mode are kept
      this.pageSize.set(event.size);
      this.currentPage.set(1);
    } else {
      this.currentPage.set(event.current);
    }
    this.loadInstances$.next();
  }

  private restorePageSizeOnce(): void {
    if (this.pageSizeRestored) return;
    this.pageSizeRestored = true;
    const size = this.initialState()?.pageSize;
    if (size !== undefined && INSTANCES_PAGE_SIZES.includes(size)) {
      this.pageSize.set(size);
    }
  }


  retry(): void {
    this.loadInstances$.next();
  }

  getPrimaryButtonLabel(): string {
    const mode = this.mode();
    const selectedCount = this.selectedIds().size;
    const totalCount = this.totalCount();

    const count = mode === 'query' ? totalCount : selectedCount;

    return this.translateService.instant('migration.instances.migrateSelectedInstances', {
      count: count.toString()
    });
  }

  isPrimaryButtonDisabled(): boolean {
    const mode = this.mode();

    if (this.loading()) {
      return true;
    }

    if (mode === 'instance' && this.selectionVerifying()) {
      return true;
    }

    if (mode === 'instance') {
      return this.selectedIds().size === 0;
    } else {
      return this.totalCount() === 0;
    }
  }

  getDisabledReason(): string | null {
    const mode = this.mode();

    if (mode === 'instance' && this.selectedIds().size === 0) {
      return null;
    }

    if (mode === 'query' && this.totalCount() === 0) {
      return this.translateService.instant('migration.instances.noRunningInstances');
    }

    return null;
  }

  onNextClick(): void {
    if (this.isPrimaryButtonDisabled()) return;

    const mode = this.mode();
    const selectedCount = this.selectedIds().size;
    const totalCount = this.totalCount();

    let state: InstancesStepState;

    if (mode === 'query') {
      const queryParams = this.buildQueryParamsForApi();
      state = {
        mode: 'query',
        processInstanceQuery: queryParams,
        totalCount: totalCount,
        label: this.translateService.instant('migration.instances.selectedLabel', {
          count: totalCount.toString()
        }),
        filterCriteria: this.filterCriteria(),
        vnIgnoreCase: this.vnIgnoreCase(),
        vvIgnoreCase: this.vvIgnoreCase(),
        pageSize: this.pageSize()
      };
    } else {
      state = {
        mode: 'instance',
        processInstanceIds: Array.from(this.selectedIds()),
        totalCount: selectedCount,
        label: this.translateService.instant('migration.instances.selectedLabel', {
          count: selectedCount.toString()
        }),
        filterCriteria: this.filterCriteria(),
        vnIgnoreCase: this.vnIgnoreCase(),
        vvIgnoreCase: this.vvIgnoreCase(),
        pageSize: this.pageSize()
      };
    }

    this.next.emit(state);
  }

  private buildQueryParamsForApi(): Record<string, unknown> {
    return buildRuntimeProcessInstanceQuery(this.filterCriteria(), this.sourceDefinitionId(), {
      variableNamesIgnoreCase: this.vnIgnoreCase(),
      variableValuesIgnoreCase: this.vvIgnoreCase()
    });
  }


  onBackClick(): void {
    const mode = this.mode();
    const selectedCount = this.selectedIds().size;
    const totalCount = this.totalCount();

    let state: InstancesStepState;

    if (mode === 'query') {
      const queryParams = this.buildQueryParamsForApi();
      state = {
        mode: 'query',
        processInstanceQuery: queryParams,
        totalCount: totalCount,
        label: this.translateService.instant('migration.instances.selectedLabel', {
          count: totalCount.toString()
        }),
        filterCriteria: this.filterCriteria(),
        vnIgnoreCase: this.vnIgnoreCase(),
        vvIgnoreCase: this.vvIgnoreCase(),
        pageSize: this.pageSize()
      };
    } else {
      state = {
        mode: 'instance',
        processInstanceIds: Array.from(this.selectedIds()),
        totalCount: selectedCount,
        label: this.translateService.instant('migration.instances.selectedLabel', {
          count: selectedCount.toString()
        }),
        filterCriteria: this.filterCriteria(),
        vnIgnoreCase: this.vnIgnoreCase(),
        vvIgnoreCase: this.vvIgnoreCase(),
        pageSize: this.pageSize()
      };
    }

    this.back.emit(state);
  }

  getProcessKeyFromDefinitionId(): string {
    const defId = this.sourceDefinitionId();
    if (!defId) return '';
    const parts = defId.split(':');
    return parts.length > 0 ? parts[0] : '';
  }

  async copyFilterLink(): Promise<void> {
    try {
      const url = this.buildFilterUrl();
      await navigator.clipboard.writeText(url);
      this.showStatusMessage('success', this.translateService.instant('migration.instances.linkCopied'));
    } catch (error) {
      this.showStatusMessage('error', this.translateService.instant('migration.instances.linkCopyFailed'));
    }
  }

  /**
   * Absolute URL of the migration wizard carrying the whole shared state in its query string
   * (source, target, filter). It is built by the router and prefixed with the application base
   * href (e.g. /orqueio/app/), so it is served by the SPA fallback of the webapp in production,
   * exactly like the URLs the router itself writes in the address bar (batch operations).
   */
  private buildFilterUrl(): string {
    const queryParams: Record<string, string> = {};

    const sourceDefId = this.sourceDefinitionId();
    const targetDefId = this.targetDefinitionId();
    if (sourceDefId) {
      queryParams['source'] = sourceDefId;
    }
    if (targetDefId) {
      queryParams['target'] = targetDefId;
    }

    const criteria = this.filterCriteria().filter(c =>
      c.field !== 'processDefinition' && c.field !== 'state'
    );
    if (criteria.length > 0) {
      queryParams['criteria'] = JSON.stringify(criteria);
    }

    if (this.vnIgnoreCase()) {
      queryParams['vnIgnoreCase'] = 'true';
    }

    if (this.vvIgnoreCase()) {
      queryParams['vvIgnoreCase'] = 'true';
    }

    queryParams[SHARED_LINK_PARAM] = SHARED_LINK_VALUE;

    const tree = this.router.createUrlTree([MIGRATION_WIZARD_PATH], { queryParams });
    const path = this.location.prepareExternalUrl(this.router.serializeUrl(tree));
    return new URL(path, this.document.location.origin).href;
  }

  toggleSaveDropdown(event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    this.showSaveDropdown.update(show => !show);
  }

  toggleNewSaveMenu(event?: Event): void {
    if (event) {
      event.stopPropagation();
    }

    const isOpening = !this.showNewSaveMenu();
    this.showNewSaveMenu.update(show => !show);

    if (isOpening) {
      afterNextRender(() => {
        this.calculateMenuPosition();
        this.attachPositionListeners();
      }, { injector: this.injector });
    } else {
      this.detachPositionListeners();
    }
  }

  private calculateMenuPosition(): void {
    const button = this.saveMenuButton?.nativeElement;
    const menuContainer = this.savedFiltersMenuContainer?.nativeElement;

    if (!button || !menuContainer) {
      this.saveMenuPosition.set({ top: 100, left: 20 });
      return;
    }

    const rect = button.getBoundingClientRect();
    const menuRect = menuContainer.getBoundingClientRect();
    const menuHeight = menuRect.height || 300;
    const menuWidth = menuRect.width || 300;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const spaceBelow = viewportHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;

    const MARGIN = 8;

    let left = rect.right - menuWidth;

    if (left < MARGIN) {
      left = MARGIN;
    }
    if (left + menuWidth > viewportWidth - MARGIN) {
      left = viewportWidth - menuWidth - MARGIN;
    }

    let top: number;
    let maxHeight: number | null = null;

    if (spaceBelow >= menuHeight || spaceBelow > spaceAbove) {
      top = rect.bottom + 8;

      if (top + menuHeight > viewportHeight - MARGIN) {
        maxHeight = viewportHeight - top - MARGIN;
      }
    } else {
      top = rect.top - 8 - menuHeight;
      if (top < MARGIN) {
        top = MARGIN;
        maxHeight = rect.top - MARGIN - 8;
      }
    }

    if (top < MARGIN) {
      top = MARGIN;
    }

    this.saveMenuPosition.set({ top, left, maxHeight });
  }

  private attachPositionListeners(): void {
    this.detachPositionListeners();

    this.scrollListener = () => this.calculateMenuPosition();
    this.resizeListener = () => this.calculateMenuPosition();

    window.addEventListener('scroll', this.scrollListener, { capture: true });
    window.addEventListener('resize', this.resizeListener);
  }

  private detachPositionListeners(): void {
    if (this.scrollListener) {
      window.removeEventListener('scroll', this.scrollListener, { capture: true });
      this.scrollListener = undefined;
    }
    if (this.resizeListener) {
      window.removeEventListener('resize', this.resizeListener);
      this.resizeListener = undefined;
    }
  }

  closeNewSaveMenu(): void {
    this.showNewSaveMenu.set(false);
    this.detachPositionListeners();
  }

  onFilterSaved(filter: SavedFilter): void {
    this.showStatusMessage('success', this.translateService.instant('migration.instances.filterSaved'));
  }

  /**
   * A saved filter of the shared list (see SavedFiltersMenuComponent). Only filters whose criteria
   * are all available here can be chosen; they arrive converted for this step (State -> Active /
   * Suspended instances).
   */
  onFilterLoaded(applied: AppliedSavedFilter): void {
    this.closeNewSaveMenu();

    if (applied.criteria.length === 0) {
      this.showStatusMessage('error', this.translateService.instant('migration.instances.filterEmpty'));
      return;
    }

    this.filterCriteria.set(applied.criteria);
    this.vnIgnoreCase.set(applied.variableNamesIgnoreCase);
    this.vvIgnoreCase.set(applied.variableValuesIgnoreCase);
    this.currentPage.set(1);
    this.loadInstances$.next();
    this.showStatusMessage('success', this.translateService.instant('migration.instances.filterLoaded'));
  }

  onFilterDeleted(filter: SavedFilter): void {
    this.showStatusMessage('success', this.translateService.instant('migration.instances.filterDeleted'));
  }

  clearAllPills(): void {
    this.filterCriteria.set([]);
    this.currentPage.set(1);
    this.loadInstances$.next();
  }

  getStateBadgeClass(state: string): string {
    const computedState = this.computeInstanceState(state);
    switch (computedState) {
      case 'running':    return 'state-active';
      case 'suspended':  return 'state-suspended';
      case 'completed':  return 'state-completed';
      case 'terminated': return 'state-terminated';
      default:           return '';
    }
  }

  getStateBadgeIcon(state: string): any {
    const computedState = this.computeInstanceState(state);
    switch (computedState) {
      case 'running':    return this.faPlayCircle;
      case 'suspended':  return this.faPauseCircle;
      case 'completed':  return this.faCheckCircle;
      case 'terminated': return this.faTimesCircle;
      default:           return this.faPlayCircle;
    }
  }

  getStateLabel(state: string): string {
    const computedState = this.computeInstanceState(state);
    switch (computedState) {
      case 'running':    return 'cockpit.processes.globalSearch.instanceStateRunning';
      case 'suspended':  return 'cockpit.processes.filters.stateSuspended';
      case 'completed':  return 'cockpit.processes.filters.stateCompleted';
      case 'terminated': return 'cockpit.processes.filters.stateTerminated';
      default:           return '';
    }
  }

  private loadStartTimesForPage(instances: ProcessInstance[]): void {
    const instanceIds = instances.map(inst => inst.id);

    const query = {
      processInstanceIds: instanceIds
    };

    this.processInstanceService.queryProcessInstances(query, 0, instanceIds.length).pipe(
      catchError(() => of([]))
    ).subscribe((historyInstances: ProcessInstance[]) => {
      const startTimeMap = new Map<string, string>(
        historyInstances.map((h: ProcessInstance) => [h.id, h.startTime || '—'])
      );

      const updated = this.instances().map(inst => ({
        ...inst,
        startTime: startTimeMap.get(inst.id) || '—'
      }));

      this.instances.set(updated);
    });
  }

  private computeInstanceState(state: string): string {
    if (state === 'SUSPENDED') return 'suspended';
    if (state === 'COMPLETED') return 'completed';
    if (state === 'EXTERNALLY_TERMINATED' || state === 'INTERNALLY_TERMINATED') return 'terminated';
    return 'running';  // ACTIVE or any other state
  }

  private parseBpmnActivities(xml: string): BpmnElement[] {
    const FLOW_NODE_TYPES = new Set([
      'task', 'userTask', 'serviceTask', 'manualTask', 'businessRuleTask',
      'scriptTask', 'sendTask', 'receiveTask', 'callActivity',
      'subProcess', 'transaction', 'adHocSubProcess',
      'startEvent', 'endEvent',
      'intermediateThrowEvent', 'intermediateCatchEvent', 'boundaryEvent',
      'exclusiveGateway', 'inclusiveGateway', 'parallelGateway',
      'eventBasedGateway', 'complexGateway'
    ]);
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xml, 'text/xml');
      const result: BpmnElement[] = [];
      const processElements = Array.from(doc.getElementsByTagName('*'))
        .filter(el => el.localName === 'process');
      for (const processEl of processElements) {
        const walker = doc.createTreeWalker(processEl, NodeFilter.SHOW_ELEMENT);
        let node: Node | null = walker.nextNode();
        while (node) {
          const el = node as Element;
          if (FLOW_NODE_TYPES.has(el.localName)) {
            const id = el.getAttribute('id');
            if (id) {
              const pascal = el.localName.charAt(0).toUpperCase() + el.localName.slice(1);
              result.push({ id, type: `bpmn:${pascal}`, name: el.getAttribute('name') || undefined });
            }
          }
          node = walker.nextNode();
        }
      }
      return result;
    } catch {
      return [];
    }
  }

  private showStatusMessage(type: 'success' | 'error', text: string): void {
    if (this.statusMessageTimeout) {
      clearTimeout(this.statusMessageTimeout);
    }

    this.statusMessage.set({ type, text });
    this.statusMessageTimeout = setTimeout(() => {
      this.statusMessage.set(null);
      this.statusMessageTimeout = null;
    }, 3000);
  }

  ngOnDestroy(): void {
    if (this.statusMessageTimeout) {
      clearTimeout(this.statusMessageTimeout);
      this.statusMessageTimeout = null;
    }
    this.detachPositionListeners();
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.showSaveDropdown()) {
      this.showSaveDropdown.set(false);
    }
    if (this.showNewSaveMenu()) {
      this.closeNewSaveMenu();
    }
  }
}
