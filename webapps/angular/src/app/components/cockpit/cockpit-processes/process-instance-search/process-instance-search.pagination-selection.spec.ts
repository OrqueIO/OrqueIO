import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

import { ProcessInstanceSearchComponent } from './process-instance-search';
import { CockpitService, ProcessInstance } from '../../../../services/cockpit.service';
import { NavMenuService } from '../../../../services/nav-menu.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { SearchInstancesStateService } from '../../../../services/search-instances-state.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const PAGE_1_INSTANCES: ProcessInstance[] = Array.from({ length: 100 }, (_, i) => ({
  id: `inst-page1-${i + 1}`,
  processDefinitionId: 'proc:1:abc',
  processDefinitionKey: 'proc',
  startTime: `2024-01-01T${String(i).padStart(2, '0')}:00:00.000Z`,
  state: 'ACTIVE',
}));

const PAGE_2_INSTANCES: ProcessInstance[] = Array.from({ length: 100 }, (_, i) => ({
  id: `inst-page2-${i + 1}`,
  processDefinitionId: 'proc:1:abc',
  processDefinitionKey: 'proc',
  startTime: `2024-01-02T${String(i).padStart(2, '0')}:00:00.000Z`,
  state: 'ACTIVE',
}));

const TEST_TRANSLATIONS: Record<string, string> = {
  'cockpit.processes.search.selectAllRows': 'Select all {{count}} rows',
  'cockpit.batchOps.selectedCount': '{{count}} instance(s) selected',
};

initTestEnvironment();

describe('ProcessInstanceSearchComponent - Pagination Selection Bug #117', () => {
  let component: ProcessInstanceSearchComponent;
  let fixture: ComponentFixture<ProcessInstanceSearchComponent>;
  let cockpitService: CockpitService;

  beforeEach(async () => {
    sessionStorage.clear();

    const mockCockpitService = {
      getProcessDefinitions: vi.fn().mockReturnValue(of([])),
      searchProcessInstancesGlobal: vi.fn((filters, vnIgnoreCase, vvIgnoreCase, firstResult, maxResults) => {
        // Simulate pagination: return different data based on offset
        if (firstResult === 0) {
          return of(PAGE_1_INSTANCES.slice(0, maxResults));
        } else if (firstResult === 100) {
          return of(PAGE_2_INSTANCES.slice(0, maxResults));
        }
        return of([]);
      }),
      searchProcessInstancesGlobalCount: vi.fn().mockReturnValue(of(1530)), // Total 1530 instances
    };

    const mockNavMenuService = {
      setMenuItems: vi.fn(),
      clearMenuItems: vi.fn(),
    };

    const mockTranslateService = {
      instant: vi.fn((key: string, params?: Record<string, unknown>) => {
        let result = TEST_TRANSLATIONS[key] || key;
        if (params) {
          Object.entries(params).forEach(([k, v]) => {
            result = result.replace(new RegExp(`{{${k}}}`, 'g'), String(v));
          });
        }
        return result;
      }),
      currentLang: 'en',
      currentLang$: of('en'),
    };

    const mockActivatedRoute = {
      queryParams: of({}),
      snapshot: { queryParams: {} },
    };

    await TestBed.configureTestingModule({
      imports: [ProcessInstanceSearchComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: CockpitService, useValue: mockCockpitService },
        { provide: NavMenuService, useValue: mockNavMenuService },
        { provide: TranslateService, useValue: mockTranslateService },
        { provide: ActivatedRoute, useValue: mockActivatedRoute },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProcessInstanceSearchComponent);
    component = fixture.componentInstance;
    cockpitService = TestBed.inject(CockpitService);

    fixture.detectChanges();
  });

  afterEach(() => {
    fixture?.destroy();
    sessionStorage.clear();
  });

  describe('Bug reproduction: Selection across pages', () => {
    it('should preserve selection IDs when navigating to page 2 and back', async () => {
      // Setup: perform search to load page 1
      component.activePills = [{ field: 'state', values: ['ACTIVE'] }];
      component.searchPageSize = 100;
      component.executeSearch();

      await new Promise(resolve => setTimeout(resolve, 50)); // Wait for async search
      fixture.detectChanges();

      // Verify we're on page 1 with 100 results
      expect(component.searchResults.length).toBe(100);
      expect(component.searchCurrentPage).toBe(1);

      // Step 1: Select specific instances on page 1
      const selectedOnPage1 = ['inst-page1-5', 'inst-page1-10', 'inst-page1-50'];
      selectedOnPage1.forEach(id => {
        component.toggleInstanceSelection(id);
      });
      fixture.detectChanges();

      // Verify selection
      expect(component.selectedInstanceIds.size).toBe(3);
      expect(Array.from(component.selectedInstanceIds).sort()).toEqual(selectedOnPage1.sort());

      // Verify that the selected instances are marked as selected
      selectedOnPage1.forEach(id => {
        expect(component.isInstanceSelected(id)).toBe(true);
      });

      // Step 2: Navigate to page 2
      component.onSearchPageChange(2);
      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      // Verify we're on page 2 with different instances
      expect(component.searchCurrentPage).toBe(2);
      expect(component.searchResults.length).toBe(100);
      expect(component.searchResults[0].id).toBe('inst-page2-1');

      // BUG CHECK: Selection count should still be 3
      expect(component.selectedInstanceIds.size).toBe(3);
      expect(Array.from(component.selectedInstanceIds).sort()).toEqual(selectedOnPage1.sort());

      // BUG CHECK: The instances from page 1 should still be in selectedInstanceIds
      selectedOnPage1.forEach(id => {
        expect(component.selectedInstanceIds.has(id)).toBe(true);
      });

      // BUG CHECK: None of page 2 instances should be selected
      PAGE_2_INSTANCES.forEach(instance => {
        expect(component.isInstanceSelected(instance.id)).toBe(false);
      });

      // Step 3: Navigate back to page 1
      component.onSearchPageChange(1);
      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      // CRITICAL: Selection should be preserved
      expect(component.searchCurrentPage).toBe(1);
      expect(component.selectedInstanceIds.size).toBe(3);
      expect(Array.from(component.selectedInstanceIds).sort()).toEqual(selectedOnPage1.sort());

      // CRITICAL: The originally selected instances should still be selected
      selectedOnPage1.forEach(id => {
        expect(component.isInstanceSelected(id)).toBe(true);
      });

      // CRITICAL: Other instances on page 1 should NOT be selected
      const unselectedInstance = component.searchResults.find(r => !selectedOnPage1.includes(r.id));
      if (unselectedInstance) {
        expect(component.isInstanceSelected(unselectedInstance.id)).toBe(false);
      }
    });

    it('should handle "Select all" on page 1 correctly when navigating pages', async () => {
      // Setup
      component.activePills = [{ field: 'state', values: ['ACTIVE'] }];
      component.searchPageSize = 100;
      component.executeSearch();

      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      expect(component.searchResults.length).toBe(100);

      // Step 1: Click "Select all" on page 1
      component.toggleSelectAllInstances();
      fixture.detectChanges();

      // Verify: All 100 instances from page 1 are selected
      expect(component.selectedInstanceIds.size).toBe(100);
      PAGE_1_INSTANCES.forEach(instance => {
        expect(component.selectedInstanceIds.has(instance.id)).toBe(true);
      });

      // Step 2: Navigate to page 2
      component.onSearchPageChange(2);
      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      // CRITICAL: Selection count should still be 100 (from page 1)
      expect(component.selectedInstanceIds.size).toBe(100);

      // CRITICAL: Page 2 instances should NOT be selected
      PAGE_2_INSTANCES.forEach(instance => {
        expect(component.isInstanceSelected(instance.id)).toBe(false);
      });

      // Step 3: Navigate back to page 1
      component.onSearchPageChange(1);
      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      // CRITICAL: All page 1 instances should still be selected
      expect(component.selectedInstanceIds.size).toBe(100);
      PAGE_1_INSTANCES.forEach(instance => {
        expect(component.isInstanceSelected(instance.id)).toBe(true);
      });

      // CRITICAL: isAllInstancesSelected should be true
      expect(component.isAllInstancesSelected).toBe(true);
    });

    it('should send correct instance IDs when clicking batch operation after pagination', async () => {
      // Setup
      component.activePills = [{ field: 'state', values: ['ACTIVE'] }];
      component.searchPageSize = 100;
      component.executeSearch();

      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      // Select specific instances on page 1
      const selectedIds = ['inst-page1-1', 'inst-page1-5', 'inst-page1-99'];
      selectedIds.forEach(id => component.toggleInstanceSelection(id));

      // Navigate to page 2 and back
      component.onSearchPageChange(2);
      await new Promise(resolve => setTimeout(resolve, 50));
      component.onSearchPageChange(1);
      await new Promise(resolve => setTimeout(resolve, 50));
      fixture.detectChanges();

      // Verify the selection is correct for batch operations
      expect(component.selectedInstanceIds.size).toBe(3);
      expect(Array.from(component.selectedInstanceIds).sort()).toEqual(selectedIds.sort());

      // The batch operation payload should use selectedInstanceIds
      const payloadIds = Array.from(component.selectedInstanceIds);
      expect(payloadIds.sort()).toEqual(selectedIds.sort());
    });
  });
});
