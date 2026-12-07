/**
 * Regression tests for the active state of the Processes screens navigation.
 *
 * The Definitions / Search Instances / Migration tab bar was replaced by a breadcrumb: the
 * "Processes" dropdown of the navbar is now the only place that shows which of the three
 * screens is open. These tests check the real navbar with the real cockpit menu.
 *
 * Original bug (tab bar): {exact: true} maps to {paths: 'exact', queryParams: 'exact', ...}, so
 * the Search entry lost its active state as soon as syncCriteriaToUrl() added ?criteria=... to
 * the URL. The same must hold for the dropdown entries.
 */
import 'zone.js';
import 'zone.js/testing';
import { Component, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DomSanitizer } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NavbarComponent, NavMenuItem } from '../../../shared/navbar/navbar';
import { COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS } from '../../../shared/cockpit-menu';
import { NavMenuService } from '../../../services/nav-menu.service';
import { NavActionsService } from '../../../services/nav-actions.service';
import { AuthService } from '../../../services/auth';
import { TranslateService } from '../../../i18n/translate.service';
import { initTestEnvironment } from '../../../testing/test-utils';

@Component({
  selector: 'app-test-processes-page',
  standalone: true,
  imports: [NavbarComponent],
  template: `<app-navbar></app-navbar>`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
class TestProcessesPageComponent {}

const ENTRIES = {
  definitions: 'cockpit.processes.tabs.definitions',
  search: 'cockpit.processes.tabs.searchInstances',
  migration: 'cockpit.processes.tabs.migration'
};

describe('Processes navigation active state (navbar "Processes" dropdown)', () => {
  beforeAll(() => { initTestEnvironment(); });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'cockpit/processes/definitions', component: TestProcessesPageComponent },
          { path: 'cockpit/processes/search', component: TestProcessesPageComponent },
          { path: 'cockpit/processes/migration', component: TestProcessesPageComponent }
        ]),
        { provide: TranslateService, useValue: { currentLang$: new BehaviorSubject('en'), instant: (key: string) => key, setLanguage: () => {} } },
        { provide: AuthService, useValue: { authentication$: new BehaviorSubject<any>(null) } },
        {
          provide: NavMenuService,
          useValue: {
            menuItems$: new BehaviorSubject<NavMenuItem[]>(COCKPIT_MENU_ITEMS),
            moreMenuItems$: new BehaviorSubject<NavMenuItem[]>(COCKPIT_MORE_MENU_ITEMS)
          }
        },
        { provide: NavActionsService, useValue: { actions$: new BehaviorSubject<any[]>([]) } },
        { provide: DomSanitizer, useValue: { bypassSecurityTrustHtml: (s: string) => s } }
      ]
    }).compileComponents();
  });

  /** Opens the Processes dropdown and returns its entries by label key. */
  async function openDropdown(harness: RouterTestingHarness): Promise<Record<string, HTMLElement>> {
    const root = harness.routeNativeElement!;
    (root.querySelector('.sub-dropdown .sub-chevron-btn') as HTMLButtonElement).click();
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const entries: Record<string, HTMLElement> = {};
    for (const link of Array.from(root.querySelectorAll('.sub-dropdown .more-menu-item')) as HTMLElement[]) {
      entries[(link.textContent ?? '').trim()] = link;
    }
    return entries;
  }

  function activeEntries(entries: Record<string, HTMLElement>): string[] {
    return Object.keys(entries).filter(label => entries[label].classList.contains('active'));
  }

  function processesGroupActive(harness: RouterTestingHarness): boolean {
    return harness.routeNativeElement!.querySelector('.sub-dropdown')!.classList.contains('active-group');
  }

  it('lists Definitions, Search Instances and Migration', async () => {
    const harness = await RouterTestingHarness.create('/cockpit/processes/definitions');
    expect(Object.keys(await openDropdown(harness))).toEqual([ENTRIES.definitions, ENTRIES.search, ENTRIES.migration]);
  });

  it('direct URL /cockpit/processes/definitions: Definitions is the only active entry', async () => {
    const harness = await RouterTestingHarness.create('/cockpit/processes/definitions');
    expect(activeEntries(await openDropdown(harness))).toEqual([ENTRIES.definitions]);
    expect(processesGroupActive(harness)).toBe(true);
  });

  it('direct URL /cockpit/processes/search: Search Instances is the only active entry', async () => {
    const harness = await RouterTestingHarness.create('/cockpit/processes/search');
    expect(activeEntries(await openDropdown(harness))).toEqual([ENTRIES.search]);
    expect(processesGroupActive(harness)).toBe(true);
  });

  it('direct URL /cockpit/processes/migration: Migration is the only active entry', async () => {
    const harness = await RouterTestingHarness.create('/cockpit/processes/migration');
    expect(activeEntries(await openDropdown(harness))).toEqual([ENTRIES.migration]);
    expect(processesGroupActive(harness)).toBe(true);
  });

  it('navigating from Definitions to Search Instances moves the active entry', async () => {
    const harness = await RouterTestingHarness.create('/cockpit/processes/definitions');
    await harness.navigateByUrl('/cockpit/processes/search');
    expect(activeEntries(await openDropdown(harness))).toEqual([ENTRIES.search]);
  });

  it('/cockpit/processes/search with ?criteria=...: Search Instances stays active (regression)', async () => {
    const harness = await RouterTestingHarness.create(
      '/cockpit/processes/search?criteria=%5B%7B%22field%22%3A%22businessKey%22%7D%5D'
    );
    expect(activeEntries(await openDropdown(harness))).toEqual([ENTRIES.search]);
    expect(processesGroupActive(harness)).toBe(true);
  });

  it('/cockpit/processes/migration opened from an entry point (?source=...&target=...): Migration stays active', async () => {
    const harness = await RouterTestingHarness.create(
      '/cockpit/processes/migration?source=order:1:a&target=order:3:b&from=process'
    );
    expect(activeEntries(await openDropdown(harness))).toEqual([ENTRIES.migration]);
  });
});
