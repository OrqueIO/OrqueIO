import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MigrationDefinitionPickerComponent } from './migration-definition-picker.component';
import { MigrationProcessOption } from './migration-definition-picker.utils';
import { ProcessDefinition } from '../../../../services/process-definition.service';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const en: { [key: string]: string } = JSON.parse(
  readFileSync(join(__dirname, '../../../../../assets/i18n/en.json'), 'utf-8')
);

function translate(key: string, params?: { [key: string]: string }): string {
  let text = en[key] ?? key;
  for (const name of Object.keys(params || {})) {
    text = text.replace(new RegExp(`{{${name}}}`, 'g'), params![name]);
  }
  return text;
}

const PROCESSES: MigrationProcessOption[] = [
  { key: 'invoiceProcess', name: 'Invoice Approval', versionCount: 1, runningInstances: 0 },
  { key: 'orderProcess', name: 'Order Handling', versionCount: 3, runningInstances: 4 },
  { key: 'shipping', name: 'Shipping', versionCount: 2, runningInstances: 1 }
];

const ORDER_VERSIONS: ProcessDefinition[] = [3, 2, 1].map(version => ({
  id: `orderProcess:${version}`, key: 'orderProcess', name: 'Order Handling', version, deploymentId: 'd', suspended: false
}));

describe('MigrationDefinitionPickerComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<MigrationDefinitionPickerComponent>;
  let component: MigrationDefinitionPickerComponent;
  let keyChanges: string[];
  let versionChanges: number[];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MigrationDefinitionPickerComponent],
      providers: [TranslateService]
    }).compileComponents();
    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
  });

  afterEach(() => {
    fixture?.nativeElement.remove();
  });

  function create(inputs: Partial<{
    side: 'source' | 'target'; selectedKey: string; versions: ProcessDefinition[];
    selectedVersion: number | null; sourceKey: string; processes: MigrationProcessOption[];
  }> = {}): void {
    fixture = TestBed.createComponent(MigrationDefinitionPickerComponent);
    component = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement);
    fixture.componentRef.setInput('side', inputs.side ?? 'source');
    fixture.componentRef.setInput('processes', inputs.processes ?? PROCESSES);
    fixture.componentRef.setInput('selectedKey', inputs.selectedKey ?? '');
    fixture.componentRef.setInput('versions', inputs.versions ?? []);
    fixture.componentRef.setInput('selectedVersion', inputs.selectedVersion ?? null);
    fixture.componentRef.setInput('sourceKey', inputs.sourceKey ?? '');
    keyChanges = [];
    versionChanges = [];
    component.keyChange.subscribe(key => keyChanges.push(key));
    component.versionChange.subscribe(version => versionChanges.push(version));
    fixture.detectChanges();
  }

  const el = (): HTMLElement => fixture.nativeElement;
  const q = (testId: string): HTMLElement | null => el().querySelector(`[data-testid="${testId}"]`);
  const qa = (testId: string): HTMLElement[] => Array.from(el().querySelectorAll(`[data-testid="${testId}"]`));
  const text = (node: Element | null): string => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const trigger = (): HTMLButtonElement => q('process-trigger') as HTMLButtonElement;
  const search = (): HTMLInputElement => q('process-search') as HTMLInputElement;
  const optionNames = (): string[] => qa('process-option-name').map(text);

  function openList(): void {
    trigger().click();
    fixture.detectChanges();
  }

  function type(value: string): void {
    search().value = value;
    search().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function key(target: HTMLElement, keyName: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  }

  describe('process selector button', () => {
    it('empty: search icon, "Search or select a process" and a chevron, with the combobox role', () => {
      create();
      expect(text(trigger())).toBe('Search or select a process');
      expect(trigger().querySelector('.trigger-search-icon')).not.toBeNull();
      expect(trigger().querySelector('.trigger-chevron')).not.toBeNull();
      expect(trigger().id).toBe('sourceKey');
      expect(trigger().getAttribute('role')).toBe('combobox');
      expect(trigger().getAttribute('aria-haspopup')).toBe('listbox');
      expect(trigger().getAttribute('aria-expanded')).toBe('false');
      expect(trigger().getAttribute('aria-label')).toBe('Source process');
    });

    it('filled: process icon and the process NAME only (no technical key)', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      expect(text(q('process-trigger-name'))).toBe('Order Handling');
      expect(text(trigger())).not.toContain('orderProcess');
      expect(trigger().querySelector('.process-icon')).not.toBeNull();
      expect(trigger().querySelector('.trigger-search-icon')).toBeNull();
    });

    it('shows the SOURCE / TARGET label and uses the side for the ids', () => {
      create({ side: 'target' });
      expect(text(el().querySelector('.picker-label'))).toBe('Target');
      expect(trigger().id).toBe('targetKey');
      expect((q('version-trigger') as HTMLElement).id).toBe('targetVersion');
    });
  });

  describe('process list', () => {
    it('opens under the button with the search field focused, the counter and the keyboard hint', () => {
      create();
      openList();
      expect(trigger().getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(search());
      expect(text(q('process-count'))).toBe('3 of 3');
      expect(text(el().querySelector('.popup-footer'))).toBe('↑ ↓ to navigate · Enter to select · Esc to close');
      const listbox = q('process-listbox')!;
      expect(listbox.getAttribute('role')).toBe('listbox');
      expect(trigger().getAttribute('aria-controls')).toBe(listbox.id);
      expect(search().getAttribute('aria-controls')).toBe(listbox.id);
    });

    it('each row: name only, "N versions" and "N running", check on the selected process', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      openList();
      const rows = qa('process-option');
      expect(rows.map(r => r.getAttribute('role'))).toEqual(['option', 'option', 'option']);
      expect(optionNames()).toEqual(['Invoice Approval', 'Order Handling', 'Shipping']);
      expect(rows.map(r => text(r.querySelector('[data-testid="process-option-versions"]'))))
        .toEqual(['1 version', '3 versions', '2 versions']);
      expect(rows.map(r => text(r.querySelector('[data-testid="process-option-running"]'))))
        .toEqual(['0 running', '4 running', '1 running']);
      expect(rows.some(r => text(r).includes('orderProcess'))).toBe(false);
      expect(rows.map(r => r.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
      expect(rows[1].querySelector('.option-check fa-icon')).not.toBeNull();
      expect(rows[0].querySelector('.option-check fa-icon')).toBeNull();
      // The selected process is the active row when the list opens.
      expect(rows[1].classList.contains('active')).toBe(true);
      expect(search().getAttribute('aria-activedescendant')).toBe(rows[1].id);
    });

    it('searches without case on the name, highlights the match and updates the counter', () => {
      create();
      openList();
      type('HAND');
      expect(optionNames()).toEqual(['Order Handling']);
      expect(text(q('process-count'))).toBe('1 of 3');
      const marks = Array.from(el().querySelectorAll('[data-testid="process-option-name"] mark')).map(text);
      expect(marks).toEqual(['Hand']);
    });

    it('also searches on the key, without highlighting the name', () => {
      create();
      openList();
      type('invoiceproc');
      expect(optionNames()).toEqual(['Invoice Approval']);
      expect(el().querySelector('[data-testid="process-option-name"] mark')).toBeNull();
    });

    it('no result: "No process matches "<text>""', () => {
      create();
      openList();
      type('  zzz ');
      expect(qa('process-option')).toHaveLength(0);
      expect(text(q('process-no-match'))).toBe('No process matches "zzz"');
      expect(text(q('process-count'))).toBe('0 of 3');
      expect(search().getAttribute('aria-activedescendant')).toBeNull();
    });

    it('quick filters: All and With running instances on the source, plus Same as source on the target', () => {
      create();
      openList();
      expect(q('filter-all')).not.toBeNull();
      expect(q('filter-running')).not.toBeNull();
      expect(q('filter-same')).toBeNull();
      expect(q('filter-all')!.getAttribute('aria-pressed')).toBe('true');

      (q('filter-running') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(optionNames()).toEqual(['Order Handling', 'Shipping']);
      expect(q('filter-running')!.getAttribute('aria-pressed')).toBe('true');
      expect(text(q('process-count'))).toBe('2 of 3');

      (q('filter-all') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(optionNames()).toHaveLength(3);
    });

    it('"Same as source" on the target shows the source process only, and is disabled without source', () => {
      create({ side: 'target', sourceKey: 'shipping' });
      openList();
      (q('filter-same') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(optionNames()).toEqual(['Shipping']);

      fixture.componentRef.setInput('sourceKey', '');
      fixture.detectChanges();
      expect((q('filter-same') as HTMLButtonElement).disabled).toBe(true);
    });

    it('the list scrolls inside itself (max height on the list, not on the page)', () => {
      create();
      openList();
      expect(q('process-listbox')!.classList.contains('popup-list')).toBe(true);
    });

    it('keyboard: arrows move the active row, Enter selects it and gives the focus back to the button', () => {
      create();
      openList();
      const rows = (): HTMLElement[] => qa('process-option');
      expect(search().getAttribute('aria-activedescendant')).toBe(rows()[0].id);

      key(search(), 'ArrowDown');
      expect(rows()[1].classList.contains('active')).toBe(true);
      expect(search().getAttribute('aria-activedescendant')).toBe(rows()[1].id);
      key(search(), 'ArrowDown');
      key(search(), 'ArrowDown');
      expect(search().getAttribute('aria-activedescendant')).toBe(rows()[2].id);
      key(search(), 'ArrowUp');
      expect(search().getAttribute('aria-activedescendant')).toBe(rows()[1].id);

      const event = key(search(), 'Enter');
      expect(event.defaultPrevented).toBe(true);
      expect(keyChanges).toEqual(['orderProcess']);
      expect(q('process-popup')).toBeNull();
      expect(trigger().getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger());
    });

    it('keyboard: ArrowDown on the button opens the list', () => {
      create();
      key(trigger(), 'ArrowDown');
      expect(q('process-popup')).not.toBeNull();
      expect(document.activeElement).toBe(search());
    });

    it('Escape closes the list without selecting and gives the focus back to the button', () => {
      create();
      openList();
      key(search(), 'ArrowDown');
      key(search(), 'Escape');
      expect(q('process-popup')).toBeNull();
      expect(keyChanges).toEqual([]);
      expect(document.activeElement).toBe(trigger());
    });

    it('a click outside closes the list and gives the focus back to the button', () => {
      create();
      openList();
      document.body.click();
      fixture.detectChanges();
      expect(q('process-popup')).toBeNull();
      expect(document.activeElement).toBe(trigger());
    });

    it('a click on a row selects the process; the current process is not emitted again', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      openList();
      qa('process-option')[2].click();
      fixture.detectChanges();
      expect(keyChanges).toEqual(['shipping']);
      expect(q('process-popup')).toBeNull();

      openList();
      qa('process-option')[1].click();
      fixture.detectChanges();
      expect(keyChanges).toEqual(['shipping']);
    });

    it('reopening resets the search and the filter', () => {
      create();
      openList();
      type('ship');
      (q('filter-running') as HTMLButtonElement).click();
      fixture.detectChanges();
      key(search(), 'Escape');
      openList();
      expect(search().value).toBe('');
      expect(q('filter-all')!.getAttribute('aria-pressed')).toBe('true');
      expect(optionNames()).toHaveLength(3);
    });
  });

  describe('version selector', () => {
    const versionTrigger = (): HTMLButtonElement => q('version-trigger') as HTMLButtonElement;

    it('is disabled while no process is chosen', () => {
      create();
      expect(versionTrigger().disabled).toBe(true);
      expect(text(versionTrigger())).toBe('Version');
    });

    it('shows "vN" with the "latest" badge for the latest version, and no instance count', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      expect(versionTrigger().disabled).toBe(false);
      expect(text(q('version-trigger-value'))).toBe('v3');
      expect(text(q('version-latest-badge'))).toBe('latest');
      expect(versionTrigger().querySelectorAll('.trigger-text, .latest-badge')).toHaveLength(2);
    });

    it('no "latest" badge for an older version', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 2 });
      expect(text(q('version-trigger-value'))).toBe('v2');
      expect(q('version-latest-badge')).toBeNull();
    });

    it('lists the versions with the badge on the latest one and selects a version on click', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      versionTrigger().click();
      fixture.detectChanges();
      expect(versionTrigger().getAttribute('aria-expanded')).toBe('true');
      const options = qa('version-option');
      expect(options.map(o => text(o.querySelector('.option-name')))).toEqual(['v3', 'v2', 'v1']);
      expect(options.map(o => text(o.querySelector('.latest-badge')))).toEqual(['latest', '', '']);
      expect(options.map(o => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);

      options[2].click();
      fixture.detectChanges();
      expect(versionChanges).toEqual([1]);
      expect(q('version-listbox')).toBeNull();
      expect(document.activeElement).toBe(versionTrigger());
    });

    it('keyboard: arrows, Home / End, Enter selects, Escape closes', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      versionTrigger().focus();
      key(versionTrigger(), 'ArrowDown');
      expect(q('version-listbox')).not.toBeNull();
      const options = (): HTMLElement[] => qa('version-option');
      expect(versionTrigger().getAttribute('aria-activedescendant')).toBe(options()[0].id);
      key(versionTrigger(), 'ArrowDown');
      expect(versionTrigger().getAttribute('aria-activedescendant')).toBe(options()[1].id);
      key(versionTrigger(), 'End');
      expect(versionTrigger().getAttribute('aria-activedescendant')).toBe(options()[2].id);
      key(versionTrigger(), 'Home');
      expect(versionTrigger().getAttribute('aria-activedescendant')).toBe(options()[0].id);
      key(versionTrigger(), 'Escape');
      expect(q('version-listbox')).toBeNull();
      expect(versionChanges).toEqual([]);

      key(versionTrigger(), 'ArrowDown');
      key(versionTrigger(), 'ArrowDown');
      key(versionTrigger(), 'Enter');
      expect(versionChanges).toEqual([2]);
      expect(q('version-listbox')).toBeNull();
    });

    it('a click outside closes the version list', () => {
      create({ selectedKey: 'orderProcess', versions: ORDER_VERSIONS, selectedVersion: 3 });
      versionTrigger().click();
      fixture.detectChanges();
      document.body.click();
      fixture.detectChanges();
      expect(q('version-listbox')).toBeNull();
    });
  });
});
