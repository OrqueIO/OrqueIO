import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { of, Subject } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ProcessMigrationWizardComponent } from './process-migration-wizard.component';
import { CockpitService } from '../../../../services/cockpit.service';
import {
  ProcessDefinitionService, ProcessDefinition, ProcessDefinitionStatistics
} from '../../../../services/process-definition.service';
import { ProcessInstanceService } from '../../../../services/process-instance.service';
import { MigrationService } from '../../../../services/migration.service';
import { PermissionService } from '../../../../services/permission.service';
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

/**
 * Step 1 layout of the migration wizard: breadcrumb instead of the tabs and the title, the
 * Source / Target card with the searchable process lists, and the empty diagram states.
 * The selection must go through the existing wizard methods (versions, diagram, plan).
 */
describe('ProcessMigrationWizardComponent - step 1 layout', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessMigrationWizardComponent>;
  let component: ProcessMigrationWizardComponent;
  let processDefinitionService: any;
  let migrationService: any;
  let queryParams: Record<string, string>;

  const defs: ProcessDefinition[] = [
    { id: 'pd1:1', key: 'OrderProcess', name: 'Order Process', version: 1, deploymentId: 'dep1', suspended: false },
    { id: 'pd1:2', key: 'OrderProcess', name: 'Order Process', version: 2, deploymentId: 'dep2', suspended: false },
    { id: 'pd1:3', key: 'OrderProcess', name: 'Order Process', version: 3, deploymentId: 'dep4', suspended: false },
    { id: 'pd2:1', key: 'InvoiceProcess', name: 'Invoice Process', version: 1, deploymentId: 'dep3', suspended: false }
  ];
  const running: Record<string, number> = { 'pd1:1': 2, 'pd1:2': 0, 'pd1:3': 3, 'pd2:1': 0 };

  const stats: ProcessDefinitionStatistics[] = defs.map(def => ({
    id: def.id, key: def.key, name: def.name, version: def.version, suspended: false,
    instances: running[def.id], failedJobs: 0, incidents: [], definition: def
  }));

  beforeEach(async () => {
    queryParams = {};
    processDefinitionService = {
      getBpmn20Xml: vi.fn().mockReturnValue(of({ bpmn20Xml: null })),
      getActivityStatistics: vi.fn().mockReturnValue(of([])),
      getProcessDefinitionsStatisticsRaw: vi.fn()
    };
    migrationService = {
      generateMigrationPlan: vi.fn().mockImplementation((req: any) => of({
        sourceProcessDefinitionId: req.sourceProcessDefinitionId,
        targetProcessDefinitionId: req.targetProcessDefinitionId,
        instructions: []
      })),
      validateMigrationPlan: vi.fn().mockReturnValue(of({ instructionReports: [] }))
    };

    await TestBed.configureTestingModule({
      imports: [ProcessMigrationWizardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { get queryParams() { return queryParams; } } } },
        {
          provide: CockpitService,
          useValue: { getProcessInstance: vi.fn().mockReturnValue(of(null)), getProcessDefinitions: vi.fn().mockReturnValue(of([])) }
        },
        { provide: ProcessDefinitionService, useValue: processDefinitionService },
        {
          provide: ProcessInstanceService,
          useValue: {
            queryRuntimeProcessInstances: vi.fn().mockReturnValue(of([])),
            queryRuntimeProcessInstancesCount: vi.fn().mockReturnValue(of(0)),
            queryProcessInstances: vi.fn().mockReturnValue(of([]))
          }
        },
        { provide: MigrationService, useValue: migrationService },
        TranslateService
      ]
    }).compileComponents();

    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(translate);
    vi.spyOn(TestBed.inject(PermissionService), 'checkAuthorization').mockReturnValue(of(true));
  });

  afterEach(() => {
    fixture?.nativeElement.remove();
  });

  function open(params: Record<string, string> = {}): void {
    queryParams = params;
    const stats$ = new Subject<ProcessDefinitionStatistics[]>();
    processDefinitionService.getProcessDefinitionsStatisticsRaw.mockReturnValue(stats$);
    fixture = TestBed.createComponent(ProcessMigrationWizardComponent);
    component = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    stats$.next(stats);
    stats$.complete();
    fixture.detectChanges();
  }

  const el = (): HTMLElement => fixture.nativeElement;
  const text = (node: Element | null): string => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const byId = <T extends HTMLElement>(id: string): T => el().querySelector(`#${id}`) as T;

  /** Picks a process through the process list: open, search, Enter. */
  function pickProcess(side: 'source' | 'target', search: string): void {
    byId<HTMLButtonElement>(`${side}Key`).click();
    fixture.detectChanges();
    const input = el().querySelector(`#${side}-process-listbox`)!
      .closest('.process-popup')!.querySelector('[data-testid="process-search"]') as HTMLInputElement;
    input.value = search;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  describe('navigation', () => {
    it('shows the breadcrumb Home › Processes › Migration, as on Batch Operations', () => {
      open();
      const breadcrumb = el().querySelector('app-cockpit-header nav.breadcrumb')!;
      expect(breadcrumb.querySelector('.home-icon')).not.toBeNull();
      const items = Array.from(breadcrumb.querySelectorAll('li.breadcrumb-item:not(.app-menu-container)'));
      expect(items.map(text)).toEqual(['Processes', 'Migration']);

      const processes = items[0].querySelector('a.breadcrumb-link') as HTMLAnchorElement;
      expect(processes.getAttribute('href')).toBe('/cockpit/processes/definitions');

      const current = items[1].querySelector('.breadcrumb-text')!;
      expect(items[1].querySelector('a')).toBeNull();
      expect(current.getAttribute('aria-current')).toBe('page');
    });

    it('has no tab bar any more', () => {
      open();
      expect(el().querySelector('.processes-tabs-bar')).toBeNull();
      expect(el().querySelector('.process-tab')).toBeNull();
    });

    it('shows the card title: the exchange icon then "Process Instance Migration", above the stepper', () => {
      open();
      const title = el().querySelector('.criteria-zone > .panel-header-bar[data-testid="migration-title"]')!;
      expect(title).not.toBeNull();
      expect(text(title.querySelector('.panel-header-title'))).toBe(en['migration.title']);
      expect(en['migration.title']).toBe('Process Instance Migration');
      const icon = title.querySelector('fa-icon.panel-header-icon');
      expect(icon).not.toBeNull();
      expect(icon!.querySelector('svg')!.getAttribute('data-icon')).toBe('right-left');
      // The title comes first in the card, before the body holding the stepper.
      const card = el().querySelector('.criteria-zone')!;
      expect(card.firstElementChild).toBe(title);
      expect(title.nextElementSibling!.querySelector('app-batch-wizard-stepper')).not.toBeNull();
    });

    it('keeps the card title at the following steps (outside the step blocks)', () => {
      open();
      component.currentStep.set(2);
      fixture.detectChanges();
      expect(el().querySelector('app-migration-variables-step')).not.toBeNull();
      expect(text(el().querySelector('[data-testid="migration-title"]'))).toBe('Process Instance Migration');
    });

    it('keeps the stepper', () => {
      open();
      expect(el().querySelector('app-batch-wizard-stepper')).not.toBeNull();
    });
  });

  describe('Source / Target card', () => {
    it('lists the processes with versions and running instances from the single statistics request', () => {
      open();
      expect(processDefinitionService.getProcessDefinitionsStatisticsRaw).toHaveBeenCalledTimes(1);
      expect(component.processOptions()).toEqual([
        { key: 'InvoiceProcess', name: 'Invoice Process', versionCount: 1, runningInstances: 0 },
        { key: 'OrderProcess', name: 'Order Process', versionCount: 3, runningInstances: 5 }
      ]);

      byId<HTMLButtonElement>('sourceKey').click();
      fixture.detectChanges();
      const rows = Array.from(el().querySelectorAll('#source-process-listbox [role="option"]'));
      expect(rows.map(r => text(r.querySelector('[data-testid="process-option-name"]')))).toEqual(['Invoice Process', 'Order Process']);
      expect(rows.map(r => text(r.querySelector('[data-testid="process-option-versions"]')))).toEqual(['1 version', '3 versions']);
      expect(rows.map(r => text(r.querySelector('[data-testid="process-option-running"]')))).toEqual(['0 running', '5 running']);
    });

    it('puts SOURCE, the arrow and TARGET in their own card, right above the diagrams', () => {
      open();
      const panel = el().querySelector('.step-1 > .mapping-step-panel[data-testid="migration-mapping-panel"]')!;
      expect(panel).not.toBeNull();
      const card = panel.querySelector(':scope > .mapping-card[data-testid="migration-mapping-card"]')!;
      expect(card).not.toBeNull();
      expect(card.querySelectorAll('app-migration-definition-picker')).toHaveLength(2);
      expect(card.querySelector('.mapping-source > app-migration-definition-picker[side="source"]')).not.toBeNull();
      expect(card.querySelector('.mapping-source > .mapping-card-arrow')).not.toBeNull();
      expect(card.querySelector(':scope > app-migration-definition-picker[side="target"]')).not.toBeNull();
      expect(card.nextElementSibling!.classList.contains('diagrams-container')).toBe(true);
      // The diagrams stay outside the card.
      expect(card.querySelector('.diagram-panel')).toBeNull();
    });

    it('draws white cards on the gray page background, as at step 3 (white card, 1px #e5e7eb border, 14px corners, 18px / 20px padding)', () => {
      const css = readFileSync(join(__dirname, 'process-migration-wizard.component.css'), 'utf-8').split('\r\n').join('\n');
      /** Body of the CSS rule whose selector starts a line exactly as given. */
      const rule = (selector: string): string => {
        const start = css.indexOf(`\n${selector} {`);
        return start === -1 ? '' : css.slice(start, css.indexOf('}', start));
      };
      const card = rule('.mapping-card');
      expect(card).toContain('background: var(--bg-card);');
      expect(card).toContain('border: 1px solid var(--color-gray-200);');
      expect(card).toContain('border-radius: 14px;');
      expect(card).toContain('padding: 18px var(--space-5);');
      expect(card).toContain('grid-template-columns: 1fr 1fr;');
      // Gray band: same background and spacing as the step 3 panel (.instances-step-panel).
      const panel = rule('.mapping-step-panel');
      expect(panel).toContain('background: var(--bg-page);');
      expect(panel).toContain('padding: var(--space-4) 0;');
      expect(panel).toContain('gap: var(--space-4);');
      const step3 = readFileSync(join(__dirname, 'migration-instances-step.component.css'), 'utf-8').split('\r\n').join('\n');
      const step3Start = step3.indexOf('\n.instances-step-panel {');
      const step3Panel = step3.slice(step3Start, step3.indexOf('}', step3Start));
      expect(step3Panel).toContain('background: var(--bg-page);');
      expect(step3Panel).toContain('padding: var(--space-4) 0;');
      expect(rule('.mapping-step-panel > .diagrams-container')).toContain('margin-top: 0;');
      // The diagram panels stay white.
      expect(rule('.diagram-panel')).toContain('background: var(--bg-card);');
    });

    it('shows SOURCE and TARGET with the decorative arrow between them', () => {
      open();
      const card = el().querySelector('[data-testid="migration-mapping-card"]')!;
      expect(Array.from(card.querySelectorAll('.picker-label')).map(text)).toEqual(['Source', 'Target']);
      expect(card.querySelector('.mapping-card-arrow')!.getAttribute('aria-hidden')).toBe('true');
      expect(card.querySelectorAll('select')).toHaveLength(0);
    });

    it('choosing the source by the search does what the old selector did: latest version, diagram, no plan yet', () => {
      open();
      pickProcess('source', 'order');

      expect(component.sourceKey()).toBe('OrderProcess');
      expect(component.sourceVersion()).toBe(3);
      expect(component.sourceDefinitionId()).toBe('pd1:3');
      expect(processDefinitionService.getBpmn20Xml).toHaveBeenCalledWith('pd1:3');
      expect(migrationService.generateMigrationPlan).not.toHaveBeenCalled();
      expect(text(el().querySelector('#sourceKey'))).toBe('Order Process');
      expect(text(el().querySelector('#sourceVersion [data-testid="version-trigger-value"]'))).toBe('v3');
      expect(el().querySelector('#sourceVersion [data-testid="version-latest-badge"]')).not.toBeNull();
      expect(document.activeElement).toBe(byId('sourceKey'));
    });

    it('choosing the target then generates the plan, as before', () => {
      open();
      pickProcess('source', 'order');
      pickProcess('target', 'INVOICE');
      expect(component.targetDefinitionId()).toBe('pd2:1');
      expect(migrationService.generateMigrationPlan).toHaveBeenCalledWith({
        sourceProcessDefinitionId: 'pd1:3',
        targetProcessDefinitionId: 'pd2:1'
      });
    });

    it('choosing another version goes through the existing version change (diagram and plan regenerated)', () => {
      open();
      pickProcess('source', 'order');
      pickProcess('target', 'invoice');
      migrationService.generateMigrationPlan.mockClear();

      byId<HTMLButtonElement>('sourceVersion').click();
      fixture.detectChanges();
      const options = Array.from(el().querySelectorAll('#source-version-listbox [role="option"]')) as HTMLElement[];
      expect(options.map(o => text(o.querySelector('.option-name')))).toEqual(['v3', 'v2', 'v1']);
      options[2].click();
      fixture.detectChanges();

      expect(component.sourceVersion()).toBe(1);
      expect(component.sourceDefinitionId()).toBe('pd1:1');
      expect(processDefinitionService.getBpmn20Xml).toHaveBeenCalledWith('pd1:1');
      expect(migrationService.generateMigrationPlan).toHaveBeenCalledWith({
        sourceProcessDefinitionId: 'pd1:1',
        targetProcessDefinitionId: 'pd2:1'
      });
      expect(el().querySelector('#sourceVersion [data-testid="version-latest-badge"]')).toBeNull();
    });

    it('the version selectors are disabled while no process is chosen', () => {
      open();
      expect(byId<HTMLButtonElement>('sourceVersion').disabled).toBe(true);
      expect(byId<HTMLButtonElement>('targetVersion').disabled).toBe(true);
      pickProcess('source', 'order');
      expect(byId<HTMLButtonElement>('sourceVersion').disabled).toBe(false);
      expect(byId<HTMLButtonElement>('targetVersion').disabled).toBe(true);
    });

    it('"Same as source" in the target list shows the source process', () => {
      open();
      pickProcess('source', 'order');
      byId<HTMLButtonElement>('targetKey').click();
      fixture.detectChanges();
      (el().querySelector('[data-testid="filter-same"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      const rows = Array.from(el().querySelectorAll('#target-process-listbox [role="option"]'));
      expect(rows.map(text).map(t => t.startsWith('Order Process'))).toEqual([true]);
    });
  });

  describe('empty diagrams', () => {
    it('shows the icon, the title and the hint for each side while nothing is chosen', () => {
      open();
      const source = el().querySelector('[data-testid="diagram-empty-source"]')!;
      const target = el().querySelector('[data-testid="diagram-empty-target"]')!;
      expect(source.querySelector('.diagram-empty-icon fa-icon')).not.toBeNull();
      expect(text(source.querySelector('.diagram-empty-title'))).toBe('No source process selected');
      expect(text(source.querySelector('.diagram-empty-text')))
        .toBe('Choose a source process and version above to display its diagram.');
      expect(text(target.querySelector('.diagram-empty-title'))).toBe('No target process selected');
      expect(text(target.querySelector('.diagram-empty-text')))
        .toBe('Choose a target process and version above to display its diagram.');
    });

    it('keeps the footer: the two checkboxes and "Set Variables →"', () => {
      open();
      const footer = el().querySelector('.migration-footer')!;
      expect(Array.from(footer.querySelectorAll('.footer-checkboxes label')).map(text))
        .toEqual([en['migration.linkDiagramsNavigation'], en['migration.showMigrationPlan']]);
      expect(text(footer.querySelector('.footer-right .btn-primary'))).toBe(`${en['migration.setVariables']} →`);
    });
  });
});
