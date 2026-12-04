import { Injectable, Injector, inject, signal } from '@angular/core';

import { AuthService } from '../../services/auth';
import { environment } from '../../../environments/environment';
import { CommonCriterion, SavedFilterScreen, toCommonCriteria } from './saved-filter-criteria';

export const LEGACY_SAVED_FILTERS_KEY = 'cockpit-saved-filters';

export const SAVED_FILTERS_KEY_PREFIX = 'cockpit-saved-filters';

const STORAGE_VERSION = 2;

export interface SavedFilter {
  name: string;
  criteria: CommonCriterion[];
  variableNamesIgnoreCase?: boolean;
  variableValuesIgnoreCase?: boolean;
  savedFrom?: SavedFilterScreen;
  processDefinitionId?: string;
  savedAt: string;
}

export interface SaveFilterRequest {
  name: string;
  criteria: readonly CommonCriterion[];
  variableNamesIgnoreCase?: boolean;
  variableValuesIgnoreCase?: boolean;
  savedFrom: SavedFilterScreen;
  processDefinitionId?: string;
}

export type SaveFilterResult = 'saved' | 'replaced' | 'exists' | 'failed';

interface StoredFilters {
  version: number;
  filters: SavedFilter[];
}

export function savedFiltersKey(engine: string, userId: string): string {
  return `${SAVED_FILTERS_KEY_PREFIX}:${engine}:${userId}`;
}

export function sameFilterName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}


@Injectable({ providedIn: 'root' })
export class SavedFiltersStore {
  private injector = inject(Injector);

  readonly filters = signal<SavedFilter[]>([]);

  constructor() {
    try {
      window.addEventListener('storage', event => {
        if (event.key === null || event.key === this.storageKey()) {
          this.reload();
        }
      });
    } catch {
    }
  }

  currentUserId(): string | null {
    try {
      return this.injector.get(AuthService, null)?.currentAuthentication?.name || null;
    } catch {
      return null;
    }
  }

  currentEngine(): string {
    return environment.defaultEngine || 'default';
  }

  storageKey(): string | null {
    const userId = this.currentUserId();
    return userId ? savedFiltersKey(this.currentEngine(), userId) : null;
  }

  reload(): SavedFilter[] {
    const key = this.storageKey();
    const filters = key ? this.read(key) : [];
    this.filters.set(filters);
    return filters;
  }

  find(name: string): SavedFilter | undefined {
    return this.filters().find(f => sameFilterName(f.name, name));
  }

  save(request: SaveFilterRequest, replace = false): SaveFilterResult {
    const key = this.storageKey();
    const name = request.name.trim();
    if (!key || !name) {
      return 'failed';
    }

    const filters = this.read(key);
    const index = filters.findIndex(f => sameFilterName(f.name, name));
    if (index >= 0 && !replace) {
      this.filters.set(filters);
      return 'exists';
    }

    const filter: SavedFilter = {
      name,
      criteria: toCommonCriteria(request.criteria),
      ...(request.variableNamesIgnoreCase ? { variableNamesIgnoreCase: true } : {}),
      ...(request.variableValuesIgnoreCase ? { variableValuesIgnoreCase: true } : {}),
      savedFrom: request.savedFrom,
      ...(request.processDefinitionId ? { processDefinitionId: request.processDefinitionId } : {}),
      savedAt: new Date().toISOString()
    };

    const next = [...filters];
    if (index >= 0) {
      next[index] = filter;
    } else {
      next.push(filter);
    }
    if (!this.write(key, next)) {
      return 'failed';
    }
    this.filters.set(next);
    return index >= 0 ? 'replaced' : 'saved';
  }

  delete(name: string): boolean {
    const key = this.storageKey();
    if (!key) {
      return false;
    }
    const next = this.read(key).filter(f => !sameFilterName(f.name, name));
    if (!this.write(key, next)) {
      return false;
    }
    this.filters.set(next);
    return true;
  }

  private read(key: string): SavedFilter[] {
    let raw: string | null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      return [];
    }
    if (raw === null) {
      return this.takeOverLegacyFilters(key);
    }
    return parseFilters(raw) ?? [];
  }

  private takeOverLegacyFilters(key: string): SavedFilter[] {
    let legacyRaw: string | null;
    try {
      legacyRaw = localStorage.getItem(LEGACY_SAVED_FILTERS_KEY);
    } catch {
      return [];
    }
    if (legacyRaw === null) {
      return [];
    }
    const legacy = parseFilters(legacyRaw);
    if (legacy === null) {
      return [];
    }

    const filters: SavedFilter[] = [];
    for (const filter of legacy) {
      const index = filters.findIndex(f => sameFilterName(f.name, filter.name));
      if (index >= 0) {
        filters[index] = filter;
      } else {
        filters.push(filter);
      }
    }

    if (!this.write(key, filters)) {
      return filters;
    }
    try {
      localStorage.removeItem(LEGACY_SAVED_FILTERS_KEY);
    } catch {
    }
    return filters;
  }

  private write(key: string, filters: SavedFilter[]): boolean {
    try {
      const stored: StoredFilters = { version: STORAGE_VERSION, filters };
      localStorage.setItem(key, JSON.stringify(stored));
      return true;
    } catch {
      return false;
    }
  }
}

function parseFilters(raw: string): SavedFilter[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray((parsed as StoredFilters).filters))
      ? (parsed as StoredFilters).filters
      : null;
  if (list === null) {
    return null;
  }

  return list
    .filter((f: any) => f && typeof f.name === 'string' && f.name.trim() && Array.isArray(f.criteria))
    .map((f: any): SavedFilter => ({
      name: f.name.trim(),
      criteria: toCommonCriteria(f.criteria),
      ...(f.variableNamesIgnoreCase === true ? { variableNamesIgnoreCase: true } : {}),
      ...(f.variableValuesIgnoreCase === true ? { variableValuesIgnoreCase: true } : {}),
      ...(f.savedFrom === 'search' || f.savedFrom === 'migration' ? { savedFrom: f.savedFrom } : {}),
      ...(typeof f.processDefinitionId === 'string' ? { processDefinitionId: f.processDefinitionId } : {}),
      savedAt: typeof f.savedAt === 'string' ? f.savedAt : new Date(0).toISOString()
    }));
}
