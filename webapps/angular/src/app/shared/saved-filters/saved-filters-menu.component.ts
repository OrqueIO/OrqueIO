import {
  Component, ChangeDetectionStrategy, output, input, signal, computed, inject, HostListener
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faTrash } from '@fortawesome/free-solid-svg-icons';

import { TranslatePipe } from '../../i18n/translate.pipe';
import { TranslateService } from '../../i18n/translate.service';
import { MultiValueFilter } from '../../services/cockpit.service';
import {
  CRITERION_LABEL_KEYS, STATE_LABEL_KEYS, SavedFilterScreen, UnsupportedCriterion, toScreenCriteria
} from './saved-filter-criteria';
import { SavedFilter, SavedFiltersStore, sameFilterName } from './saved-filters.store';

export type { SavedFilter } from './saved-filters.store';

export interface AppliedSavedFilter {
  filter: SavedFilter;
  criteria: MultiValueFilter[];
  variableNamesIgnoreCase: boolean;
  variableValuesIgnoreCase: boolean;
}

interface SavedFilterRow {
  filter: SavedFilter;
  available: boolean;
  unavailableReason: string | null;
}

@Component({
  selector: 'app-saved-filters-menu',
  standalone: true,
  imports: [CommonModule, FormsModule, FontAwesomeModule, TranslatePipe],
  templateUrl: './saved-filters-menu.component.html',
  styleUrl: './saved-filters-menu.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SavedFiltersMenuComponent {
  private translateService = inject(TranslateService);
  private store = inject(SavedFiltersStore);

  readonly screen = input.required<SavedFilterScreen>();
  readonly currentCriteria = input.required<MultiValueFilter[]>();
  readonly variableNamesIgnoreCase = input(false);
  readonly variableValuesIgnoreCase = input(false);
  readonly processDefinitionId = input<string | null>(null);

  readonly close = output<void>();
  readonly filterSaved = output<SavedFilter>();
  readonly filterLoaded = output<AppliedSavedFilter>();
  readonly filterDeleted = output<SavedFilter>();

  readonly faTrash = faTrash;

  readonly filterNameInput = signal('');
  readonly filterToDelete = signal<SavedFilter | null>(null);
  readonly filterToReplace = signal<string | null>(null);

  readonly savedFilters = this.store.filters;

  readonly filterCount = computed(() => this.savedFilters().length);

  readonly rows = computed<SavedFilterRow[]>(() => {
    const screen = this.screen();
    return this.savedFilters().map(filter => {
      const { unsupported } = toScreenCriteria(filter.criteria, screen);
      return {
        filter,
        available: unsupported.length === 0,
        unavailableReason: unsupported.length === 0
          ? null
          : this.translateService.instant('savedFilters.unavailableHere', {
            criteria: this.describeUnsupported(unsupported)
          })
      };
    });
  });

  constructor() {
    this.store.reload();
  }

  isSaveDisabled(): boolean {
    return !this.filterNameInput().trim();
  }

  onNameInput(value: string): void {
    this.filterNameInput.set(value);
    this.filterToReplace.set(null);
  }

  saveFilter(): void {
    this.save(false);
  }

  confirmReplace(): void {
    this.save(true);
  }

  cancelReplace(): void {
    this.filterToReplace.set(null);
  }

  private save(replace: boolean): void {
    const name = this.filterNameInput().trim();
    if (!name) {
      return;
    }

    const result = this.store.save({
      name,
      criteria: this.currentCriteria(),
      variableNamesIgnoreCase: this.variableNamesIgnoreCase(),
      variableValuesIgnoreCase: this.variableValuesIgnoreCase(),
      savedFrom: this.screen(),
      processDefinitionId: this.processDefinitionId() ?? undefined
    }, replace);

    if (result === 'exists') {
      this.filterToReplace.set(this.store.find(name)?.name ?? name);
      return;
    }
    this.filterToReplace.set(null);
    if (result === 'failed') {
      return;
    }

    this.filterNameInput.set('');
    const saved = this.store.find(name);
    if (saved) {
      this.filterSaved.emit(saved);
    }
  }

  loadFilter(row: SavedFilterRow): void {
    if (!row.available) {
      return;
    }
    const { criteria } = toScreenCriteria(row.filter.criteria, this.screen());
    this.filterLoaded.emit({
      filter: row.filter,
      criteria,
      variableNamesIgnoreCase: row.filter.variableNamesIgnoreCase === true,
      variableValuesIgnoreCase: row.filter.variableValuesIgnoreCase === true
    });
  }

  showDeleteConfirmation(filter: SavedFilter, event: Event): void {
    event.stopPropagation();
    this.filterToDelete.set(filter);
  }

  cancelDelete(): void {
    this.filterToDelete.set(null);
  }

  confirmDelete(): void {
    const filter = this.filterToDelete();
    if (!filter) return;

    this.store.delete(filter.name);
    this.filterToDelete.set(null);
    this.filterDeleted.emit(filter);
  }

  isPendingDelete(filter: SavedFilter): boolean {
    const pending = this.filterToDelete();
    return pending !== null && sameFilterName(pending.name, filter.name);
  }

  onEscape(): void {
    if (this.filterToDelete()) {
      this.cancelDelete();
    } else if (this.filterToReplace()) {
      this.cancelReplace();
    } else {
      this.close.emit();
    }
  }

  @HostListener('document:keydown.escape')
  onDocumentEscape(): void {
    this.onEscape();
  }

  private describeUnsupported(unsupported: UnsupportedCriterion[]): string {
    const t = (key: string) => this.translateService.instant(key);
    return unsupported.map(item => {
      const labelKey = CRITERION_LABEL_KEYS[item.field];
      const label = labelKey ? t(labelKey) : item.field;
      if (!item.values || item.values.length === 0) {
        return label;
      }
      const values = item.values.map(v => {
        const key = STATE_LABEL_KEYS[v as keyof typeof STATE_LABEL_KEYS];
        return key ? t(key) : v;
      });
      return `${label} (${values.join(', ')})`;
    }).join(', ');
  }
}
