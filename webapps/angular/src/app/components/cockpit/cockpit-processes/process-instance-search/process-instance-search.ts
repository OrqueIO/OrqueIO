
import {
  Component, OnInit, OnDestroy, DestroyRef, inject,
  ChangeDetectionStrategy, ChangeDetectorRef, HostListener
} from '@angular/core';
import { CommonModule, DOCUMENT, Location } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { forkJoin, Subject, EMPTY } from 'rxjs';
import { switchMap, catchError, map } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faSpinner, faSearch, faExclamationTriangle, faCheckCircle,
  faPlayCircle, faEye, faPlus, faTimes, faPauseCircle, faTimesCircle,
  faFilter, faChevronLeft, faChevronRight, faChevronDown, faChevronUp,
  faKey, faHashtag, faCircleDot, faCalendarAlt, faCode, faRotateLeft, faCheck, faSitemap, faCodeBranch,
  faSquareMinus, faSquareCheck, faLink, faSave
} from '@fortawesome/free-solid-svg-icons';
import { faSquare } from '@fortawesome/free-regular-svg-icons';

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

import { CockpitHeaderComponent, BreadcrumbItem } from '../../../../shared/cockpit-header/cockpit-header';
import { COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS } from '../../../../shared/cockpit-menu';
import {
  CockpitService,
  ProcessInstance,
  MultiValueFilter,
  GlobalSearchField,
  VariableLine,
  MultiStateCursor,
  KeysetPage
} from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../i18n/translate.service';
import { dateRangeConflicts } from '../../../../utils/search-validation';
import { MultiValueChipInputComponent } from '../../../../shared/multi-value-chip-input/multi-value-chip-input';
import { BATCH_OPERATIONS, WizardPersistedState } from '../../cockpit-batch/batch-operations-wizard/batch-operations-wizard';
import { BatchOperationDef } from '../../cockpit-batch/batch-operation-list/batch-operation-list';
import { SEARCH_PRESELECTION_SESSION_KEY, SearchMovePreselection, BATCH_OPS_MODIFY_SIGNAL_KEY } from '../modify-tab/select-instances-dialog';
import { SearchInstancesStateService, BATCH_RETURN_ORIGINS } from '../../../../services/search-instances-state.service';
import { NavigationHistoryService } from '../../../../services/navigation-history.service';
import {
  SavedFiltersMenuComponent, AppliedSavedFilter
} from '../../../../shared/saved-filters/saved-filters-menu.component';

export const SEARCH_INSTANCES_PATH = '/cockpit/processes/search';

@Component({
  selector: 'app-process-instance-search',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    FontAwesomeModule,
    CockpitHeaderComponent,
    TranslatePipe,
    MultiValueChipInputComponent,
    SavedFiltersMenuComponent
  ],
  templateUrl: './process-instance-search.html',
  styleUrls: ['./process-instance-search.css'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProcessInstanceSearchComponent implements OnInit, OnDestroy {
  private destroyRef = inject(DestroyRef);
  private navMenuService = inject(NavMenuService);
  private cockpitService = inject(CockpitService);
  private cdr = inject(ChangeDetectorRef);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private translateService = inject(TranslateService);
  private searchStateService = inject(SearchInstancesStateService);
  private navigationHistoryService = inject(NavigationHistoryService);
  private location = inject(Location);
  private document = inject(DOCUMENT);

  // Icons
  faSpinner = faSpinner;
  faSearch = faSearch;
  faExclamationTriangle = faExclamationTriangle;
  faCheckCircle = faCheckCircle;
  faPlayCircle = faPlayCircle;
  faEye = faEye;
  faPlus = faPlus;
  faTimes = faTimes;
  faPauseCircle = faPauseCircle;
  faTimesCircle = faTimesCircle;
  faFilter = faFilter;
  faChevronLeft = faChevronLeft;
  faChevronRight = faChevronRight;
  faChevronDown = faChevronDown;
  faChevronUp = faChevronUp;
  faKey = faKey;
  faHashtag = faHashtag;
  faCircleDot = faCircleDot;
  faCalendarAlt = faCalendarAlt;
  faCode = faCode;
  faRotateLeft = faRotateLeft;
  faCheck = faCheck;
  faSitemap = faSitemap;
  faCodeBranch = faCodeBranch;
  faSquare = faSquare;
  faSquareMinus = faSquareMinus;
  faSquareCheck = faSquareCheck;
  faLink = faLink;
  faSave = faSave;

  breadcrumbs: BreadcrumbItem[] = [
    { label: 'Processes', translateKey: 'cockpit.menu.processes', route: '/cockpit/processes/definitions' },
    { label: 'Search Instances', translateKey: 'cockpit.processes.tabs.searchInstances' }
  ];

  private readonly GLOBAL_SEARCH_PREFS_KEY = 'globalSearchPreferences';

  showCriteriaDropdown = false;
  activeEditorType: GlobalSearchField | null = null;
  activePills: MultiValueFilter[] = [];

  pendingValues: string[] = [];
  pendingVariableName = '';
  pendingVariableOperator: VariableOperator = 'eq';
  pendingStateValues: string[] = [];
  pendingProcessDefinitionKeys: string[] = [];
  pendingProcessDefinitionIds: string[] = [];
  availableProcessDefinitionGroups: ProcessDefinitionGroup[] = [];
  expandedProcessDefinitionKeys = new Set<string>();
  processDefinitionSearchText = '';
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

  searchResults: ProcessInstance[] = [];
  searchResultsCount = 0;
  searchLoading = false;
  searchExecuted = false;
  searchError = false;

  searchCurrentPage = 1;
  searchPageSize = 20;
  readonly searchPageSizeOptions = [10, 20, 50, 100];

  cursorStack: Array<{ cursor: MultiStateCursor | null; absoluteOffset: number }> = [];
  private currentCursor: MultiStateCursor | null = null;
  private lastKeysetPage: KeysetPage | null = null;
  multiStateAbsoluteOffset = 0;
  multiStateHasMore = false;

  private static readonly MOVE_INSTANCES_ALLOWED_STATES = ['ACTIVE', 'SUSPENDED'];

  selectedInstanceIds = new Set<string>();
  private selectedInstanceMetadataCache = new Map<string, { state: string; processDefinitionId: string; processDefinitionKey: string }>();
  showBatchOpsDropdown = false;

  private staleIdsDetectedCount = 0;
  private staleIdsMessageShown = false;

  private readonly searchRequest$ = new Subject<boolean>();

  /**
   * Criteria of the last search launched (Search button, Enter, saved filter, link, return from a
   * batch operation). "Copy filter link" shares these, not the pills edited since.
   */
  appliedPills: MultiValueFilter[] = [];
  appliedVariableNamesIgnoreCase = false;
  appliedVariableValuesIgnoreCase = false;

  showSavedFiltersMenu = false;
  statusMessage: { type: 'success' | 'error'; text: string } | null = null;
  private statusMessageTimeout: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.navMenuService.setMenuItems(COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS);
    this.loadPageSize();

    this.searchRequest$
      .pipe(
        switchMap(recomputeCount => {
          const source$ = this.isArbitraryMultiState
            ? this.buildKeysetSource(recomputeCount)
            : this.buildOffsetSource(recomputeCount);
          return source$.pipe(
            catchError(() => {
              this.searchLoading = false;
              this.searchError = true;
              this.cdr.markForCheck();
              return EMPTY;
            })
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ results, count, keysetPage }) => {
        this.searchResults = results;
        this.searchResultsCount = count;
        if (keysetPage) {
          this.lastKeysetPage = keysetPage;
          this.multiStateHasMore = keysetPage.hasMore;
        }
        this.searchLoading = false;
        this.detectStaleSelectedIds();
        this.cdr.markForCheck();
      });

    this.initializeFromContext();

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

  ngOnDestroy(): void {
    this.navMenuService.clearMenuItems();
    if (this.statusMessageTimeout) {
      clearTimeout(this.statusMessageTimeout);
      this.statusMessageTimeout = null;
    }
  }

  /**
   * Single initialization entry point that decides the source of truth:
   * 1. URL params (deep link) take priority
   * 2. Persisted state (ONLY if returning from batch operation)
   * 3. Clean slate (first visit)
   *
   * Ensures exactly ONE search execution at init.
   */
  private initializeFromContext(): void {
    const urlParams = this.route.snapshot.queryParams;
    const criteriaJson: string | null = urlParams['criteria'] ?? null;

    // NEW RULE: Check if batch was successfully created (wizard sets this flag)
    const batchSuccessFlag = sessionStorage.getItem('searchBatchReturn');
    if (batchSuccessFlag) {
      // Batch was created successfully → clear selection from snapshot
      sessionStorage.removeItem('searchBatchReturn');
      // Also clear the snapshot to prevent restoring the selection
      this.searchStateService.clearState();
    }

    const previousUrl = this.navigationHistoryService.previousUrl || '';
    const isReturningFromBatch = BATCH_RETURN_ORIGINS.some(origin => {
      if (origin === '/cockpit/processes/') {
        return previousUrl.startsWith('/cockpit/processes/') &&
               previousUrl.includes('/instances') &&
               (previousUrl.includes('tab=modify') || previousUrl.includes('&tab=modify'));
      }
      if (origin.includes('?')) {
        return previousUrl.startsWith(origin.split('?')[0]);
      }
      return previousUrl.startsWith(origin);
    });

    const persistedState = isReturningFromBatch
      ? this.searchStateService.loadAndDeleteState()
      : null;

    if (criteriaJson) {
      try {
        const urlPills = JSON.parse(criteriaJson) as MultiValueFilter[];
        if (Array.isArray(urlPills) && urlPills.length > 0) {
          this.activePills = urlPills;
          this.variableNamesIgnoreCase = urlParams['vnIgnoreCase'] === 'true';
          this.variableValuesIgnoreCase = urlParams['vvIgnoreCase'] === 'true';

          const criteriaMatch = persistedState &&
            JSON.stringify(persistedState.criteria) === JSON.stringify(urlPills) &&
            persistedState.variableNamesIgnoreCase === this.variableNamesIgnoreCase &&
            persistedState.variableValuesIgnoreCase === this.variableValuesIgnoreCase;

          if (criteriaMatch) {
            this.searchCurrentPage = persistedState!.currentPage;
            this.searchPageSize = persistedState!.pageSize;
            this.selectedInstanceIds = new Set(persistedState!.selectedIds);
            this.selectedInstanceMetadataCache.clear();
            for (const meta of persistedState!.selectedMetadata) {
              this.selectedInstanceMetadataCache.set(meta.id, {
                state: meta.state,
                processDefinitionId: meta.processDefinitionId,
                processDefinitionKey: meta.processDefinitionKey
              });
            }

            if (persistedState!.scrollTop !== undefined && persistedState!.scrollTop > 0) {
              setTimeout(() => {
                try {
                  window.scrollTo(0, persistedState!.scrollTop!);
                } catch {}
              }, 100);
            }
          } else {
            this.searchCurrentPage = 1;
            this.selectedInstanceIds = new Set();
            this.selectedInstanceMetadataCache.clear();
          }

          this.markCriteriaApplied();
          this.searchLoading = true;
          this.searchExecuted = true;
          this.searchError = false;
          this.resetCursorState();
          this.cdr.markForCheck();
          this.loadSearchResults(true);
          return;
        }
      } catch {  }
    }

    if (persistedState) {
      this.activePills = persistedState.criteria;
      this.variableNamesIgnoreCase = persistedState.variableNamesIgnoreCase;
      this.variableValuesIgnoreCase = persistedState.variableValuesIgnoreCase;
      this.searchCurrentPage = persistedState.currentPage;
      this.searchPageSize = persistedState.pageSize;

      this.selectedInstanceIds = new Set(persistedState.selectedIds);
      this.selectedInstanceMetadataCache.clear();
      for (const meta of persistedState.selectedMetadata) {
        this.selectedInstanceMetadataCache.set(meta.id, {
          state: meta.state,
          processDefinitionId: meta.processDefinitionId,
          processDefinitionKey: meta.processDefinitionKey
        });
      }

      if (persistedState.scrollTop !== undefined && persistedState.scrollTop > 0) {
        setTimeout(() => {
          try {
            window.scrollTo(0, persistedState.scrollTop!);
          } catch {}
        }, 100);
      }

      // Execute search if criteria exist (with init-restore reason to preserve selection)
      if (this.activePills.length > 0) {
        this.markCriteriaApplied();
        this.searchLoading = true;
        this.searchExecuted = true;
        this.searchError = false;
        this.resetCursorState();
        this.cdr.markForCheck();
        this.loadSearchResults(true);
      }

      return;
    }


  }

  private detectStaleSelectedIds(): void {

    if (this.selectedInstanceIds.size === 0 || this.searchResults.length === 0) return;
    if (this.searchCurrentPage !== 1) return;

    const currentPageIds = new Set(this.searchResults.map(r => r.id));
    const staleIds: string[] = [];

    let position = 0;
    for (const id of this.selectedInstanceIds) {
      position++;
      if (position <= this.searchPageSize && !currentPageIds.has(id)) {
        staleIds.push(id);
      }
    }

    if (staleIds.length > 0) {
      for (const id of staleIds) {
        this.selectedInstanceIds.delete(id);
        this.selectedInstanceMetadataCache.delete(id);
      }
      this.staleIdsDetectedCount = staleIds.length;
      this.staleIdsMessageShown = true;
      this.selectedInstanceIds = new Set(this.selectedInstanceIds);
    }
  }

  get staleIdsMessage(): string | null {
    if (!this.staleIdsMessageShown || this.staleIdsDetectedCount === 0) return null;
    return this.translateService.instant('cockpit.processes.search.staleInstancesDetected', {
      count: this.staleIdsDetectedCount.toString()
    });
  }

  dismissStaleIdsMessage(): void {
    this.staleIdsMessageShown = false;
    this.staleIdsDetectedCount = 0;
    this.cdr.markForCheck();
  }

  private buildKeysetSource(recomputeCount: boolean) {
    const statePill = this.activePills.find(f => f.field === 'state')!;
    const page$ = this.cockpitService.searchPerStatePaged(
      this.activePills, statePill,
      this.variableNamesIgnoreCase, this.variableValuesIgnoreCase,
      this.searchPageSize, this.currentCursor
    );
    type R = { results: ProcessInstance[]; count: number; keysetPage: KeysetPage };
    if (recomputeCount) {
      return forkJoin({
        page: page$,
        count: this.cockpitService.searchProcessInstancesGlobalCount(
          this.activePills, this.variableNamesIgnoreCase, this.variableValuesIgnoreCase
        )
      }).pipe(map(({ page, count }): R => ({ results: page.items, count, keysetPage: page })));
    }
    return page$.pipe(map((page): R => ({ results: page.items, count: this.searchResultsCount, keysetPage: page })));
  }

  private buildOffsetSource(recomputeCount: boolean) {
    const firstResult = (this.searchCurrentPage - 1) * this.searchPageSize;
    const results$ = this.cockpitService.searchProcessInstancesGlobal(
      this.activePills, this.variableNamesIgnoreCase, this.variableValuesIgnoreCase,
      firstResult, this.searchPageSize
    );
    type R = { results: ProcessInstance[]; count: number; keysetPage?: KeysetPage };
    if (recomputeCount) {
      return forkJoin({
        results: results$,
        count: this.cockpitService.searchProcessInstancesGlobalCount(
          this.activePills, this.variableNamesIgnoreCase, this.variableValuesIgnoreCase
        )
      }).pipe(map(({ results, count }): R => ({ results, count })));
    }
    return results$.pipe(map((results): R => ({ results, count: this.searchResultsCount })));
  }

  private loadPageSize(): void {
    const saved = localStorage.getItem(this.GLOBAL_SEARCH_PREFS_KEY);
    if (saved) {
      try {
        const prefs = JSON.parse(saved);
        if (this.searchPageSizeOptions.includes(prefs.pageSize)) {
          this.searchPageSize = prefs.pageSize;
        }
      } catch { /* use default */ }
    }
  }

  private savePageSize(): void {
    localStorage.setItem(this.GLOBAL_SEARCH_PREFS_KEY, JSON.stringify({ pageSize: this.searchPageSize }));
  }

  private loadFromUrl(): void {
    // Don't load from URL if state was already restored (avoid double query)
    if (this.searchExecuted) {
      return;
    }

    const params = this.route.snapshot.queryParams;
    const criteriaJson: string | null = params['criteria'] ?? null;
    if (!criteriaJson) return;
    try {
      const pills = JSON.parse(criteriaJson) as MultiValueFilter[];
      if (!Array.isArray(pills) || pills.length === 0) return;
      this.activePills = pills;
      this.variableNamesIgnoreCase = params['vnIgnoreCase'] === 'true';
      this.variableValuesIgnoreCase = params['vvIgnoreCase'] === 'true';
      this.cdr.markForCheck();
      this.executeSearch();
    } catch { /* ignore malformed criteria */ }
  }

  private syncCriteriaToUrl(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        criteria: this.activePills.length > 0 ? JSON.stringify(this.activePills) : null,
        vnIgnoreCase: this.variableNamesIgnoreCase ? 'true' : null,
        vvIgnoreCase: this.variableValuesIgnoreCase ? 'true' : null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    const target = event.target as HTMLElement;
    if (this.showSavedFiltersMenu && !target.closest('.saved-filters-wrapper')) {
      this.showSavedFiltersMenu = false;
      this.cdr.markForCheck();
    }
    if (this.showBatchOpsDropdown && !target.closest('.batch-ops-dropdown-wrapper')) {
      this.showBatchOpsDropdown = false;
      this.cdr.markForCheck();
    }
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

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    let changed = false;
    if (this.showBatchOpsDropdown) {
      this.showBatchOpsDropdown = false;
      changed = true;
    } else if (this.openOperatorMenuIndex !== null) {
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

  @HostListener('document:keydown.enter', ['$event'])
  onDocumentEnter(event: Event): void {
    if ((event.target as HTMLElement).tagName === 'BUTTON') return;
    if (this.activeEditorType !== null || this.editingPillIndex !== null) {
      this.confirmCriterion();
      return;
    }
    this.executeSearch();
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
        this.syncCriteriaToUrl();
      }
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
    this.pendingVariableName = '';
    this.pendingVariableOperator = 'eq';
    this.pendingStateValues = [];
    this.pendingProcessDefinitionKeys = [];
    this.pendingProcessDefinitionIds = [];
    this.processDefinitionSearchText = '';
    this.pendingDateValue = '';
    this.pendingVariableLines = type === 'variables'
      ? [{ name: '', operator: 'eq', values: [] }]
      : [];
    this.cdr.markForCheck();
    this.schedulePositionCheck();
  }

  toggleStateValue(value: string): void {
    if (this.pendingStateValues.includes(value)) {
      this.pendingStateValues = this.pendingStateValues.filter(v => v !== value);
    } else {
      this.pendingStateValues = [...this.pendingStateValues, value];
    }
    this.cdr.markForCheck();
  }

  toggleProcessDefinitionKey(key: string): void {
    const group = this.availableProcessDefinitionGroups.find(g => g.key === key);
    if (group) {
      const vIds = group.versions.map(v => v.id);
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !vIds.includes(id));
    }
    if (this.pendingProcessDefinitionKeys.includes(key)) {
      this.pendingProcessDefinitionKeys = this.pendingProcessDefinitionKeys.filter(k => k !== key);
    } else {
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
    this.pendingProcessDefinitionKeys = this.pendingProcessDefinitionKeys.filter(k => k !== groupKey);
    if (this.pendingProcessDefinitionIds.includes(versionId)) {
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => id !== versionId);
    } else {
      const newIds = [...this.pendingProcessDefinitionIds, versionId];
      const group = this.availableProcessDefinitionGroups.find(g => g.key === groupKey);
      if (group && group.versions.every(v => newIds.includes(v.id))) {
        this.pendingProcessDefinitionIds = newIds.filter(id => !group.versions.some(v => v.id === id));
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

  isVersionSelected(versionId: string, groupKey: string): boolean {
    return this.pendingProcessDefinitionKeys.includes(groupKey) ||
      this.pendingProcessDefinitionIds.includes(versionId);
  }

  get filteredProcessDefinitionGroups(): ProcessDefinitionGroup[] {
    const q = this.processDefinitionSearchText.trim().toLowerCase();
    if (!q) return this.availableProcessDefinitionGroups;
    return this.availableProcessDefinitionGroups.filter(g => g.name.toLowerCase().includes(q) || g.key.toLowerCase().includes(q));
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
    const groups = this.filteredProcessDefinitionGroups;
    return groups.some(g =>
      this.pendingProcessDefinitionKeys.includes(g.key) ||
      g.versions.some(v => this.pendingProcessDefinitionIds.includes(v.id))
    ) && !this.pdAllSelected;
  }

  toggleSelectAllProcessDefinitions(): void {
    const visibleGroups = this.filteredProcessDefinitionGroups;
    const visibleKeys = visibleGroups.map(g => g.key);
    const visibleVersionIds = visibleGroups.flatMap(g => g.versions.map(v => v.id));
    if (this.pdAllSelected) {
      this.pendingProcessDefinitionKeys = this.pendingProcessDefinitionKeys.filter(k => !visibleKeys.includes(k));
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !visibleVersionIds.includes(id));
    } else {
      this.pendingProcessDefinitionIds = this.pendingProcessDefinitionIds.filter(id => !visibleVersionIds.includes(id));
      const combined = new Set([...this.pendingProcessDefinitionKeys, ...visibleKeys]);
      this.pendingProcessDefinitionKeys = [...combined];
    }
    this.cdr.markForCheck();
  }

  startEditPill(index: number, event: Event): void {
    event.stopPropagation();
    this.showCriteriaDropdown = false;
    this.editingPillIndex = index;
    this.activeEditorType = this.activePills[index].field as GlobalSearchField;
    if (this.activeEditorType === 'processDefinition') {
      this.processDefinitionSearchText = '';
    }
    this.populatePendingFromPill(this.activePills[index]);
    this.cdr.markForCheck();
    this.schedulePositionCheck();
  }

  private populatePendingFromPill(pill: MultiValueFilter): void {
    this.pendingValues = [];
    this.pendingStateValues = [];
    this.pendingProcessDefinitionKeys = [];
    this.pendingProcessDefinitionIds = [];
    this.pendingVariableLines = [];
    switch (pill.field) {
      case 'businessKey':
      case 'instanceId':
        this.pendingValues = [...pill.values];
        break;
      case 'state':
        this.pendingStateValues = [...pill.values];
        break;
      case 'processDefinition':
        this.pendingProcessDefinitionKeys = [...pill.values];
        this.pendingProcessDefinitionIds = [...(pill.processDefinitionIds ?? [])];
        break;
      case 'variable':
        this.pendingValues = [...pill.values];
        this.pendingVariableName = pill.variableName || '';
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
        if (this.pendingValues.length === 0) return;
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
            this.syncCriteriaToUrl();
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
            this.syncCriteriaToUrl();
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
      case 'startedAfter':
      case 'startedBefore':
      case 'finishedAfter':
      case 'finishedBefore': {
        if (!this.pendingDateValue) return;
        const endOfDay = type === 'startedBefore' || type === 'finishedBefore';
        const formatted = this.formatDateForApi(this.pendingDateValue, endOfDay);
        if (!formatted) return;
        pill = { field: type, values: [formatted] };
        break;
      }
      case 'variable':
        if (!this.pendingVariableName.trim() || this.pendingValues.length === 0) return;
        pill = {
          field: 'variable',
          values: [...this.pendingValues],
          variableName: this.pendingVariableName.trim(),
          variableOperator: this.pendingVariableOperator
        };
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
            this.syncCriteriaToUrl();
          }
          return;
        }
        pill = { field: 'variables', values: [], variableLines: validLines };
        break;
      }
    }

    if (pill) {
      if (this.editingPillIndex !== null) {
        const idx = this.editingPillIndex;
        this.activePills = this.activePills.map((p, i) => i === idx ? pill! : p);
        this.editingPillIndex = null;
      } else {
        this.activePills = [...this.activePills, pill];
      }
      this.activeEditorType = null;
      this.pendingValues = [];
      this.popoverFlipped = false;
      this.cdr.markForCheck();
      this.syncCriteriaToUrl();
    }
  }

  cancelCriterion(): void {
    this.activeEditorType = null;
    this.pendingValues = [];
    this.pendingStateValues = [];
    this.pendingProcessDefinitionKeys = [];
    this.pendingProcessDefinitionIds = [];
    this.processDefinitionSearchText = '';
    this.pendingVariableLines = [];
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

  trackVersion(_index: number, ver: ProcessDefinitionVersion): string {
    return ver.id;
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
    this.opMenuPosition = {
      top,
      left: rect.left,
      minWidth: Math.max(rect.width, 170),
    };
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

  selectOperator(index: number, op: VariableOperator): void {
    const line = this.pendingVariableLines[index];
    const wasMulti = this.isMultiValueOperator(line.operator);
    const willBeMulti = this.isMultiValueOperator(op);
    const values = (wasMulti && !willBeMulti && line.values.length > 1)
      ? [line.values[0]]
      : line.values;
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

  get incidentsWithTerminalStateConflict(): boolean {
    if (!this.activePills.some(p => p.field === 'withIncidents')) return false;
    const statePill = this.activePills.find(p => p.field === 'state');
    if (!statePill || statePill.values.length === 0) return false;
    const activeStates = new Set(['active', 'suspended']);
    return !statePill.values.some(v => activeStates.has(v));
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
          const detail = conditions
            .map(c => `${this.getOperatorLabel(c.op as VariableOperator)} ${c.val}`)
            .join(' and ');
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
      if (op === 'gt') {
        if (val > lo || (val === lo && !loStrict)) { lo = val; loStrict = true; }
      } else if (op === 'gteq') {
        if (val > lo) { lo = val; loStrict = false; }
      } else if (op === 'lt') {
        if (val < hi || (val === hi && !hiStrict)) { hi = val; hiStrict = true; }
      } else if (op === 'lteq') {
        if (val < hi) { hi = val; hiStrict = false; }
      } else if (op === 'eq') {
        eqs.push(val);
      } else if (op === 'neq') {
        neqs.push(val);
      }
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
    this.activePills = this.activePills.filter((_, i) => i !== index);
    this.cdr.markForCheck();
    this.syncCriteriaToUrl();
  }

  getPillLabel(pill: MultiValueFilter): string {
    const t = (key: string, p?: Record<string, string>) => this.translateService.instant(key, p);
    switch (pill.field) {
      case 'businessKey':    return t('cockpit.processes.globalSearch.pill.businessKey', { value: pill.values.join(', ') });
      case 'instanceId':     return t('cockpit.processes.globalSearch.pill.instanceId', { value: pill.values.join(', ') });
      case 'state':          return t('cockpit.processes.globalSearch.pill.state', { value: pill.values.map(v => this.getStateDisplayLabel(v)).join(', ') });
      case 'withIncidents':  return t('cockpit.processes.globalSearch.pill.withIncidents');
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
      case 'startedAfter':   return t('cockpit.processes.globalSearch.pill.startedAfter', { value: this.formatDisplayDate(pill.values[0]) });
      case 'startedBefore':  return t('cockpit.processes.globalSearch.pill.startedBefore', { value: this.formatDisplayDate(pill.values[0]) });
      case 'finishedAfter':  return t('cockpit.processes.globalSearch.pill.finishedAfter', { value: this.formatDisplayDate(pill.values[0]) });
      case 'finishedBefore': return t('cockpit.processes.globalSearch.pill.finishedBefore', { value: this.formatDisplayDate(pill.values[0]) });
      case 'variables': {
        const n = pill.variableLines?.filter(l => l.variableName).length ?? 0;
        return t('cockpit.processes.globalSearch.pill.variables', { count: String(n) });
      }
      case 'variable': {
        const op = this.getOperatorLabel(pill.variableOperator || 'eq');
        return `${pill.variableName} ${op} ${pill.values.join(', ')}`;
      }
      default: return '';
    }
  }

  getPillIcon(pill: MultiValueFilter): any {
    switch (pill.field) {
      case 'businessKey':     return this.faKey;
      case 'instanceId':      return this.faHashtag;
      case 'state':           return this.faCircleDot;
      case 'withIncidents':   return this.faExclamationTriangle;
      case 'processDefinition': return this.faSitemap;
      case 'startedAfter':
      case 'startedBefore':
      case 'finishedAfter':
      case 'finishedBefore':  return this.faCalendarAlt;
      case 'variable':        return this.faCode;
      default:                return this.faFilter;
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

  executeSearch(options?: { reason?: 'init-restore' | 'init-url' | 'init-default' | 'user' | 'page' }): void {
    if (this.activeEditorType) {
      this.confirmCriterion();
    }
    if (this.activePills.length === 0) return;
    this.markCriteriaApplied();
    this.searchLoading = true;
    this.searchExecuted = true;
    this.searchError = false;
    this.searchCurrentPage = 1;

    // Only clear selection for NEW user-initiated searches (not restoration/pagination)
    const reason = options?.reason || 'user';
    if (reason === 'user') {
      this.selectedInstanceIds = new Set();
      this.selectedInstanceMetadataCache.clear();
    }

    this.resetCursorState();
    this.cdr.markForCheck();
    this.loadSearchResults(true);
  }

  private resetCursorState(): void {
    this.cursorStack = [];
    this.currentCursor = null;
    this.lastKeysetPage = null;
    this.multiStateAbsoluteOffset = 0;
    this.multiStateHasMore = false;
  }

  nextMultiStatePage(): void {
    if (!this.multiStateHasMore || !this.lastKeysetPage) return;
    this.cursorStack.push({ cursor: this.currentCursor, absoluteOffset: this.multiStateAbsoluteOffset });
    this.multiStateAbsoluteOffset += this.searchResults.length;
    this.currentCursor = this.lastKeysetPage.nextCursor;
    this.searchLoading = true;
    this.cdr.markForCheck();
    this.loadSearchResults(false);
  }

  prevMultiStatePage(): void {
    const prev = this.cursorStack.pop();
    if (!prev) return;
    this.currentCursor = prev.cursor;
    this.multiStateAbsoluteOffset = prev.absoluteOffset;
    this.searchLoading = true;
    this.cdr.markForCheck();
    this.loadSearchResults(false);
  }

  private loadSearchResults(recomputeCount = false): void {
    this.searchRequest$.next(recomputeCount);
  }

  clearSearch(): void {
    this.activePills = [];
    this.appliedPills = [];
    this.appliedVariableNamesIgnoreCase = false;
    this.appliedVariableValuesIgnoreCase = false;
    this.searchResults = [];
    this.searchResultsCount = 0;
    this.searchExecuted = false;
    this.searchError = false;
    this.activeEditorType = null;
    this.showCriteriaDropdown = false;
    this.variableNamesIgnoreCase = false;
    this.variableValuesIgnoreCase = false;
    this.pendingValues = [];
    this.selectedInstanceIds = new Set();
    this.selectedInstanceMetadataCache.clear();
    this.searchStateService.clearState();
    this.cdr.markForCheck();
    this.syncCriteriaToUrl();
  }

  get isArbitraryMultiState(): boolean {
    const statePill = this.activePills.find(p => p.field === 'state');
    if (!statePill || statePill.values.length <= 1) return false;
    const sorted = [...statePill.values].sort().join(',');
    // All 4 states = no filter at all → same fast offset path as zero states selected.
    // The exhaustive shortcut in CockpitService.searchProcessInstancesGlobal drops the
    // state pill from the query body, so no state flag reaches the engine.
    if (sorted === 'active,completed,suspended,terminated') return false;
    return sorted !== 'active,suspended' && sorted !== 'completed,terminated';
  }

  get effectiveSearchCount(): number {
    return this.searchResultsCount;
  }

  get searchTotalPages(): number {
    if (!this.searchPageSize || this.effectiveSearchCount === 0) return 0;
    return Math.ceil(this.effectiveSearchCount / this.searchPageSize);
  }

  get multiStateCurrentPage(): number {
    if (!this.searchPageSize) return 1;
    return Math.floor(this.multiStateAbsoluteOffset / this.searchPageSize) + 1;
  }

  get searchStartIndex(): number {
    if (this.searchResultsCount === 0 && this.searchResults.length === 0) return 0;
    if (this.isArbitraryMultiState) return this.multiStateAbsoluteOffset + 1;
    return (this.searchCurrentPage - 1) * this.searchPageSize + 1;
  }

  get searchEndIndex(): number {
    if (this.isArbitraryMultiState) {
      // Math.min guards against a race where the data page returns N+1 items while the count
      // query (run earlier) returned N — prevents "Showing 7101-7132 of 7131".
      return Math.min(
        this.multiStateAbsoluteOffset + this.searchResults.length,
        this.effectiveSearchCount
      );
    }
    return Math.min(this.searchCurrentPage * this.searchPageSize, this.effectiveSearchCount);
  }

  onSearchPageChange(page: number): void {
    this.searchCurrentPage = page;
    this.searchLoading = true;
    this.cdr.markForCheck();
    this.loadSearchResults(false);
  }

  onSearchPageSizeChange(): void {
    this.searchPageSize = +this.searchPageSize;
    this.searchCurrentPage = 1;
    this.resetCursorState();
    this.searchLoading = true;
    this.savePageSize();
    this.cdr.markForCheck();
    this.loadSearchResults(false);
  }

  getInstanceStateClass(instance: ProcessInstance): string {
    switch (this.computeInstanceState(instance)) {
      case 'running':    return 'state-active';
      case 'suspended':  return 'state-suspended';
      case 'completed':  return 'state-completed';
      case 'terminated': return 'state-terminated';
      case 'incidents':  return 'state-error';
      default:           return '';
    }
  }

  getInstanceStateIcon(instance: ProcessInstance): any {
    switch (this.computeInstanceState(instance)) {
      case 'running':    return this.faPlayCircle;
      case 'suspended':  return this.faPauseCircle;
      case 'completed':  return this.faCheckCircle;
      case 'terminated': return this.faTimesCircle;
      case 'incidents':  return this.faExclamationTriangle;
      default:           return this.faCheckCircle;
    }
  }

  getInstanceStateLabel(instance: ProcessInstance): string {
    const t = (key: string) => this.translateService.instant(key);
    switch (this.computeInstanceState(instance)) {
      case 'running':    return t('cockpit.processes.globalSearch.instanceStateRunning');
      case 'suspended':  return t('cockpit.processes.filters.stateSuspended');
      case 'completed':  return t('cockpit.processes.filters.stateCompleted');
      case 'terminated': return t('cockpit.processes.filters.stateTerminated');
      case 'incidents':  return t('cockpit.processes.globalSearch.instanceStateWithIncidents');
      default:           return '';
    }
  }

  private computeInstanceState(instance: ProcessInstance): string {
    if (instance.state === 'SUSPENDED') return 'suspended';
    if (instance.state === 'COMPLETED') return 'completed';
    if (instance.state === 'EXTERNALLY_TERMINATED' || instance.state === 'INTERNALLY_TERMINATED') return 'terminated';
    if (instance.incidents && instance.incidents.length > 0) return 'incidents';
    return 'running';
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleString(this.translateService.locale);
  }

  extractVersionNumber(processDefinitionId: string): number | null {
    if (!processDefinitionId) return null;
    const parts = processDefinitionId.split(':');
    if (parts.length >= 3) {
      const v = parseInt(parts[1], 10);
      return isNaN(v) ? null : v;
    }
    return null;
  }

  private getStateDisplayLabel(state: string): string {
    const keyMap: Record<string, string> = {
      active: 'cockpit.processes.filters.stateActive',
      suspended: 'cockpit.processes.filters.stateSuspended',
      completed: 'cockpit.processes.filters.stateCompleted',
      terminated: 'cockpit.processes.filters.stateTerminated'
    };
    const key = keyMap[state];
    return key ? this.translateService.instant(key) : state;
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
    const mon = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hrs = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const sec = String(d.getSeconds()).padStart(2, '0');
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

  toggleInstanceSelection(id: string): void {
    const instance = this.searchResults.find(i => i.id === id);
    if (!instance) return;

    if (this.selectedInstanceIds.has(id)) {
      this.selectedInstanceIds.delete(id);
      this.selectedInstanceMetadataCache.delete(id);
    } else {
      this.selectedInstanceIds.add(id);
      this.selectedInstanceMetadataCache.set(id, {
        state: instance.state,
        processDefinitionId: instance.processDefinitionId,
        processDefinitionKey: instance.processDefinitionKey
      });
    }
    this.selectedInstanceIds = new Set(this.selectedInstanceIds);
    this.cdr.markForCheck();
  }

  isInstanceSelected(id: string): boolean {
    return this.selectedInstanceIds.has(id);
  }

  toggleSelectAllInstances(): void {
    if (this.isAllInstancesSelected) {
      this.searchResults.forEach(i => {
        this.selectedInstanceIds.delete(i.id);
        this.selectedInstanceMetadataCache.delete(i.id);
      });
    } else {
      this.searchResults.forEach(i => {
        this.selectedInstanceIds.add(i.id);
        this.selectedInstanceMetadataCache.set(i.id, {
          state: i.state,
          processDefinitionId: i.processDefinitionId,
          processDefinitionKey: i.processDefinitionKey
        });
      });
    }
    this.selectedInstanceIds = new Set(this.selectedInstanceIds);
    this.cdr.markForCheck();
  }

  get isAllInstancesSelected(): boolean {
    return this.searchResults.length > 0 && this.searchResults.every(i => this.selectedInstanceIds.has(i.id));
  }

  get isIndeterminateSelection(): boolean {
    const count = this.searchResults.filter(i => this.selectedInstanceIds.has(i.id)).length;
    return count > 0 && count < this.searchResults.length;
  }

  get applicableOperations(): BatchOperationDef[] {
    return BATCH_OPERATIONS.filter(op => op.supportsProcessInstances);
  }

  get selectedInstanceStates(): Set<string> {
    const states = new Set<string>();
    for (const metadata of this.selectedInstanceMetadataCache.values()) {
      states.add(metadata.state);
    }
    return states;
  }

  isOperationApplicable(operationId: string): boolean {
    if (this.selectedInstanceIds.size === 0) return false;
    const states = this.selectedInstanceStates;
    switch (operationId) {
      case 'suspend':
        return ![...states].some(s => s !== 'ACTIVE');
      case 'activate':
        return ![...states].some(s => s !== 'SUSPENDED');
      case 'delete-running':
        return ![...states].some(s => s !== 'ACTIVE' && s !== 'SUSPENDED');
      case 'delete-finished':
        return ![...states].some(s => s !== 'COMPLETED' && s !== 'EXTERNALLY_TERMINATED' && s !== 'INTERNALLY_TERMINATED');
      case 'set-retries-jobs':
      case 'set-retries-external':
      case 'set-variables':
      case 'correlate':
        return ![...states].some(s => s !== 'ACTIVE' && s !== 'SUSPENDED');
      case 'removal-time-process':
        return true;
      case 'move-instances': {
        const metadata = [...this.selectedInstanceMetadataCache.values()];
        if (metadata.length === 0) return false;
        const firstDefId = metadata[0].processDefinitionId;
        const allSameDefinition = metadata.every(m => m.processDefinitionId === firstDefId);
        if (!allSameDefinition) return false;
        const allowedStates = ProcessInstanceSearchComponent.MOVE_INSTANCES_ALLOWED_STATES;
        return ![...states].some(s => !allowedStates.includes(s));
      }
      default:
        return false;
    }
  }

  getOperationDisabledReason(operationId: string): string {
    if (this.selectedInstanceIds.size === 0) return '';
    const states = this.selectedInstanceStates;
    switch (operationId) {
      case 'suspend':
        if ([...states].some(s => s !== 'ACTIVE')) {
          return 'cockpit.processes.search.operationRequiresOnlyActive';
        }
        break;
      case 'activate':
        if ([...states].some(s => s !== 'SUSPENDED')) {
          return 'cockpit.processes.search.operationRequiresOnlySuspended';
        }
        break;
      case 'delete-running':
        if ([...states].some(s => s !== 'ACTIVE' && s !== 'SUSPENDED')) {
          return 'cockpit.processes.search.operationRequiresOnlyRunning';
        }
        break;
      case 'delete-finished':
        if ([...states].some(s => s !== 'COMPLETED' && s !== 'EXTERNALLY_TERMINATED' && s !== 'INTERNALLY_TERMINATED')) {
          return 'cockpit.processes.search.operationRequiresOnlyFinished';
        }
        break;
      case 'set-retries-jobs':
      case 'set-retries-external':
      case 'set-variables':
      case 'correlate':
        if ([...states].some(s => s !== 'ACTIVE' && s !== 'SUSPENDED')) {
          return 'cockpit.processes.search.operationRequiresOnlyRunning';
        }
        break;
      case 'move-instances': {
        const metadata = [...this.selectedInstanceMetadataCache.values()];
        if (metadata.length === 0) return '';

        // Check if all instances have the same processDefinitionId
        const firstDefId = metadata[0].processDefinitionId;
        const firstDefKey = metadata[0].processDefinitionKey;
        const allSameDefinition = metadata.every(m => m.processDefinitionId === firstDefId);

        if (!allSameDefinition) {
          // Check if they have the same key but different versions
          const allSameKey = metadata.every(m => m.processDefinitionKey === firstDefKey);

          if (allSameKey) {
            // Same key, different versions - show specific message with count
            const uniqueVersions = new Set(metadata.map(m => m.processDefinitionId));
            return this.translateService.instant('cockpit.processes.search.moveInstancesRequiresSameVersion', {
              versions: String(uniqueVersions.size)
            });
          } else {
            // Different keys - show generic message
            return 'cockpit.processes.search.moveInstancesRequiresSameDefinition';
          }
        }

        const allowedStates = ProcessInstanceSearchComponent.MOVE_INSTANCES_ALLOWED_STATES;
        if ([...states].some(s => !allowedStates.includes(s))) {
          return 'cockpit.processes.search.moveInstancesRequiresActiveOrSuspended';
        }
        break;
      }
    }
    return '';
  }

  toggleBatchOpsDropdown(): void {
    this.showBatchOpsDropdown = !this.showBatchOpsDropdown;
    if (this.showBatchOpsDropdown) {
      setTimeout(() => {
        const menuList = document.querySelector('.menu__list') as HTMLElement;
        if (menuList) {
          menuList.scrollTop = 0;
        }
      }, 0);
    }
    this.cdr.markForCheck();
  }

  onBatchOperationSelect(operationId: string): void {
    // NEW RULE: Write snapshot BEFORE navigating to batch operation (all operations)
    if (this.searchExecuted) {
      const metadata: Array<{ id: string; state: string; processDefinitionId: string; processDefinitionKey: string }> = [];
      for (const [id, meta] of this.selectedInstanceMetadataCache.entries()) {
        metadata.push({ id, ...meta });
      }

      const snapshot: import('../../../../services/search-instances-state.service').SearchInstancesPersistedState = {
        version: 1,
        criteria: this.activePills,
        variableNamesIgnoreCase: this.variableNamesIgnoreCase,
        variableValuesIgnoreCase: this.variableValuesIgnoreCase,
        currentPage: this.searchCurrentPage,
        pageSize: this.searchPageSize,
        selectedIds: [...this.selectedInstanceIds],
        selectedMetadata: metadata,
        scrollTop: window.scrollY
      };

      this.searchStateService.writeSnapshot(snapshot);
    }

    if (operationId === 'move-instances') {
      // Special handling for move-instances: navigate to Modify tab with preselection
      const selectedIds = Array.from(this.selectedInstanceIds);
      if (selectedIds.length === 0) return;

      // Get selected instances
      const selectedInstances = this.searchResults.filter(i => selectedIds.includes(i.id));
      if (selectedInstances.length === 0) return;

      // Validate all instances have the same processDefinitionId
      const firstDefId = selectedInstances[0].processDefinitionId;
      const firstDefKey = selectedInstances[0].processDefinitionKey;
      const firstDefName = selectedInstances[0].processDefinitionName || firstDefKey;

      const allSameDefinition = selectedInstances.every(i => i.processDefinitionId === firstDefId);
      if (!allSameDefinition) {
        // Handle error: instances from different versions
        return;
      }

      // Extract version from processDefinitionId (format: key:version:deploymentId)
      const versionMatch = firstDefId.match(/:(\d+):/);
      const version = versionMatch ? parseInt(versionMatch[1], 10) : 1;

      // Collect unique states from selected instances
      const uniqueStates = Array.from(new Set(selectedInstances.map(i => i.state)));

      const preselection: SearchMovePreselection = {
        processDefinitionId: firstDefId,
        processDefinitionKey: firstDefKey,
        definitionName: firstDefName,
        definitionVersion: version,
        selectedIds,
        states: uniqueStates
      };

      try {
        sessionStorage.setItem(SEARCH_PRESELECTION_SESSION_KEY, JSON.stringify(preselection));
      } catch {}

      // Navigate to process-list with definitionId and tab=modify
      this.router.navigate(['/cockpit/processes', firstDefKey, 'instances'], {
        queryParams: {
          definitionId: firstDefId,
          tab: 'modify'
        }
      });
      return;
    }

    // Original batch operations handling
    const state: WizardPersistedState = {
      operationId,
      mode: 'instances',
      step: 1,
      filterCriteria: [],
      vnIgnoreCase: false,
      vvIgnoreCase: false,
      selectedIds: [...this.selectedInstanceIds],
      fromSearch: true
    };
    try {
      sessionStorage.setItem('batchOpsWizardState', JSON.stringify(state));
    } catch {
    }
    this.router.navigate(['/cockpit/batch/operations']);
  }

  trackByInstanceId(_index: number, instance: ProcessInstance): string {
    return instance.id;
  }

  private markCriteriaApplied(): void {
    this.appliedPills = JSON.parse(JSON.stringify(this.activePills)) as MultiValueFilter[];
    this.appliedVariableNamesIgnoreCase = this.variableNamesIgnoreCase;
    this.appliedVariableValuesIgnoreCase = this.variableValuesIgnoreCase;
  }


  async copyFilterLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.buildFilterUrl());
      this.showStatusMessage('success', this.translateService.instant('migration.instances.linkCopied'));
    } catch {
      this.showStatusMessage('error', this.translateService.instant('migration.instances.linkCopyFailed'));
    }
  }

  buildFilterUrl(): string {
    const queryParams: Record<string, string> = {};
    if (this.appliedPills.length > 0) {
      queryParams['criteria'] = JSON.stringify(this.appliedPills);
      if (this.appliedVariableNamesIgnoreCase) {
        queryParams['vnIgnoreCase'] = 'true';
      }
      if (this.appliedVariableValuesIgnoreCase) {
        queryParams['vvIgnoreCase'] = 'true';
      }
    }
    const tree = this.router.createUrlTree([SEARCH_INSTANCES_PATH], { queryParams });
    const path = this.location.prepareExternalUrl(this.router.serializeUrl(tree));
    return new URL(path, this.document.location.origin).href;
  }


  toggleSavedFiltersMenu(event?: Event): void {
    event?.stopPropagation();
    this.showSavedFiltersMenu = !this.showSavedFiltersMenu;
    this.cdr.markForCheck();
  }

  closeSavedFiltersMenu(): void {
    if (this.showSavedFiltersMenu) {
      this.showSavedFiltersMenu = false;
      this.cdr.markForCheck();
    }
  }

  onFilterSaved(): void {
    this.showStatusMessage('success', this.translateService.instant('migration.instances.filterSaved'));
  }

  onFilterDeleted(): void {
    this.showStatusMessage('success', this.translateService.instant('migration.instances.filterDeleted'));
  }

  onFilterLoaded(applied: AppliedSavedFilter): void {
    this.showSavedFiltersMenu = false;
    if (applied.criteria.length === 0) {
      this.showStatusMessage('error', this.translateService.instant('migration.instances.filterEmpty'));
      return;
    }
    this.cancelCriterion();
    this.activePills = applied.criteria;
    this.variableNamesIgnoreCase = applied.variableNamesIgnoreCase;
    this.variableValuesIgnoreCase = applied.variableValuesIgnoreCase;
    this.syncCriteriaToUrl();
    this.executeSearch();
    this.showStatusMessage('success', this.translateService.instant('migration.instances.filterLoaded'));
  }

  private showStatusMessage(type: 'success' | 'error', text: string): void {
    if (this.statusMessageTimeout) {
      clearTimeout(this.statusMessageTimeout);
    }
    this.statusMessage = { type, text };
    this.cdr.markForCheck();
    this.statusMessageTimeout = setTimeout(() => {
      this.statusMessage = null;
      this.statusMessageTimeout = null;
      this.cdr.markForCheck();
    }, 3000);
  }
}
