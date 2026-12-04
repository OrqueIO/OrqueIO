import { describe, it, expect, vi } from 'vitest';
import { of } from 'rxjs';
import { ProcessInstanceSearchComponent } from './process-instance-search';

/**
 * Non-regression of the Process Instance Search page size (own selector, [10, 20, 50, 100]):
 * the size becomes a number, page 1 is reloaded, the request uses maxResults = size and
 * firstResult = 0, the counters follow, and the selection is kept.
 * Pure logic through prototype.call(), without TestBed.
 */
describe('ProcessInstanceSearchComponent - page size (non-regression)', () => {
  const proto = ProcessInstanceSearchComponent.prototype as any;
  const getter = (name: string) =>
    Object.getOwnPropertyDescriptor(ProcessInstanceSearchComponent.prototype, name)!.get!;

  function stub(size: string | number) {
    return {
      searchPageSize: size,
      searchCurrentPage: 3,
      searchLoading: false,
      selectedInstanceIds: new Set(['pi-2', 'pi-25']),
      resetCursorState: vi.fn(),
      savePageSize: vi.fn(),
      loadSearchResults: vi.fn(),
      cdr: { markForCheck: vi.fn() }
    };
  }

  it.each([10, 20, 50, 100])('choosing %i reloads page 1 with that size', size => {
    const s = stub(String(size));
    proto.onSearchPageSizeChange.call(s);

    expect(s.searchPageSize).toBe(size);
    expect(s.searchCurrentPage).toBe(1);
    expect(s.resetCursorState).toHaveBeenCalled();
    expect(s.savePageSize).toHaveBeenCalled();
    expect(s.loadSearchResults).toHaveBeenCalledWith(false);
    expect([...s.selectedInstanceIds]).toEqual(['pi-2', 'pi-25']);
  });

  it.each([10, 20, 50, 100])('the request of page 1 uses firstResult=0 and maxResults=%i', size => {
    const searchProcessInstancesGlobal = vi.fn().mockReturnValue(of([]));
    const s = {
      searchCurrentPage: 1,
      searchPageSize: size,
      activePills: [],
      variableNamesIgnoreCase: false,
      variableValuesIgnoreCase: false,
      searchResultsCount: 0,
      cockpitService: {
        searchProcessInstancesGlobal,
        searchProcessInstancesGlobalCount: vi.fn().mockReturnValue(of(0))
      }
    };
    proto.buildOffsetSource.call(s, false);

    expect(searchProcessInstancesGlobal).toHaveBeenCalledWith([], false, false, 0, size);
  });

  it.each([[10, 4], [20, 2], [50, 1], [100, 1]])('size %i: %i page(s) and "Showing 1-y of 35"', (size, pages) => {
    const s = {
      searchPageSize: size,
      effectiveSearchCount: 35,
      searchCurrentPage: 1,
      isArbitraryMultiState: false,
      searchResultsCount: 35,
      searchResults: [{}]
    };
    expect(getter('searchTotalPages').call(s)).toBe(pages);
    expect(getter('searchStartIndex').call(s)).toBe(1);
    expect(getter('searchEndIndex').call(s)).toBe(Math.min(size, 35));
  });
});
