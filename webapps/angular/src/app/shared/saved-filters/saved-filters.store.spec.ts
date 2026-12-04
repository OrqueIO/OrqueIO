import 'zone.js';
import 'zone.js/testing';
import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { AuthService } from '../../services/auth';
import { initTestEnvironment } from '../../testing/test-utils';
import { LEGACY_SAVED_FILTERS_KEY, SavedFiltersStore } from './saved-filters.store';

/**
 * Storage of the saved filters: one list per user and per engine
 * (cockpit-saved-filters:<engine>:<userId>), shared by every screen that has the menu.
 */
describe('SavedFiltersStore', () => {
  beforeAll(() => { initTestEnvironment(); });

  const auth: { currentAuthentication: { name: string } | null } = { currentAuthentication: { name: 'alice' } };
  const ALICE = 'cockpit-saved-filters:default:alice';
  const BOB = 'cockpit-saved-filters:default:bob';
  let store: SavedFiltersStore;

  const login = (name: string | null) => {
    auth.currentAuthentication = name ? { name } : null;
  };
  const stored = (key: string) => JSON.parse(localStorage.getItem(key)!);

  beforeEach(() => {
    localStorage.clear();
    login('alice');
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: auth }] });
    store = TestBed.inject(SavedFiltersStore);
  });

  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('the key is per engine and per user', () => {
    expect(store.storageKey()).toBe(ALICE);
    login('bob');
    expect(store.storageKey()).toBe(BOB);
  });

  describe('taking over the filters of the old key cockpit-saved-filters', () => {
    const legacy = [
      { name: 'Gold', criteria: [{ field: 'businessKey', values: ['GOLD'] }, { field: 'stateActive', values: [] }], processDefinitionId: 'pd:1', savedAt: '2026-11-30T10:00:00.000Z' },
      { name: 'Broken', criteria: [{ field: 'stateSuspended', values: [] }], savedAt: '2026-11-30T11:00:00.000Z' }
    ];

    it('first load: every old filter is copied to the user key (common format), then the old key is removed', () => {
      localStorage.setItem(LEGACY_SAVED_FILTERS_KEY, JSON.stringify(legacy));

      const filters = store.reload();

      expect(filters.map(f => f.name)).toEqual(['Gold', 'Broken']);
      expect(filters[0].criteria).toEqual([
        { field: 'businessKey', values: ['GOLD'] }, { field: 'state', values: ['active'] }
      ]);
      expect(filters[0].processDefinitionId).toBe('pd:1');
      expect(filters[0].savedAt).toBe('2026-11-30T10:00:00.000Z');
      expect(stored(ALICE)).toEqual({ version: 2, filters });
      expect(localStorage.getItem(LEGACY_SAVED_FILTERS_KEY)).toBeNull();
    });

    it('the other users of the browser do not get them', () => {
      localStorage.setItem(LEGACY_SAVED_FILTERS_KEY, JSON.stringify(legacy));
      store.reload();

      login('bob');
      expect(store.reload()).toEqual([]);
      login('alice');
      expect(store.reload().map(f => f.name)).toEqual(['Gold', 'Broken']);
    });

    it('an unreadable old value is left as it is (nothing lost)', () => {
      localStorage.setItem(LEGACY_SAVED_FILTERS_KEY, 'not json');
      expect(store.reload()).toEqual([]);
      expect(localStorage.getItem(LEGACY_SAVED_FILTERS_KEY)).toBe('not json');
      expect(localStorage.getItem(ALICE)).toBeNull();
    });

    it('the old key is kept when the new list cannot be written', () => {
      localStorage.setItem(LEGACY_SAVED_FILTERS_KEY, JSON.stringify(legacy));
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new Error('quota'); };
      try {
        expect(store.reload().map(f => f.name)).toEqual(['Gold', 'Broken']);
      } finally {
        Storage.prototype.setItem = setItem;
      }
      expect(localStorage.getItem(LEGACY_SAVED_FILTERS_KEY)).toBe(JSON.stringify(legacy));
    });

    it('a user who already has a list keeps it; the old key is not merged into it', () => {
      localStorage.setItem(ALICE, JSON.stringify({ version: 2, filters: [{ name: 'Mine', criteria: [], savedAt: 'x' }] }));
      localStorage.setItem(LEGACY_SAVED_FILTERS_KEY, JSON.stringify(legacy));
      expect(store.reload().map(f => f.name)).toEqual(['Mine']);
    });
  });

  describe('two users of the same browser', () => {
    it('a filter saved by one user is not visible to the other', () => {
      expect(store.save({ name: 'Alice only', criteria: [{ field: 'businessKey', values: ['A'] }], savedFrom: 'search' })).toBe('saved');

      login('bob');
      expect(store.reload()).toEqual([]);
      expect(store.save({ name: 'Bob only', criteria: [], savedFrom: 'migration' })).toBe('saved');

      expect(stored(ALICE).filters.map((f: any) => f.name)).toEqual(['Alice only']);
      expect(stored(BOB).filters.map((f: any) => f.name)).toEqual(['Bob only']);
    });

    it('nothing is read or written while no user is logged in', () => {
      login(null);
      expect(store.storageKey()).toBeNull();
      expect(store.save({ name: 'x', criteria: [], savedFrom: 'search' })).toBe('failed');
      expect(localStorage.length).toBe(0);
    });
  });

  describe('unique names and replacement', () => {
    beforeEach(() => {
      store.save({ name: 'Gold', criteria: [{ field: 'businessKey', values: ['GOLD'] }], savedFrom: 'search' });
    });

    it('an existing name (whatever the case and spaces) is not replaced without confirmation', () => {
      expect(store.save({ name: '  gold ', criteria: [{ field: 'businessKey', values: ['OTHER'] }], savedFrom: 'migration' })).toBe('exists');
      expect(stored(ALICE).filters).toHaveLength(1);
      expect(stored(ALICE).filters[0].criteria).toEqual([{ field: 'businessKey', values: ['GOLD'] }]);
    });

    it('confirmed replacement keeps a single filter with the new criteria', () => {
      expect(store.save({ name: 'GOLD', criteria: [{ field: 'stateActive', values: [] }], savedFrom: 'migration' }, true)).toBe('replaced');
      expect(stored(ALICE).filters).toEqual([
        expect.objectContaining({ name: 'GOLD', criteria: [{ field: 'state', values: ['active'] }], savedFrom: 'migration' })
      ]);
    });
  });

  it('delete removes the filter from the single list (every screen)', () => {
    store.save({ name: 'A', criteria: [], savedFrom: 'search' });
    store.save({ name: 'B', criteria: [], savedFrom: 'migration' });

    expect(store.delete('a')).toBe(true);
    expect(store.filters().map(f => f.name)).toEqual(['B']);
    expect(stored(ALICE).filters.map((f: any) => f.name)).toEqual(['B']);
  });

  it('ignore-case options are stored with the filter', () => {
    store.save({ name: 'V', criteria: [], variableValuesIgnoreCase: true, savedFrom: 'search' });
    expect(store.find('v')).toEqual(expect.objectContaining({ variableValuesIgnoreCase: true }));
    expect(store.find('v')!.variableNamesIgnoreCase).toBeUndefined();
  });
});
